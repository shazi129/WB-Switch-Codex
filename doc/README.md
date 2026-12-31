# WB-Switch-Codex 开发交接文档

> 下文记录开发前的验证依据和实施方案。当前实现见[工程使用说明](../README.md)和[本机验收记录](verification.md)。

版本 0.1 · Windows · 原机验证日期 2026-12-31 · 当前阶段为跨扩展调用验证

**结论**　临时 VS Code 扩展可以通过已登录的腾讯 WorkBuddy Code 插件指定模型并获取文本。原机已成功请求两个模型。尚未完成 Codex 接入，未确认精确扣费、原生工具调用或增量流式输出。下一步应先验证目标电脑的插件命令，再开发本地 Responses 网关。

## 1. 给接手 Agent 的任务

目标是在 Codex 的模型选择器中显示当前 WorkBuddy Code 账号可用的模型，允许限免和非零倍率模型，保留 OpenAI 官方登录、现有 MCP、插件及其他配置。用户本阶段要求不修改真实 Codex 配置。开发与验收始终使用临时目录和独立 CODEX_HOME。没有部署授权前不改用户配置，不安装常驻服务。

收到压缩包后，先读本文件，再执行第 3 节。只收到文档时，第 4 节包含复建调用原型所需的关键代码。不要依赖原机用户名、盘符、登录文件、TT-Switch 或之前已回滚的 CodexTencentBridge。

| 文件 | 用途 |
|---|---|
| README.md | 开发依据、操作步骤和验收条件 |
| models.snapshot.json | 原机模型选择器快照。仅两个 verified_request_id 经请求验证 |
| probe/package.json、probe/index.js | 可手动触发的临时测试扩展，无第三方 npm 依赖 |
| probe/offline-test.cjs | 模拟 VS Code 和模型返回值的离线回归测试 |

## 2. 原机证据和边界

原机是 Windows，VS Code 1.151.1，扩展 ID 为 Tencent-Cloud.coding-copilot，版本 5.1.46889733。使用 VS Code 插件登录态。独立的 WorkBuddy Code CN 5.1.0 客户端仅用于观察余额。没有通过个人 API Key、独立 CLI 或 TT-Switch 转发测试请求。

| 项目 | 原机结果 | 能证明的范围 |
|---|---|---|
| 模型列表 | 登录后展开 VS Code 模型选择器，读到 15 个具名模型和 Auto | 界面可见，不代表已获得程序化列表或每个模型的权限 |
| VS Code 模型 API | 按 buddy、tencent、genie 筛选 vendor，未命中 | 该版本未找到可直接使用的标准模型提供方 |
| 跨扩展调用 | 枚举到后台对话命令，按 ID 请求成功 | 内部命令可用，未确认长期兼容性或第三方发布许可 |
| 多轮 | deepseek-v4.1-flash 先答 OK，回传历史后答 JADE-731 | 调用方重放完整历史有效，未验证服务端会话 |
| 工具模拟 | 指定 JSON 加法请求，扩展本地计算 17+26，附随机回执，模型答 43 b29a6ddd | 证明文本往返。模型没有自主选工具，没有原生 function_call 证据 |
| 非零倍率 | kimi-k3.2-flash 一次请求返回 PEAR42 | 该 ID 接受请求。缺少独立上游模型回执，不能排除服务端路由 |
| 积分 | 4 次 DeepSeek、1 次 Kimi。客户端刷新前后显示 500，官网待登录 | 未核对两端账号一致性和逐笔流水，不能认定零扣费 |
| 其他 | 原机 Codex 配置测试前后 SHA-256 相同 | 尚未在 Codex 中调用 WorkBuddy |

原始测试使用临时文件触发。随包版本改用命令面板、随机标记及确认弹窗，通过离线模拟测试，未在新电脑或真实账号上重跑。不要把模拟结果当作新账号验证。

## 3. 在另一台 Windows 电脑上复现

