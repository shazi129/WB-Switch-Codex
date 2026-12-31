'use strict'

// Only request IDs with evidence in the supplied snapshot are eligible.
// The operator must still confirm access on this machine for each session.
const snapshot = require('../doc/models.snapshot.json')
const candidates = snapshot.models.filter(m => typeof m.verified_request_id === 'string'
  && /^[a-z0-9_.-]{2,80}$/i.test(m.verified_request_id) && !/^auto$/i.test(m.verified_request_id))
  .map(m => ({ id: m.verified_request_id, name: m.name }))

function catalog(ids) {
  if (!Array.isArray(ids)) throw Error('INVALID_SELECTION')
  const selected = candidates.filter(m => ids.includes(m.id))
  if (!selected.length || selected.length !== ids.length)
    throw Error('INVALID_SELECTION')
  return {
    openai: { object: 'list', data: selected.map(({ id }) => ({
      id, object: 'model', created: 0, owned_by: 'workbuddy'
    })) },
    codex: { models: selected.map(({ id, name }, priority) => ({
      slug: id, display_name: name, description: 'WorkBuddy Code · 手动清单 · 仅文本 · 缓冲输出',
      visibility: 'list', supported_in_api: true, priority,
      default_reasoning_level: null, supported_reasoning_levels: [],
      shell_type: 'disabled', input_modalities: ['text'],
      base_instructions: 'Respond to the user in text. Tools are unavailable.',
      context_window: null, max_context_window: null,
      truncation_policy: { mode: 'tokens', limit: 4096 },
      experimental_supported_tools: [], support_verbosity: false,
      supports_image_detail_original: false, supports_search_tool: false,
      node_repl_disabled: true, use_responses_lite: false
    })) }
  }
}

module.exports = { candidates, catalog }

