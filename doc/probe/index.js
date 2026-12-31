const vscode = require('vscode')
const { randomBytes } = require('node:crypto')
const command = 'tencentcloud.codingcopilot.backgroundLLM.chat'
const user = content => ({ role: 'user', content })
const cases = [
  { label: 'History', count: 2, id: 'deepseek-v4.1-flash' },
  { label: 'JSON add', count: 2, id: 'deepseek-v4.1-flash' },
  { label: 'Single', count: 1, id: 'kimi-k3.2-flash' }
]

function checkWindow() {
  if (vscode.workspace.workspaceFolders?.length || vscode.window.activeTextEditor)
    throw Error('USE_EMPTY_WINDOW')
}

async function inspect(log) {
  checkWindow()
  const ext = vscode.extensions.getExtension('Tencent-Cloud.coding-copilot')
  if (!ext) throw Error('EXTENSION_MISSING')
  await ext.activate()
  const found = (await vscode.commands.getCommands(true)).includes(command)
  log('VS Code ' + vscode.version + ' | WorkBuddy ' + ext.packageJSON.version + ' | command=' + found)
  if (!found) throw Error('COMMAND_MISSING')
}

async function run(log) {
  const item = await vscode.window.showQuickPick(cases, { title: 'Select synthetic test' })
  if (!item) return
  const modelId = await vscode.window.showInputBox({
    prompt: 'Confirm model ID against this account. Snapshot IDs may be stale.',
    value: item.id,
    validateInput: s => /^[a-z0-9_.-]{2,80}$/i.test(s) && !/^auto$/i.test(s) ? null : 'Explicit model ID required'
  })
  if (!modelId) return
  const ok = await vscode.window.showWarningMessage(
    item.label + ' | ' + modelId + ' | Up to ' + item.count + ' model calls. Credits may be charged.',
    { modal: true }, 'Run')
  if (ok !== 'Run') return
  log(item.label + ' ' + modelId)
  const messages = []
  async function ask(text) {
    checkWindow()
    messages.push(user(text))
    const result = await vscode.commands.executeCommand(command, {
      modelId, messages: messages.slice(), maxTokens: 120, temperature: 0
    })
    if (typeof result !== 'string' || !result.trim()) throw Error('NO_TEXT')
    messages.push({ role: 'assistant', content: result })
    return result.trim()
  }
  if (item.label === 'Single') return (await ask('Reply exactly PEAR42. No explanation.')) === 'PEAR42'
  if (item.label === 'History') {
    const tag = 'JADE-' + randomBytes(4).toString('hex')
    const first = await ask('Remember the string ' + tag + '. Reply only OK.')
    if (first !== 'OK') return false
    return (await ask('Repeat exactly the string I asked you to remember.')) === tag
  }
  const raw = await ask('Return only JSON {"tool":"add","a":17,"b":26}. No other text.')
  let obj
  try { obj = JSON.parse(raw) } catch { return false }
  if (obj?.tool !== 'add' || obj.a !== 17 || obj.b !== 26 || Object.keys(obj).length !== 3) return false
  const result = { sum: obj.a + obj.b, receipt: randomBytes(4).toString('hex') }
  const reply = await ask('Tool result: ' + JSON.stringify(result) + '. Return sum and receipt separated by one space.')
  return reply === result.sum + ' ' + result.receipt
}

exports.activate = ctx => {
  const out = vscode.window.createOutputChannel('WB-Switch-Codex Probe')
  const log = s => out.appendLine(new Date().toISOString() + ' ' + s)
  let busy = false
  ctx.subscriptions.push(out)
  for (const action of ['inspect', 'test']) {
    ctx.subscriptions.push(vscode.commands.registerCommand('wbSwitchCodex.' + action, async () => {
      if (busy) return
      busy = true
      try {
        await inspect(log)
        if (action === 'test') {
          const result = await run(log)
          log(result === undefined ? 'CANCELLED' : result ? 'PASS' : 'FAIL: unexpected reply')
        }
      } catch (err) {
        const known = ['USE_EMPTY_WINDOW', 'EXTENSION_MISSING', 'COMMAND_MISSING', 'NO_TEXT']
        log(known.includes(err?.message) ? err.message : 'CALL_FAILED: check login, model ID and quota')
      } finally {
        busy = false
        out.show(true)
      }
    }))
  }
}
