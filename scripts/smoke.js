'use strict'
const assert = require('node:assert/strict')
const { randomBytes, createHash } = require('node:crypto')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const { Session } = require('../src/codex')
const { listen } = require('../src/gateway')
const { candidates } = require('../src/catalog')
const { AddTest, prompt } = require('../src/add')

function fingerprint() {
  const file = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'config.toml')
  return fs.existsSync(file) ? createHash('sha256').update(fs.readFileSync(file)).digest('hex') : null
}

async function smoke(addTest) {
  const before = fingerprint()
  const token = randomBytes(32).toString('hex')
  const ids = candidates.map(m => m.id)
  const session = new Session()
  const calls = []
  const gateway = await listen({ ids, token, port: 0, addTest, ask: async options => {
    calls.push(options)
    if (addTest) return calls.length === 1 ? '{"tool":"add","a":17,"b":26}' :
      options.messages.at(-1).content.slice('Tool result: '.length)
    return calls.length === 1 ? 'OK' : 'JADE-731'
  } })
  try {
    const models = await session.open(gateway.port, token, !addTest)
    assert.deepEqual(models.map(m => m.id).sort(), ids.slice().sort())
    console.log('model/list', ids.join(', '))
    const selected = addTest ? ids[1] : ids[0]
    const info = await session.start(selected, addTest)
    console.log('thread/start', info.provider, info.model)
    for (const text of addTest ? [prompt] : ['Remember JADE-731. Reply OK.', 'Repeat the marker.']) {
      const turn = await session.turn(text)
      console.log('turn/completed', turn.status, 'deltas', turn.deltas, 'tools', turn.tools)
      assert.equal(turn.status, 'completed')
      assert.equal(turn.tools, addTest ? 1 : 0)
      assert.ok(turn.deltas > 0)
      assert.ok(turn.text === (addTest ? addTest.result : calls.length === 1 ? 'OK' : 'JADE-731'))
    }
    assert.equal(calls.length, 2)
    assert.ok(calls.every(c => c.modelId === selected && c.systemPrompt))
    assert.deepEqual(calls[1].messages.map(m => m.role), ['user', 'assistant', 'user'])
    if (addTest) assert.ok(addTest.executed && addTest.finished)
    else assert.ok(calls[1].messages[1].content === 'OK')
  } finally {
    gateway.close()
    await session.close()
    assert.ok(session.restored, 'OpenAI default not restored')
    assert.ok(before === fingerprint(), 'Real config changed')
    console.log('OpenAI restored in isolated home, real config unchanged')
  }
  console.log('PASS: real Codex app-server, mock WorkBuddy, no inference')
}
smoke().then(() => smoke(new AddTest())).catch(e => { console.error(e.message); process.exitCode = 1 })
