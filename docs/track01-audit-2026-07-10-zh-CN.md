# Track 01 基于证据的审计报告

日期：2026-07-10 UTC

审计范围：`/home/ubuntu/meituan`。除非运行时状态本身构成证据，否则不包含带日期的历史副本、备份和生成的运行时目录。

## 7.1 执行结论

1. 该仓库已经构成一个可运行的本地演示平台，具有较强的动态沙盒、真实的 OpenClaw Gateway 集成、持久化人格文档，以及超过三个可执行的本地生活 Skill。
2. 项目**目前不满足 Track 01 强制要求的全天候自主协作能力**。现场 OpenClaw 运行时中没有任何 cron 任务，也没有通知渠道。
3. Web 主聊天链路尚未达到现场演示标准：一次真实推荐任务完成后返回了零字符的助手文本；对标准排队监控请求的测试虽然成功创建排队票，但在 Fusion 遭遇 API 限流时，任务一直显示为运行中。
4. 项目最强的组件是 `Sand_box/dynamic-sandbox`：确定性控制、动态状态演化、参数校验、并发锁、幂等性、有界数据保留和快照恢复均已实现并通过测试。
5. 最有力的合规证据是 OpenClaw 确实参与了运行：Web Bridge 报告 Gateway 可写，项目 Skill 被 OpenClaw 发现，人格文档也确实被加入 OpenClaw 提示词。
6. 最大技术风险在于同步 Web 任务与全局文件系统心跳相互割裂。两者都没有真正拥有一条从用户请求到通知投递、可持久化且按用户隔离的工作流。
7. 最大竞赛合规风险在于，多 Skill 演示脚本手工逐个调用工具；助手本身没有自主完成“排队监控 -> 天气检查 -> 路线规划 -> 出发提醒”，也没有完成由天气变化触发的自动重规划。
8. 持久记忆确实存在，但偏好只是缺少冲突和过期语义的自由格式 Markdown；餐厅后端在生成候选项之前，也没有应用已经保存的预算和饮食限制。
9. 项目能够稳定展示沙盒行为，但还不能稳定展示 Track 01 所要求的完整私人助手闭环。

对竞赛核心问题的回答是：**目前还不能。** 项目真实使用了 OpenClaw，具备身份、记忆、Skill 和较强的动态沙盒，但个性化约束执行、持久化自主工作流和主动用户通知仍不完整，并且未能通过运行时验证。

## 7.2 架构概览

```text
浏览器 / 微信小程序
  -> Express Web 后端 :3000
     -> sessionService（优先 Redis；当前主机降级为进程内存）
     -> personaProfileService（IDENTITY/SOUL/AGENTS/USER Markdown）
     -> contextManager
        -> 每用户 self_cognition Markdown
        -> 内置注册表（仅选择第一个匹配工具）
        -> App Fusion 产物状态
     -> XHAUS frontend_chat_bridge.py
     -> OpenClaw Gateway :21658 -> 运行时 Agent / 模型

本地生活工具
  -> Sand_box/skills/* 下的 Node 脚本
  -> FastAPI dynamic-sandbox :8787
     -> 受锁保护的进程内 WorldState
     -> 确定性的管理端注入 / 重置 / 时间控制
     -> mock / hybrid 天气与地图 Provider
     -> ~/.openclaw/sandbox 下的原子世界快照

主动服务链路（源码中有配置，当前现场运行时未启用）
  OpenClaw cron -> sandbox-heartbeat/poll-events.js
    -> 全局 state.json + watch-queue.json
    -> 提醒文本 -> OpenClaw message 工具 -> last 渠道
```

### 各组件的实际职责

- **OpenClaw：**真实的外部运行时。`openclawClient.js` 通过 Gateway 或兼容 HTTP 的端点调用 OpenClaw，`frontend_chat_bridge.py` 提供 Gateway 传输。现场 `/api/openclaw/status` 返回 `ok:true`、`writable:true`、`transport:"gateway"`。
- **身份：**`personaProfileService.resolvePersonaProfile()` 读取预设或自定义 Profile，再由 `buildPersonaSystemPrompt()` 渲染。因此 `SOUL.md` 确实被加载。
- **长期记忆：**保存在 `XHUAS_WEBPAGE/server_runtime/users/<user>/self_cognition` 下的每用户 Markdown；每轮运行都由 `contextManager.loadSelfCognitionContext()` 加载。
- **短期状态：**`sessionService` 最多保存 40 条消息。Redis 是优先存储，但现场测试记录了 `ECONNREFUSED 127.0.0.1:6379`，实际使用的是易失的进程内存。
- **Skill：**符合 OpenClaw 形式的 `SKILL.md` 包装 Node 脚本。Web 还会在调用模型前，绕过 OpenClaw 的工具选择机制，预执行一个最先匹配的内置 Skill。
- **编排：**App Fusion 会创建持久化的可视化产物，但它不是持久任务执行器。其 Adapter 和演示脚本负责手工组合服务。
- **后台执行：**沙盒时钟和持久化循环是真实运行的。用户监控依赖可选的 OpenClaw cron 和全局心跳文件；现场没有启用项目 cron。
- **通知：**cron 提示词要求 OpenClaw 调用 `message`，但现场运行时没有配置任何通知渠道。
- **沙盒：**独立 FastAPI 服务，提供动态排队、餐厅、天气、路线、娱乐场所、订单、导航、事件和管理 API。
- **外部 API：**Open-Meteo 与高德地图以 hybrid 模式运行，并提供本地 mock 降级。现场健康状态显示 `weather_source:"open-meteo"`、`map_provider_mode:"hybrid"`。

