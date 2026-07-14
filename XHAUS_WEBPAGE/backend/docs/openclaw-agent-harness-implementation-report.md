# OpenClaw Agent Harness Implementation Report

## 1. Executive Summary

本报告记录本次对 OpenClaw 生活管家 Agent 系统的架构分析与 Phase 1-5 实施结果。分析范围覆盖 Repo A OpenClaw runtime 与 Repo B `/home/ubuntu/meituan` 扩展系统的耦合关系，但本次实际代码改动集中在 Repo B 的 Web backend：

- `XHUAS_WEBPAGE/backend/src/routes/chat.js`
- `XHUAS_WEBPAGE/backend/src/routes/xhaus.js`
- `XHUAS_WEBPAGE/backend/src/services/agentHarness/`
- `XHUAS_WEBPAGE/backend/src/services/xhausTools/`
- `XHUAS_WEBPAGE/backend/src/services/builtinSkillExecutor.js`
- `XHUAS_WEBPAGE/backend/src/services/satelliteService.js`

本次目标不是重写 Agent 能力，而是把原来散落在路由层、工具层、Satellite 自动进化层中的运行时控制逻辑收敛为 Harness 架构：

- `chat.js` 从业务控制器降级为 HTTP adapter。
- `agentHarness` 负责 run lifecycle、context loading、prompt envelope、LLM streaming、trace events。
- `xhausTools` 负责 builtin tools 的 registry / adapter 边界。
- `Satellite` 从自动生效机制改为默认 proposal / review / apply 机制。

结论：当前系统已经从“路由驱动的隐式 Agent runtime”过渡到“显式 Harness runtime”。仍保留对 OpenClaw Gateway 与 XHAUS Python runtime 的兼容，但关键控制点已经可观测、可扩展、可审计。

## 2. Pre-Refactor Architecture Findings

### 2.1 Runtime Entry

原始聊天入口集中在：

- `src/routes/chat.js`
- `src/services/openclawClient.js`
- `src/services/sessionService.js`
- `src/services/historyArchiveService.js`
- `src/services/satelliteService.js`

原始 `/chat` 路由同时承担以下职责：

- token/session 校验
- active agent/persona 解析
- self-cognition memory 加载
- Fusion context 注入
- builtin skill intent 预执行
- OpenClaw Gateway 调用
- stream delta 写入 task state
- session history 持久化
- history archive 写入
- Satellite 后台触发

这使 `chat.js` 实际成为一个隐式 orchestrator。问题不是功能不可用，而是 runtime boundary 不清晰：HTTP route、agent logic、tool execution、memory lifecycle、side-effect scheduler 混在同一层。

### 2.2 Repo A / Repo B Boundary

Repo A OpenClaw 核心 runtime 主要提供 Gateway / Agent workspace / task execution 基础能力。Repo B 提供生活管家业务扩展，包括：

- Web backend
- XHAUS Python connector
- Sandbox skills
- Satellite meta-skill
- Fusion workspace
- persona / self-cognition / session state

实际运行时边界如下：

```text
User / Frontend
  -> XHUAS_WEBPAGE/backend HTTP routes
  -> agentHarness
  -> OpenClaw Gateway client
  -> Repo A OpenClaw Agent Runtime
  -> streaming result back to backend task state
```

Repo B 对 Repo A 的依赖是 runtime-level dependency，而不是纯 library dependency。Repo B 通过 OpenClaw Gateway 与 workspace skill 同步机制影响 Repo A agent 行为。

## 3. Target Harness Design

本次设计采用一个中心 Harness 层，目标是让 Agent runtime 的主要生命周期变成显式对象：

```text
HTTP Route
  -> RunController
    -> AgentDirectory
    -> ContextManager
    -> ToolRegistry
    -> PromptEnvelope
    -> OpenClaw Client
    -> RunEvents / TaskService
    -> Persistence / Satellite Proposal Trigger
```

Harness 的职责边界：

