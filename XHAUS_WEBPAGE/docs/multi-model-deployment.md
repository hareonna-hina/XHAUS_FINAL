# 网页端多模型配置与部署

## 架构

网页端不会直接访问任何模型供应商，也不会接收 API Key。选择器表示“本次任务的主模型”，不是仅控制最终聊天回复。

```text
Browser task model selector
  -> POST /api/chat { model, message, ... }
  -> Model Registry / Router
  -> immutable TaskModelContext
       |-> App Fusion planner / relation / navigation resolver
       |    -> isolated internal OpenClaw sessions
       |-> selected OpenClaw Agent
            -> tool decisions and tool calls
            -> final streaming reply
  -> configured provider/model for every LLM stage in this task
```

每个 `/api/chat` 请求只解析一次模型，并形成不可变的请求级 `TaskModelContext`。主聊天使用 `task-id/primary` 隔离会话；Fusion 的 Planner、关系推断和导航语义解析使用同一 task 下按 purpose 隔离的内部会话，避免内部提示污染聊天历史，也避免并发任务的 `sessions.patch` 互相覆盖。所有这些会话使用同一个模型，但不会修改 Agent 的全局默认模型。聊天历史由 Prompt Envelope 显式提供，因此 task 隔离不会丢失当前对话上下文。OpenClaw TUI 未指定 Agent 或模型时仍使用 `main` 的默认配置。

工具调用是否发生由所选主模型在 OpenClaw Agent 运行中决策，因此工具决策天然继承任务主模型。确定性的内置 Skill 匹配、Adapter HTTP 请求和 Fusion 规则代码不属于 LLM 调用，不额外选择模型。

`FUSION_AI_MODEL` 只保留为脱离 Web Chat、直接调用 Fusion Orchestrator 时的兼容 fallback。只要请求来自 `/api/chat`，任务主模型优先，Fusion 不再读取该变量覆盖用户选择。

浏览器端的“流式输出”继续沿用现有实现：OpenClaw Gateway 将增量交给 XHAUS bridge，Node 后端写入 task delta，浏览器每 250ms 轮询 task。浏览器与 Node 之间不是长连接 SSE，因此普通 Nginx/PM2 部署支持该机制。

## 模型注册

公开模型 ID 固定为：

| 网页 ID | Provider | API Key | Base URL | 实际 API model 参数 |
| --- | --- | --- | --- | --- |
| `deepseek-v4-pro` | DeepSeek | `DEEPSEEK_API_KEY` | `DEEPSEEK_BASE_URL` | `DEEPSEEK_V4_PRO_MODEL_ID` |
| `deepseek-v4-flash` | DeepSeek | `DEEPSEEK_API_KEY` | `DEEPSEEK_BASE_URL` | `DEEPSEEK_V4_FLASH_MODEL_ID` |
| `glm-5.2` | GLM | `GLM_API_KEY` | `GLM_BASE_URL` | `GLM_5_2_MODEL_ID` |
| `qwen3.7-max` | Qwen | `QWEN_API_KEY` | `QWEN_BASE_URL` | `QWEN3_7_MAX_MODEL_ID` |
| `hy3` | HY3 | `HY3_API_KEY` | `HY3_BASE_URL` | `HY3_MODEL_ID` |
| `gpt-5.6-sol` | PingCodes | `PINGCODES_API_KEY` | `PINGCODES_BASE_URL` | `PINGCODES_MODEL` |
| `gemini-2.5-flash` | CLIProxyAPI | `CLIPROXY_API_KEY` | `CLIPROXY_BASE_URL` | `CLIPROXY_MODEL` |
| `longcat-2.0` | LongCat | `LONGCAT_API_KEY` | `LONGCAT_BASE_URL` | `LONGCAT_MODEL` |

GPT-5.6 Sol 与 Gemini 2.5 Flash 的 Provider 配置同时供 GUI 模型复用，避免同一模型维护两套 Key/Base URL。LongCat 仅用于对话，输入能力为 `['text']`，固定 context window 为 1,000,000，最大输出为 131,072 tokens，不加入 GUI 模型列表。

2026-07-11 已通过对应账号的 `/models` 接口和真实最小对话确认以下配置：

| 网页 ID | Base URL | 实际 API model 参数 |
| --- | --- | --- |
| `deepseek-v4-pro` | `https://api.deepseek.com/v1` | `deepseek-v4-pro` |
| `deepseek-v4-flash` | `https://api.deepseek.com/v1` | `deepseek-v4-flash` |
| `glm-5.2` | `https://open.bigmodel.cn/api/paas/v4` | `glm-5.2` |
| `qwen3.7-max` | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen3.7-max` |
| `hy3` | `https://tokenhub.tencentmaas.com/v1` | `hy3` |

新增 Provider 的默认值为：PingCodes `https://api.pingcodes.cc/v1` + `gpt-5.6-sol`，CLIProxyAPI `http://127.0.0.1:18317/v1` + `gemini-2.5-flash`，LongCat `https://api.longcat.chat/openai/v1` + `LongCat-2.0`。模型选择 ID 与实际上游 model ID 保持一致；CLIProxyAPI 不必在单元测试时启动，只有真实调用 Gemini 时才需要监听该地址并具备相应上游认证。