## 7.3 竞赛合规矩阵

| 竞赛要求 | 实现位置 | 验证方式 | 状态 | 证据 | 风险 |
|---|---|---|---|---|---|
| 真实的 OpenClaw 基础 | `openclawClient.js`、`XHAUS/frontend_chat_bridge.py`、`XHAUS/xhaus/core/connector/*` | 现场状态与 Web 代理 | 完全实现 | Gateway 服务正在运行；Web 返回可写 Gateway scope | Gateway CLI 状态使用了不同的 scope 上下文，并报告缺少 `operator.read`；演示调用链本身可写 |
| 使用预期的扩展机制 | `Sand_box/skills/*/SKILL.md`、`skills/install.sh` | `openclaw skills list`、文件系统链接 | 完全实现 | 项目 Skill 包被识别为 `openclaw-workspace`；多个 workspace 中安装了符号链接 | 安装器硬编码了 workspace 列表，并且可能替换已有路径 |
| 未不必要地修改 OpenClaw 核心 | OpenClaw 通过 npm 安装；项目维护 XHAUS 包装层 | 静态检查 | 完全实现 | 未发现被复制进仓库的 OpenClaw 核心源码 | XHAUS 嵌套 Git 工作区存在大量未提交改动；多数为换行符变化，但仍有 11 个文件存在实质修改 |
| 稳定身份且实际加载 `SOUL.md` | `personaProfileService.js:7,111-199`；XHAUS Profile 模板 | 静态追踪；真实任务 Trace | 完全实现 | Prompt Envelope 报告已加载 persona block；Profile 加载器读取 `SOUL.md` | 默认人格较为通用；演示时必须显式选择有辨识度的人格 |
| 持久化且有意义的偏好 | `identityService.js:11-56`；`/api/xhaus/self-cognition` | API 写入；文件检查 | 部分实现 | 合成的饮食、预算、活动、地点和交通偏好成功持久化为 Markdown | 仅为自由文本；没有冲突、过期、来源或校验模型 |
| 偏好影响后续决策 | `contextManager.js:17-52`；`promptEnvelope.js:70-76` | 真实推荐任务 | 部分实现 | Trace 显示 `has_memory_context:true` | 后端候选项违反预算且没有饮食过滤；助手空响应导致无法解释。**硬性合规风险** |
| 区分短期状态与长期记忆 | `sessionService.js`；每用户 `self_cognition` | 静态检查 | 完全实现 | Session 消息与 Markdown 记忆相互独立 | 当前 Redis 故障使短期 Session 易失 |
| 重启后保留记忆 | `server_runtime/users` 下的文件 | 静态持久化检查与现有运行数据 | 完全实现 | Markdown 文件可跨服务重启保留 | 没有自动化测试验证重启后偏好重新读取 |
| 处理无效、冲突或过期偏好 | 未发现结构化偏好模型 | 静态搜索 | 未实现 | 除文件修改时间和读取顺序外，没有时间戳、过期或冲突解析机制 | 安全个性化存在**硬性合规风险** |
| 至少三个本地生活 Skill | `food-guide`、`weather`、`mobility-planner`、`entertainment-scout` 等 | OpenClaw 发现；Verify 脚本 | 完全实现 | 六个 Skill 的 Verify 通过；现场直接调用返回动态数据 | `meituan-travel` 可能需要外部 CLI/Token；本地 Travel API 为模拟实现 |
| 正确的 Skill 包结构 | 每个 Skill 的 `SKILL.md`、`scripts/` 和可选 assets | 静态检查与 `openclaw skills list` | 完全实现 | Frontmatter 包含名称、描述、调用标记和二进制依赖 | 缺少每个 Skill 的机器可读输入/输出 JSON Schema |
| Skill 参数校验、错误和超时 | Pydantic 模型；`_shared/sandbox-client.js` | 畸形输入与服务不可用测试 | 部分实现 | `people:0` 返回 HTTP 422；沙盒不可用时返回有界且可读的错误 | 脚本不会重试瞬态沙盒故障 |
| Skill 可独立调用 | Node 脚本与 Verify 文件 | 验收脚本与直接调用 | 完全实现 | 天气、餐厅、出行、娱乐、订单和心跳均执行成功 | Web 注册表每轮只选择第一个匹配 Skill |
| 有意义的多 Skill 工作流 | `demo/e2e-story.js`、Fusion Adapter | 源码追踪与验收 | 部分实现 | 脚本化的餐饮/天气/出行链通过 | 脚本手工调用每个工具；没有验证 Agent 自主性。**硬性合规风险** |
| 创建持久后台任务 | 沙盒排队 + `watch-queue.json` | 精确 Web 请求；重启测试 | 部分实现 | 排队票和监控记录已持久化；沙盒重启后排队票恢复 | 没有持久 Web 任务/工作流记录，也没有所属用户或渠道。**硬性合规风险** |
| 轮询、调度或事件执行 | `sandbox-heartbeat`；OpenClaw cron 安装器 | 现场 `openclaw cron list --json` | 仅文档实现 | 安装器存在，事件轮询可手工执行 | 现场返回 `jobs:[]`；通用 heartbeat 与项目监控无关。**硬性合规风险** |
| 主动通知 | cron 提示词 + `message` 指令 | 现场渠道和状态检查 | 未实现 | 没有现场通知渠道，也未观察到通知投递 | **硬性合规风险** |
| 多步自主推理 | Heartbeat 的 `suggestedAction` 文本 | 确定性排队/降雨测试 | 未实现 | 提醒只说“可以调用”路线/天气；审计必须手工调用这些能力 | **硬性合规风险** |
| 任务状态与取消 | Web `/chat/:id`、`/chat/cancel`；排队状态与取消 | 静态检查和隔离排队取消 | 部分实现 | 同步聊天任务和排队均可取消 | 没有监控列表/状态 API、按所属用户隔离的暂停/恢复，也没有持久化取消恢复 |
| 重试、幂等和重复防护 | 沙盒排队/订单状态 | 重复幂等测试 | 部分实现 | 相同 Key 返回原排队票并标记 `duplicate:true` | Web 不传幂等 Key；重复注册监控可能重置元数据 |
| 并发安全与清理 | World Lock、事件/排队票 TTL、Task Map TTL | 静态检查与测试 | 部分实现 | 沙盒受锁保护；聊天任务一小时后清理 | Heartbeat JSON 写入既非原子操作也无锁；不同用户和环境会全局冲突 |
| 重启恢复 | 沙盒快照 | 隔离停止/启动测试 | 部分实现 | 活跃排队票恢复且没有重复 | Redis 不可用时 Web 任务和 Session 无法恢复；通知状态另行存储 |
| 独立可运行的沙盒 | `Sand_box/dynamic-sandbox/app/main.py` | 现场健康检查和隔离启动 | 完全实现 | FastAPI 可分别在 8787 和 18787 端口独立运行 | 必须保持单 Worker |
| 有意义的动态状态 | `world/events.py`、Provider、Router | Tick、事件注入、时间推进、现场查询 | 完全实现 | Tick 持续推进；降雨触发天气、场所和出行事件 | 默认锚定真实时钟；若不重置或配置，会降低可复现性 |
| 重置、种子和时间控制 | `/admin/reset`、`/admin/time/advance`、`/admin/clock` | 验收与边界调用 | 完全实现 | 固定 Seed 重置与确定性状态转换成功 | Web 在无鉴权情况下暴露 Admin 代理 |
| 正常、失败和边界场景 | Scenario 字段、Admin Inject、测试 | 运行时调用 | 完全实现 | 已验证无效 ID、422 校验、超时、重复请求、降雨和排队阈值 | 部分测试场景钩子泄漏进用户意图解析逻辑 |
| 从环境变化到通知的闭环 | 沙盒 -> Heartbeat -> Message | 运行时验证 | 未实现 | 环境变化和检测有效；用户投递与重规划无效 | **硬性合规风险** |
| 测试与可复现性 | Web、沙盒、Satellite 测试套件 | 文档声明的命令 | 部分实现 | 沙盒 7/7 个测试文件通过；允许子进程后 Web 断言通过；验收 7/7 | Satellite 有 5/16 个测试文件失败；没有助手 E2E 测试；没有 Docker/Compose |
| 部署与现场演示准备度 | 启动脚本、systemd 运行时 | 现场监听与状态 | 部分实现 | 3000、3001、8787、21658 服务正在监听 | Cron 缺失、通知渠道缺失、Redis 缺失、安全危险标志已开启 |

