'use strict'
const { spawn, execFile, execFileSync } = require('node:child_process')
const { promisify } = require('node:util')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const readline = require('node:readline')
const { add, instructions } = require('./add')

// Explorer and VS Code can have a different PATH from the Codex desktop terminal.
async function findCodex() {
  if (process.platform !== 'win32') return 'codex'
  for (const part of (process.env.PATH || '').split(path.delimiter)) {
    const dir = part.replace(/^"|"$/g, '')
    if (!path.isAbsolute(dir)) continue
    const exe = path.join(dir, 'codex.exe')
    if (fs.existsSync(exe)) return exe
  }
  try {
    const ps = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const { stdout } = await promisify(execFile)(ps, [
      '-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8; (Get-AppxPackage -Name OpenAI.Codex).InstallLocation'
    ], { windowsHide: true, timeout: 10000 })
    const exe = path.join(stdout.trim(), 'app', 'resources', 'codex.exe')
    if (path.isAbsolute(exe) && fs.existsSync(exe)) return exe
  } catch { /* No accessible desktop package. */ }
  throw Error('CODEX_UNAVAILABLE')
}

function config(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('INVALID_PORT')
  return `model_reasoning_summary = "none"
model_provider = "openai"

[features]
plugins = false

[analytics]
enabled = false

[model_providers.workbuddy]
name = "WorkBuddy Code"
base_url = "http://127.0.0.1:${port}/v1"
model_catalog_url = "http://127.0.0.1:${port}/v1/codex/models"
wire_api = "responses"
supports_websockets = false
request_max_retries = 0
stream_max_retries = 0

[model_providers.workbuddy.auth]
command = "node"
args = ["-e", "process.stdout.write(process.env.WB_SWITCH_CODEX_KEY)"]

[shell_environment_policy]
exclude = ["WB_SWITCH_CODEX_KEY"]
`
}

class Session {
  constructor() {
    this.pending = new Map()
    this.seq = 0
  }

