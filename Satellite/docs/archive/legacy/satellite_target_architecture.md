# Satellite 目标架构与职责边界

> 历史归档：这是早期目标草案，不代表当前模块、目录或 CLI。当前说明见 `../../../README.md` 与 `../../satellite_final_architecture.md`。

本文档定义 Satellite 后续重构的目标模块边界。它描述的是阶段 2 之后逐步演进的目标，不表示当前代码已经实现。

## 1. 目标目录结构

建议后续保持旧入口兼容，同时新增清晰分层：

```text
Satellite/
  docs/
  meta_skill/
    main_satellite.py              # 兼容入口/周期调度，逐步变薄
    log_sniffer.py                 # 兼容入口，内部委托 telemetry collector
    gateway_router.py              # 能力决策，保留 evaluate_habits 兼容适配
    executor_bridge.py             # 兼容入口，后续委托 forge pipeline
    skill_gateway.py               # 兼容入口，后续委托 registry/runtime
    telemetry/
      event_collector.py
      event_normalizer.py
      tool_call_parser.py
      redaction.py
    memory/
      sqlite_store.py
      migrations/
      repositories.py
      markdown_memory.py
    context/
      context_snapshot.py
      current_task_detector.py
      project_tracker.py
      preference_extractor.py
      habit_analyzer.py
    candidate/
      workflow_miner.py
      candidate_detector.py
      duplicate_checker.py
      candidate_repository.py
      candidate_policy.py
    gateway/
      capability_decision.py
      decision_policy.py
      fallback.py
    spec/
      skill_spec.py
      spec_builder.py
      spec_validator.py
    forge/
      forge_pipeline.py
      package_writer.py
      code_generator.py
      manifest_writer.py
    evaluation/
      static_checks.py
      trigger_tests.py
      unit_runner.py
      replay_runner.py
      llm_judge.py
      risk_checker.py
    shadow/
      shadow_runner.py
      comparison_store.py
    feedback/
      usage_recorder.py
      health_metrics.py
      upgrade_signal.py
    registry/
      skill_registry.py
      installer.py
      version_manager.py
      rollback.py
      runtime_invoker.py
    llm/
      client.py
      providers.py
```

## 2. 目标模块职责

| 模块 | 目标职责 | 不应承担 |
| --- | --- | --- |
| `log_sniffer / telemetry` | 采集、解析、标准化事实事件；兼容旧 Markdown/SQLite 读取 | 不推断偏好，不决定是否生成 Skill |
| `memory` | 结构化持久化和查询；管理 SQLite schema、迁移、repository；保留 Markdown Memory 读写适配 | 不做 Gateway 决策，不生成代码 |
| `context` | 从事实事件和 Markdown Memory 推断当前任务、项目、兴趣、偏好、习惯；所有结论带证据 | 不写原始事件，不生成 Skill |
| `candidate` | 发现重复工作流，计算频率、成功率、稳定性、价值和风险，生成 Skill Candidate | 不直接安装 Skill，不直接生成 `executor.py` |
| `gateway_router / gateway` | 能力决策：直接回答、使用已有 Skill、组合 Skill、继续观察、创建新 Skill、升级旧 Skill、回退通用 Agent | 不直接生成代码，不直接写文件 |
| `spec` | 描述 Skill 应该做什么，包括 trigger、anti-trigger、输入输出、工具、权限、失败策略、eval cases、回滚策略 | 不调用 LLM 生成代码，不安装 Skill |
| `forge` | 根据 SkillSpec 生成完整 Skill 包：`SKILL.md`、manifest、executor、tests、docs、permissions | 不绕过 SkillSpec，不决定是否激活 |
| `evaluation` | 验证 Skill 是否有效：静态检查、Trigger 测试、单元测试、历史回放、风险检查、必要的 LLM Judge | 不创建 Candidate，不长期保存画像 |
| `shadow` | 灰度运行新 Skill，对比通用 Agent 和 Skill 输出，不影响主请求结果 | 不直接替换主流程 |
| `feedback` | 记录真实运行效果、成功率、失败率、误触、用户修改、禁用和回滚信号 | 不做安装卸载动作 |
| `registry` | 注册、版本、安装、启用、禁用、回滚、淘汰和运行时调用 | 不挖掘候选，不做画像推断 |
| `llm` | 统一 OpenAI/DeepSeek/OpenClaw 客户端、重试、JSON mode、text mode | 不包含 Gateway 业务 prompt |

## 3. 目标数据流

