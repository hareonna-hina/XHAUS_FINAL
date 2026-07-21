# Satellite 当前架构与职责边界

> 历史归档：这是阶段 1 快照，不代表当前模块、目录或 CLI。当前说明见 `../../../README.md` 与 `../../satellite_final_architecture.md`。

本文档是 Satellite 改造计划阶段 1 的现状梳理。分析对象以当前指定根目录为准：

`/Users/sorcerer/AI/取完队名就享福了/20260630-XHAUS-main/Satellite`

本阶段只描述现状，不实现新数据库、Context Engine、Candidate、Forge 或 Evaluation。

## 1. 当前目录结构

当前 Satellite 目录：

```text
Satellite/
  .gitignore
  README.md
  SKILL.md
  docs/
    satellite_upgrade_overview.md
  meta_skill/
    log_sniffer.py
    gateway_router.py
    executor_bridge.py
    skill_gateway.py
    main_satellite.py
    meta_skill_plan.md
    test_log_sniffer.py
    test_gateway_router.py
    test_executor_bridge.py
    test_skill_gateway.py
    test_main_satellite.py
```

外围调用方主要位于：

```text
20260630-XHAUS-main/
  XHAUS_WEBPAGE/backend/src/routes/chat.js
  XHAUS_WEBPAGE/backend/src/routes/xhaus.js
  XHAUS_WEBPAGE/backend/src/services/openclawClient.js
  XHAUS_MINIPROGRAMM/backend/src/routes/chat.js
  XHAUS_MINIPROGRAMM/backend/src/routes/xhaus.js
  XHAUS_MINIPROGRAMM/backend/src/services/openclawClient.js
```

注意：当前 `chat.js` 和 `xhaus.js` 引用了 `historyArchiveService`、`identityService`、`satelliteService`、`taskService`、`projectPaths`、`xhausSelection`、`config/env`、`utils/*` 等模块，但这些实现文件不在当前 `backend/src` 快照中。文档将这些视为“存在调用点，但实现缺失或不在当前仓库快照”的外部依赖。

## 2. 当前真实执行链路

### 2.1 普通聊天请求链路

当前网页/小程序后端的聊天链路大致如下：

1. 用户通过 `/chat` 提交消息。
2. `routes/chat.js` 验证 token 和 session。
3. `loadSelfCognitionContext()` 从 `self_cognition` 目录读取 Markdown 长期记忆，拼入 system prompt。
4. 可选调用 `builtinSkillExecutor.maybeExecute()`。当前 `XHAUS_WEBPAGE` 中只有备份文件，正式实现缺失；`XHAUS_MINIPROGRAMM` 的 chat 路由未看到 builtin skill executor。
5. `openclawClient.chatCompletions()` 调用 OpenClaw：
   - 优先使用 `OPENCLAW_CHAT_COMPLETIONS_URL` 的 HTTP `/v1/chat/completions`。
   - 如果 HTTP 未配置或失败，则调用 `frontend_chat_bridge.py` 走 OpenClaw Gateway WebSocket。
6. 回复完成后，`historyArchive.appendConversation()` 归档对话。
7. `satelliteService.maybeRun("chat_completed", userId)` 可能触发 Satellite 自动运行。当前 `satelliteService` 源码缺失，无法确认实际策略。

```mermaid
flowchart TD
    User["User / Frontend"] --> Chat["routes/chat.js POST /chat"]
    Chat --> Auth["verify token + load session"]
    Auth --> Memory["load self_cognition Markdown"]
    Memory --> Builtin["builtinSkillExecutor.maybeExecute<br/>(WEBPAGE implementation missing in snapshot)"]
    Builtin -->|"direct reply"| Task["taskService stream result"]
    Builtin -->|"no direct reply"| OC["openclawClient.chatCompletions"]
    OC -->|"HTTP configured"| HTTP["OpenClaw HTTP /v1/chat/completions"]
    OC -->|"fallback"| Bridge["frontend_chat_bridge.py"]
    Bridge --> WSGW["OpenClaw Gateway WebSocket"]
    HTTP --> Done["assistant text"]
    WSGW --> Done
    Done --> Archive["historyArchive.appendConversation"]
    Archive --> SatMaybe["satelliteService.maybeRun"]
```

### 2.2 Satellite 手动/自动运行链路

Satellite 自身完整周期由 `meta_skill/main_satellite.py` 串联：

