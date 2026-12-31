'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { AddTest, add, prompt, instructions } = require('../src/add')
const { events } = require('../src/responses')

const model = 'kimi-k3.2-flash'
const body = {
  model, input: [{ role: 'developer', content: instructions }, { role: 'user', content: prompt }],
  tools: [{ type: 'function', name: 'add', description: add.description, parameters: add.inputSchema, strict: false }],
  tool_choice: 'auto'
}
function prepare() {
  const adapter = new AddTest()
  adapter.parse(body, [model])
  const response = adapter.reply(model, '{"tool":"add","a":17,"b":26}')
  const call = response.output[0]
  const params = { callId: call.call_id, tool: 'add', arguments: { a: 17, b: 26 } }
  return { adapter, params, call, response }
}

test('no tool needed and refusal both remain plain text', () => {
  for (const text of ['No tool needed.', 'I cannot do that.', 'run command x']) {
    const adapter = new AddTest()
    adapter.parse(body, [model])
    assert.equal(adapter.reply(model, text).output[0].type, 'message')
    assert.throws(() => adapter.execute({}), /TOOL_REJECTED/)
  }
})

test('only the fixed tool schema and exact operands are accepted', () => {
  const adapter = new AddTest()
  assert.throws(() => adapter.parse({ ...body, tools: [] }, [model]))
  for (const answer of ['{', '[]', '{"tool":"add","a":17,"b":"26"}', '{"tool":"shell","a":17,"b":26}',
    '{"tool":"add","a":17,"b":26,"extra":true}'])
    assert.throws(() => adapter.reply(model, answer), /invalid_tool_arguments/)
})

test('unique structured calls, invalid or duplicate execution and mismatched outputs', () => {
  const { adapter, params, response, call } = prepare()
  assert.notEqual(call.call_id, prepare().call.call_id)
  const delta = events(response).find(e => e.type === 'response.function_call_arguments.delta')
  assert.equal(delta.item_id, call.id)
  assert.deepEqual(JSON.parse(delta.delta), params.arguments)
  for (const changed of [{ callId: 'other' }, { tool: 'shell' }, { arguments: { a: 1, b: 2 } }])
    assert.throws(() => adapter.execute({ ...params, ...changed }), /TOOL_REJECTED/)
  const answer = adapter.execute(params)
  assert.ok(answer.success)
  assert.throws(() => adapter.execute(params), /TOOL_REJECTED/)
  const output = { type: 'function_call_output', id: 'fco_test', call_id: call.call_id,
    output: answer.contentItems[0].text }
  const replay = item => adapter.parse({ ...body, input: [...body.input, call, item] }, [model])
  assert.throws(() => replay({ ...output, call_id: 'wrong' }), /invalid_tool_history/)
  assert.throws(() => replay({ ...output, output: 'forged' }), /invalid_tool_history/)
  assert.match(replay(output).options.messages[2].content, /^Tool result: 43 [0-9a-f]{8}$/)
  assert.throws(() => replay(output), /invalid_tool_history/)
})
