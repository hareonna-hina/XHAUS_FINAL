# XHUAS_WEBPAGE

OpenClaw / XHAUS 的网页前端与本地后端控制台。它提供一个统一的网页入口，用来激活 XHAUS、连接 OpenClaw Gateway、与当前 Agent 对话、安装本地 Skill、保存自我认知文档，并通过 Satellite 自动整理近两周对话历史。

本目录只包含 Web 产品。共享运行时以父工作区顶层的 `XHAUS/`、`Satellite/`、`Sand_box/` 为唯一权威源；Web 内不再维护 bundled 副本。

源码包不应包含任何个人运行数据：

- 不包含 `backend/node_modules`
- 不包含 `backend/.env`
- 不包含顶层 `XHAUS/runtime`
- 不包含 `server_runtime`
- 不包含聊天历史、自我认知文档、Satellite 报告
- 不包含用户本机的 `~/.openclaw` 或 `~/.xhaus` 数据

## 目录结构

```text
工作区/
├── XHUAS_WEBPAGE/
│   ├── backend/                 # Node.js 后端 + 网页静态文件
│   │   ├── public/              # 网页 UI、样式、logo、Markdown 渲染
│   │   ├── src/                 # API 与共享组件连接逻辑
│   │   ├── .env.example
│   │   └── package.json
│   ├── examples/
│   │   └── test-skill-plain/    # 最小本地 Skill 示例
│   └── server_runtime/          # 每用户运行数据，不提交
├── XHAUS/                       # 唯一权威 XHAUS
├── Satellite/                   # 唯一权威 Satellite
└── Sand_box/                    # 唯一权威沙盒和生活 Skill
```

## 前置要求

1. Node.js 18 或更高版本
2. Python 3.10 或更高版本
3. OpenClaw 已安装，并且本地 Gateway 可以运行
4. 如果要使用 Satellite 自动总结，需要配置 DeepSeek / OpenAI / OpenClaw 兼容 LLM Key

Redis 不是必须的。未安装 Redis 时，后端会自动使用内存会话，开发测试可以直接跑。

## App Fusion / 洞悉工作台

网页端现在包含独立的 App Fusion Canvas。聊天继续显示自然语言，规划、路线、比价、预约、排队和日程等结构化状态会显示在右侧淡黄色“洞悉”工作台，并按用户写入：

```text
XHUAS_WEBPAGE/server_runtime/users/u_<uuid>/.fusion
```

工作台数据包含 `artifact.json`、`events.ndjson`、`component-cache.json`、`summary.md` 和 `actions.ndjson`。页面刷新或 Node 服务重启后，前端会通过 `/api/fusion/active` 按当前身份和对话恢复活动计划。

详细文档：

- [事件契约](./docs/app_fusion_event_contract.md)
- [工作区存储](./docs/app_fusion_workspace_storage.md)
- [测试用例](./docs/app_fusion_test_cases.md)
- [实施记录](./docs/app_fusion_execution_plan.md)

可选环境变量：

```env
FUSION_DEV_USERS_ROOT=
FUSION_AI_PLANNER_ENABLED=0
FUSION_AI_PLANNER_TIMEOUT_MS=2500
FUSION_AI_MODEL=
AMAP_API_KEY=
FUSION_AMAP_API_KEY=
```

网页模型选择器是“任务主模型”：同一次任务的 OpenClaw 聊天、工具决策、Fusion Planner、关系推断与导航语义解析使用同一模型。Fusion 内部调用使用隔离 session，避免规划提示进入用户对话。`FUSION_AI_MODEL` 只用于没有任务上下文的独立 Fusion 调用兼容。

未配置地图或外部服务时，Adapter 会返回同结构 Mock 数据，并在节点中标记 `demo data`。

## 安装依赖

以下命令从包含 `XHUAS_WEBPAGE/`、`XHAUS/`、`Satellite/` 的工作区根目录执行。

Windows PowerShell：

```powershell
cd XHUAS_WEBPAGE\backend
npm install

cd ..\..\XHAUS
python -m pip install -r requirements.txt

cd ..\Satellite
python -m pip install pydantic openai pyyaml
```

