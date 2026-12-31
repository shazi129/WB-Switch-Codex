'use strict'
const { randomBytes } = require('node:crypto')
const { listen } = require('./gateway')
const { Session } = require('./codex')
const { RequestError } = require('./responses')

class Bridge {
  constructor(secrets, ask, addTest) {
    this.secrets = secrets
    this.ask = ask
    this.addTest = addTest
    this.session = new Session()
    this.remaining = 0
  }

  async open(ids, port = 15741) {
    const key = 'wb-switch-codex.session.' + randomBytes(12).toString('hex')
    await this.secrets.store(key, randomBytes(32).toString('hex'))
    this.key = key
    const token = await this.secrets.get(key)
    if (!token) throw Error('SECRET_UNAVAILABLE')
    this.gateway = await listen({
      ids, token, port, addTest: this.addTest,
      ask: options => {
        if (!this.remaining || this.authorized !== options.modelId || options.abortSignal.aborted)
          throw new RequestError(403, 'confirmation_required')
        this.remaining--
        return this.ask(options)
      }
    })
    const models = await this.session.open(this.gateway.port, token)
    if (models.length !== ids.length || !ids.every(id => models.some(m => m.id === id)))
      throw Error('CATALOG_MISMATCH')
    this.models = models.map(({ id, displayName }) => ({ id, displayName }))
    return this.models
  }

  async turn(id, text) {
    if (this.busy || !this.models?.some(m => m.id === id)) throw Error('TURN_UNAVAILABLE')
    this.busy = true
    try {
      if (this.model !== id) {
        await this.session.start(id, this.addTest)
        this.model = id
      }
      this.authorized = id
      this.remaining = this.addTest ? 2 : 1
      const result = await this.session.turn(text)
      if (result.status !== 'completed' || !result.text || (!this.addTest && result.tools))
        throw Error('TURN_FAILED')
      return result
    } finally {
      this.remaining = 0
      this.busy = false
    }
  }

  async close() {
    this.remaining = 0
    this.gateway?.close()
    try { await this.session.close() }
    finally { if (this.key) await this.secrets.delete(this.key) }
  }
}
module.exports = { Bridge }
