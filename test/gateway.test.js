'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { randomBytes } = require('node:crypto')
const { listen } = require('../src/gateway')
const { catalog } = require('../src/catalog')
const { RequestError } = require('../src/responses')

const token = randomBytes(32).toString('hex')
const model = 'deepseek-v4.1-flash'
const valid = { model, input: 'hello' }
const route = '/v1/responses'

async function setup(t, ask = async () => 'OK', timeout) {
  const options = { port: 0, token, ids: [model], ask, timeout }
  const gateway = await listen(options)
  t.after(() => gateway.close())
  async function request(body, path = route, extra = {}) {
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...extra }
    return new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: gateway.port, path,
        method: body === undefined ? 'GET' : 'POST', headers }, res => {
        let raw = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { raw += chunk })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw }))
      })
      req.on('error', reject)
      if (body !== undefined) req.write(typeof body === 'string' ? body : JSON.stringify(body))
      req.end()
    })
  }
  return { request, port: gateway.port, options }
}

test('manual catalog excludes Auto, unknown and duplicate IDs', () => {
  for (const ids of [null, [], ['Auto'], ['Hy4'], [model, model]]) assert.throws(() => catalog(ids))
  assert.throws(() => catalog(model))
})

test('port collision stops startup, including with the same key', async t => {
  const { port, options } = await setup(t)
  await assert.rejects(listen({ ...options, port }), { code: 'EADDRINUSE' })
  await assert.rejects(listen({ ...options, token: '' }), /INVALID_KEY/)
})

test('every route requires a key, exact Host and no browser origin', async t => {
  const { request } = await setup(t)
  for (const path of ['/v1/models', '/v1/codex/models', route]) {
    const body = path === route ? valid : undefined
    for (const [header, expected] of [
      [{ Authorization: '' }, 401], [{ Authorization: 'Bearer ' + '0'.repeat(64) }, 401],
      [{ Host: 'example.org' }, 403], [{ Origin: 'null' }, 403], [{ 'Sec-Fetch-Site': 'same-site' }, 403]
    ]) {
      const result = await request(body, path, header)
      assert.equal(result.status, expected)
      assert.equal(result.headers['access-control-allow-origin'], undefined)
    }
  }
})

test('both catalogs expose exactly selected IDs and text capabilities', async t => {
  const { request } = await setup(t)
  const list = JSON.parse((await request(undefined, '/v1/models')).raw)
  assert.deepEqual(list.data.map(m => m.id), [model])
  const catalog = JSON.parse((await request(undefined, '/v1/codex/models?client_version=0.180.0')).raw)
  assert.deepEqual(catalog.models.map(m => m.slug), [model])
  assert.deepEqual(catalog.models[0].input_modalities, ['text'])
  assert.equal(catalog.models[0].shell_type, 'disabled')
  assert.equal((await request(undefined, '/v1/chat/completions')).status, 404)
})

test('preserves instructions, Unicode, roles, and explicit history without forwarding local metadata', async t => {
  let seen
  const { request } = await setup(t, async options => { seen = options; return '  你好！' })
  const result = await request({ model, instructions: 'guide', client_metadata: { session: 'local' },
    max_output_tokens: 120, temperature: 0.5, input: [
      { role: 'developer', content: 'rules' },
      { role: 'user', content: [{ type: 'input_text', text: '你' }, { type: 'input_text', text: '好' }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'OK' }] },
      { role: 'user', content: 'again' }
    ] })
  assert.equal(result.status, 200)
  assert.equal(JSON.parse(result.raw).output[0].content[0].text, '  你好！')
  assert.equal(seen.systemPrompt, 'guide\n\nrules')
  assert.equal(seen.maxTokens, 120)
  assert.equal(seen.temperature, 0.5)
  assert.equal(seen.client_metadata, undefined)
  assert.deepEqual(seen.messages.map(m => m.content), ['你好', 'OK', 'again'])
  assert.ok(result.headers['x-wb-local-only'])
})

test('unsupported parameters and input do not reach the upstream', async t => {
  let calls = 0
  const { request } = await setup(t, async () => { calls++; return 'bad' })
  for (const patch of [
    { previous_response_id: 'prior' }, { store: true }, { stream: 1 }, { tools: [{ type: 'function' }] },
    { tool_choice: 'required' }, { input: null }, { input: [] }, { input: ' ' }, { input: [{}] },
    { input: [{ role: 'assistant', content: 'orphan' }] },
    { input: [{ role: 'user', content: [{ type: 'input_image', image_url: 'ignored' }] }] },
    { input: [{ role: 'user', content: 'test' }, { role: 'user', content: 'gap' }] },
    { input: [{ type: 'function_call_output', call_id: 'unknown' }] },
    { reasoning: { effort: 'high' } }, { top_p: 1 }, { max_output_tokens: 4097 }, { temperature: -1 }
  ]) assert.equal((await request({ ...valid, ...patch })).status, 400)
  for (const id of ['auto', 'kimi-k3.2-flash', 'other'])
    assert.equal((await request({ ...valid, model: id })).status, 404)
  assert.equal((await request('bad-json')).status, 400)
  assert.equal((await request('x'.repeat(262145))).status, 413)
  assert.equal((await request(valid, route, { 'Content-Type': 'text/plain' })).status, 415)
  assert.equal(calls, 0)
})

test('buffered SSE has coherent IDs and one unmodified text delta', async t => {
  const answer = 'a\n\nevent: test\n中文'
  const { request } = await setup(t, async () => answer)
  const result = await request({ ...valid, stream: true })
  assert.equal(result.headers['x-wb-stream'], 'buffered')
  const events = result.raw.trim().split('\n\n').map(frame => JSON.parse(frame.split('\ndata: ')[1]))
  assert.deepEqual(events.map(e => e.sequence_number), events.map((_, i) => i))
  assert.equal(events[0].type, 'response.created')
  assert.equal(events.at(-1).type, 'response.completed')
  assert.equal(events[0].response.id, events.at(-1).response.id)
  assert.equal(events[4].item_id, events.at(-1).response.output[0].id)
  assert.deepEqual(events.filter(e => e.type.endsWith('.delta')).map(e => e.delta), [answer])
})

test('upstream and host errors are sanitized, never retried', async t => {
  let calls = 0
  const { request } = await setup(t, async () => {
    if (++calls === 1) throw Error('private detail')
    if (calls === 2) throw new RequestError(503, 'host_unavailable')
    return ' '
  })
  for (const status of [502, 503, 502]) {
    const res = await request(valid)
    assert.equal(res.status, status)
    assert.doesNotMatch(res.raw, /private detail/)
  }
  assert.equal(calls, 3)
})

test('timeout aborts once and keeps the slot occupied until actual completion', async t => {
  let release, signal, calls = 0
  const { request } = await setup(t, options => {
    calls++
    signal = options.abortSignal
    return new Promise(resolve => { release = resolve })
  }, 35)
  assert.equal((await request(valid)).status, 504)
  assert.ok(signal.aborted)
  assert.equal((await request(valid)).status, 429)
  assert.equal(calls, 1)
  release('late')
})

test('disconnect signals cancellation without repeating the command', async t => {
  let calls = 0, done
  const aborted = new Promise(resolve => { done = resolve })
  const { port } = await setup(t, ({ abortSignal }) => new Promise(resolve => {
    calls++
    abortSignal.addEventListener('abort', () => { resolve('late'); done() })
    req.destroy()
  }), 500)
  const req = http.request({ host: '127.0.0.1', port, path: route, method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } })
  req.on('error', () => {})
  req.end(JSON.stringify(valid))
  await aborted
  assert.equal(calls, 1)
})
