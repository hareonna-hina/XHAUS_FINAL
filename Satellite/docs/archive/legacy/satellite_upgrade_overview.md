# Satellite 元技能系统升级纵览

> 历史归档：这是早期升级路线，不代表当前模块、目录或 CLI。当前说明见 `../../../README.md` 与 `../../satellite_final_architecture.md`。

本文档用于阶段 1 的架构梳理和后续十阶段改造对齐。当前 Satellite 项目根目录为：

`/Users/sorcerer/AI/取完队名就享福了/20260630-XHAUS-main/Satellite`

本轮只建立总体纵览，不实现 SQLite 行为数据库、Context Engine、Skill Forge、Evaluation 或 Shadow 模式。

## 1. 当前系统概况

当前 Satellite 是一个双层、四阶段的 MetaSkill 流水线，主要依赖 Markdown Memory、历史日志摘要、Gateway Router 和 Executor Bridge 来判断是否生成或升级 Skill。

当前代码主链路如下：

1. `meta_skill/log_sniffer.py`
   - 默认读取工作区 `memory/` 下的 Markdown 记忆。
   - 可选读取 SQLite `interaction_logs` 表。
   - 清洗为 `timestamp`、`user_intent`、`tools_used`、`assistant_response` 的紧凑 JSON。

2. `meta_skill/gateway_router.py`
   - 使用 LLM 分析最近日志。
   - 输出 `GatewayDecision`：
     - `skill_generation`: `merge | upgrade | ignore`
     - `identity_update`: `update | ignore`
   - 可接收 `skill_gateway.build_skill_catalog()` 生成的已有 Skill 清单，用于粗粒度去重。

3. `meta_skill/executor_bridge.py`
   - 根据 Gateway 的 `compile_instruction` 调用原厂 `init_skill.py` 生成 Skill 骨架。
   - 调用 LLM 生成 `executor.py`。
   - 生成 `manifest.json`。
   - 执行 `quick_validate` 和 Python 语法编译检查。
  - 通过 `stage_identity_update()` 将身份补丁暂存到 `runs/<run-id>/generated-skill/identity_patches.json`。

4. `meta_skill/main_satellite.py`
   - 串联嗅探、研判、暂存和人机确认。
   - 用户确认 `Y` 后将沙盒 Skill 挂载到正式 `skills/`。
   - 将身份补丁合并到 `IDENTITY.md`、`SOUL.md`、`AGENTS.md`、`USER.md`。
   - 用户输入其他文本时，将反馈追加到 `compile_instruction` 并重新生成 Skill。

5. `meta_skill/skill_gateway.py`
   - 运行时发现已有 Skill。
   - 解析 `SKILL.md` frontmatter。
   - 基于触发词和优先级做匹配与仲裁。
   - 可动态导入 `executor.py` 并调用 `run()`。
   - 生成已有 Skill 清单，供 Gateway 去重参考。

## 2. 当前主要问题

1. 当前状态感知不足：系统主要看历史 Markdown 或简化日志，缺少当前任务上下文、当前项目、打开文件、近期工具调用序列等结构化状态。
2. 长期画像依赖 Markdown Memory：用户偏好、长期项目和兴趣缺少带证据、可重算、可统计的结构化来源。
3. 事件采集粒度不足：`log_sniffer` 输出的是压缩后的日志摘要，不是不可覆盖的原始行为事件。
4. 缺少结构化工作流数据库：工具调用顺序、执行结果、失败、回退和 Skill 使用记录没有统一落库。
5. 重复工作流识别不稳定：当前 Gateway 主要由 LLM 从近几天日志里判断，缺少频率、成功率、稳定性和价值评分。
6. 一次性任务容易误触发：当前 `merge | upgrade | ignore` 的决策空间太窄，缺少 `continue observing` 或 `candidate only` 状态。
7. Skill 生成过于直接：Gateway 可直接给出 `compile_instruction`，Executor Bridge 直接生成 `executor.py`，缺少 SkillSpec 中间层。
8. Skill 包不完整：当前重点生成 `SKILL.md`、`manifest.json`、`executor.py`，缺少系统化的 eval cases、权限说明、触发边界、回滚策略和版本元数据。
9. 评估不足：当前主要验证 `SKILL.md` 合规和 `executor.py` 可编译，没有验证是否真正解决用户任务。
10. 反馈闭环不足：缺少 Skill 实际使用效果、误触发、失败率、用户修改、版本升级、回滚和淘汰机制。
11. 相似 Skill 检查偏弱：已有 `skill_gateway` 的清单去重，但缺少基于语义、触发边界、工具序列和历史效果的相似度检查。
12. 新系统容错边界需要明确：后续引入数据库、候选系统、评估流水线后，任何组件故障都不能阻断原有通用 Agent 流程。

