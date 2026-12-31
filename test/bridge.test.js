'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { Bridge } = require('../src/bridge')
const { config } = require('../src/codex')
const { randomBytes } = require('node:crypto')
const http = require('node:http')

test('config has authenticated commands, no inline credential, no retries or remote fallback', () => {
  assert.throws(() => config('80/extra'))
  const toml = config(15741)
  assert.match(toml, /model_provider = "openai"/)
  assert.match(toml, /auth\]\ncommand = "node"/)
  assert.match(toml, /stream_max_retries = 0/)
  assert.match(toml, /request_max_retries = 0/)
  assert.doesNotMatch(toml, /[a-f0-9]{64}/)
})

test('a session key alone cannot authorize inference and each confirmation covers one request', async () => {
  const model = 'deepseek-v4.1-flash'
  const other = 'kimi-k3.2-flash'
  const secrets = new Map()
  secrets.store = secrets.set
  let calls = 0
  const bridge = new Bridge(secrets, async () => { calls++; return 'OK' })
  async function attempt(id) {
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: bridge.gateway.port, method: 'POST', path: '/v1/responses',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + secrets.get(bridge.key) }
      }, res => { res.resume(); resolve(res.statusCode) })
      req.on('error', reject)
      req.end(JSON.stringify({ model: id, input: 'test' }))
    })
  }
  bridge.session = {
    open: async () => [{ id: model }, { id: other }],
    close: async () => {},
    start: async () => {},
    turn: async () => {
      assert.equal(await attempt(other), 403)
      assert.equal(await attempt(model), 200)
      assert.equal(await attempt(model), 403)
      return { status: 'completed', text: 'OK' }
    }
  }
  try {
    await bridge.open([model, other], 0)
    assert.equal(secrets.size, 1)
    assert.equal(await attempt(model), 403)
    await bridge.turn(model, 'test')
    assert.equal(calls, 1)
  } finally { await bridge.close() }
  assert.equal(secrets.size, 0)
})

test('missing secret and mismatched catalog fail closed', async () => {
  const secrets = { store() {}, get() {}, delete() {} }
  const bridge = new Bridge(secrets, () => assert.fail())
  await assert.rejects(bridge.open([], 0), /SECRET_UNAVAILABLE/)
  secrets.get = () => randomBytes(32).toString('hex')
  bridge.session.open = async () => [{ id: 'unselected' }]
  try {
    await assert.rejects(bridge.open(['deepseek-v4.1-flash'], 0), /CATALOG_MISMATCH/)
  } finally { await bridge.close() }
})