- 接收 normalized user input。
- 解析 agent/persona/session。
- 加载 memory / history / Fusion context。
- 执行 deterministic builtin tools。
- 构建结构化 prompt envelope。
- 调用 LLM runtime。
- 处理 streaming delta。
- 持久化会话与归档历史。
- 发出 trace event。
- 触发异步 Satellite proposal generation。

非 Harness 职责：

- 不实现具体 OpenClaw Gateway。
- 不直接定义业务 tool 细节。
- 不把 Satellite 生成结果自动注入 active runtime。
- 不把 prompt 拼接逻辑散落在 route 中。

## 4. Implemented Runtime Data Flow

### 4.1 Chat Data Flow

当前 `/chat` runtime data flow：

```text
1. User Input
   POST /chat
   src/routes/chat.js

2. Auth / Session Boundary
   verifyToken + session id validation
   src/routes/chat.js

3. Run Creation
   agentHarness.createChatRun({ req, auth, message })
   src/services/agentHarness/runController.js

4. Agent Resolution
   resolve active/requested agent
   src/services/agentHarness/agentDirectory.js

5. Context Loading
   session history
   self-cognition memory
   Fusion active context / event
   builtin tool pre-execution
   src/services/agentHarness/contextManager.js

6. Tool Registry Execution
   food/weather/mobility/entertainment deterministic tools
   src/services/xhausTools/registry.js
   src/services/xhausTools/tools/*.js

7. Prompt Envelope
   structured prompt schema
   src/services/agentHarness/promptEnvelope.js

8. OpenClaw Message Rendering
   system/user message rendering
   src/services/agentHarness/promptBuilder.js

9. LLM Runtime Call
   OpenClaw Gateway chat completions
   src/services/openclawClient.js

10. Streaming Response
    onDelta -> taskService.appendDelta
    onDone -> taskService.finishTask
    src/services/taskService.js

11. Persistence
    session append
    history archive append
    active agent update
    src/services/sessionService.js
    src/services/historyArchiveService.js

12. Async Post-Run Side Effect
    satelliteService.maybeRun(...)
    now proposal mode by default
    src/services/satelliteService.js
```

### 4.2 Synchronous vs Asynchronous Path

同步路径：

- HTTP input validation
- run/task creation
- immediate task id response
- deterministic builtin skill pre-execution
- prompt envelope construction

异步路径：

- OpenClaw streaming execution
- task delta update
- session/history persistence after completion
- Satellite proposal generation trigger
- trace event collection

`POST /chat` 返回 task id 后，实际 LLM streaming 在 background promise 中继续执行。这保留了原有接口行为，同时让 run lifecycle 进入 Harness 控制。

## 5. Implemented Control Flow

### 5.1 Main Control Chain

当前 control flow：

```text
POST /chat
  -> createChatRun
    -> taskService.createTask
    -> runEvents.registerRun
    -> response task_id
    -> run.start()
      -> context.load
      -> builtin tool decision
      -> direct reply decision OR LLM request
      -> stream delta
      -> completion persistence
      -> satellite proposal trigger
      -> runEvents.completeRun / failRun
```

关键 decision points：

- `resolveAgent`：决定使用 active agent 还是 request/session agent。
- `contextManager`：决定是否有 Fusion context / self-cognition / builtin skill result。
- `runController`：如果 builtin tool 产生 direct reply，可跳过 LLM 调用。
- `openclawClient`：如果进入 LLM path，按 stream delta 驱动 task state。
- `satelliteService`：只生成 proposal；是否 apply 由显式 API 决定。

### 5.2 State Machine Status

没有引入大型 state machine framework，但已经形成轻量 run state：

- `created`
- `scheduled`
- `running`
- `completed`
- `failed`
- `cancelled`

实现模块：

- `src/services/agentHarness/runEvents.js`
- `src/services/taskService.js`

Run state 与 task state 仍是两个对象：task 面向 API polling，run trace 面向 debug/audit。

## 6. Phase-by-Phase Implementation

## 6.1 Phase 1: Agent Harness Extraction

新增目录：

- `src/services/agentHarness/`

新增/调整模块：

