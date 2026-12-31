'use strict'

// VS Code's extension test runner uses a disposable profile with no user extensions.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vscode = require('vscode')
const { Session } = require('./src/codex')
const { listen } = require('./src/gateway')
const { candidates } = require('./src/catalog')
const { randomBytes } = require('node:crypto')

exports.run = async () => {
  const manifest = require('./package.json')
  const ext = vscode.extensions.getExtension(manifest.publisher + '.' + manifest.name)
  const api = await ext.activate()
  assert.equal(api.mode, vscode.ExtensionMode.Test)
  const commands = await vscode.commands.getCommands(true)
  for (const item of manifest.contributes.commands) assert.ok(commands.includes(item.command))
  const token = randomBytes(32).toString('hex')
  const ids = candidates.map(item => item.id)
  const session = new Session()
  const gateway = await listen({ port: 0, token, ids, ask: async () => 'PACKAGED_OK' })
  try {
    const models = await session.open(gateway.port, token)
    assert.deepEqual(models.map(m => m.id).sort(), ids.slice().sort())
    await session.start(ids[0])
    const result = await session.turn('Local packaging check')
    assert.equal(result.status, 'completed')
    assert.equal(result.text, 'PACKAGED_OK')
  } finally {
    gateway.close()
    await session.close()
  }
  assert.ok(session.restored)
  fs.writeFileSync(path.join(__dirname, 'check.ok'), 'OK')
}
