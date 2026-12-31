'use strict'
const vscode = require('vscode')
const probe = require('../doc/probe')
const { candidates } = require('./catalog')
const { Bridge } = require('./bridge')
const { AddTest, prompt } = require('./add')
const { RequestError } = require('./responses')
const { html } = require('./panel')

const { commands, window, workspace } = vscode
const command = 'tencentcloud.codingcopilot.backgroundLLM.chat'
let current, starting, closing

function checkWindow() {
  if (workspace.workspaceFolders?.length || workspace.workspaceFile || window.visibleTextEditors.length
      || vscode.env.remoteName) throw Error('USE_EMPTY_WINDOW')
}

async function inspect() {
  checkWindow()
  const ext = vscode.extensions.getExtension('Tencent-Cloud.coding-copilot')
  if (!ext) throw Error('EXTENSION_MISSING')
  await ext.activate()
  if (!(await commands.getCommands(true)).includes(command)) throw Error('COMMAND_MISSING')
}

async function ask(options) {
  try { await inspect() } catch { throw new RequestError(503, 'host_unavailable') }
  if (options.abortSignal.aborted) throw new RequestError(503, 'interrupted')
  return commands.executeCommand(command, options)
}

function report(error) {
  const messages = {
    USE_EMPTY_WINDOW: '请在本地空白扩展开发宿主中运行，关闭该窗口的文件编辑器。',
    EXTENSION_MISSING: '未找到 WorkBuddy Code 扩展。',
    COMMAND_MISSING: 'WorkBuddy 后台对话命令不可用。',
    CODEX_UNAVAILABLE: '未找到 codex.exe。请安装 Codex 桌面版，或将 codex.exe 所在目录加入 PATH 后重启 VS Code。',
    EADDRINUSE: '端口 15741 已被占用，启动已停止。',
    CATALOG_MISMATCH: 'Codex 模型清单与本次授权不符，已停止。',
    TURN_FAILED: '对话未完成，请核对登录、用量和插件状态。不会重试，已发出的请求可能计费。',
    CODEX_TIMEOUT: 'Codex 等待超时。上游可能继续运行或计费，请先核对账单。'
  }
  const key = error?.code || error?.message
  const message = Object.hasOwn(messages, key) ? messages[key]
    : '无法继续，请检查 Node.js、Codex app-server 版本和插件状态。已发送的请求可能计费。'
  window.showErrorMessage('WB-Switch-Codex · ' + message)
}

function stop() {
  if (!current) return closing
  const { bridge, panel, opening } = current
  current = undefined
  panel?.dispose()
  closing = opening.catch(() => {}).then(() => bridge.close())
    .catch(() => { window.showErrorMessage('隔离会话清理未完成，请检查临时目录。') })
    .finally(() => { closing = undefined })
  return closing
}

async function confirm(id, count) {
  const result = await window.showWarningMessage(
    id + ' · 最多 ' + count + ' 次 WorkBuddy 请求，可能扣积分。发送内容包含对话历史，超时或断开仍可能计费。',
    { modal: true }, '发送')
  return result === '发送'
}

function showPanel(state) {
  const { bridge } = state
  const panel = state.panel = window.createWebviewPanel('wbSwitchCodex', 'WB-Switch-Codex',
    vscode.ViewColumn.One, { enableScripts: true, localResourceRoots: [], retainContextWhenHidden: true })
  panel.onDidDispose(() => { if (current === state) void stop() })
  let busy = false
  panel.webview.onDidReceiveMessage(async data => {
    if (busy || current !== state || !data) return
    const post = value => panel.webview.postMessage(value)
    if (data.type === 'ready') return post({ models: bridge.models, status: '已连接隔离的 Codex app-server' })
    if (data.type === 'reset') {
      bridge.model = undefined
      return
    }
    if (data.type !== 'turn' || !bridge.models.some(m => m.id === data.id)
        || typeof data.text !== 'string' || !data.text.trim()) return
    busy = true
    try {
      checkWindow()
      if (!await confirm(data.id, 1)) return post({ status: '已取消，未发送' })
      if (current !== state) return
      const turn = await bridge.turn(data.id, data.text)
      if (current === state) await post({ reply: turn.text, status: '已完成 · 缓冲输出' })
    } catch (error) {
      if (current === state) {
        report(error)
        await stop()
      }
    } finally { busy = false }
  })
  panel.webview.html = html()
}

async function launch(ctx, test) {
  if (starting || closing || current) {
    window.showInformationMessage('请先停止已有会话并等待清理完成。')
    return
  }
  starting = true
  const state = {}
  try {
    await inspect()
    const selected = await window.showQuickPick(candidates.map(m => ({
      label: m.name, description: m.id, id: m.id
    })), {
      canPickMany: !test, ignoreFocusOut: true,
      title: test ? '验证 JSON 加法适配 · 最多两次推理' : '手动清单 · 请选择当前账号已核实可用的模型',
      placeHolder: '请在 WorkBuddy 核对 ID、权限和当前倍率，清单不会自动同步'
    })
    if (!selected || (Array.isArray(selected) && !selected.length)) return
    const ids = (test ? [selected] : selected).map(m => m.id)
    if (test && !await confirm(ids[0], 2)) return
    const addTest = test ? new AddTest() : undefined
    const bridge = state.bridge = new Bridge(ctx.secrets, ask, addTest)
    current = state
    state.opening = bridge.open(ids)
    await state.opening
    if (current !== state) return
    if (!test) {
      showPanel(state)
      return
    }
    const result = await bridge.turn(ids[0], prompt)
    const passed = result.tools === 1 && addTest.finished && result.text.trim() === addTest.result
    window.showInformationMessage('JSON 加法适配 ' + (passed ? 'PASS' : 'FAIL') + ' · 不代表原生工具支持')
    await stop()
  } catch (error) {
    if (current === state) await stop()
    report(error)
  } finally { starting = false }
}

exports.activate = ctx => {
  probe.activate(ctx)
  ctx.subscriptions.push(
    commands.registerCommand('wbSwitchCodex.start', () => launch(ctx, false)),
    commands.registerCommand('wbSwitchCodex.add', () => launch(ctx, true)),
    commands.registerCommand('wbSwitchCodex.stop', stop)
  )
}
exports.deactivate = stop