macOS / Linux 终端：

```bash
cd XHUAS_WEBPAGE/backend
npm install

cd ../../XHAUS
python3 -m pip install -r requirements.txt

cd ../Satellite
python3 -m pip install pydantic openai pyyaml
```

## 配置环境变量

后端启动前需要有一个 `backend\.env` 文件。这个文件只保存在使用者本机，用来放端口、密钥、Python 路径等配置；不要把 `.env` 上传到 GitHub。

Windows PowerShell：如果你当前在 `XHUAS_WEBPAGE` 根目录，按下面步骤操作：

```powershell
cd backend
copy .env.example .env
notepad .env
```

如果你当前还在别的目录，也可以直接这样进入：

```powershell
cd C:\你的路径\XHUAS_WEBPAGE\backend
copy .env.example .env
notepad .env
```

macOS / Linux 终端：如果你当前在 `XHUAS_WEBPAGE` 根目录，按下面步骤操作：

```bash
cd backend
cp .env.example .env
nano .env
```

如果你想用系统自带的文本编辑器，也可以：

```bash
open -e .env
```

执行 `notepad .env` 后会打开记事本。至少把这一行改掉：

```env
JWT_SECRET=<random-local-secret>
```

建议改成一串只有你本机知道的随机字符，例如：

```env
JWT_SECRET=<a-different-long-random-local-secret>
```

`JWT_SECRET` 只是本地网页后端签发会话用的密钥，不需要去任何网站申请。随便写一段足够长、别人猜不到的字符串即可。

`.env` 中常用配置如下：

```env
PORT=3000
OPENCLAW_CHAT_COMPLETIONS_URL=http://127.0.0.1:<gateway-port>/v1/chat/completions
OPENCLAW_GATEWAY_URL=
OPENCLAW_GATEWAY_TOKEN=
XHUAS_PROJECT_ROOT=
XHUAS_WORKSPACE_ROOT=
XHUAS_SERVER_RUNTIME_ROOT=
FUSION_DEV_USERS_ROOT=
FUSION_AI_PLANNER_ENABLED=0
FUSION_AI_PLANNER_TIMEOUT_MS=2500
FUSION_AI_MODEL=
AMAP_API_KEY=
FUSION_AMAP_API_KEY=
XHAUS_ROOT=
SATELLITE_ROOT=
SANDBOX_ROOT=
XHAUS_PYTHON=
XHAUS_DEFAULT_WEBSOCKET=ws://127.0.0.1:<gateway-port>
```

通常第一次测试时只需要改 `JWT_SECRET`。`PORT=3000` 可以保持不变，网页地址就是 `http://127.0.0.1:3000`。

`XHUAS_PROJECT_ROOT` 是 Web 产品目录，通常留空。共享组件由独立的工作区发现逻辑解析：后端从 `XHUAS_WEBPAGE` 的父目录开始向上查找同时包含 `XHAUS/main.py`、`Satellite/SKILL.md` 和 `Sand_box/skills/` 的目录。

```text
工作区/
├── XHUAS_WEBPAGE/
│   └── backend/
├── XHAUS/
├── Satellite/
└── Sand_box/
```

非标准布局可以整体指定工作区：

```env
XHUAS_WORKSPACE_ROOT=C:\path\to\workspace
```

也可以分别覆盖组件：

```env
XHAUS_ROOT=/path/to/XHAUS
SATELLITE_ROOT=/path/to/Satellite
SANDBOX_ROOT=/path/to/Sand_box
```

只覆盖部分组件时，其余组件仍从 `XHUAS_WORKSPACE_ROOT` 或自动发现的工作区取得。三个组件都显式覆盖时，可以不设置 `XHUAS_WORKSPACE_ROOT`。

## 服务端 Gateway / WebSocket

### 网页端多模型

网页端支持 `deepseek-v4-pro`、`deepseek-v4-flash`、`glm-5.2`、`qwen3.7-max`、`hy3`、`gpt-5.6-sol`、`gemini-2.5-flash` 和仅文本的 `longcat-2.0`。模型选择在每次请求中形成 TaskModelContext，并通过任务内隔离 session 写入 OpenClaw Gateway，不修改 TUI 的 `main` 默认模型。API Key、Base URL、实际 API model ID、OpenClaw catalog 同步和生产验收步骤见 [多模型配置与部署](./docs/multi-model-deployment.md)。