1. `run_satellite_cycle()` 调用 `log_sniffer.sniff()`。
2. `log_sniffer` 默认读取 Markdown Memory，或可选读取 SQLite `interaction_logs`。
3. 清洗输出 `SnifferResult.json`，即紧凑日志 JSON。
4. `main_satellite` 调用 `skill_gateway.build_skill_catalog()`，把已有 Skill 清单作为 `extra_user_context` 注入 Gateway。
5. `gateway_router.evaluate_habits()` 调用 LLM，产出 `GatewayDecision`。
6. 若 `skill_generation.action in {"merge", "upgrade"}`，调用 `executor_bridge.generate_skill_to_staging()`。
7. 若 `identity_update.action == "update"`，调用 `executor_bridge.stage_identity_update()`。
8. `_interaction_loop()` 等待用户输入：
   - `Y`：合并身份文件，移动沙盒 Skill 到正式目录，清空 staging。
   - `N`：清空 staging。
   - 其他文本：追加为反馈，重新生成 Skill。

```mermaid
flowchart LR
    M["Markdown Memory<br/>or SQLite interaction_logs"] --> LS["log_sniffer.sniff"]
    LS --> J["SnifferResult.json"]
    Skills["live skills dir"] --> Cat["skill_gateway.build_skill_catalog"]
    J --> GR["gateway_router.evaluate_habits"]
    Cat --> GR
    GR --> D["GatewayDecision"]
    D -->|"merge / upgrade"| EB["executor_bridge.generate_skill_to_staging"]
    D -->|"identity update"| Patch["stage_identity_update"]
    EB --> Stage[".satellite/runs/<run-id>/generated-skill/{skill}"]
    Patch --> PatchFile["identity_patches.json"]
    Stage --> Loop["main_satellite._interaction_loop"]
    PatchFile --> Loop
    Loop -->|"Y"| Live["move to live skills + merge identity files"]
    Loop -->|"N"| Drop["clear staging"]
    Loop -->|"feedback"| EB
```

## 3. 核心模块职责

| 模块 | 当前职责 | 当前边界问题 |
| --- | --- | --- |
| `log_sniffer.py` | 读取 Markdown 或 SQLite，清洗为日志摘要 JSON | 既做数据源读取又做 Markdown 解析、工具名启发式抽取和序列化；不是细粒度事件采集器 |
| `gateway_router.py` | LLM 策略判断，输出 `GatewayDecision`，封装 OpenAI-compatible LLM client | 同时承担 schema、prompt、LLM client factory、provider 配置、重试解析；决策粒度只有 `merge/upgrade/ignore` |
| `executor_bridge.py` | 生成 Skill 骨架、写 manifest、调用 LLM 生成 `executor.py`、做 quick_validate 和语法编译 | 直接消费 `compile_instruction`，缺少 SkillSpec；生成、验证、暂存身份补丁集中在一个文件 |
| `skill_gateway.py` | 扫描 `SKILL.md`、触发匹配、优先级仲裁、热加载/禁用/卸载、动态调用 `run()`、生成去重清单 | 是运行时 registry、matcher、loader、invoker、catalog builder 的混合体；无持久化状态 |
| `main_satellite.py` | 串联四阶段、生成报告、人工确认、挂载、身份文件合并 | 同时做调度、文件写入、身份合并、交互循环和异常处理 |
| `openclawClient.js` | 后端调用 OpenClaw HTTP 或 Gateway Bridge | 与 Satellite 不是直接耦合，但普通聊天入口会在归档后调用 `satelliteService.maybeRun()` |

## 4. 当前 Skill 生命周期

```mermaid
stateDiagram-v2
    [*] --> Decision: gateway_router.evaluate_habits
    Decision --> Ignored: action=ignore
    Decision --> Staging: action=merge or upgrade
    Staging --> Scaffold: init_skill.py
    Scaffold --> GenerateExecutor: LLM writes executor.py
    GenerateExecutor --> Validate: quick_validate + syntax compile
    Validate --> HumanReview: print report
    HumanReview --> Mounted: user inputs Y
    HumanReview --> Discarded: user inputs N
    HumanReview --> Regenerate: user feedback
    Regenerate --> GenerateExecutor
    Mounted --> RuntimeDiscover: skill_gateway.discover/load_skill
    RuntimeDiscover --> Invoked: skill_gateway.invoke calls run()
    Ignored --> [*]
    Discarded --> [*]
    Invoked --> [*]
```

当前生命周期没有明确的 Candidate、SkillSpec、Evaluation、Shadow、Active、Deprecated、Rollback 状态。`manifest.json` 固定写入 `version: "0.1.0"`，没有版本迁移、升级记录或回滚索引。

## 5. 当前数据流

### 5.1 log_sniffer 输入输出

输入：

- 默认 Markdown：
  - `memory/YYYY-MM-DD.md`
  - `memory/dreaming/**/*.md`
- 可选 SQLite：
  - 默认库：`WORKSPACE_ROOT / "logs.db"`
  - 默认表：`interaction_logs`
  - 字段：`timestamp`、`user_input`、`assistant_response`、`tool_calls`

输出：

```json
[
  {
    "timestamp": "ISO-8601",
    "user_intent": "用户输入或 Markdown 小节标题",
    "tools_used": [{"name": "tool_name", "args": {}, "result": {}}],
    "assistant_response": "助手回复或 Markdown 小节正文"
  }
]
```