## 7.4 运行时与测试结果

### 已验证

- 现场监听端口：Web `3000`、小程序 `3001`、沙盒 `8787`、OpenClaw Gateway `21658`，以及本地辅助端口。
- `GET :3000/health` -> 200。
- `GET :3000/api/openclaw/status` -> `ok:true`、`writable:true`、`transport:"gateway"`。
- `GET :3000/api/sandbox/status` -> 已连接，并返回当前沙盒诊断信息。
- `GET :8787/health` -> Tick 持续演化、快照存在、Provider 为 hybrid 模式。
- 现场天气与餐厅接口返回动态状态。
- OpenClaw 发现了项目 Skill；至少 `weather` 被明确显示为 ready，活动 workspace 中存在项目 Skill 链接。
- `openclaw cron list --json` -> 零个任务。
- `openclaw status` -> Gateway 服务已启用并正在运行；14 个 Agent；Memory 索引可用；无渠道；Control UI 设备鉴权危险标志已开启。
- 沙盒测试：7 个文件全部通过。
- 针对隔离沙盒进程执行的验收：7/7 项通过。
- Web Lint 通过。
- 允许执行子进程后，Web 测试断言通过；在受控沙盒中，子进程测试因 `EPERM` 失败，并非断言失败。
- XHAUS `compileall` 通过；pytest 不可用。
- Satellite：执行了 16 个测试文件，其中 5 个失败。原因包括缺少 `tomli`、硬编码 `/opt/homebrew/.../init_skill.py`，以及候选系统断言失败。