1. 解压到普通本地目录，在此目录打开 PowerShell。用目标用户自己的 VS Code 配置文件确认官方扩展已启用并已登录。可从[扩展市场](https://marketplace.visualstudio.com/items?itemName=Tencent-Cloud.coding-copilot)核对发布者。若没有安装权限或登录状态，先报告缺口。不要复制原机凭据。
2. 打开插件的新对话，展开模型下拉框，记录名称、倍率、限免标记和观察时间。不要发送项目上下文。核对[账号用量](https://www.workbuddy.cn/docs/workbuddy/Usage)和同一账号的积分明细，记下测试前余额。无法查看流水时将计费标为待核对。
3. 执行以下命令。Node.js 仅用于离线测试，建议使用 20 或更高版本。没有独立 Node.js 时仍可用 VS Code 扩展宿主。

~~~powershell
code --version
code --list-extensions --show-versions | Select-String 'Tencent-Cloud.coding-copilot'
node --check .\probe\index.js
node .\probe\offline-test.cjs
$probe = (Resolve-Path -LiteralPath .\probe).Path
code --new-window --extensionDevelopmentPath="$probe"
~~~

4. 确认新窗口标题带“扩展开发宿主”。保持无工作区、无已打开的文件编辑器。按 Ctrl+Shift+P，运行 **WB-Switch-Codex: Inspect**。在输出面板 WB-Switch-Codex Probe 查看版本与 command=true。此命令只做加载和命令发现，不主动发送模型请求。
5. 获得用户对本机测试及可能扣分的授权后，运行 **WB-Switch-Codex: Run synthetic test**。每次只选一个场景，核对当前账号的模型 ID 和请求上限后确认。默认 ID 仅来自快照，倍率可能变化。取消不会请求推理。不要自动重试。

| 场景 | 默认模型 ID | 最多调用 | PASS 条件 |
|---|---|---:|---|
| History | deepseek-v4.1-flash | 2 | 首轮 OK，第二轮准确复述随机标记 |
| JSON add | deepseek-v4.1-flash | 2 | 严格匹配固定加法参数，回传后准确复述和与随机回执 |
| Single | kimi-k3.2-flash | 1 | 精确返回 PEAR42 |

6. 分场景记录 UTC 时间、模型、请求数、通过情况和已结算明细。先确认前一笔再做下一笔，避免并发干扰。倍率不是每次固定扣分。若余额取整、延迟或账单无法对应，写“未确认”。无需为了观察扣费连续请求。
7. 用完关闭扩展开发宿主窗口即可。探针不会监听端口、写入 Codex 配置或永久安装自己。输出只包含版本、模型 ID、场景、时间和结果。VS Code 和腾讯插件自身可能另有日志。

### 常见失败

- USE_EMPTY_WINDOW：关闭测试窗口中打开的编辑器和工作区，或另开空白开发宿主。不要关闭用户原有项目。
- EXTENSION_MISSING：确认当前 VS Code 配置文件、运行位置和扩展 ID。独立 WorkBuddy 桌面版不能替代该扩展。
- COMMAND_MISSING：等插件完成初始化后重新 Inspect。若仍缺失，记录版本并停止该路线，不能静默换模型或提取登录令牌。
- CALL_FAILED 或 NO_TEXT：核对账号、模型 ID、网络和配额。失败请求也可能计费，先看明细。
- FAIL：返回内容未符合严格断言，不能据此断定网络失败。探针不会执行任意模型输出。
- 若命令长期无响应，关闭测试宿主，标记结果未知，核对账单后再决定是否重试。

## 4. 已验证的调用约定

以下代码运行在 VS Code 扩展宿主内。普通 Node.js 或 Python 进程无法直接使用 vscode 模块。该命令在原机扩展运行时注册，属于未公开承诺兼容的接口。正式发布前核对腾讯许可和支持范围。

~~~javascript
const vscode = require('vscode')
async function ask(modelId, messages) {
  const ext = vscode.extensions.getExtension('Tencent-Cloud.coding-copilot')
  if (!ext) throw Error('WorkBuddy Code missing')
  await ext.activate()
  const command = 'tencentcloud.codingcopilot.backgroundLLM.chat'
  if (!(await vscode.commands.getCommands(true)).includes(command))
    throw Error('Command unavailable')
  const text = await vscode.commands.executeCommand(command, {
    modelId, messages, maxTokens: 120, temperature: 0
  })
  if (typeof text !== 'string' || !text.trim()) throw Error('No text')
  return text
}
~~~

messages 使用按时间排列的 {role, content}，已验证 user 和 assistant 文本。第二轮重放首轮用户消息、助手真实回复及新消息。120 只用于短测试。systemPrompt、abortSignal 等在原机插件实现中可见，未做跨版本实测。执行命令得到完整字符串，未见逐 token 回调。原机 product.json 的 Hy3 和实际下拉框不一致，不能按展示名推算 ID，也不能按静态倍率收费。

## 5. 建议开发顺序与接口

以下是设计草案，随包没有启动或部署网关。先在独立的空白 VS Code 宿主中验证单个进程能否同时接收本地 HTTP 并调用插件。第一版可以在辅助扩展中直接使用 Node.js HTTP，省去第二个常驻进程。关闭 VS Code 时该方案不可用。

### M1　模型目录与文本请求

- 优先寻找受支持的账号模型枚举接口，按目标机器实际版本验证。若暂时没有，使用用户确认的本机模型清单，只展示已核实 ID。标记“手动清单”，不能宣称自动同步。排除 Auto、未知 ID 和未授权模型，禁止失败后切到其他付费线路。
- 仅绑定 127.0.0.1。先检查端口冲突，冲突则停止。所有模型及推理端点都要认证。随机桥接凭据由系统安全存储，不能使用腾讯登录令牌充当桥接密钥。拒绝网页跨域调用，限制请求大小、并发和超时。不要记录正文、密钥、账户标识或工具参数。
- GET /v1/models 输出 OpenAI 风格 data 数组。GET /v1/codex/models 输出 Codex 原生 models 元数据。以目标机 codex debug models --bundled 结果为模板，逐项校正 slug、display_name、输入类型、上下文和工具能力，不照搬其他模型的能力声明。
- POST /v1/responses 第一阶段仅支持文本和显式历史。区分 instructions、user、assistant。未知输入、图片、缺失历史、未实现的 previous_response_id、工具及其他无法保真的参数必须明确返回错误，不能悄悄丢弃。错误响应不泄露上游原文。
- 示例错误映射为未授权 401、输入不支持 400、未知模型 404、宿主不可用 503、上游失败 502、超时 504。超时后不自动重发。断开客户端连接不代表上游已取消或不计费。

### M2　流式事件与工具

对照 [Responses 流式事件](https://developers.openai.com/api/docs/guides/streaming-responses) 和 [工具调用](https://developers.openai.com/api/docs/guides/function-calling) 实现。若只能拿到完整文本，可以在完成后封装 SSE，明确标注缓冲输出。只有在上游结束前收到真实增量才能标记原生流式通过。

原生工具验收要求模型自主选择工具，网关返回结构化 function_call 和唯一 call_id，由 Codex 授权并执行，下一轮以匹配的 function_call_output 回传结果。先用固定无副作用的加法工具，另测不需工具、无效参数、重复 call_id、拒绝和中断。文本 JSON 适配必须单独标明，禁止把任意模型文本当作 Shell 命令执行。

### M3　隔离的 Codex 验收

在新的子进程中单独设置 CODEX_HOME 和空工作目录，不覆盖用户环境变量、真实 config.toml 或 auth.json。基于目标机 app-server 实际版本生成协议定义，核对 provider、auth.command、model_catalog_url 支持情况。仅在认证已实现后使用下面的隔离配置片段。端口是示例，片段缺少认证且不可直接部署。

~~~toml
model_provider = "openai"

[model_providers.workbuddy]
name = "WorkBuddy Code"
base_url = "http://127.0.0.1:15741/v1"
model_catalog_url = "http://127.0.0.1:15741/v1/codex/models"
wire_api = "responses"
supports_websockets = false
request_max_retries = 0
stream_max_retries = 0
~~~

按 initialize → initialized → modelProvider/list → modelProvider/default/set → model/list → thread/start → turn/start 验证。记录实际 provider、模型 ID、增量事件、工具事件和 turn/completed 状态。测试结束切回隔离环境中的 OpenAI，关闭测试进程。验证真实 Codex 配置哈希未变。旧 TT-Switch 桥接测试结果不能作为本项目通过依据。

## 6. 交付清单

每台电脑分别报告系统、VS Code、腾讯插件、Codex 版本，命令是否存在，目录来源和时间，选用模型及成功请求数，积分前后和账单证据，文本、重放历史、工具模拟、原生工具、缓冲 SSE、原生流式的独立结果。明确记录未通过和未测试项、修改过的文件、回滚方式。只分享脱敏结果。

参考：[VS Code 命令 API](https://code.visualstudio.com/api/extension-guides/command) · [VS Code 模型提供方 API](https://code.visualstudio.com/api/extension-guides/ai/language-model-chat-provider) · [腾讯积分规则](https://www.workbuddy.cn/docs/workbuddy/Credits) · [Codex 配置参考](https://developers.openai.com/codex/config-reference/)