当前可在单条日志内保留 `tools_used` 顺序，但 Markdown 数据源的工具调用来自正则启发式抽取，无法可靠还原真实工具调用参数、结果、耗时、错误和回退。SQLite 数据源如果 `tool_calls` JSON 本身按顺序记录，则可以保留顺序。

### 5.2 当前路径常量实际解析

因为代码注释假设 Satellite 位于 `skills/Satellite/meta_skill/`，但当前项目根为 `20260630-XHAUS-main/Satellite`，默认路径会解析到不完全一致的位置：

| 常量 | 当前实际解析 |
| --- | --- |
| `log_sniffer.WORKSPACE_ROOT` | `/Users/sorcerer/AI/取完队名就享福了` |
| `log_sniffer.DEFAULT_MEMORY_DIR` | `/Users/sorcerer/AI/取完队名就享福了/memory` |
| `log_sniffer.DEFAULT_DB_PATH` | `/Users/sorcerer/AI/取完队名就享福了/logs.db` |
| `executor_bridge.DEFAULT_STAGING_DIR` | `/Users/sorcerer/AI/取完队名就享福了/.satellite/runs/executor-bridge/generated-skill` |
| `main_satellite.LIVE_SKILLS_DIR` | `/Users/sorcerer/AI/取完队名就享福了/20260630-XHAUS-main` |
| `skill_gateway.DEFAULT_USER_SKILLS_DIR` | `/Users/sorcerer/AI/取完队名就享福了/skills` |
| `skill_gateway.DEFAULT_STAGING_DIR` | `/Users/sorcerer/AI/取完队名就享福了/.satellite/runs/runtime-staging/generated-skill` |

这说明后续重构前必须统一“Satellite 根目录、工作区根、正式 Skill 目录、staging 目录、Memory 目录”的配置注入方式。

## 6. 架构问题逐项回答

### 6.1 一个用户请求从进入系统到返回结果经过哪些模块？

普通聊天请求经过 `routes/chat.js`、`sessionService`、`loadSelfCognitionContext()`、可选 `builtinSkillExecutor`、`openclawClient.chatCompletions()`、OpenClaw HTTP 或 WebSocket Bridge、`taskService`、`historyArchive`。完成后可能调用缺失实现的 `satelliteService.maybeRun()`。

Satellite 自进化请求则经过 `main_satellite.run_satellite_cycle()`、`log_sniffer.sniff()`、`skill_gateway.build_skill_catalog()`、`gateway_router.evaluate_habits()`、`executor_bridge.generate_skill_to_staging()`、`stage_identity_update()`、`_interaction_loop()`。

### 6.2 gateway_router 当前有哪些决策分支？

`GatewayDecision.skill_generation.action`：

- `merge`：合并重复工具调用为新 Skill。
- `upgrade`：升级已有 Skill。
- `ignore`：不生成/升级 Skill。

`GatewayDecision.identity_update.action`：

- `update`：写入身份/认知补丁。
- `ignore`：不更新身份/认知。

当前没有直接表达 `use_existing_skill`、`compose_skills`、`record_workflow_only`、`candidate_only`、`shadow`、`rollback` 等状态。

### 6.3 gateway_router 如何读取用户历史和 Memory？

`gateway_router.py` 本身不直接读取历史或 Memory。它只接收 `logs_json` 和可选 `extra_user_context`。历史由 `log_sniffer` 读取，已有 Skill 清单由 `skill_gateway.build_skill_catalog()` 生成后通过 `extra_user_context` 注入。

### 6.4 log_sniffer 当前读取什么数据，输出什么数据？

读取 Markdown Memory 或 SQLite `interaction_logs`，输出 `SnifferResult`，其中 `.cleaned` 是 `CleanedLog` 列表，`.json` 是紧凑 JSON 数组字符串。

### 6.5 executor_bridge 当前如何生成 Skill？

流程是：

1. `_scaffold()` 调用外部 `/opt/homebrew/lib/node_modules/openclaw/skills/skill-creator/scripts/init_skill.py`。
2. `_finalize_skill_md()` 重写 `SKILL.md` frontmatter。
3. `_write_manifest()` 生成 `manifest.json`。
4. `_generate_executor()` 调用 LLM 生成 `executor.py`。
5. `_compile_check()` 用 Python `compile(..., "exec")` 做语法检查。
6. `_validate()` 调用 `quick_validate.validate_skill()`。

### 6.6 当前 Skill 生成了哪些文件？

当前测试和代码要求至少生成：

- `SKILL.md`
- `manifest.json`
- `executor.py`
- `scripts/` 资源目录可能由 `init_skill.py --resources scripts` 生成

身份补丁另写入 staging 根目录的 `identity_patches.json`，不属于单个 Skill 包。