网页端另有独立的 MobileGym GUI 执行模型选择器。它与任务主模型互不影响；用户可以在输入框右侧选择 GUI 模型，然后点击“执行 GUI”。内置 AutoGLM、Qwen3.7 Plus、GPT-5.6 Sol、Gemini 2.5 Flash 和 Doubao Seed 2.1 Pro，并支持用配置追加模型。GPT 与 Gemini 分别复用主模型侧的 `PINGCODES_*`、`CLIPROXY_*` Provider，GUI 输入能力均为文本与图片；LongCat 不进入 GUI 列表。配置和 API 说明见 [MobileGym GUI 模型与任务接口](./docs/mobilegym-gui-models.md)。

Gateway 端口是部署配置，不是项目固定值。服务器部署时，如果 Gateway 与 Web 后端同机，不要把 Gateway 端口暴露给公网；让后端使用本机或内网地址，并在三处使用同一个端口：

```env
PORT=3000
OPENCLAW_CHAT_COMPLETIONS_URL=http://127.0.0.1:<gateway-port>/v1/chat/completions
OPENCLAW_GATEWAY_URL=http://127.0.0.1:<gateway-port>
XHAUS_DEFAULT_WEBSOCKET=ws://127.0.0.1:<gateway-port>
```

然后用户访问网页：

```text
http://<web-host>:3000
```

这样用户进入网页后不需要自己输入 WebSocket，XHAUS 会自动使用服务器内网 Gateway。用户身份、恢复码、隔离后的 history / self_cognition / skills / satellite 默认保存在：

```text
XHUAS_WEBPAGE/server_runtime/users/<user_id>/
```

如果你想把运行数据放到独立磁盘，可以设置：

```env
XHUAS_SERVER_RUNTIME_ROOT=/data/xhuas-runtime
```

`server_runtime/` 已加入 `.gitignore`，不要上传到 GitHub。

`.fusion` 是每个用户目录下的运行数据，只随 `server_runtime/` 保留或备份，不需要随源码同步。

如果 `python` 命令不是你想用的 Python，可以设置：

```env
XHAUS_PYTHON=C:\Path\To\python.exe
```

例如你的 Python 在 Anaconda 里，可以写成类似：

```env
XHAUS_PYTHON=D:\Anaconda22\python.exe
```

macOS 上可以先查看 Python 路径：

```bash
which python3
```

然后写成类似：

```env
XHAUS_PYTHON=/opt/homebrew/bin/python3
```

Satellite 自动总结可选配置：

```env
DEEPSEEK_API_KEY=<set-in-local-env>
# This explicitly permits redacted recent-history export to the external LLM.
SATELLITE_ALLOW_NETWORK_EXPORT=true
```

或者使用 OpenAI：

```env
SATELLITE_LLM_PROVIDER=openai
SATELLITE_LLM_API_KEY=<set-in-local-env>
SATELLITE_LLM_MODEL=gpt-4o-mini
```

或者使用 OpenClaw Gateway 的兼容接口：

```env
SATELLITE_LLM_PROVIDER=openclaw
OPENCLAW_GATEWAY_TOKEN=<set-in-local-env>
```

改完后在记事本里按 `Ctrl+S` 保存，然后关闭记事本。回到 PowerShell，确认还在 `backend` 目录，再执行：

```powershell
npm start
```

## 启动

Windows PowerShell：在 `backend` 目录启动：

```powershell
npm start
```

macOS / Linux 终端同样在 `backend` 目录启动：

```bash
npm start
```

看到类似输出即表示后端已启动：

```text
server_listening_on_3000
```

然后打开：

```text
http://127.0.0.1:3000
```

## 首次使用流程

1. 打开网页，进入开始界面。
2. 点击“开始使用”。
3. 右侧 Runtime 会自动执行 `XHAUS/main.py`。
4. XHAUS 初始化会提示输入 OpenClaw WebSocket 地址；使用与你的 Gateway 配置一致的端口，例如：

   ```text
   ws://127.0.0.1:<gateway-port>
   ```