### 关键命令

```bash
git -C XHAUS status --short --branch
openclaw status
openclaw health
openclaw cron list --json
openclaw skills list
ss -ltnp
curl http://127.0.0.1:3000/health
curl http://127.0.0.1:3000/api/openclaw/status
curl http://127.0.0.1:3000/api/sandbox/status
curl http://127.0.0.1:8787/health
npm test
npm run lint
for t in Sand_box/dynamic-sandbox/tests/test_*.py; do python3 "$t"; done
for t in Satellite/meta_skill/test/test_*.py; do python3 "$t"; done
python3 -m compileall -q XHAUS
SANDBOX_URL=http://127.0.0.1:18787 node Sand_box/scripts/acceptance-check.js
```

其他运行时命令还包括：创建临时 Web Session、写入一份合成偏好文档、轮询任务与 Trace API、执行确定性的排队/幂等/天气/路线/取消调用，以及重启隔离沙盒。用于审计的 3199 与 18787 端口临时服务均已停止。由于隔离缺陷暴露出全局状态耦合，现场排队监控文件随后已按审计前的排队票集合精确恢复。

### 推断项或未验证项

- 没有观察到真实的外发主动通知。
- 没有尝试真实微信登录；Web Session 模式不需要微信凭据。
- 没有尝试真实美团交易；订单和 Travel 行为为模拟实现，或依赖外部 CLI。
- 未完整验证 XHAUS pytest 覆盖，因为 pytest 未声明或安装。
- 没有实际执行“偏好 + 活跃 Web 任务”的后端重启恢复测试，因为当前 Session 使用易失的内存降级；源码已经可以确定该恢复会失败。

## 7.5 端到端场景结果

### 场景 A：餐厅排队监控——助手层失败

- 完整用户请求成功在隔离沙盒创建 `R004-001`。
- 请求使用 `user_id:"default"`，而不是 Web 用户身份。
- 解析器把“前面五桌时通知”转换成 `scenario:ahead_5`，导致排队票一开始就在五桌位置，沙盒与监控状态均直接标记为已命中阈值。
- Fusion 规划在直接回复之前遭遇 API 限流；三秒后任务仍在运行且没有任何 Delta。
- 较低层级的确定性测试成功完成 10 -> 5 转换，并且只产生一条提醒；重复幂等调用返回原排队票；路线、天气和取消均工作正常。
- 天气和路线由审计手工调用，而不是助手调用。Heartbeat 文本只建议询问用户是否需要规划路线。

### 场景 B：天气感知的周末规划——自主重规划失败

- 已保存的兴趣和预算可以加载进提示词。
- 天气和娱乐数据可以查询；降雨会产生 `weather.changed`、`mobility.surge` 和场所联动效果。
- 没有任何持久用户计划订阅天气事件。Heartbeat 只生成通用建议，不会获取用户的活跃计划、重新运行活动选择、执行预算和兴趣约束、解释变化并通知对应用户。

