'use strict'
const { randomBytes, randomUUID } = require('node:crypto')
const { isDeepStrictEqual: equal } = require('node:util')
const { RequestError, parseRequest, response } = require('./responses')

// Explicit diagnostic only. One Codex turn, one optional add(17, 26), no arbitrary tools.
const add = {
  type: 'function', name: 'add', description: 'Add two integers.',
  inputSchema: {
    type: 'object', properties: { a: { type: 'integer' }, b: { type: 'integer' } },
    required: ['a', 'b'], additionalProperties: false
  }
}
const tools = [{ type: add.type, name: add.name, description: add.description,
  strict: false, parameters: add.inputSchema }]
const prompt = 'What is 17 plus 26? Use the add tool if needed. Include the receipt if provided.'
const instructions = 'You may request addition by replying only with {"tool":"add","a":17,"b":26}. Otherwise reply in plain text. After receiving the result, repeat the sum and receipt separated by one space.'
const args = { a: 17, b: 26 }

class AddTest {
  parse(body, ids) {
    if (!equal(body?.tools, tools) || !Array.isArray(body.input) || body.tool_choice !== 'auto')
      throw new RequestError(400, 'expected_add_test')
    const input = body.input.slice(0, 2)
    const request = parseRequest({ ...body, input, tools: [] }, ids)
    const { messages, modelId } = request.options
    if (!equal(messages, [{ role: 'user', content: prompt }]) || request.options.systemPrompt !== instructions)
      throw new RequestError(400, 'unexpected_test_input')
    if (!this.started && body.input.length === 2) {
      this.model = modelId
      this.started = true
      return request
    }
    const [call, output] = body.input.slice(2)
    if (!this.executed || this.finished || this.model !== modelId || body.input.length !== 4
        || !equal(call, this.call) || !equal(output, { type: 'function_call_output',
          id: output?.id, call_id: this.call.call_id, output: this.result }) || typeof output.id !== 'string')
      throw new RequestError(400, 'invalid_tool_history')
    this.finished = true
    messages.push({ role: 'assistant', content: this.raw }, { role: 'user', content: 'Tool result: ' + this.result })
    return request
  }

  reply(model, answer) {
    const result = response(model, answer)
    if (this.finished || !/^(?:\{|\[)/.test(answer.trim())) return result
    let parsed
    try { parsed = JSON.parse(answer) } catch { /* fail closed below */ }
    if (this.call || !equal(parsed, { tool: 'add', ...args })) throw new RequestError(502, 'invalid_tool_arguments')
    this.raw = answer
    this.call = { type: 'function_call', status: 'completed', id: 'fc_' + randomUUID(), name: 'add',
      arguments: JSON.stringify(args), call_id: 'call_' + randomUUID() }
    return { ...result, tools, tool_choice: 'auto', output: [this.call] }
  }

  execute(params) {
    if (!this.call || this.executed || params.callId !== this.call.call_id || params.tool !== 'add'
        || params.namespace != null || !equal(params.arguments, args)) throw Error('TOOL_REJECTED')
    this.executed = true
    this.result = (args.a + args.b) + ' ' + randomBytes(4).toString('hex')
    return { success: true, contentItems: [{ type: 'inputText', text: this.result }] }
  }
}

module.exports = { AddTest, add, instructions, prompt }