## 3. 最终目标

升级后的 Satellite 应当形成完整闭环：

用户行为采集 -> 当前任务与长期画像理解 -> 重复工作流发现 -> Skill 候选生成 -> Gateway 能力决策 -> SkillSpec 结构化设计 -> Skill Forge 生成 -> 自动评估与历史回放 -> Shadow 灰度运行 -> 使用反馈、升级和回滚

最终能力目标：

1. 感知用户当前正在做什么，包括当前请求、项目、文件、工具调用和上下文状态。
2. 识别长期项目、兴趣、偏好和使用习惯，并为每条画像保留证据。
3. 分析常用工具和工具调用顺序，沉淀为可查询的工作流模式。
4. 发现重复、稳定、可验证且值得自动化的工作流。
5. 在 Gateway 中判断直接回答、使用已有 Skill、组合 Skill、继续观察、创建新 Skill 或升级旧 Skill。
6. 先生成 Skill Candidate，再生成 SkillSpec，最后由 Forge 生成完整 Skill 包。
7. 使用静态检查、Trigger 测试、单元测试、历史任务回放、必要的 LLM Judge、风险和权限检查验证 Skill。
8. Shadow 灰度运行新 Skill，先观察效果，再进入 Active。
9. 记录 Skill 的使用效果、失败、误触、用户修改和回滚。
10. 优先升级已有 Skill，避免无限创建相似能力。

## 4. 十阶段路线

| 阶段 | 名称 | 目标产物 | 说明 |
| --- | --- | --- | --- |
| 1 | 梳理现有架构和职责边界 | 本纵览文档、模块边界说明 | 明确旧链路、风险和后续落点 |
| 2 | 建立 SQLite 行为数据库 | 行为事件库 schema、迁移脚本、读写接口 | 存原始事件、工具调用、Skill 调用、结果和错误 |
| 3 | 将 log_sniffer 升级为行为事件采集器 | Event Collector | 从摘要嗅探升级为结构化事件采集，保留旧接口 |
| 4 | 建立当前状态与长期画像感知引擎 | Context Engine、Profile Store | 当前任务、项目、偏好、兴趣、习惯都带证据 |
| 5 | 建立重复工作流发现与 Skill Candidate 系统 | Workflow Miner、Candidate Repository | 候选只进入 Candidate，不直接生成 Skill |
| 6 | 重构 Gateway Router 决策逻辑 | Capability Decision | 支持直接回答、已有 Skill、组合、观察、新建、升级、回退 |
| 7 | 建立 SkillSpec 中间层 | SkillSpec schema、builder、validator | 禁止从一句自然语言直接生成 executor.py |
| 8 | 将 Executor Bridge 升级为 Skill Forge Pipeline | Forge Pipeline、完整 Skill 包 | 从 SkillSpec 生成代码、文档、manifest、测试和权限说明 |
| 9 | 建立自动评估、历史回放与 Shadow 模式 | Evaluation Harness、Replay、Shadow Runner | 编译通过只是最低门槛，必须验证任务效果 |
| 10 | 建立使用反馈、版本升级、回滚和淘汰闭环 | Feedback Store、Version Manager、Rollback Policy | 用真实使用结果驱动升级、回滚和淘汰 |