- `agentDirectory.js`
- `contextManager.js`
- `promptBuilder.js`
- `runController.js`
- `traceManager.js`
- `index.js`

核心变化：

- `routes/chat.js` 降级为 thin HTTP route。
- Agent resolution、context loading、OpenClaw call、persistence 从 route 中迁移到 Harness。
- `/agents` 和 `/agents/:agentId` 通过 `agentHarness` 暴露。

保留行为：

- 原 task polling API。
- 原 cancellation API。
- 原 session/history persistence。
- 原 OpenClaw streaming 行为。
- 原 Fusion / self-cognition 注入行为。

## 6.2 Phase 2: Tool Registry / Adapter Boundary

新增目录：

- `src/services/xhausTools/`

新增模块：

- `registry.js`
- `runtime.js`
- `intent.js`
- `tools/foodTool.js`
- `tools/weatherTool.js`
- `tools/mobilityTool.js`
- `tools/entertainmentTool.js`

兼容层：

- `src/services/builtinSkillExecutor.js`

核心变化：

- 原 builtin skill 逻辑拆为 tool registry + adapters。
- `builtinSkillExecutor` 保留旧入口，避免上层调用一次性破坏。
- 各 tool 的 intent 解析、sandbox 调用、result block 生成被拆分为更清晰的模块。

当前 tool execution model：

```text
contextManager
  -> builtinSkillExecutor.maybeExecute
    -> xhausTools.registry.maybeExecute
      -> ordered tools
        -> intent match
        -> runtime / sandbox / node process
        -> backend result block
```

## 6.3 Phase 3: PromptEnvelope

新增模块：

- `src/services/agentHarness/promptEnvelope.js`

调整模块：

- `src/services/agentHarness/promptBuilder.js`
- `src/services/agentHarness/runController.js`

核心变化：

- prompt 不再只是临时字符串拼接。
- 构建结构化 envelope，再渲染为 OpenClaw messages。
- metadata 中注入 `prompt_schema_version`。

Envelope 关键字段：

```json
{
  "schema_version": 1,
  "trace_id": "...",
  "user": {
    "user_id": "...",
    "session_id": "...",
    "conversation_id": "..."
  },
  "agent": {
    "runtime_agent_id": "...",
    "openclaw_session_key": "...",
    "persona_id": "...",
    "persona_label": "..."
  },
  "input": {
    "text": "..."
  },
  "session": {
    "history": []
  },
  "backend_result": {},
  "system_blocks": []
}
```

收益：

- prompt lifecycle 可审计。
- 后续可插入 prompt policy / prompt diff / prompt replay。
- 减少 prompt-level spaghetti logic。

## 6.4 Phase 4: RunState / EventBus

新增模块：

- `src/services/agentHarness/runEvents.js`

调整模块：

- `src/services/agentHarness/runController.js`
- `src/services/agentHarness/index.js`
- `src/routes/chat.js`

新增 API：

- `GET /chat/:taskId/trace`

新增 cancel 集成：

- `POST /chat/cancel` 同时调用 `agentHarness.cancelRunByTask(taskId)`

事件模型：

```json
{
  "seq": 1,
  "trace_id": "...",
  "task_id": "...",
  "timestamp": "...",
  "type": "...",
  "phase": "...",
  "status": "...",
  "level": "info",
  "message": "...",
  "data": {}
}
```

当前覆盖事件：

- run created / scheduled / started / completed / failed
- context load start/done
- prompt ready
- direct reply start
- LLM request start
- first delta
- delta counters
- persistence start/done/failed
- Fusion patch planning
- abort confirmation

收益：

- debug 不再只依赖 console。
- 可通过 task id 查询 run trace。
- 为后续 observability / audit UI 留出接口。

## 6.5 Phase 5: Satellite Proposal / Review / Apply

调整模块：

- `src/services/satelliteService.js`
- `src/routes/xhaus.js`

原行为风险：

