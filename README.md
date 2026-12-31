# WB-Switch-Codex

在空白 VS Code 开发宿主里，用独立的 Codex app-server 连接本机 WorkBuddy Code 插件。对话面板从 Codex 的 `model/list` 读取模型。日常使用的 Codex 桌面端、登录、MCP 和插件配置保持原状。

当前支持纯文本、多轮历史和缓冲 SSE。网关只接受本次手动确认的模型。快照中有成功请求记录的 ID 是 `deepseek-v4.1-flash` 和 `kimi-k3.2-flash`。模型可见性、额度和倍率以当前账号为准，清单不会自动同步。

## Windows 单文件启动器

双击 `dist\WB-Switch-Codex.exe`，等待 VS Code 空白开发宿主自动弹出手动模型清单。勾选已核实的模型后按 Enter。取消后可以通过命令面板重新运行 **WB-Switch-Codex: 启动隔离对话**。只有确认发送后才会发起推理。

EXE 内嵌本项目的扩展和模型快照，可单独复制。运行机器需有 .NET Framework 4.8、VS Code、已登录的 WorkBuddy Code 插件、PATH 中的 Node.js 和兼容的 Codex。启动器会查找 VS Code 的常用安装目录。扩展优先使用 PATH 里的 `codex.exe`，找不到时会查询当前用户安装的 OpenAI.Codex 桌面包。

每次启动解包到独立的 `%TEMP%\wb-switch-host-*`。关闭对话页会停止网关，关闭整个扩展开发宿主才会退出启动器并清理该目录。无需永久安装辅助扩展。EXE 未做代码签名。

### 重新打包

在 Windows 工程根目录运行以下任意一条命令。脚本使用 .NET Framework 自带的 C# 编译器，打包不需要安装 npm 依赖。

```powershell
npm run build:exe
.\scripts\build-exe.ps1
```

输出到 `dist\WB-Switch-Codex.exe`。重新打包前请关闭正在使用该文件的开发宿主。要连同打包产物一起验收，运行以下命令。

```powershell
.\scripts\build-exe.ps1 -Check
```

自检会短暂打开独立配置的 VS Code 测试窗口，检查扩展命令、Codex 模型清单和一次模拟对话，不向腾讯请求推理。成功后终端显示 `PASS`。源代码入口见 [launcher](launcher)，脚本见 [scripts/build-exe.ps1](scripts/build-exe.ps1)。

## 从源码启动

Windows 环境需在 PATH 中可用 `code`、`node`，并安装 Codex 桌面版或在 PATH 中提供 `codex.exe`。在本机 VS Code 启用、登录腾讯插件 `Tencent-Cloud.coding-copilot`。建议使用 Node.js 20 或更新版本。项目无第三方 npm 依赖。

在工程根目录运行以下 PowerShell 命令。

```powershell
npm test
npm run smoke
npm run dev
```

前两条分别执行离线回归和真实 Codex 协议测试，均使用模拟模型回复。最后一条打开扩展开发宿主，也可直接运行以下命令。

```powershell
$extension = (Resolve-Path -LiteralPath .).Path
code --new-window --extensionDevelopmentPath="$extension"
```

1. 在标题带“扩展开发宿主”的空白本地窗口操作。不要打开项目或文件。按 Ctrl+Shift+P，运行 **WB-Switch-Codex: Inspect**，在输出面板确认 `command=true`。检查本身不请求推理。
2. 在 WorkBuddy 新对话中核对当前模型和倍率，再运行 **WB-Switch-Codex: 启动隔离对话**。勾选当前账号已核实可用的 ID，按 Enter。端口冲突或模型列表不一致时会停止。
3. 在面板右上角选择模型，输入文本，按 Ctrl+Enter 或点击“确认并发送”。确认后每轮最多调用一次，发送的信息包括系统指令和完整对话历史。可能扣积分，请勿发送敏感信息。切换模型或点击“新对话”会重置上下文。
4. 关闭对话页或运行 **WB-Switch-Codex: 停止**。网关停止，隔离配置切回 OpenAI，子进程退出，临时目录与会话密钥清理。退出开发宿主即可撤销加载，无需卸载服务。异常退出可能残留系统临时目录下的 `wb-switch-codex-*`，仅在确认属本次会话且进程退出后清理。

## 真实验证与限制

- **WB-Switch-Codex: Run synthetic test** 沿用原探针，按场景直接请求插件，绕过网关。History、JSON add 最多两次，Single 最多一次。确认前检查模型、积分明细和账号。
- **WB-Switch-Codex: 验证 JSON 加法适配** 使用独立会话，确认后最多两次推理。只接受固定的 `add(17,26)` 和匹配的单次回执。Codex 发起动态工具请求，客户端做加法并返回随机回执。模型可以直接回答或拒绝，这两种情况不会执行工具，也不会通过加法验收。
- 腾讯后台命令属于内部接口。当前只使用完整文本，原生工具和原生增量仍待验证。普通对话禁用所有工具，不能读写项目、执行 Shell 或调用 MCP。使用真实账号前请核对服务条款、用量和授权。
- 超时或断开时会尝试取消，无法保证上游停下或免扣费。没有自动重试和跨模型回退。失败后先看账单，再决定是否手动重试。

## 本地接口与隔离

| 接口 | 行为 |
| --- | --- |
| `GET /v1/models` | OpenAI 风格的手动清单 |
| `GET /v1/codex/models` | Codex 原生目录，文本输入，未知上下文长度留空 |
| `POST /v1/responses` | 文本或显式交替历史，首部 instructions、system、developer 作为 systemPrompt，支持 JSON 和缓冲 SSE |

所有接口仅监听 `127.0.0.1:15741`，校验 Host 和 Bearer 密钥，拒绝网页来源。扩展每次生成 32 字节随机密钥，使用 VS Code SecretStorage 保存，仅通过隔离子进程环境交给 `auth.command`。密钥不会写入 TOML、命令行参数或项目日志。即使认证成功，推理仍需要面板当次授权。

请求体上限 256 KiB，同一时间只允许一次上游调用，单次等待 90 秒，输出上限 4096 tokens。禁用存储与自动续接。Codex 空工具集、空推理设置和无推理项时的 encrypted_content 请求不会产生额外数据。客户端元数据和缓存提示只在本地处理，返回 `X-WB-Local-Only`。流式响应返回 `X-WB-Stream: buffered`，加法测试返回 `X-WB-Tool: synthetic-json-add`。

图片、缺失历史、`previous_response_id`、非空推理设置和普通会话的工具请求返回 400。认证失败 401，来源或授权不符 403，未知模型 404，过大 413，非 JSON 415，繁忙 429，上游失败 502，宿主不可用 503，超时 504。上游原始错误不会回传。VS Code、腾讯插件和 Codex 自身可能另有日志。

[交接方案](doc/README.md) · [模型快照](doc/models.snapshot.json) · [本机验收记录](doc/verification.md)
