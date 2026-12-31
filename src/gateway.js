'use strict'
const http = require('node:http')
const { timingSafeEqual } = require('node:crypto')
const { catalog } = require('./catalog')
const { RequestError, parseRequest, response, events } = require('./responses')

const host = '127.0.0.1'
const limit = 256 * 1024

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}

async function readJson(req) {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || '')
    || req.headers['content-encoding']) throw new RequestError(415, 'json_required')
  if (+req.headers['content-length'] > limit) throw new RequestError(413, 'body_too_large')
  const chunks = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > limit) throw new RequestError(413, 'body_too_large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
  } catch {
    throw new RequestError(400, 'invalid_json')
  }
}

async function listen({ ids, token, ask, addTest, port = 15741, timeout = 90000 }) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw Error('INVALID_KEY')
  const bearer = Buffer.from('Bearer ' + token)
  const models = catalog(ids)
  const enabled = models.openai.data.map(m => m.id)
  let active, stopped = false

  async function handle(req, res) {
    const h = req.headers
    if (h.host !== host + ':' + server.address()?.port || 'origin' in h || 'sec-fetch-site' in h)
      throw new RequestError(403, 'forbidden')
    const auth = Buffer.from(h.authorization || '')
    if (auth.length !== bearer.length || !timingSafeEqual(auth, bearer))
      throw new RequestError(401, 'unauthorized')
    if (stopped) throw new RequestError(503, 'host_unavailable')
    if (req.method === 'GET' && req.url === '/v1/models') return json(res, 200, models.openai)
    if (req.method === 'GET' && /^\/v1\/codex\/models(?:\?client_version=[\w.+-]+)?$/.test(req.url))
      return json(res, 200, models.codex)
    if (req.method !== 'POST' || req.url !== '/v1/responses')
      throw new RequestError(404, 'route_not_found')

    const body = await readJson(req)
    if (stopped || res.destroyed) return
    if (active) throw new RequestError(429, 'busy')
    const { stream, hints, options } = addTest ? addTest.parse(body, enabled) : parseRequest(body, enabled)
    const controller = active = new AbortController()
    const abort = () => controller.abort()
    res.once('close', abort)
    // A disconnected client or timeout does not mean the plugin has finished.
    // Keep the slot occupied until the original command settles.
    const upstream = Promise.resolve().then(() => ask({ ...options, abortSignal: controller.signal }))
      .finally(() => { active = undefined })
    let timer, answer
    try {
      answer = await Promise.race([upstream, new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new RequestError(504, 'upstream_timeout'))
          abort()
        }, timeout)
      })])
    } finally {
      clearTimeout(timer)
      res.off('close', abort)
    }
    if (res.destroyed || stopped) return
    if (typeof answer !== 'string' || !answer.trim()) throw new RequestError(502, 'no_text')
    const result = addTest ? addTest.reply(options.modelId, answer) : response(options.modelId, answer)
    if (addTest) res.setHeader('X-WB-Tool', 'synthetic-json-add')
    if (hints) res.setHeader('X-WB-Local-Only', 'client_metadata, prompt_cache_key')
    if (!stream) return json(res, 200, result)
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-WB-Stream': 'buffered' })
    for (const event of events(result))
      res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n')
    res.end()
  }

  const server = http.createServer({ maxHeaderSize: 8192, requestTimeout: 15000, headersTimeout: 10000,
    connectionsCheckingInterval: 1000 }, (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    handle(req, res).catch(err => {
      if (res.destroyed || res.headersSent) return
      const known = err instanceof RequestError
      const code = known ? err.message : 'upstream_failed'
      res.setHeader('Connection', 'close')
      json(res, known ? err.status : 502, { error: { code, message: code } })
    })
  })
  server.maxConnections = 12
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen({ host, port, exclusive: true }, resolve)
  })
  return {
    port: server.address().port,
    close() {
      if (stopped) return
      stopped = true
      active?.abort()
      server.close()
      server.closeAllConnections()
    }
  }
}

module.exports = { listen }