- `runNow()` 会把 Satellite 生成结果写入 active skills/self-cognition 目录。
- 成功后会自动 `relinkAgentSkills()`。
- `startScheduler()` 会启动时自动 `ensureSatelliteInstalled()`。
- `spawnXhausProcess()` 会自动安装 Satellite skill。

这些行为会导致后台隐式改变 Agent 能力，属于 skill injection / runtime mutation 风险。

新行为：

- 默认模式为 `proposal`。
- Satellite 运行输出写入 staging proposal 目录。
- active skills / active self-cognition 不被自动修改。
- scheduler 默认不自动安装 Satellite skill。
- XHAUS 进程启动时只记录 proposal 状态，不自动安装 Satellite。
- 只有显式调用 apply API 才会复制到 active 目录并 relink workspace。

关键实现：

- `normalizeApplyMode`
- `resolveApplyMode`
- `proposalPaths`
- `runTargets`
- `createProposalRecord`
- `proposalSummary`
- `applyLatestProposal`

新增 API：

```text
GET  /xhaus/satellite/status
GET  /xhaus/satellite/proposal
POST /xhaus/satellite/run
POST /xhaus/satellite/apply
```

`POST /xhaus/satellite/run` 默认生成 proposal：

```json
{
  "force": true,
  "reason": "manual"
}
```

如需旧式显式应用模式，可传：

```json
{
  "force": true,
  "mode": "apply",
  "apply": true
}
```

推荐常规流程：

```text
1. POST /xhaus/satellite/run
   -> generate proposal

2. GET /xhaus/satellite/proposal
   -> inspect staged skills / identity docs

3. POST /xhaus/satellite/apply
   -> backup active targets
   -> copy staged artifacts to active runtime
   -> relink OpenClaw workspaces
```

Environment switches：

- `XHAUS_SATELLITE_AUTO_INSTALL=1`
  - 恢复 scheduler 启动时自动安装 Satellite skill。
- `XHAUS_SATELLITE_APPLY_MODE=apply`
  - 允许 `runNow()` 默认进入 apply 模式，但不建议用于生产。

## 7. Current Unified Architecture

```text
Frontend / User
  |
  v
Express Routes
  |-- chat.js          -> Chat HTTP adapter
  |-- xhaus.js         -> XHAUS runtime / skill / Satellite API
  |
  v
Agent Harness
  |-- agentDirectory   -> agent/persona resolution
  |-- contextManager   -> memory/session/Fusion/tool context
  |-- promptEnvelope   -> structured prompt contract
  |-- promptBuilder    -> OpenClaw message rendering
  |-- runController    -> lifecycle orchestration
  |-- runEvents        -> trace/event state
  |
  v
Tool Boundary
  |-- builtinSkillExecutor compatibility facade
  |-- xhausTools registry
  |-- sandbox/node/python adapters
  |
  v
OpenClaw Gateway / Repo A Runtime
  |
  v
Task Stream / Persistence / Satellite Proposal Trigger
```

## 8. Security and Risk Assessment

### 8.1 Reduced Risks

#### Route-Level Tight Coupling

`chat.js` 不再直接承载全部 orchestration。风险从 route god-object 降低为 Harness-local complexity。

#### Prompt Spaghetti

Prompt 生成进入 `PromptEnvelope`，后续可加 schema validation、prompt replay、redaction。

#### Hidden Tool Mutation

Satellite 默认 proposal mode，后台不再直接更改 active skills/self-cognition。

#### Debug Blindness

Run trace 可通过 `GET /chat/:taskId/trace` 查询，减少只看日志的排障方式。

### 8.2 Remaining Risks

#### Global Running Flag

`satelliteService.js` 仍使用 module-level `running`。多用户并发时会形成全局锁，而不是 user-scoped lock。

建议后续改为：

```text
Map<userId, RunLock>
```

#### In-Memory Trace Store

`runEvents.js` 当前为内存态，进程重启后 trace 丢失。适合开发与短期 debug，不适合长期审计。

建议后续落地 SQLite / Redis / append-only JSONL。

#### OpenClaw Workspace Relink Semantics