## 5. 新系统总架构

新架构按“先感知，再决策，最后生成 Skill”组织。原始事件和推断结论必须分离。

```mermaid
flowchart TD
    U["User Interaction"] --> EC["Behavior Event Collector"]
    T["Tool Calls"] --> EC
    SRun["Skill Calls"] --> EC
    R["Execution Results / Errors / Fallbacks"] --> EC

    EC --> DB[("SQLite Behavior DB<br/>raw events, tool events, skill runs")]
    MM["Markdown Memory<br/>stable human-readable facts"] --> CE["Context Engine"]
    DB --> CE

    CE --> CS["Context Snapshot<br/>current task, project, preferences, habits"]
    DB --> WM["Workflow Miner"]
    WM --> WP["Workflow Patterns"]
    WP --> CAND["Skill Candidate System"]
    CS --> CAND
    SR["Skill Registry"] --> DUP["Similarity / Duplicate Checker"]
    CAND --> DUP
    DUP --> GW["Gateway Router<br/>Capability Decision"]
    CS --> GW
    SR --> GW

    GW -->|"direct response"| Agent["General Agent"]
    GW -->|"use / compose"| SkillGateway["Runtime Skill Gateway"]
    GW -->|"observe only"| DB
    GW -->|"new / upgrade"| SPEC["SkillSpec Builder"]

    SPEC --> FORGE["Skill Forge Pipeline"]
    FORGE --> EVAL["Evaluation + Historical Replay"]
    EVAL --> SHADOW["Shadow Mode"]
    SHADOW --> ACTIVE["Active Skill"]
    ACTIVE --> FB["Usage Feedback"]
    FB --> DB
    FB --> UPG["Version Upgrade / Rollback / Retirement"]
    UPG --> SR
```

## 6. 模块职责划分

### 6.1 现有模块

| 模块 | 当前职责 | 升级后职责 |
| --- | --- | --- |
| `log_sniffer.py` | 读取 Markdown 或 SQLite，输出紧凑日志 JSON | 保留旧接口，逐步升级为结构化 Event Collector 的兼容入口 |
| `gateway_router.py` | 让 LLM 判断 `merge | upgrade | ignore` 和身份补丁 | 改为 Capability Decision Center，消费 Context、Candidate、Registry 和 Feedback |
| `executor_bridge.py` | 脚手架、生成 `executor.py`、编译检查、暂存身份补丁 | 演进为 Skill Forge Pipeline 的兼容外壳，不再直接接收一句自然语言需求 |
| `skill_gateway.py` | 发现、匹配、仲裁、调用已有 Skill，生成去重清单 | 成为 Runtime Skill Registry 和 Invocation Gateway 的一部分，记录调用结果 |
| `main_satellite.py` | 串联四阶段、人机确认、挂载和身份文件合并 | 成为周期调度器和兼容入口，逐步调用新 DB、Context、Candidate、Spec、Forge、Eval |

### 6.2 新增目标模块

| 目标模块 | 职责 |
| --- | --- |
| Behavior Event Collector | 采集用户交互、工具调用、Skill 调用、结果、错误和回退，写入原始事件表 |
| SQLite Behavior DB | 保存细粒度原始事件、推断结论、工作流统计、候选、Skill 运行结果和评估记录 |
| Context Engine | 从 DB 和 Markdown Memory 生成当前任务状态、长期画像、偏好、兴趣和项目快照 |
| Workflow Miner | 分析工具序列、输入输出形状、频率、成功率和稳定性，发现重复工作流 |
| Skill Candidate System | 生成候选、打分、去重、风险初筛，候选默认不自动生成 Skill |
| Similarity Checker | 比对已有 Skill 的触发词、描述、工具链、输入输出和历史表现，优先建议升级 |
| SkillSpec Builder | 将批准的 Candidate 或明确需求转成结构化 SkillSpec |
| Skill Forge Pipeline | 基于 SkillSpec 生成完整 Skill 包、测试、文档、权限说明和版本信息 |
| Evaluation Harness | 做静态检查、Trigger 测试、单元测试、历史回放、LLM Judge 和权限风险检查 |
| Shadow Runner | 在不影响主流程的情况下灰度运行新 Skill，比较 Agent 原答案和 Skill 输出 |
| Feedback Store | 记录实际使用、成功、失败、误触、用户修改、手动禁用和回滚 |
| Version Manager | 管理 Skill 版本、升级、回滚、弃用和淘汰 |