CLIProxyAPI 的 Key 实际可保存在 `$HOME/.config/cliproxyapi/api-key`，但 dotenv 不执行 Shell 命令。应由进程管理器、启动脚本或当前 Shell 将文件内容安全注入 `CLIPROXY_API_KEY`；不要在普通 `.env` 中写 `CLIPROXY_API_KEY=$(cat ...)`，否则会被当作字面字符串。

产品名称不一定等于 API `model` 参数。项目不会猜测实际 ID；必须填写供应商控制台或文档给出的准确值。当前适配器通过 OpenClaw 的 `openai-completions` provider 协议调用，Base URL 必须提供 OpenAI-compatible `/chat/completions` 接口。如果某个供应商只提供专有协议，需要为该供应商增加独立 OpenClaw provider/plugin，不能只修改模型名称。

推理模型要求 `max_completion_tokens` 大于内部 thinking budget；项目默认 `MODEL_MAX_OUTPUT_TOKENS=16384`，不要配置为 8192 或更小。

缺少 Key、Base URL 或 API model ID 只会让对应模型显示为“未配置”，不会阻止服务启动，也不会影响其他模型。`DEFAULT_CHAT_MODEL` 默认是 `deepseek-v4-flash`；若其不可用，网页自动选择第一个可用模型。没有任何新模型可用时，网页保留原有 Agent 默认模型链路。

## 本地开发

1. 创建本地环境文件：

```bash
cd XHUAS_WEBPAGE/backend
cp .env.example .env
```

2. 在 `.env` 中填写 Key、Base URL 和准确的 API model ID。不要把 `.env` 提交到 Git。

3. 检查配置，不会打印 Key：

```bash
npm run models:check
```

4. 将已配置模型同步到 OpenClaw catalog，并重启 Gateway：

```bash
npm run models:sync
openclaw gateway restart
```

同步脚本只管理 `xhaus-*` provider，不修改 `main` 的默认 Agent/模型；写入前会生成 `openclaw.json.multi-model.bak`，目标配置权限设置为 `0600`。

5. 启动 Web 后端：

```bash
npm install
npm test
npm run lint
npm start
```

访问 `http://127.0.0.1:3000`。

## 生产部署

当前项目不是 Serverless 应用。它依赖 PM2 长驻进程、本地持久化目录、Python 子进程、OpenClaw WebSocket Gateway 和后台调度器，不应直接部署到短生命周期 Function 平台。

同机 PM2 部署：

```bash
cd /path/to/XHUAS_WEBPAGE/backend
npm ci --omit=dev
# 通过部署平台 Secret/受限 .env 注入变量
npm run models:check
npm run models:sync
openclaw gateway restart
pm2 restart meituan_web --update-env
```

生产环境建议：

- 浏览器只访问 HTTPS Web 域名；Nginx/Caddy 反向代理到 Node `127.0.0.1:3000`。
- OpenClaw Gateway 只监听本机或内网，不暴露公网。
- `.env` 权限限制为运行用户可读；部署日志和 CI artifact 不包含 `.env`。
- 前后端当前同源部署，不需要额外代理模型 API，也没有模型 API 的浏览器 CORS 问题。
- 第三方超时由现有 `openclawClient` 统一控制；若反向代理设置请求超时，普通 API 建议至少 30 秒。聊天结果通过轮询返回，不需要为浏览器保持 300 秒 HTTP 连接。
- 更新模型配置后必须先运行 `models:sync`，再重启 Gateway 和 PM2。

## 生产验收

逐个模型执行：

1. `GET /api/models` 确认目标模型 `available: true`，响应不得包含 Key、Base URL 或实际 API model ID。
2. 网页选择任务主模型，发送“只回复 MODEL_OK”。
3. `/api/chat` 创建结果中的 `model` 应为网页公开 ID。
4. 查询对应 task trace，确认 `model_id` 与选择一致；触发 Fusion 时，`fusion.plan.start` 的 `task_model_id` 和 `provider_model` 也应一致。
5. 查看 Gateway 日志确认 provider/model 命中，但不要打印 Authorization Header。
6. 用两个浏览器身份同时选择不同模型，确认各自 session 不互相覆盖。
7. 临时移除一个非默认 Key，重启 Web 后端，确认仅该模型不可选。

## 已验证范围与剩余风险

- 原有五个模型已通过 OpenClaw Gateway 会话覆盖和真实最小对话验证；本次新增模型由离线配置/路由测试覆盖，填入真实 Key 并同步 catalog 后仍需逐个做生产最小对话验收。
- Qwen 推理模型要求 `max_completion_tokens` 大于 thinking budget；项目默认 16384，已验证可用。
- API Key 仅写入本机被 Git 忽略且权限为 `0600` 的 `backend/.env`，同步后的 OpenClaw runtime 配置同样不属于源码仓库。
- 供应商可能调整模型名称、额度和协议；部署前仍应运行 `npm run models:check` 和逐模型生产验收。
- 自动化测试使用配置替身，不把真实 Key 或真实供应商调用当作单元测试依赖；真实调用结果属于本次运行时验收。