`applyLatestProposal()` 已显式传入 per-user skills root 作为 extra root，但 workspace 中已有真实目录时，XHAUS `workspace_link` 可能保留原目录不覆盖。这是上游 link policy，需要后续明确 replace policy。

#### Prompt Injection

Memory / self-cognition / tool result 仍会进入 prompt。虽然入口结构化了，但还没有强制内容分级、安全标签或 untrusted content wrapper。

建议后续将 `system_blocks` 标注 trust level：

```json
{
  "type": "memory",
  "trust": "user_persisted_untrusted",
  "content": "..."
}
```

#### Tool Injection

用户创建/安装 skills 的 API 仍然可以影响 runtime。Phase 5 解决 Satellite 自动生效，但手动 skill install 仍需要权限、审核、签名或 sandbox policy。

## 9. Backups

本次实施前保留了原始/阶段副本：

```text
/home/ubuntu/meituan/codex_backups/20260705_050716_agent_harness_phase1/
```

关键备份包括：

- 原始 `chat.js`
- 原始 `builtinSkillExecutor.js`
- Phase 2 state
- Phase 3 state
- Phase 4 Satellite state：
  - `XHUAS_WEBPAGE/backend/src/services/agent_harness_phase4_satellite_state/satelliteService.js`
  - `XHUAS_WEBPAGE/backend/src/routes/agent_harness_phase4_satellite_state/xhaus.js`

## 10. Verification

已执行验证：

```bash
node --check src/services/satelliteService.js
node --check src/routes/xhaus.js
node --check src/routes/chat.js
npm run lint
npm test
```

额外验证：

```bash
node -e "require('./src/services/satelliteService'); require('./src/routes/xhaus'); console.log('satellite_xhaus_require_ok')"
```

结果：

- 语法检查通过。
- 后端 lint 通过。
- Fusion 现有测试通过。
- Satellite proposal guard 用例通过。
- `require()` 级别加载通过。

备注：`require()` 时出现 Redis fallback：

```text
redis_fallback_memory connect EPERM 127.0.0.1:6379
```

这是当前环境下 Redis 不可达触发的已有内存降级逻辑，不是本次 Harness 改动引入的失败。

## 11. Recommendations

### 11.1 Next Architecture Step

建议下一步把 Harness 从 module function 进一步收敛为显式 `RunContext` / `RunController` object：

```text
RunContext
  - traceId
  - taskId
  - user/session
  - agent/persona
  - input
  - envelope
  - cancellation signal

RunController
  - loadContext()
  - maybeRunTool()
  - buildPrompt()
  - callModel()
  - persist()
  - emit()
```

这样可以降低跨函数隐式参数传递，并为 replay/eval 做准备。

### 11.2 Tool Contract

为 `xhausTools` 定义稳定 contract：

```ts
interface ToolAdapter {
  id: string;
  match(input: ToolInput): MatchResult;
  execute(input: ToolInput, context: ToolContext): Promise<ToolResult>;
}
```

当前 JS 实现已经接近该形态，但还没有 schema validation。

### 11.3 Prompt Policy

建议对 `PromptEnvelope.system_blocks` 加入：

- `source`
- `trust`
- `ttl`
- `max_chars`
- `injection_guard`

这能把 memory/tool/fusion/self-cognition 的 prompt 权限分开。

### 11.4 Persistent Observability

将 `runEvents` 从 memory store 迁移到可持久化事件流：

```text
run_events.jsonl
or SQLite run_events table
```

并在前端提供 task trace panel。

### 11.5 Satellite Review UI

Phase 5 已提供 backend API，但还需要 UI 层：

- proposal list
- staged skill diff
- staged identity diff
- approve / reject / apply
- backup restore

## 12. Final State

当前系统已具备以下 Harness 能力：

- 中央 run controller
- agent directory
- context manager
- structured prompt envelope
- tool registry boundary
- task streaming bridge
- run trace event bus
- explicit Satellite proposal/apply lifecycle

剩余主要工作是把这些能力产品化为稳定 API contract、持久化审计、前端 review UI，以及更严格的 prompt/tool security policy。