5. 输入后点击发送。
6. 选择人设，例如默认管家、优雅女仆、Emma 等。
7. 页面顶部显示 OpenClaw 在线后，即可在左侧对话框聊天。

WebSocket 地址会记忆在浏览器本地缓存里。第二次启动时，WebSocket 输入阶段会显示历史地址按钮。

如果选择“自定义角色”，XHAUS 会依次打开 `IDENTITY.md`、`SOUL.md`、`AGENTS.md`、`USER.md` 等文件让你编辑：

- Windows 会打开记事本。每编辑完一个文件，都要按 `Ctrl+S` 保存，再关闭记事本窗口，XHAUS 才会继续下一步。
- macOS 会打开 TextEdit。每编辑完一个文件，都要按 `Command+S` 保存，再关闭 TextEdit 文档窗口，XHAUS 才会继续下一步。
- Linux 会使用系统可用的编辑器；保存后关闭编辑器窗口或退出终端编辑器即可继续。

如果忘记保存就关闭，XHAUS 会继续执行，但你刚才写的人设内容不会生效。

## 功能说明

### 1. 对话窗口

左侧是主对话区。网页会把用户消息发送到当前 XHAUS Agent，并把 OpenClaw 回复渲染回来。

Agent 回复支持基础 Markdown 渲染：

- 标题：`#` / `##` / `###`
- 加粗：`**text**`
- 斜体：`*text*`
- 列表：`- item`
- 表格
- 分隔线：`---`

用户消息保持纯文本渲染，避免用户输入被误当作 HTML。

### 2. Runtime / 连接 XHAUS

右侧 Runtime 区用于：

- 激活 XHAUS
- 停止 XHAUS
- 输入初始化过程中的 WebSocket、Agent 名称、人设编号等
- 查看 `main.py` 输出日志

日志窗口内部可滚动。点击“放大”会在页面中央打开大窗口查看完整日志。

### 3. 能力装载 / Skill 安装

在“能力装载”中输入一个本地 Skill 文件夹路径，点击“添加 Skill”。

这里安装的是已经存在的 Skill，不负责生成新 Skill。手工创建时至少准备 `SKILL.md`；需要由 AI 生成时使用 OpenClaw workspace 中的 `create-skill`，或让 Satellite 生成 Web proposal，审核后再显式应用。XHAUS 的安装入口是顶层 `XHAUS/install_skill.py`。

Skill 文件夹至少需要：

```text
my-skill/
  SKILL.md
```

示例 Skill：

```text
examples/test-skill-plain
```

可以直接测试：

```text
XHUAS_WEBPAGE\examples\test-skill-plain
```

安装逻辑：

1. 复制本地 Skill 到 `~/.xhaus/skills/<skill-name>`
2. 通过符号链接同步到每个 OpenClaw Agent workspace；权限或平台不支持时回退为复制
3. 重启 OpenClaw Gateway

OpenClaw 已不支持 `skills.load.allowSymlinkTargets` 配置；XHAUS 会清理这个旧字段，不应手工添加。Windows 普通权限不能创建符号链接时会自动复制 Skill 到 workspace。

如果同名 Skill 已存在，勾选“覆盖”后再安装。

### 4. 自我认知文档

“自我认知文档”用于保存用户偏好、长期目标、节奏习惯等。

文档会保存到：

```text
XHUAS_WEBPAGE/server_runtime/users/<user_id>/self_cognition/
```

同标题内容会追加到同一个 Markdown 文件中。

聊天时，后端会读取这些文档，并注入到 Agent 的系统上下文里，让回复参考用户偏好。

### 5. Satellite 自动进化

Web 后端调用顶层唯一入口 `Satellite/scripts/run_satellite.py run`。Satellite 会保存近两周对话历史，并尝试总结出新的偏好、认知建议或可复用 Skill。

历史保存位置：

```text
XHUAS_WEBPAGE/server_runtime/users/<user_id>/history/satellite_memory/
```