### 场景 C：三 Skill 协作——仅脚本化实现

- `e2e-story.js` 手工调用餐饮、心跳、天气、出行、导航、订单和 Travel 脚本，并可通过。
- Web 的 `xhausTools/registry.js` 使用 `Array.find`，因此每个聊天轮次只预执行一个 Skill。
- 没有运行时证据表明 OpenClaw 在单个用户工作流中自主完成了三个本地生活 Skill 的协作。

### 场景 D：持久化与重启——部分通过

- 合成偏好已持久化为 Markdown。
- 沙盒进程重启后，排队票从临时快照恢复且没有重复。
- Web Task Map 位于进程内。Redis 不可用，Session 使用进程内存。因此后端重启会丢失活跃聊天/任务状态和鉴权 Session 连续性。
- Heartbeat 状态单独持久化，但没有所属用户、Session 或渠道。

### 场景 E：失败与边界——结果混合

- 无效餐厅返回有界的 `success:false`。
- 无效人数返回 HTTP 422。
- 沙盒不可用时返回可读且有界的错误。
- 调用方提供幂等 Key 时，排队幂等有效。
- 沙盒取消和重启恢复有效。
- 现场模型限流在成功排队操作得到确认前阻塞 Fusion。
- 全局监控文件在现场与隔离沙盒 URL 之间发生冲突，证实缺少命名空间和并发边界。

## 7.6 按严重程度分类的问题

### P0-1：强制要求的全天候通知闭环未启用

- **对应要求：**全天候自主协作 / 主动通知。
- **位置：**`Sand_box/skills/sandbox-heartbeat/install-cron.sh:45-56`；现场 OpenClaw 配置。
- **证据与复现：**执行 `openclaw cron list --json`，结果为 `jobs:[]`。`openclaw status` 显示没有任何渠道。
- **预期行为：**持久监控任务持续运行，并向所属用户投递提醒。
- **实际行为：**没有项目调度任务，也没有可投递渠道。
- **竞赛影响：**无法展示 Track 01 强制能力，存在参赛资格和完整性风险。
- **建议修复：**启动时创建并健康检查按所属用户隔离的 cron/worker；配置演示通知渠道；任一条件缺失时启动检查应明确失败。

### P0-2：真实 Web 聊天可能成功完成但没有助手回复

- **对应要求：**应用效果与端到端助手交互。
- **位置：**`openclawClient.js:516-557`；`runController.js:351-431`。
- **证据与复现：**保存偏好，POST 餐厅推荐请求，轮询任务和 Trace。任务状态为 `done`，计数器为 `assistant_delta_events:0`、`assistant_delta_chars:0`，只返回 Fusion Patch。
- **预期行为：**显示可见的推荐结果，或者返回明确且有界的错误。
- **实际行为：**以成功状态持久化空助手消息。
- **竞赛影响：**即使后端数据存在，核心现场演示仍会表现为功能故障。
- **建议修复：**把空最终文本视为错误，或生成以后台事实为依据的降级回复；增加 Bridge Fixture 和断言回复非空的集成测试。

### P0-3：缺少持久化且按用户隔离的自主工作流

- **对应要求：**后台任务、所属关系、重启恢复和主动协作。
- **位置：**`taskService.js:3-136`；Heartbeat 的 `state.js`、`watch-queue.js`；`queue-number.js:65-88`。
- **证据与复现：**Web 任务存储为 `Map`；监控记录没有用户、Session 或渠道；完整 Web 排队请求使用 `user_id:"default"`。
- **预期行为：**持久监控记录应包含所属用户、工作流状态、阈值、依赖、投递目标、状态、暂停/恢复/取消和恢复信息。
- **实际行为：**进程内聊天任务加全局排队文件。
- **竞赛影响：**缺失强制能力，并存在跨用户通知风险。
- **建议修复：**引入按用户和渠道索引的持久工作流表/状态机；Worker 原子领取任务，并记录通知幂等信息。

### P1-1：排队阈值请求被误解释为沙盒初始状态

- **对应要求：**场景 A 的正确性。
- **位置：**`intent.js:36-41`；`foodTool.js:177-180`；`state.py:814-817`；`watch-queue.js:42`。
- **证据与复现：**标准请求“前面还剩五桌时通知我”创建的排队票一开始就是五桌，阈值标志直接为 true。
- **预期行为：**记录 threshold=5，并监控独立演化的当前排队状态。
- **实际行为：**测试场景 `ahead_5` 初始化状态，并抑制未来的阈值转换通知。
- **竞赛影响：**主打演示请求会静默错过触发时机。
- **建议修复：**把用户监控阈值与沙盒场景注入彻底分离；生产自然语言请求不得生成测试 Scenario Flag。

