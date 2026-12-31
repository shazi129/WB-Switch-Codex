'use strict'
const { randomUUID } = require('node:crypto')

class RequestError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
  }
}

function check(valid, code = 'unsupported_parameter') {
  if (!valid) throw new RequestError(400, code)
}

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const only = (obj, keys) => record(obj) && Object.keys(obj).every(key => keys.includes(key))
const text = value => typeof value === 'string' && value.trim().length > 0

function content(message) {
  if (text(message.content)) return message.content
  check(Array.isArray(message.content) && message.content.length, 'text_required')
  const assistant = message.role === 'assistant'
  const result = message.content.map(part => {
    check(only(part, assistant ? ['type', 'text', 'annotations', 'logprobs'] : ['type', 'text'])
      && part.type === (assistant ? 'output_text' : 'input_text') && typeof part.text === 'string'
      && [part.annotations, part.logprobs].every(a => a === undefined || (Array.isArray(a) && !a.length)),
    'unsupported_content')
    return part.text
  }).join('')
  check(text(result), 'text_required')
  return result
}

function history(input, instructions) {
  const prompts = []
  const messages = []
  if (instructions !== undefined) {
    check(typeof instructions === 'string', 'invalid_instructions')
    if (instructions) prompts.push(instructions)
  }
  if (text(input)) input = [{ role: 'user', content: input }]
  check(Array.isArray(input) && input.length, 'input_required')
  for (const item of input) {
    check(only(item, ['type', 'id', 'role', 'content', 'status'])
      && (item.type === undefined || item.type === 'message')
      && (item.id === undefined || text(item.id))
      && (item.status === undefined || item.status === 'completed'), 'unsupported_input')
    const { role } = item
    if (role === 'developer' || role === 'system') {
      check(!messages.length, 'misplaced_instructions')
      prompts.push(content(item))
      continue
    }
    check(role === (messages.length % 2 ? 'assistant' : 'user'), 'invalid_history')
    messages.push({ role, content: content(item) })
  }
  check(messages.at(-1)?.role === 'user', 'missing_user_message')
  return { messages, ...(prompts.length && { systemPrompt: prompts.join('\n\n') }) }
}

function parseRequest(body, ids) {
  check(record(body), 'invalid_request')
  if ('previous_response_id' in body) throw new RequestError(400, 'explicit_history_required')
  check(only(body, ['model', 'input', 'instructions', 'max_output_tokens', 'temperature', 'stream',
    'store', 'tools', 'tool_choice', 'parallel_tool_calls', 'reasoning', 'include', 'prompt_cache_key',
    'client_metadata']))
  check(text(body.model), 'model_required')
  if (!ids.includes(body.model)) throw new RequestError(404, 'unknown_model')
  const { stream = false, store = false, max_output_tokens: maxTokens = 4096, temperature = 0,
    tools = [], tool_choice: choice = 'none', parallel_tool_calls: parallel = false,
    reasoning = {}, include = [], client_metadata: metadata = {}, prompt_cache_key: cache = '' } = body
  check(typeof stream === 'boolean' && store === false)
  check(Number.isInteger(maxTokens) && maxTokens > 0 && maxTokens <= 4096, 'invalid_max_output_tokens')
  check(Number.isFinite(temperature) && temperature >= 0 && temperature <= 1, 'invalid_temperature')
  check(Array.isArray(tools) && !tools.length && ['none', 'auto'].includes(choice)
    && typeof parallel === 'boolean', 'tools_unavailable')
  // Codex sends these transport hints even with reasoning disabled and no tools.
  // There are no reasoning items to attach encrypted content to.
  check(only(reasoning, []) && Array.isArray(include) && (include.length === 0
    || (include.length === 1 && include[0] === 'reasoning.encrypted_content')))
  check(record(metadata) && Object.values(metadata).every(v => typeof v === 'string') && typeof cache === 'string')
  return {
    stream, hints: 'client_metadata' in body || 'prompt_cache_key' in body,
    options: { modelId: body.model, maxTokens, temperature, ...history(body.input, body.instructions) }
  }
}

function response(model, answer) {
  const part = { type: 'output_text', text: answer, annotations: [], logprobs: [] }
  const item = { type: 'message', id: 'msg_' + randomUUID(), status: 'completed', role: 'assistant', content: [part] }
  return {
    id: 'resp_' + randomUUID(), object: 'response', created_at: Math.floor(Date.now() / 1000),
    status: 'completed', model, output: [item], error: null, incomplete_details: null,
    usage: null, store: false, parallel_tool_calls: false, tools: [], tool_choice: 'none'
  }
}

// WorkBuddy returns one complete string. No delta is sent until it resolves.
function events(result) {
  const item = result.output[0]
  const initial = { ...result, status: 'in_progress', output: [] }
  const first = [['response.created', { response: initial }], ['response.in_progress', { response: initial }]]
  const last = [['response.output_item.done', { output_index: 0, item }], ['response.completed', { response: result }]]
  const pending = { ...item, status: 'in_progress' }
  const part = item.content?.[0]
  const at = { output_index: 0, item_id: item.id, content_index: 0 }
  const body = part ? [
    ['response.output_item.added', { output_index: 0, item: { ...pending, content: [] } }],
    ['response.content_part.added', { ...at, part: { ...part, text: '' } }],
    ['response.output_text.delta', { ...at, delta: part.text, logprobs: [] }],
    ['response.output_text.done', { ...at, text: part.text, logprobs: [] }],
    ['response.content_part.done', { ...at, part }]
  ] : [
    ['response.output_item.added', { output_index: 0, item: { ...pending, arguments: '' } }],
    ['response.function_call_arguments.delta', { output_index: 0, item_id: item.id, delta: item.arguments }],
    ['response.function_call_arguments.done', { output_index: 0, item_id: item.id, name: item.name, arguments: item.arguments }]
  ]
  return [...first, ...body, ...last].map(([type, data], sequence_number) => ({ type, sequence_number, ...data }))
}

module.exports = { RequestError, parseRequest, response, events }