## 7. 数据流

### 7.1 当前数据流

```mermaid
flowchart LR
    M["Markdown Memory / optional SQLite logs"] --> LS["log_sniffer.sniff"]
    LS --> JSON["compact logs JSON"]
    SG["skill_gateway.build_skill_catalog"] --> GR["gateway_router.evaluate_habits"]
    JSON --> GR
    GR --> DEC["GatewayDecision<br/>skill_generation + identity_update"]
    DEC --> EB["executor_bridge.generate_skill_to_staging"]
    DEC --> ID["stage_identity_update"]
    EB --> STAGE[".satellite/runs/<run-id>/generated-skill/{skill}"]
    ID --> PATCH["identity_patches.json"]
    STAGE --> MAIN["main_satellite interaction loop"]
    PATCH --> MAIN
    MAIN -->|"Y"| LIVE["live skills/ + identity files"]
    MAIN -->|"N"| DROP["clear staging"]
    MAIN -->|"feedback"| EB
```

### 7.2 目标数据流原则

1. 原始事件只追加，不随意覆盖。
2. 推断结论可重算，并必须指向 `evidence_ids`。
3. Markdown Memory 不删除，只保存稳定、长期有效、适合人类阅读的信息。
4. SQLite 保存细粒度事件、工具调用、统计、证据和 Skill 运行结果。
5. Gateway 不直接生成代码，只输出能力决策。
6. Forge 只能消费 SkillSpec，不能直接消费一句自然语言需求。
7. Evaluation 和 Shadow 失败时，Skill 不进入 Active。
8. 新组件异常时安全回退到原有通用 Agent 或旧 Satellite 兼容流程。

## 8. Skill 生命周期

```mermaid
stateDiagram-v2
    [*] --> Observed: raw behavior events
    Observed --> Candidate: repeated workflow passes minimum evidence
    Candidate --> Observing: insufficient frequency / unstable IO / high risk
    Observing --> Candidate: more evidence collected
    Candidate --> Rejected: one-off / low value / unsafe
    Candidate --> Covered: similar existing Skill found
    Covered --> UpgradeCandidate: existing Skill should be upgraded
    Candidate --> ApprovedForSpec: policy approval / explicit user approval
    UpgradeCandidate --> ApprovedForSpec
    ApprovedForSpec --> SkillSpec: structured design
    SkillSpec --> Forge: spec validation passed
    Forge --> Evaluation: package generated
    Evaluation --> Forge: failed checks, repair if allowed
    Evaluation --> Shadow: static, trigger, unit, replay and risk checks passed
    Shadow --> Active: shadow results acceptable
    Shadow --> Rollback: shadow failure or misfire
    Active --> UpgradeCandidate: sustained failures or new evidence
    Active --> Deprecated: low usage / replaced / unsafe
    Rollback --> Candidate: keep evidence, do not activate
    Deprecated --> [*]
    Rejected --> [*]
```

生命周期约束：

1. 一次性任务不能自动进入 `ApprovedForSpec`。
2. `Candidate` 必须记录频率、成功率、价值、稳定性、风险、证据和相似 Skill 检查结果。
3. `SkillSpec` 必须包含触发条件、反触发条件、输入输出、工具、权限、失败策略、评估用例和回滚策略。
4. `Forge` 输出必须是完整 Skill 包，不只是 `executor.py`。
5. `Evaluation` 至少覆盖静态检查、Trigger 测试、单元测试、历史任务回放和权限风险检查。
6. `Shadow` 期间不替代主流程，只记录对比结果。
7. `Active` Skill 必须持续记录使用效果，以支持升级、回滚和淘汰。