```mermaid
flowchart TD
    UI["User request / tool call / skill call"] --> TEL["telemetry.event_collector"]
    TEL --> RAW[("memory.sqlite_store<br/>raw_events / tool_events / skill_runs")]

    RAW --> CTX["context engine"]
    MD["Markdown Memory<br/>stable human-readable facts"] --> CTX
    CTX --> SNAP["ContextSnapshot<br/>current task + long-term profile"]

    RAW --> WM["candidate.workflow_miner"]
    WM --> PAT["WorkflowPattern"]
    PAT --> CAND["SkillCandidate"]
    SNAP --> CAND
    REG["registry.skill_registry"] --> DUP["candidate.duplicate_checker"]
    CAND --> DUP

    SNAP --> GW["gateway_router.decide_capability"]
    DUP --> GW
    REG --> GW
    FB["feedback.health_metrics"] --> GW

    GW -->|"DIRECT_RESPONSE"| Agent["General Agent"]
    GW -->|"USE_EXISTING_SKILL"| INV["registry.runtime_invoker"]
    GW -->|"COMPOSE_EXISTING_SKILLS"| INV
    GW -->|"RECORD_WORKFLOW_ONLY"| RAW
    GW -->|"PROPOSE_NEW_SKILL / UPGRADE_EXISTING_SKILL"| SPEC["spec.spec_builder"]

    SPEC --> SV["spec.spec_validator"]
    SV --> FORGE["forge.forge_pipeline"]
    FORGE --> PKG["staged Skill package"]
    PKG --> EVAL["evaluation harness"]
    EVAL -->|"failed"| SPEC
    EVAL -->|"passed"| SHADOW["shadow_runner"]
    SHADOW -->|"accepted"| REG
    SHADOW -->|"rejected"| FB
    INV --> FB
    REG --> FB
    FB --> RAW
```

## 4. 模块依赖方向

目标依赖方向应该单向流动：

```mermaid
flowchart LR
    telemetry --> memory
    memory --> context
    memory --> candidate
    context --> candidate
    context --> gateway
    candidate --> gateway
    registry --> gateway
    gateway --> spec
    spec --> forge
    forge --> evaluation
    evaluation --> shadow
    shadow --> registry
    registry --> feedback
    feedback --> memory
```

允许的反向反馈只通过持久化事件或反馈记录完成，不通过 import 反向依赖。例如 `feedback` 可以写入 DB，`context/candidate/gateway` 下一轮从 DB 读取，但不能让 `context` 直接 import `feedback` 的内部实现。

## 5. 目标状态机

```mermaid
stateDiagram-v2
    [*] --> Observed
    Observed --> Candidate: repeated and valuable
    Candidate --> Observing: evidence insufficient
    Candidate --> CoveredByExisting: similar skill exists
    CoveredByExisting --> UpgradeCandidate: gap detected
    Candidate --> ApprovedForSpec: policy and user approval
    UpgradeCandidate --> ApprovedForSpec
    ApprovedForSpec --> SkillSpec
    SkillSpec --> Forge
    Forge --> Evaluation
    Evaluation --> Forge: repairable failure
    Evaluation --> Rejected: unsafe or ineffective
    Evaluation --> Shadow
    Shadow --> Active
    Shadow --> Rollback
    Active --> UpgradeCandidate: sustained failure or new need
    Active --> Deprecated: low value or replaced
    Rollback --> Observing
    Deprecated --> [*]
    Rejected --> [*]
```

## 6. 目标边界规则

1. `telemetry` 只能保存事实事件，不保存“用户喜欢 X”这类推断结论。
2. `context` 的每条画像必须包含 `evidence_ids`、`confidence`、`frequency`、`first_seen_at`、`last_seen_at`、`source`。
3. `candidate` 只能提出候选，不能直接生成或安装 Skill。
4. `gateway_router` 只返回能力决策，不写文件，不调用 `init_skill.py`，不生成 `executor.py`。
5. `spec` 是 Forge 的唯一输入。Forge 不接受一句自然语言需求直接生成代码。
6. `evaluation` 是进入 Shadow 的硬门槛，编译检查只是最低条件。
7. `shadow` 不影响当前用户请求结果。
8. `registry` 是唯一负责正式安装、启用、禁用、回滚和版本状态的模块。
9. `feedback` 记录真实运行结果，反哺下一轮 Context、Candidate 和 Gateway。
10. 所有新模块异常都必须安全回退到旧流程或通用 Agent。

## 7. 与当前接口的兼容策略

| 当前接口 | 目标处理 |
| --- | --- |
| `log_sniffer.sniff()` | 保留签名，内部逐步接入 `telemetry` 和 `memory` |
| `gateway_router.evaluate_habits()` | 保留为 legacy adapter，新增结构化 capability decision 接口 |
| `executor_bridge.generate_skill_to_staging()` | 保留兼容，但后续新增 SkillSpec 驱动入口 |
| `skill_gateway.SkillGateway` | 保留运行时行为，内部逐步委托 `registry.runtime_invoker` |
| `main_satellite.run_satellite_cycle()` | 保留 CLI/自动运行入口，逐步变成 orchestrator |
| `OpenAIClient / make_llm_client()` | 抽到 `llm/`，原导入路径保留 re-export |

## 8. 阶段 2 数据库应优先复用的组件

1. `log_sniffer.ColumnMap`、`CleanedLog`、`ToolCall`：可作为旧日志导入层的兼容输入。
2. `log_sniffer.fetch_recent_logs_markdown()`：可复用 Markdown Memory 解析逻辑，但应把输出转成原始事件。
3. `log_sniffer._parse_tool_calls()`：可作为 SQLite `tool_calls` JSON 兼容解析。
4. `skill_gateway.SkillRecord` 和 `_load_skill_record()`：可复用 Skill Registry 的初始扫描逻辑。
5. `gateway_router.FilePatch` / `IdentityUpdate`：可复用身份补丁路由语义。
6. `executor_bridge.normalize_patches()`：可复用补丁规整和去重规则。
7. 现有脚本式测试 runner：阶段 2 可先沿用，后续再迁移到统一测试框架。