### P1-2：Fusion/模型失败会阻塞已成功的直接操作

- **对应要求：**排队监控可靠性与有界失败。
- **位置：**`runController.js:280-349`。
- **证据与复现：**完整排队请求成功创建沙盒排队票，随后 Fusion 记录 API 限流，直接回复尚未发送。
- **预期行为：**立即确认已成功的操作；Fusion 只是可选增强。
- **实际行为：**Fusion 先运行，并延迟或阻塞直接回复。
- **竞赛影响：**用户可能重试，而 Web 又未提供幂等 Key，从而创建重复排队票。
- **建议修复：**先提交并确认有副作用的操作；附带幂等 Key；Fusion 异步构建并与失败隔离。

### P1-3：后端选择没有执行已保存的偏好

- **对应要求：**个性化记忆必须影响决策。
- **位置：**`contextManager.js:17-52`；`foodTool.js:148-191`。
- **证据与复现：**保存“素食、不吃辣、预算不超过 80”后运行推荐；Trace 显示已加载记忆，但候选价格为 82、95、128、168，并且没有素食适配过滤。
- **预期行为：**过滤或拒绝违反硬约束的候选项。
- **实际行为：**记忆仅作为提示词文本；`foodTool` 不接收或解析已保存约束，也不会从记忆向后端传递预算。
- **竞赛影响：**个性化主张薄弱，推荐还可能不安全。
- **建议修复：**新增带硬/软语义的已校验结构化偏好，并在排序前把它们应用到工具输入。

### P1-4：Heartbeat 状态是全局的、无锁的，并且不区分环境

- **对应要求：**并发安全、重复防护和用户隔离。
- **位置：**`state.js:10-47`；`watch-queue.js:10-53`。
- **证据与复现：**使用隔离 `SANDBOX_URL=:18787` 测试时，由于排队号冲突，覆盖了现场 `:8787` 的 `~/.openclaw/sandbox-heartbeat/watch-queue.json` 条目。
- **预期行为：**按沙盒、用户和渠道划分命名空间，并使用原子、加锁更新。
- **实际行为：**一个共享 JSON 对象，同步且非原子写入，仅以排队号作为 Key。
- **竞赛影响：**可能向错误用户或错误环境发送提醒，并造成更新丢失。
- **建议修复：**使用 SQLite/Redis，以组合 Key 和事务保存监控记录；加入所属用户和投递字段。

### P1-5：天气事件不会重规划用户的活跃计划

- **对应要求：**场景 B 自动调整。
- **位置：**`event-messages.js:40-63`；`poll-events.js:39-82`。
- **证据与复现：**降雨只产生通用建议；不存在活跃用户计划查询或工具调用逻辑。
- **预期行为：**识别受影响计划，重新执行天气/活动/路线约束，持久化修订版本，并向所属用户通知变更原因。
- **实际行为：**仅格式化通用提醒。
- **竞赛影响：**项目更像事件提醒器，而不是自主本地生活助手。
- **建议修复：**新增计划订阅和处理天气变化事件的编排器。

### P1-6：未鉴权的 Web 代理暴露沙盒 Admin 控制能力

- **对应要求：**演示可靠性与安全。
- **位置：**`server.js:47-54`；`routes/sandbox.js:71-74`。
- **证据与复现：**`/api/sandbox/admin/reset|inject|time/advance` 没有鉴权中间件，并由服务端代理 Admin Token；Web 监听 `0.0.0.0` 且 CORS 为 `*`。
- **预期行为：**普通或公网客户端不能访问 Admin 路由。
- **实际行为：**任何能够访问 Web 的客户端都可以重置或修改演示世界。
- **竞赛影响：**评委、浏览器或其他用户可能意外或故意破坏现场演示。
- **建议修复：**要求已鉴权的 Admin 角色；仅在显式演示控制模式下启用这些路由；限制 CORS 和 Origin。

### P2-1：Redis 故障会静默降低持久化能力

- **位置：**`utils/redis.js:41-110`。
- **证据：**测试记录 `ECONNREFUSED 127.0.0.1:6379`，降级存储为内存 Map。
- **影响：**后端重启后 Session 消失，重启恢复场景无法通过。
- **建议修复：**在健康接口暴露降级状态；竞赛模式下启动失败，或提供持久化的本地 SQLite 降级方案。

### P2-2：测试和依赖基线未清零