  async open(port, token, check = false) {
    const executable = await findCodex()
    this.root = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-switch-codex-'))
    const cwd = path.join(this.root, 'empty')
    const home = path.join(this.root, 'home')
    fs.mkdirSync(cwd)
    fs.mkdirSync(home)
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      !/^(OPENAI_|CODEX_|WB_SWITCH_CODEX_KEY$)/i.test(key)))
    env.CODEX_HOME = home
    const options = { env, cwd, windowsHide: true }
    if (check) {
      const run = (...args) => execFileSync(executable, args, { ...options, encoding: 'utf8', maxBuffer: 16 << 20 })
      console.log(run('--version').trim())
      const schema = path.join(this.root, 'protocol')
      run('app-server', 'generate-ts', '--experimental', '--out', schema)
      const read = file => fs.readFileSync(path.join(schema, file), 'utf8')
      for (const method of ['modelProvider/list', 'modelProvider/default/set', 'model/list', 'thread/start', 'turn/start'])
        if (!read('ClientRequest.ts').includes(method)) throw Error('MISSING_METHOD ' + method)
      if (!read('v2/ThreadStartParams.ts').includes('isolatedDynamicTools')) throw Error('MISSING_ISOLATION')
      const bundled = JSON.parse(run('debug', 'models', '--bundled')).models[0]
      for (const key of ['slug', 'display_name', 'input_modalities', 'shell_type', 'context_window'])
        if (!(key in bundled)) throw Error('UNKNOWN_CATALOG')
    }
    fs.writeFileSync(path.join(home, 'config.toml'), config(port))
    env.WB_SWITCH_CODEX_KEY = token
    const child = this.child = spawn(executable, ['app-server', '--stdio', '--strict-config'], options)
    child.stderr.resume()
    child.once('error', () => this.fail('CODEX_UNAVAILABLE'))
    child.stdin.on('error', () => this.fail('CODEX_PIPE_CLOSED'))
    this.closed = new Promise(resolve => child.once('close', () => {
      this.fail('CODEX_CLOSED')
      resolve()
    }))
    readline.createInterface({ input: child.stdout }).on('line', line => {
      try { this.receive(JSON.parse(line)) } catch { this.fail('PROTOCOL_ERROR') }
    })
    await this.rpc('initialize', { clientInfo: { name: 'wb_switch_codex', version: '0.1.0' }, capabilities: { experimentalApi: true } })
    this.send({ method: 'initialized' })
    const providers = await this.rpc('modelProvider/list')
    if (providers.defaultProviderId !== 'openai' || !providers.data.some(p => p.id === 'workbuddy'))
      throw Error('PROVIDER_MISSING')
    this.switched = true
    await this.rpc('modelProvider/default/set', { providerId: 'workbuddy' })
    if ((await this.rpc('modelProvider/list')).defaultProviderId !== 'workbuddy')
      throw Error('PROVIDER_MISMATCH')
    const result = await this.rpc('model/list')
    return result.data.filter(m => !m.hidden)
  }

  async start(model, addTest) {
    this.addTest = addTest
    const thread = await this.rpc('thread/start', {
      model, modelProvider: 'workbuddy', allowProviderModelFallback: false,
      ephemeral: true, isolatedDynamicTools: true, dynamicTools: addTest ? [add] : [], environments: [],
      approvalPolicy: 'never', sandbox: 'read-only',
      developerInstructions: '', baseInstructions: addTest ? instructions : 'Respond to the user in text. Tools are unavailable.'
    })
    if (!thread.isolatedDynamicTools) throw Error('ISOLATION_REQUIRED')
    if (thread.modelProvider !== 'workbuddy' || thread.model !== model) throw Error('MODEL_MISMATCH')
    this.threadId = thread.thread.id
    return { provider: thread.modelProvider, model: thread.model }
  }

  async turn(text) {
    if (!this.threadId || this.pending.has('turn')) throw Error('TURN_UNAVAILABLE')
    this.stats = { deltas: 0, tools: 0 }
    this.output = ''
    const done = this.wait('turn', 105000)
    this.rpc('turn/start', { threadId: this.threadId, input: [{ type: 'text', text }] })
      .catch(e => this.pending.get('turn')?.reject(e))
    return done
  }

  receive({ id, method, params, result, error }) {
    if (method && id != null) {
      if (method === 'item/tool/call' && this.addTest && this.pending.has('turn') && params.threadId === this.threadId) {
        try {
          this.send({ id, result: this.addTest.execute(params) })
          return
        } catch { /* reject invalid or repeated calls */ }
      }
      this.send({ id, error: { code: -32601, message: 'Unsupported request' } })
      return
    }
    if (id != null) {
      const pending = this.pending.get(id)
      if (error) pending?.reject(Error('RPC_FAILED ' + pending.method))
      else pending?.resolve(result)
      return
    }
    if (!this.pending.has('turn') || params?.threadId !== this.threadId) return
    if (method === 'item/agentMessage/delta') {
      this.stats.deltas++
      this.output += params.delta
    }
    if (method === 'item/started' && /tool|command|fileChange/i.test(params.item.type)) this.stats.tools++
    if (method === 'turn/completed') {
      const status = params.turn.status
      this.pending.get('turn').resolve({ ...this.stats, status, text: this.output })
    }
  }

  send(data) {
    this.child.stdin.write(JSON.stringify(data) + '\n')
  }

  rpc(method, params = {}) {
    if (this.ended) return Promise.reject(Error('CODEX_CLOSED'))
    const id = ++this.seq
    const promise = this.wait(id, 20000, method)
    this.send({ id, method, params })
    return promise
  }

  wait(id, timeout, method) {
    return new Promise((resolve, reject) => {
      if (this.ended) return reject(Error('CODEX_CLOSED'))
      const finish = fn => value => {
        this.pending.delete(id)
        clearTimeout(timer)
        fn(value)
      }
      const timer = setTimeout(() => this.pending.get(id).reject(Error('CODEX_TIMEOUT')), timeout)
      this.pending.set(id, { method, resolve: finish(resolve), reject: finish(reject) })
    })
  }

  fail(code) {
    this.ended = true
    for (const pending of this.pending.values()) pending.reject(Error(code))
  }

  async close() {
    try {
      if (this.switched && !this.ended) {
        await this.rpc('modelProvider/default/set', { providerId: 'openai' })
        this.restored = (await this.rpc('modelProvider/list')).defaultProviderId === 'openai'
        if (!this.restored) throw Error('RESTORE_FAILED')
      }
    } finally {
      if (this.child) {
        if (!this.child.stdin.destroyed) this.child.stdin.end()
        const timer = setTimeout(() => this.child.kill(), 2500)
        await this.closed
        clearTimeout(timer)
      }
      if (this.root) fs.rmSync(this.root, { recursive: true, force: true, maxRetries: 5 })
    }
  }
}
module.exports = { Session, config }