### 6.7 当前 Skill 如何注册、加载和触发？

`skill_gateway.SkillGateway.discover()` 扫描 root 下 `*/SKILL.md`。`_load_skill_record()` 解析 frontmatter 中的 `name`、`description`、`metadata.triggers`、`metadata.priority`。若未声明 triggers，则从 description 提取中文词和英文词。`match()` 根据触发词包含关系打分，`dispatch()` 选最佳，`invoke()` 动态导入 `executor.py` 并调用 `run()`。

### 6.8 quick_validate 或其他验证实际检查了什么？

当前可确认：

- `quick_validate.validate_skill(path)` 检查 Skill 包/`SKILL.md` 合规性，具体实现来自外部 `skill-creator` 脚本目录，不在当前仓库。
- `_compile_check()` 只做 Python 语法编译检查，不执行 Skill 行为。
- 测试额外用 `py_compile.compile()` 验证生成的 `executor.py` 可编译。

没有真实历史任务回放、输入输出断言、权限检查、误触发测试或 LLM Judge。

### 6.9 当前是否存在 Skill 相似度判断？

存在弱去重：`skill_gateway.build_skill_catalog()` 生成已有 Skill 清单，`gateway_router` 的 prompt 要求 LLM 比对清单后避免重复。不存在结构化相似度算法、embedding、工具序列相似度、触发边界比较或历史效果比较。

### 6.10 当前是否存在 Skill 版本管理？

不存在完整版本管理。`manifest.json` 固定写 `version: "0.1.0"`，`skill_gateway` 只做内存启用/禁用和热加载/卸载，不记录版本历史。

### 6.11 当前是否记录 Skill 执行成功率？

不存在。`skill_gateway.invoke()` 调用失败会抛 `SkillInvocationError`，但没有持久化成功率、失败率、耗时或用户反馈。

### 6.12 当前是否能够还原工具调用顺序？

部分可以。SQLite `tool_calls` 字段如果保存有序 JSON 数组，则 `clean_logs()` 会按数组顺序输出。Markdown Memory 只能用正则从文本里启发式提取工具名，不能可靠还原真实顺序、参数、结果和错误。

### 6.13 当前模块之间是否有循环依赖？

生产模块未发现明显循环 import：

- `main_satellite` 导入 `log_sniffer`、`gateway_router`、`executor_bridge`、`skill_gateway`。
- `executor_bridge` 导入 `gateway_router.LLMClient` 和 `OpenAIClient`。
- `gateway_router`、`log_sniffer`、`skill_gateway` 不导入 Satellite 其他生产模块。

但 `executor_bridge -> gateway_router` 是方向不理想的依赖，后续应把 LLM adapter 抽出，避免 Forge 依赖 Gateway。

### 6.14 哪些接口被其他模块调用，不能随意修改？

详见 `docs/satellite_public_interfaces.md`。核心包括 `sniff()`、`fetch_recent_logs_markdown()`、`clean_logs()`、`serialize_logs()`、`evaluate_habits()`、`make_llm_client()`、`generate_skill_to_staging()`、`stage_identity_update()`、`normalize_patches()`、`SkillGateway` 系列方法、`build_skill_catalog()`、`run_satellite_cycle()`。

### 6.15 哪些职责集中在单个文件中，需要后续拆分？

- `gateway_router.py`：schema、prompt、LLM provider 配置、client、重试、解析、策略决策混在一起。
- `executor_bridge.py`：脚手架、代码生成、manifest、验证、身份补丁 staging 混在一起。
- `main_satellite.py`：调度、人机交互、文件安装、身份合并、回炉重构混在一起。
- `skill_gateway.py`：registry、matcher、loader、invoker、catalog builder 混在一起。
- `log_sniffer.py`：Markdown 解析、SQLite 查询、清洗、序列化、工具启发式抽取混在一起。

## 7. 测试目录和测试框架

当前没有 pytest 配置文件。测试是每个 `test_*.py` 自带 `main()` 的脚本式测试，使用 `assert` 和 mock client。README 建议：

```bash
cd Satellite/meta_skill
.venv/bin/python test/test_log_sniffer.py
.venv/bin/python test/test_gateway_router.py
.venv/bin/python test/test_executor_bridge.py
.venv/bin/python test/test_skill_gateway.py
.venv/bin/python test/test_main_satellite.py
```

测试覆盖：

- Markdown Memory 解析和窗口过滤。
- Gateway Pydantic schema、LLM 重试、字符串 patch 向后兼容、LLM provider factory。
- Executor Bridge 三件套生成、编译、自愈、身份补丁 staging。
- SkillGateway 发现、匹配、优先级、热加载、禁用、卸载、调用、去重清单。
- Main Satellite 全流程 mock、身份文件路由、去重追加、空日志和忽略分支。