- **位置：**Satellite 配置/Forge 测试和依赖声明。
- **证据：**Satellite 5/16 个测试文件失败；缺少 `tomli`，Executor 路径硬编码为 macOS Homebrew。
- **影响：**可复现性与工程质量评分会被扣分。
- **建议修复：**声明 Python 依赖，并从已安装 OpenClaw 或包元数据动态定位 `init_skill.py`。

### P2-3：Skill 契约缺少机器可读的输入/输出 Schema 和重试

- **位置：**`Sand_box/skills/*/SKILL.md`；`_shared/sandbox-client.js`。
- **证据：**CLI 参数只存在于说明文字或本地 Schema 对象；没有 JSON Schema；每次请求只尝试一次。
- **影响：**合规证据较弱，对瞬态故障的韧性不足。
- **建议修复：**增加契约文件或结构化 Frontmatter、Schema 测试，以及带抖动的安全读取重试。

### P2-4：现场 OpenClaw 安全标志关闭 Control UI 设备鉴权

- **位置：**现场 OpenClaw 配置项 `gateway.controlUi.dangerouslyDisableDeviceAuth=true`。
- **证据：**`openclaw status` 安全审计报告一项 Critical 和一项 Warning。
- **影响：**评审期间会产生不必要的安全质疑，尤其 Gateway 绑定到 LAN。
- **建议修复：**演示前关闭该标志并完成设备配对。

### P3-1：仓库与发布结构难以复现

- **位置：**顶层空 `.git`、嵌套且脏的 XHAUS 工作区、缺少 Docker/Compose。
- **证据：**顶层 Git 命令失败；XHAUS 存在大量已有修改；活动仓库旁并存多个历史副本。
- **影响：**评审者难以确认权威版本，也可能误运行旧副本。
- **建议修复：**生成一个干净的提交仓库或交付压缩包，只保留一个权威目录树，并排除生成文件和运行数据。

## 7.7 已应用的变更

- 新增英文审计报告：`docs/track01-audit-2026-07-10.md`。
- 未修改应用源码。强制能力缺口需要按用户隔离的持久工作流设计；小修补无法建立真实合规性。
- 临时审计服务曾使用 3199 和 18787 端口，现已停止。
- 在现有运行时存储中，为临时审计身份写入了一份合成偏好；没有覆盖真实用户偏好。
- 审计发现跨环境耦合后，全局 Heartbeat 监控文件已精确恢复为审计前内容。
- 隔离测试结束后，已确认现场沙盒重新写入自身快照并保持健康。
- 本中文版仅翻译审计内容，不改变原始证据、结论或应用实现。

## 7.8 竞赛评分估计

| 维度 | 得分 / 10 | 主要扣分原因 |
|---|---:|---|
| 创新性 | 6.5 | 动态沙盒、人格和 Fusion 具有差异化，但自主协作仍停留在建议和脚本层面 |
| 完整性 | 4.5 | OpenClaw、记忆、Skill 和沙盒存在；现场缺失强制要求的调度、投递和持久工作流 |
| 应用效果 | 4.0 | 动态数据有价值，但偏好约束失效，真实聊天返回空文本 |
| 工程质量 | 5.5 | 沙盒实现扎实；全局 Heartbeat 状态、未鉴权 Admin 代理、易失 Session 和失败的 Satellite 基线拉低评分 |
| 演示可靠性 | 3.5 | 核心服务可以运行，但 Cron/渠道缺失，模型限流会阻塞操作，且已复现空助手响应 |

## 7.9 提交前行动计划

### 提交前必须修复

| 行动 | 预期影响 | 预计工作量 | 相关文件/模块 |
|---|---|---:|---|
| 实现持久化且按用户隔离的监控/工作流状态机与 Worker | 满足 Track 01 核心强制要求 | 3–5 天 | 新编排存储/Worker；Chat、Heartbeat、通知模块 |
| 配置并健康检查主动通知投递 | 让主动通知可被观察和证明 | Worker 完成后 0.5–1 天 | 启动脚本、OpenClaw cron/渠道配置 |
| 修复“空助手响应仍成功”，并隔离直接操作与 Fusion 故障 | 恢复核心聊天和演示能力 | 0.5–1 天 | `runController.js`、`openclawClient.js`、集成测试 |
| 分离监控阈值与沙盒 Scenario，并传递用户和幂等信息 | 让主打排队流程正确工作 | 0.5–1 天 | `intent.js`、`foodTool.js`、Queue Watch 契约 |
| 在工具选择中执行结构化硬偏好 | 使记忆合规能力真正成立 | 1–2 天 | 偏好存储/Schema、餐饮/活动/出行输入 |
| 保护沙盒 Admin 代理 | 防止演示环境被重置或破坏 | 2–4 小时 | `routes/sandbox.js`、鉴权中间件、环境开关 |

