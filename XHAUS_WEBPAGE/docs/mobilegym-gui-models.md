# MobileGym GUI 模型与任务接口

GUI 执行模型与任务主模型是两个独立选择。一次 GUI 任务只使用请求中的一个 `model_id`；当前阶段不做自动路由、并行投票或故障切换。

## 内置模型

| `model_id` | MobileGym agent | 默认上游 model |
| --- | --- | --- |
| `autoglm` | `autoglm` | `autoglm-phone` |
| `qwen3.7-plus` | `generic` | `qwen3.7-plus` |
| `gpt-5.6-sol` | `generic` | `gpt-5.6-sol` |
| `gemini-2.5-flash` | `generic` | `gemini-2.5-flash` |
| `doubao-seed-2.1-pro` | `generic` | `doubao-seed-2.1-pro`（Base URL 必须显式配置） |

所有 GUI 模型都声明 `input_modalities: ["text", "image"]`。MobileGym 会把每一步截图以 OpenAI-compatible `image_url` 内容块发送；仅文本模型（包括 LongCat-2.0）不会出现在 GUI 列表中。

完整环境变量见 `backend/.env.example`。GPT-5.6 Sol 复用 `PINGCODES_*`，Gemini 2.5 Flash 复用 `CLIPROXY_*`。AutoGLM/Qwen 保留各自的 `MOBILEGYM_*` 配置和 `GLM_API_KEY`/`QWEN_API_KEY` 回退。豆包依次读取 `MOBILEGYM_DOUBAO_*`、`DOUBAO_*`，Key 还兼容 `ARK_API_KEY`；项目不猜测火山引擎接口地址，必须填写 `MOBILEGYM_DOUBAO_BASE_URL` 或 `DOUBAO_BASE_URL`。

`MOBILEGYM_PYTHON` 必须指向安装了 `bench_env/requirements.txt` 依赖且版本不低于 Python 3.11 的解释器。模型密钥通过子进程环境变量传给 MobileGym，不进入进程命令行。

## API

列出模型：

```http
GET /api/gui/models
```

启动任务（需要现有 Web session 鉴权）：

```http
POST /api/gui/tasks
Content-Type: application/json

{
  "instruction": "打开微信并给妈妈发送消息",
  "model_id": "autoglm",
  "max_steps": 40
}
```

读取和取消任务：

```http
GET  /api/gui/tasks/:taskId
POST /api/gui/tasks/:taskId/cancel
```

任务只保存在当前后端进程内，服务重启后历史任务状态不恢复。执行轨迹仍由 MobileGym 自己写入其 runs 目录。Web 执行默认通过 `MOBILEGYM_LOOP_DETECT=3` 在连续相同动作时快速终止；`MAX_STEPS`、重复动作、ABORT 和响应格式错误都按失败显示，不再误报为完成。

## 实时执行监控

配置以下地址后，启动任务的响应会包含 `live_demo_url`：

```env
MOBILEGYM_LIVE_DEMO_URL=http://36.103.203.67:3002/web/index.html
MOBILEGYM_LIVE_API_BASE=http://36.103.203.67:3000
```

3000 页面会在 pending 消息中展示“打开实时执行画面”链接。该链接携带任务 ID 和随机 monitor token，3002 Live Demo 使用它订阅：

```http
GET /api/gui/tasks/:taskId/events?monitor_token=...
Accept: text/event-stream
```

事件流只包含任务状态、步骤、动作参数、截断后的推理文本和截图，不包含模型 API Key、XHAUS JWT 或子进程命令。monitor token 仅用于读取对应单个任务；不要记录、分享或长期缓存完整实时链接。

部署时应把 MobileGym 固定到 `--host 0.0.0.0 --port 3002 --strictPort`。若 Live Demo 使用 HTTPS，`MOBILEGYM_LIVE_API_BASE` 也必须是 HTTPS，否则浏览器会阻止 mixed content。

## 添加新模型

通过 `MOBILEGYM_GUI_MODELS_JSON` 添加 OpenAI-compatible GUI 模型，无需修改注册表或执行器。例如：

```env
CUSTOM_VLM_API_KEY=replace-me
MOBILEGYM_GUI_MODELS_JSON=[{"id":"custom-vlm","display_name":"Custom VLM","provider":"custom","agent":"generic","base_url":"https://example.com/v1","model":"custom-vlm-2026","api_key_env":"CUSTOM_VLM_API_KEY"}]
```

扩展项支持以下字段：

- 必需：`id`、`agent`、`api_key_env`，以及 `base_url`/`base_url_env`、`model`/`model_env` 各一项。
- 可选：`display_name`、`provider`、`enabled`、`enabled_env`、`recommended`、`input_modalities`。
- `input_modalities` 省略时按 GUI 既有契约视为 `["text", "image"]`；若显式配置，则必须同时包含 `text` 和 `image`。
- `agent` 必须是当前 MobileGym `bench_env.agent` 已注册的 adapter 名称。

`base_url` 只写 API 版本根路径，不要追加 `/chat/completions`。
