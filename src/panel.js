'use strict'
const { randomBytes } = require('node:crypto')

function html() {
  const nonce = randomBytes(16).toString('hex')
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<style nonce="${nonce}">
body{max-width:800px;margin:auto;display:flex;flex-direction:column;height:100vh;box-sizing:border-box;padding:20px;line-height:1.6}
header,footer{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
h2{font-weight:600;font-size:16px;margin:0 auto 0 0}
p,small{color:var(--vscode-descriptionForeground)}
select,button,textarea{padding:7px 11px;border-radius:4px;font:inherit;border:1px solid var(--vscode-input-border,transparent)}
button{background:var(--vscode-button-background);color:var(--vscode-button-foreground);cursor:pointer}
button:disabled{opacity:.5;cursor:default}
#reset,select{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}
main{flex:1;overflow:auto;border-top:1px solid var(--vscode-panel-border)}
article{white-space:pre-wrap;overflow-wrap:anywhere;padding:12px 16px;margin:12px 0;border-left:3px solid var(--vscode-focusBorder);background:var(--vscode-textCodeBlock-background)}
article b{display:block;margin-bottom:6px;font-size:12px;color:var(--vscode-descriptionForeground)}
textarea{background:var(--vscode-input-background);color:var(--vscode-input-foreground);width:100%;resize:vertical;box-sizing:border-box;margin:10px 0}
small{flex:1}
</style></head><body>
<header><h2>WorkBuddy Code</h2><select id="model" aria-label="Codex 模型"></select><button id="reset">新对话</button></header>
<p>隔离的 Codex · 手动清单 · 仅文本 · 缓冲输出<br>每次发送会重放本轮对话历史，可能扣积分。切换模型将开始新对话。关闭此页即停止网关。</p>
<main aria-live="polite"></main>
<textarea rows="4" aria-label="消息" placeholder="输入消息，按 Ctrl + Enter 发送"></textarea>
<footer><small role="status">正在读取 Codex 模型列表…</small><button id="send" disabled>确认并发送</button></footer>
<script nonce="${nonce}">
const api = acquireVsCodeApi()
const el = s => document.querySelector(s)
const model = el('select'), reset = el('#reset'), send = el('#send'), input = el('textarea')
const status = el('small'), chat = el('main')
function busy(flag) {
  send.disabled = model.disabled = reset.disabled = input.disabled = flag
  if (!flag) input.focus()
}
function append(name, body) {
  const entry = document.createElement('article')
  const label = document.createElement('b')
  label.textContent = name
  entry.append(label, document.createTextNode(body))
  chat.append(entry)
  chat.scrollTop = chat.scrollHeight
}
model.onchange = reset.onclick = () => {
  chat.replaceChildren()
  api.postMessage({ type: 'reset' })
  status.textContent = '已开启新对话'
}
send.onclick = () => {
  if (!input.value.trim() || send.disabled) return
  busy(true)
  status.textContent = '等待确认及模型回复…'
  api.postMessage({ type: 'turn', id: model.value, text: input.value })
}
input.onkeydown = e => { if (e.key === 'Enter' && e.ctrlKey) send.click() }
window.addEventListener('message', ({data}) => {
  if (data.models) {
    for (const m of data.models) model.add(new Option(m.displayName, m.id))
  } else if (data.reply) {
    append('你', input.value)
    append(model.selectedOptions[0].textContent, data.reply)
    input.value = ''
  }
  status.textContent = data.status
  busy(false)
})
busy(true)
api.postMessage({ type: 'ready' })
</script></body></html>`
}
module.exports = { html }