## 9. 向后兼容原则

1. 保留 `main_satellite.py` 作为兼容入口，直到新调度器稳定。
2. 保留 `log_sniffer.sniff()`、`serialize_logs()` 等旧 API，在内部逐步改接结构化事件库。
3. 保留 `gateway_router.evaluate_habits()` 兼容旧调用，同时新增结构化 `decide_capability()` 或等价接口。
4. 保留 `executor_bridge.generate_skill_to_staging()`，但后续只允许由 SkillSpec 驱动。
5. 保留 `skill_gateway` 的发现、匹配、调用能力，逐步扩展为注册表和反馈记录器。
6. Markdown Memory 继续存在，不迁移、不删除、不作为细粒度事件库。
7. 任一新模块失败时，不影响用户当前请求；应记录错误并回退到通用 Agent 或旧流程。
8. 每阶段都必须带自动测试，测试范围随风险扩大。

## 10. 风险控制原则

1. 禁止从一句自然语言需求直接生成 `executor.py`。
2. 禁止只因代码能编译就安装 Skill。
3. 禁止一次性任务自动生成 Skill。
4. 禁止绕过已有 Skill 相似度检查。
5. 禁止无证据写入长期画像。
6. 禁止新系统故障阻断原有请求。
7. 权限必须最小化，并在 SkillSpec 和 manifest 中明确说明。
8. 任何自动写入身份文件、正式 Skill 目录或版本状态的操作都应有人机确认或明确策略。
9. Evaluation 不通过时不能进入 Shadow，Shadow 不通过时不能进入 Active。
10. 回滚必须保留证据、版本和失败原因，不能只删除文件。

## 11. 阶段依赖关系

```mermaid
flowchart TD
    P1["阶段 1<br/>架构梳理"] --> P2["阶段 2<br/>SQLite 行为数据库"]
    P2 --> P3["阶段 3<br/>行为事件采集器"]
    P2 --> P4["阶段 4<br/>Context Engine"]
    P3 --> P4
    P2 --> P5["阶段 5<br/>Workflow + Candidate"]
    P3 --> P5
    P4 --> P5
    P4 --> P6["阶段 6<br/>Gateway 重构"]
    P5 --> P6
    P6 --> P7["阶段 7<br/>SkillSpec"]
    P7 --> P8["阶段 8<br/>Skill Forge"]
    P8 --> P9["阶段 9<br/>Evaluation + Replay + Shadow"]
    P9 --> P10["阶段 10<br/>Feedback + Versioning"]
    P10 --> P4
    P10 --> P5
    P10 --> P6
```

依赖说明：

1. 阶段 2 是结构化闭环的地基，阶段 3 到阶段 10 都依赖可追踪的事件和结果。
2. 阶段 4 依赖阶段 2 和阶段 3，因为画像必须有证据来源。
3. 阶段 5 依赖行为事件、工具序列和 Context Snapshot。
4. 阶段 6 依赖 Candidate 和 Context，但必须保留旧 Gateway 兼容路径。
5. 阶段 7 是阶段 8 的硬前置，Forge 不应再直接消费自然语言需求。
6. 阶段 9 是 Active 前的硬门槛，编译检查只是其中一项。
7. 阶段 10 的反馈会反哺 Context、Candidate 和 Gateway，形成闭环。

## 12. 下一阶段进入条件

进入阶段 2 前，需要先确定：

1. SQLite 文件默认位置、迁移策略和备份策略。
2. 原始事件表和推断结论表的边界。
3. 事件 ID、时间戳、session、project、tool_call、skill_run 的统一命名。
4. 隐私和脱敏策略，尤其是工具参数、文件路径、外部服务返回值。
5. 旧 `log_sniffer` 输出和新事件库之间的兼容方式。
6. 测试策略，包括空库、损坏库、并发写入、schema migration 和回退路径。