默认只保留近 14 天。

Satellite 状态、staging 和 proposal 位于：

```text
XHUAS_WEBPAGE/server_runtime/users/<user_id>/satellite/
```

报告写入：

```text
XHUAS_WEBPAGE/server_runtime/users/<user_id>/self_cognition/Satellite-自动进化报告.md
```

网页中可以点击“立即运行”手动触发。自动运行默认每 6 小时尝试一次，并且需要足够的近期对话样本。Web 默认只生成待审核 proposal，不会直接修改当前 Skill 或认知文档；确认后通过 Satellite apply 操作显式应用。这个语义与小程序当前直接 apply 不同。

Satellite 需要 LLM Key。如果没有 Key，它会保存历史，但不会生成总结报告。

## 测试方法

### 1. 静态检查

在 `XHUAS_WEBPAGE/backend` 执行：

```bash
npm test
npm run lint
```

XHAUS 在工作区根目录单独检查：

```bash
python3 -m compileall -q XHAUS
```

### 2. 启动检查

```powershell
cd backend
npm start
```

打开：

```text
http://127.0.0.1:3000
```

检查：

- 开始界面能显示 logo
- 点击“开始使用”进入主界面
- Runtime 区能显示 XHAUS 初始化日志
- “放大”按钮能打开居中弹窗
- 对话区 Agent 回复能渲染标题、加粗、列表、表格、分隔线

### 3. Skill 安装测试

在网页“能力装载”输入：

```text
<工作区路径>\XHUAS_WEBPAGE\examples\test-skill-plain
```

点击“添加 Skill”。

成功后应看到：

```text
OK 已安装到共享目录
```

并且可以在本机看到：

```text
%USERPROFILE%\.xhaus\skills\test-skill-plain
```

### 4. 自我认知测试

在“自我认知文档”输入：

```text
标题：我的偏好与节奏
内容：我喜欢详细的日程安排。
```

点击“添加文档”。

确认生成：

```text
XHUAS_WEBPAGE/server_runtime/users/<user_id>/self_cognition/我的偏好与节奏.md
```

然后问 Agent：

```text
你知道我喜欢什么样的日程安排吗？
```

Agent 应该能参考该文档回答。

### 5. Satellite 测试

先确保 `.env` 中配置了可用 Key，例如：

```env
DEEPSEEK_API_KEY=<set-in-local-env>
```

进行几轮聊天后，点击“Satellite 自动进化”的“立即运行”。成功时先检查 proposal 和报告，不要把生成文件视为已经生效：

```text
XHUAS_WEBPAGE/server_runtime/users/<user_id>/satellite/proposal.json
XHUAS_WEBPAGE/server_runtime/users/<user_id>/self_cognition/Satellite-自动进化报告.md
```

## 常见问题

### 启动时报 Missing required env: JWT_SECRET

复制 `.env.example` 为 `.env`，并填写：

```env
JWT_SECRET=<random-local-secret>
```

### XHAUS 找不到 main.py

请确认目录结构仍然是：

```text
工作区/
├── XHUAS_WEBPAGE/backend/
├── XHAUS/main.py
├── Satellite/SKILL.md
└── Sand_box/skills/
```

如果是非标准布局，可以设置：

```env
XHUAS_WORKSPACE_ROOT=<工作区绝对路径>
```

或分别设置 `XHAUS_ROOT`、`SATELLITE_ROOT`、`SANDBOX_ROOT`。

### Windows 提示没有符号链接权限

这是正常的。项目会自动 fallback 为复制 Skill 到 workspace，不需要管理员权限。

### Satellite 没有生成报告

通常是没有配置 LLM Key，或者历史样本太少。查看：

```text
XHUAS_WEBPAGE/server_runtime/users/<user_id>/satellite/state.json
```

其中 `last_stdout` / `last_stderr` 会说明失败原因。

### OpenClaw 连不上

确认 OpenClaw Gateway 已启动，并在 XHAUS 初始化时输入与服务端配置一致的 WebSocket，例如：

```text
ws://127.0.0.1:<gateway-port>
```

不同机器的 Gateway 地址可能不同，第一次需要手动输入。
