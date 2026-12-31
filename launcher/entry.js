'use strict'

const vscode = require('vscode')
const extension = require('./src/extension')
const fs = require('node:fs')
const path = require('node:path')

exports.activate = context => {
  extension.activate(context)
  if (context.extensionMode === vscode.ExtensionMode.Development) {
    fs.writeFileSync(path.join(__dirname, 'host.pid'), String(process.pid))
    // Open the manual picker only. A model request still needs a separate confirmation.
    setImmediate(() => vscode.commands.executeCommand('wbSwitchCodex.start'))
  }
  return { mode: context.extensionMode }
}
exports.deactivate = extension.deactivate