### 现场演示前应该修复

| 行动 | 预期影响 | 预计工作量 | 相关文件/模块 |
|---|---|---:|---|
| 强制使用 Redis/持久存储，并在健康接口显示状态 | 提升重启演示可靠性 | 0.5 天 | `redis.js`、`status.js`、启动流程 |
| 增加使用 Fake OpenClaw Transport 的助手 E2E 测试 | 防止空文本回归 | 1 天 | Web 测试套件、Bridge Fixture |
| 修复 Satellite 依赖与平台路径 | 清理测试基线 | 0.5 天 | Satellite Requirements、Config、Executor Bridge |
| 关闭危险的 OpenClaw 设备鉴权标志 | 提升安全可信度 | 1–2 小时 | 本地 OpenClaw 配置与配对 |
| 创建一个统一的竞赛启动/Doctor 命令 | 加快现场故障恢复 | 0.5 天 | 脚本和文档；检查 Gateway、Redis、沙盒、Worker、通知渠道 |

### 可选改进

| 行动 | 预期影响 | 预计工作量 | 相关文件/模块 |
|---|---|---:|---|
| 增加机器可读 Skill 契约和重试策略 | 强化工程证据 | 1 天 | 每个 Skill、共享客户端 |
| 在 UI 显示工作流时间线和通知账本 | 让评委直接观察自主性 | 1–2 天 | Web 后端和 Public UI |
| 增加确定性命名沙盒场景 | 提高演示故事可复现性 | 0.5 天 | 沙盒 Seed/Admin Scenario 层 |
| 使用 Compose 或 systemd Bundle 打包 | 提高提交可复现性 | 1 天 | 部署文件 |

## 7.10 演示脚本（完成必须修复项后）

### 初始状态（30 秒）

- 展示竞赛 Doctor 页面，确认 Gateway、沙盒、持久 Worker、Redis/存储、cron/Worker Lease 和通知渠道全部为绿色。
- 使用命名的确定性 Seed 重置沙盒，并把时间倍率设置为 30x。
- 展示初始状态：餐厅前方 10 桌、天气晴朗、存在一个户外周末活动候选项。
- 选择有辨识度的 Franziska 或 Emma 人格，并在 Persona 面板中显示其 `SOUL.md` 标题。

### 1. 身份与记忆（30 秒）

用户：“请记住：我吃素、不吃辣，晚餐预算不超过 120 元，从望京出发，优先地铁，喜欢电影和展览。”

预期可见行为：

- 结构化偏好记录出现，并标明硬约束和软偏好。
- 可以从记忆面板展示重启或重新读取后的内容。

### 2. 自主排队工作流（90 秒）

用户：“推荐一家适合我的餐厅，监控排队，前面还剩五桌时通知我，并告诉我什么时候出发。”

预期可见行为：

- 餐饮 Skill 使用已保存约束进行过滤，并解释选择原因。
- 排队 Skill 创建一张幂等排队票和一个持久工作流；UI 展示所属用户、阈值、下次轮询时间和状态。
- 将沙盒从 10 桌推进到 5 桌。
- Worker 检测到阈值转换，自主调用天气和出行 Skill，计算出发时间，记录唯一通知，并主动发送给用户。
- UI 清晰显示 Skill 链：餐饮 -> 排队 -> 天气 -> 路线 -> 通知。

### 3. 天气感知重规划（60 秒）

用户：“规划一个预算 300 元以内的周末半日活动，如果下雨就自动调整。”

预期可见行为：

- 天气和活动 Skill 根据兴趣和预算生成适合户外的初始计划。
- 注入降雨事件。
- Worker 找到受影响的计划，将其替换为室内电影或展览方案，修订交通方式，并主动解释改变了什么以及为什么改变。

### 4. 重启证明（30–45 秒）

- 重启 Web Worker/后端，但不重启沙盒。
- 展示偏好、活跃工作流、排队票、上次通知幂等 Key 和下一次计划执行时间均已恢复，且没有重复通知。
- 通过聊天取消监控；展示持久状态变为 `cancelled`，再次推进时间后也不会继续投递。

### 降级预案

- 演示前将所有 Provider 强制设为 mock 模式；不要依赖高德、Open-Meteo 或美团凭据。
- 保持 OpenClaw Transport 在线，并预先检查模型额度。如果模型失败，工作流引擎仍必须确认已经完成的副作用，并渲染以后台事实为依据的降级回复；应明确标记为降级状态，而不是伪装模型调用成功。
- 保留确定性 Seed 和一键重置能力，但必须经过 Admin 鉴权，且不能从面向观众的 Web 客户端直接访问。
