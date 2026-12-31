# WB-Switch-Codex 本机验收记录

2026-12-31，Windows 11 专业版，VS Code 1.151.1 x64，Tencent-Cloud.coding-copilot 5.1.46889733，codex-cli 0.180.0-alpha.5.1，Node.js 18.16.1。

## 真实环境检查

空白开发宿主中激活腾讯插件，确认 `tencentcloud.codingcopilot.backgroundLLM.chat` 已注册。VS Code 标准语言模型列表按 vendor 匹配 buddy、tencent、genie、codingcopilot，结果为 0。未发现可直接获取当前账号可用对话模型的公开枚举入口。手动清单以 [快照](models.snapshot.json) 中非空的 verified_request_id 为候选，每次启动重新确认。

本机时间约 19:49，WorkBuddy 新对话下拉框展示 Auto 和 15 个具名模型，名称和倍率与快照相符。Deepseek-V4.1-Flash 显示 0.00x 限免，Kimi-K3.2-Flash 显示 0.10x。未按展示名推断其他 ID。没有确认账户身份、实际请求权限、服务端路由或结算金额。

本轮真实腾讯推理请求 0 次，成功 0 次。未进行可能扣分的测试，积分前后及逐笔账单均未核对。

## 可复现结果

| 检查 | 结果 |
| --- | --- |
| `npm test` | 探针 8 项与 Node 测试 16 项通过。覆盖目录、历史、输入拒绝、认证、并发、断连、超时、工具和授权边界 |
| `npm run smoke` | 真实 Codex + 模拟 WorkBuddy 通过。生成并检查本机实验协议与 bundled 模型字段，验证 strict config、auth.command、带认证的 model_catalog_url |
| 提供方和模型 | 两次隔离会话均从 openai 切到 workbuddy，model/list 返回两个 ID，thread/start 核对实际 provider、模型和隔离工具选项 |
| 纯文本与历史 | deepseek-v4.1-flash 模拟回复，连续两轮 completed，各 1 个文本 delta、0 个工具事件。第二轮上游收到 user、assistant、user |
| JSON 工具适配 | kimi-k3.2-flash 模拟回复，1 轮 completed，1 个动态工具、1 个文本 delta。核对唯一 call_id、匹配输出和随机回执 |
| VS Code 宿主复核 | 使用临时开发扩展加载项目，5 个命令注册，真实 SecretStorage、本地 HTTP 和 Codex 同时工作，模拟两轮通过。确认密钥与临时目录清理 |
| 原生流式、原生工具 | 未验证。SSE 由完整回复生成，加法由独立的 JSON 测试适配器完成 |
| 回滚 | 隔离环境切回 openai，关闭进程与测试窗口，15741 无监听。每次 smoke 测试前后真实 config.toml 的 SHA-256 一致，未改 auth.json，未安装常驻服务 |

真实配置另有一次变化。19:40 的初始哈希与 19:52:30 写入后的哈希不同，写入来源未确认。当时没有运行本项目的隔离测试。检查时真实默认提供方为 OpenAI，未发现 workbuddy 提供方、15741 或桥接密钥配置。19:53 再次运行完整测试，前后哈希一致。没有覆盖或回滚这一变化。

协议测试按 initialize、initialized、modelProvider/list、modelProvider/default/set、model/list、thread/start、turn/start 和 turn/completed 验证。真实账号结果仍需通过根目录说明中的手动确认步骤分别验收。

## 文件与回滚范围

根目录新增工程清单及使用说明，src 包含扩展入口、面板、桥接授权、目录、HTTP、Responses、加法适配及隔离客户端。scripts 和 test 包含验收与回归测试。doc 保留原方案与快照，探针、命令及文档统一使用新工程名。

正常停止无需改回任何真实 Codex 设置。测试过程中没有复制腾讯登录文件、导出令牌、安装全局包或发布扩展。
