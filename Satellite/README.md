# Satellite

Satellite 从 OpenClaw 的近期历史中采集结构化行为事件，识别可复用工作流，并通过可审计的生命周期生成、验收和发布 Skill。

Satellite 也会独立生成 Cognition 提案，用于更新 `IDENTITY.md`、`SOUL.md`、`AGENTS.md` 和 `USER.md`。Cognition 提案不会被转换成 Skill，也不会未经批准直接写入这些文件。

生产运行只有一个入口：

```bash
.venv/bin/python scripts/run_satellite.py run
```

## 1. Satellite 负责什么

Satellite 的主要职责包括：

- 将 Markdown 或旧 SQLite 历史导入结构化 EventStore；
- 记录在线 interaction、工具顺序、执行结果和错误；
- 计算当前任务、活跃项目、稳定兴趣和重复习惯；
- 识别值得自动化的工作流候选；
- 判断应该直接回答、使用已有 Skill、组合 Skill、继续观察、创建或升级 Skill；
- 把候选或显式请求编译成严格的 SkillSpec；
- 生成完整 Skill 包及领域相关的 `executor.py` 和 `SKILL.md`；
- 执行静态检查、权限审计、单元测试、历史回放和离线 Shadow；
- 管理 Skill 的安装、激活、版本、发布、反馈和回滚；
- 在每个阶段写入结构化运行结果和审核报告。

Satellite 不会因为出现一次任务就自动创建 Skill。候选必须满足重复性、稳定性、可验证性和权限风险要求，显式创建请求除外。

## 2. 快速开始

### 2.1 安装依赖

推荐使用 Python 3.11 或更高版本。

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

Python 3.10 会通过 `requirements.txt` 额外安装 `tomli`。

### 2.2 初始化配置

```bash
.venv/bin/python scripts/run_satellite.py config init
.venv/bin/python scripts/run_satellite.py config show --json
.venv/bin/python scripts/run_satellite.py config doctor
```

默认配置文件位于：

```text
~/.openclaw/workspace/.satellite/config.toml
```

也可以通过 `SATELLITE_CONFIG_PATH` 指定其他配置文件。

### 2.3 配置 LLM

使用 DeepSeek：

```bash
export SATELLITE_LLM_PROVIDER=deepseek
export SATELLITE_LLM_API_KEY="$DEEPSEEK_API_KEY"
export SATELLITE_LLM_MODEL=deepseek-chat
export SATELLITE_LLM_BASE_URL=https://api.deepseek.com/v1
export SATELLITE_ALLOW_NETWORK_EXPORT=true
```

使用 OpenAI：

```bash
export SATELLITE_LLM_PROVIDER=openai
export SATELLITE_LLM_API_KEY="$OPENAI_API_KEY"
export SATELLITE_LLM_MODEL=gpt-4o-mini
export SATELLITE_LLM_BASE_URL=https://api.openai.com/v1
export SATELLITE_ALLOW_NETWORK_EXPORT=true
```

使用 OpenClaw 本地 Gateway：

```bash
export SATELLITE_LLM_PROVIDER=openclaw
export OPENCLAW_GATEWAY_TOKEN="<gateway-token>"
export OPENCLAW_GATEWAY_URL=http://127.0.0.1:21658
```

API key 和 Gateway token 只能通过环境变量提供，不得写入 TOML、SkillSpec、日志或命令行参数。

### 2.4 生成一份待审核提案

```bash
RUN_ID="satellite-$(date +%Y%m%d-%H%M%S)"

.venv/bin/python scripts/run_satellite.py run \
  --run-id "$RUN_ID" \
  --proposal-only \
  --registry-dir "$HOME/.openclaw/workspace/.satellite/proposals/$RUN_ID/registry" \
  --result-file "$HOME/.openclaw/workspace/.satellite/proposals/$RUN_ID/result.json"
```

`--proposal-only` 会生成可审核的 Skill/Cognition 提案，但不会激活 Skill、发布运行时目录或修改 Cognition 文档。

## 3. 当前工作流程

```text
Configuration
  → Telemetry ingestion
  → EventStore / Memory
  → Context Snapshot
  → Cognition Proposal
  → Workflow Candidate Selection
  → Capability Decision
  → SkillSpec
  → LLM Implementer / Forge
  → Evaluation
  → Historical Replay
  → Offline Shadow
  → Registry Install
  → User Approval
  → Activation / Runtime Publication
  → Reporting / Feedback
```

关键边界：

- Telemetry 只记录事实事件，不推断偏好；
- Context 和 Candidate 不生成代码；
- Capability Decision 是确定性的，不调用 LLM；
- SkillSpec 描述行为、输入输出、工具、权限和验收标准；
- Forge 负责生成包，Evaluation 和 Shadow 负责决定包是否可用；
- Registry 是版本和 active 状态的事实来源；
- 运行时 Skill 目录是 Registry 中 active 版本的发布副本；
- 未通过门禁或未经批准的版本不得激活和发布。

## 4. 各阶段工作方式与测试

以下命令都从 Satellite 根目录执行。每个测试文件都可以独立运行，不要求 pytest 收集。

### 4.1 Configuration

#### 负责什么

Configuration 解析默认值、配置文件、环境变量和 CLI 覆盖，并把最终配置映射到生命周期各子系统。

配置优先级为：

```text
CLI > ENV > CONFIG_FILE > AUTO_DISCOVERY > DEFAULT
```

#### 输入与输出

| 输入 | 输出 |
| --- | --- |
| `config.toml`、环境变量、CLI 参数 | `SatelliteConfig` |
| workspace 和路径模板 | 解析后的绝对路径 |
| provider/model 和隐私开关 | Forge、Evaluation、Registry 等运行配置 |

#### 主要代码

- `config/models.py`
- `config/defaults.py`
- `config/loader.py`
- `config/resolver.py`
- `config/validator.py`
- `config/wiring.py`
- `config/doctor.py`

#### 如何测试

```bash
.venv/bin/python meta_skill/test/test_config_system.py
.venv/bin/python meta_skill/test/test_llm_code_generation.py
```

#### 通过标准

- 配置优先级正确；
- 路径引用和自动发现结果正确；
- 无效阈值或危险路径组合被拒绝；
- doctor 不输出 API key 或 token；
- LLM client 正确调用 OpenAI-compatible `/chat/completions`；
- 显式空环境不会意外读取宿主机凭据。

### 4.2 Telemetry Ingestion 与 EventStore

#### 负责什么

Telemetry 将 Markdown、旧 SQLite 或在线任务转换成统一 interaction/tool 事件。持久化前会进行脱敏、结果分类、项目解析和稳定 ID 去重。

#### 输入与输出

| 输入 | 输出 |
| --- | --- |
| `memory/*.md` 或旧 SQLite 表 | `InteractionEvent` |
| 在线任务和工具调用 | 有序 `ToolEvent` |
| 执行结果、错误和 fallback | 结构化 `result_status` |

Markdown 和旧 SQLite 摘要可作为 Implementer 的历史案例，但不会伪造成带虚构字段的可执行 replay 输入。

#### 主要代码

- `meta_skill/telemetry/`
- `meta_skill/memory/`

#### 如何测试

```bash
.venv/bin/python meta_skill/test/test_telemetry_ingestion.py
.venv/bin/python meta_skill/test/test_telemetry_event_collector.py
.venv/bin/python meta_skill/test/test_memory_store.py
```

#### 通过标准

- 重复导入不会产生重复事件；
- 多个工具调用保持原始顺序；
- Secret、邮箱、电话和用户路径被脱敏；
- SQLite 事务失败时能回滚；
- 数据库不可用时返回可诊断的降级结果；
- 只有真实保存的 `replay_input` 才能用于历史回放。

### 4.3 Context Snapshot

#### 负责什么

Context 从 EventStore 计算当前任务、活跃项目、稳定兴趣、重复习惯和用户明确表达的偏好事实。

#### 输入与输出

| 输入 | 输出 |
| --- | --- |
| Interaction/Tool/Project 事件 | `ContextSnapshot` |
| 时间窗口和置信度阈值 | 当前、稳定、下降和低置信度信号 |

#### 主要代码

- `meta_skill/context/context_aggregator.py`
- `meta_skill/context/current_focus_detector.py`
- `meta_skill/context/project_tracker.py`
- `meta_skill/context/interest_analyzer.py`
- `meta_skill/context/habit_analyzer.py`

#### 如何测试

```bash
.venv/bin/python meta_skill/test/test_context_engine.py
```

#### 通过标准

- 当前任务和活跃项目识别正确；
- 相似项目按阈值合并；
- 一次性主题不会成为稳定兴趣；
- 重复行为能够形成 habit；
- 时间衰减和低置信度标记正确；
- 数据库异常只产生 degraded snapshot，不伪造事实。

### 4.4 Cognition Proposal

#### 负责什么

Cognition 根据稳定信号生成对四个 Cognition 文档的结构化建议。它与 Skill 生成相互独立。

#### 输入与输出

| 输入 | 输出 |
| --- | --- |
| `ContextSnapshot`、evidence 和阈值 | `CognitionProposal` 列表 |
| 用户批准结果 | 去重后的文档修改或无写入 |

#### 主要代码

- `meta_skill/cognition/cognition_orchestrator.py`

#### 如何测试

```bash
.venv/bin/python meta_skill/test/test_cognition_orchestrator.py
```

#### 通过标准

- 提案只路由到允许的四个文档；
- 低置信度信号不会产生提案；
- 重复提案不会重复写入；
- 写入前创建备份；
- 任一文件写入中断时恢复全部文档。

### 4.5 Workflow Candidate Selection

#### 负责什么

Candidate 模块从重复 interaction 和工具序列中发现工作流，计算自动化价值、稳定性、可验证性、已有 Skill 重叠和权限风险。

#### 输入与输出

| 输入 | 输出 |
| --- | --- |
| EventStore、Context、工具序列 | Workflow Pattern |
| Pattern、已有 Skill 和评分策略 | 排序后的 Candidate |

#### 主要代码

- `meta_skill/candidate/workflow_miner.py`
- `meta_skill/candidate/sequence_analyzer.py`
- `meta_skill/candidate/candidate_detector.py`
- `meta_skill/candidate/candidate_ranker.py`
- `meta_skill/candidate/candidate_policy.py`
- `meta_skill/candidate/duplicate_checker.py`

#### 如何测试

```bash
.venv/bin/python meta_skill/test/test_candidate_system.py
```

#### 通过标准

- 三次相似任务可以形成工作流候选；
- 一次性任务不会形成候选；
- 工具链和可选步骤能够被识别；
- 已有 Skill 完整覆盖时不重复创建；
- 高权限风险候选被拒绝；
- 重复执行不会产生重复 Candidate。

### 4.6 Capability Decision

#### 负责什么

Capability Decision 根据当前请求、候选、Context 和已有 Skill，选择本次运行应该执行的动作。

支持的决策包括：

- 直接回答；
- 使用一个已有 Skill；
- 组合多个已有 Skill；
- 继续观察，不生成 Skill；
- 创建新 Skill；
- 升级已有 Skill；
- 回退到通用处理。

#### 输入与输出

| 输入 | 输出 |
| --- | --- |
| 当前请求、候选、Context、已有 Skill | `CapabilityDecision` |

#### 主要代码

- `meta_skill/gateway_router.py`

#### 如何测试

```bash
.venv/bin/python meta_skill/test/test_gateway_capability_decision.py
```

#### 通过标准

- 各种决策类型具有确定性结果；
- 数据库或 Context 异常时安全回退；
- 显式创建请求可以绕过最低重复次数，但不能绕过后续安全门禁；
- Candidate 与已有 Skill 的重叠关系参与决策。

### 4.7 SkillSpec

#### 负责什么

SkillSpec 是 Forge 的权威输入。它把自然语言需求转成可校验的工作流、输入输出、工具、权限、依赖、失败处理和验收标准。

#### 输入与输出

| 输入 | 输出 |
| --- | --- |
| Candidate 或显式创建请求 | `SkillSpec` |
| 已有 Skill 和权限检查结果 | 新建、升级或组合关系 |

#### 主要代码

- `meta_skill/spec/skill_spec.py`
- `meta_skill/spec/spec_builder.py`
- `meta_skill/spec/spec_validator.py`
- `meta_skill/spec/permission_checker.py`
- `meta_skill/spec/existing_skill_matcher.py`

#### 如何测试

```bash
.venv/bin/python meta_skill/test/test_skill_spec.py
```

#### 通过标准

- Trigger 和 anti-trigger 足够具体；
- 输入字段、输出字段和 eval cases 完整；
- 成功标准可以客观验证；
- 工具所需权限已声明且不过量；
- Trigger 冲突被阻断；
- 升级关系包含 base Skill、兼容性和迁移说明。

### 4.8 LLM Implementer 与 Forge

#### 负责什么

Forge 先根据 SkillSpec 构建完整 Skill 包。LLM Implementer 再读取 SkillSpec、Forge 模板和有限历史案例，生成领域相关的 `executor.py` 与 `SKILL.md`。

生成结果写入前必须通过 JSON、Python AST、入口函数、动态执行、权限、依赖、Skill 身份和文档契约检查。

#### 输入与输出

| 输入 | 输出 |
| --- | --- |
| 已校验 SkillSpec | Forge file plan |
| SkillSpec、模板、历史案例 | `executor.py`、`SKILL.md` |
| review/validation failure | 同 adapter 修复结果 |

#### 主要代码

- `meta_skill/llm/openai_compatible.py`
- `meta_skill/forge/llm_implementer.py`
- `meta_skill/forge/llm_forge_adapter.py`
- `meta_skill/forge/implementation_contract.py`
- `meta_skill/forge/forge_orchestrator.py`
- `meta_skill/forge/package_builder.py`

#### 如何测试

```bash
.venv/bin/python meta_skill/test/test_llm_code_generation.py
.venv/bin/python meta_skill/test/test_forge_pipeline.py
```

这些测试使用受控的 fake provider，不需要真实 API key，也不会向外部网络发送数据。

#### 通过标准

- 生成的 executor 实际处理 SkillSpec 示例输入；
- `SKILL.md` 身份、Trigger、anti-trigger 和章节与 SkillSpec 一致；
- 未声明网络、文件写入、Shell 或外部依赖会在写入前被拒绝；
- 历史案例被再次脱敏并限制大小；
- 修复继续使用 LLM adapter，不恢复 Native 模板；
- 失败修复会消耗预算，不会无限循环；
- 默认无 LLM 时 fail-closed，不发布模板 Skill。

### 4.9 Evaluation

#### 负责什么

Evaluation 在执行生成代码前检查包结构、语法、危险调用、依赖、权限和 Trigger。通过静态门禁后，再运行生成包的单元测试和历史回放。

#### 输入与输出

| 输入 | 输出 |
| --- | --- |
| SkillSpec、ForgeResult、Skill 包 | `EvaluationReport` |
| 各项 CheckResult | 聚合分数和 hard gates |

#### 主要代码

- `meta_skill/evaluation/static_checker.py`
- `meta_skill/evaluation/dependency_checker.py`
- `meta_skill/evaluation/permission_auditor.py`
- `meta_skill/evaluation/trigger_evaluator.py`
- `meta_skill/evaluation/unit_test_runner.py`
- `meta_skill/evaluation/replay_runner.py`
- `meta_skill/evaluation/score_aggregator.py`

#### 如何测试

```bash
.venv/bin/python meta_skill/test/test_evaluation_pipeline.py
```

#### 通过标准

- 语法正确但不满足任务的 Skill 被阻断；
- 未声明权限被 hard gate 阻断；
- Trigger 误命中和 anti-trigger 冲突被发现；
- 单元测试失败时不允许进入 Shadow；
- replay 数据不足会被明确记录；
- LLM Judge 不能覆盖静态或权限 hard gate；
- Evaluation report 被写入指定目录和数据库。

### 4.10 Offline Shadow

#### 负责什么

Shadow 在隔离子进程中运行所有选定 eval cases，并比较实际输出、必需字段、成功率、耗时和 baseline。

#### 输入与输出

| 输入 | 输出 |
| --- | --- |
| 已通过 Evaluation 的 Skill 包 | 每个 case 的 `ShadowResult` |
| 多个 ShadowResult | `ShadowAggregate` |

#### 主要代码

- `meta_skill/evaluation/shadow_runner.py`
- `meta_skill/evaluation/evaluation_orchestrator.py`

#### 如何测试

```bash
.venv/bin/python meta_skill/test/test_evaluation_pipeline.py
.venv/bin/python meta_skill/test/test_lifecycle_backend.py
```

#### 通过标准

- Shadow 不修改 baseline 数据；
- case 聚合结果与输入顺序无关；
- 所有 case 都保留独立结果；
- 成功率低于配置阈值时不得安装；
- 不安全权限会在执行前阻断。

### 4.11 Registry Install、Approval、Activation 与 Publication

#### 负责什么

通过 Evaluation 和 Shadow 的版本先安装为 Registry shadow 版本。用户批准后，Registry 切换 active 版本，再把包原子发布到正式 Skill 目录。

#### 输入与输出

| 输入 | 输出 |
| --- | --- |
| Forge、Evaluation、Shadow 结果 | Registry version |
| 用户批准 | active entry 和 runtime publication |
| 发布失败或中断 | Registry/运行时补偿回滚 |

#### 主要代码

- `meta_skill/registry/`
- `meta_skill/lifecycle/lifecycle_orchestrator.py`
- `meta_skill/lifecycle/runtime_publisher.py`
- `meta_skill/lifecycle/result_store.py`

#### 如何测试

```bash
.venv/bin/python meta_skill/test/test_lifecycle_backend.py
.venv/bin/python meta_skill/test/test_feedback_registry_loop.py
```

#### 通过标准

- Registry 安装记录包 digest 和验收报告；
- `proposal-only` 不产生 active 写入；
- 用户拒绝或输入中断时不发布；
- 发布前重新校验包和安装 digest；
- 发布失败时保留当前正常 Skill；
- 激活或 Cognition 写入中断时执行补偿回滚；
- 旧 publication 不会覆盖更新版本。

### 4.12 Reporting 与 Feedback

#### 负责什么

Reporting 把生命周期结果转换成 JSON、Markdown 和 compact 报告。Feedback 记录批准、拒绝、Trigger 修正、真实使用结果和升级信号。

#### 输入与输出

| 输入 | 输出 |
| --- | --- |
| Candidate、Decision、Spec、验收结果 | 结构化报告 |
| 用户反馈和真实 Skill 使用结果 | FeedbackEvent、健康状态和升级候选 |

#### 主要代码

- `meta_skill/reporting/`
- `meta_skill/feedback/`

#### 如何测试

```bash
.venv/bin/python meta_skill/test/test_reporting_system.py
.venv/bin/python meta_skill/test/test_feedback_registry_loop.py
```

#### 通过标准

- 创建、升级、失败和 Shadow 状态正确显示；
- 未确认的 Cognition 建议不会修改文件；
- 报告不泄露 Secret 或用户敏感信息；
- JSON 和 Markdown 报告表达一致；
- 报告写入失败不会破坏已完成的生命周期事务；
- 反馈可以触发升级、回滚或淘汰判断。

### 4.13 Runtime Skill Gateway

#### 负责什么

Runtime Skill Gateway 扫描已发布 Skill，完成触发匹配、优先级仲裁、启用/禁用、热加载和 `executor.py` 调用。

#### 输入与输出

| 输入 | 输出 |
| --- | --- |
| Skill roots 和用户请求 | 匹配的 `SkillRecord` |
| Skill 名称和参数 | `run(*args, **kwargs)` 返回值 |

#### 主要代码

- `meta_skill/skill_gateway.py`

#### 如何测试

```bash
.venv/bin/python meta_skill/test/test_skill_gateway.py
```

#### 通过标准

- Skill 能够被发现和编目；
- Trigger 和优先级仲裁结果正确；
- 禁用或卸载的 Skill 不再匹配；
- executor 能够被动态加载和调用；
- 多个 Skill 的 catalog 可以用于 Candidate 去重。

## 5. 配置方法

### 5.1 配置优先级

```text
CLI > ENV > CONFIG_FILE > AUTO_DISCOVERY > DEFAULT
```

查看所有最终值和来源：

```bash
.venv/bin/python scripts/run_satellite.py config show --json
```

### 5.2 Skill 生成配置

```toml
[skill_generation]
dry_run_by_default = true
auto_install = false
require_user_approval = true
llm_implementation_enabled = true
require_llm_implementation = true
llm_timeout_seconds = 180
llm_max_attempts = 2
max_historical_cases = 5
```

`require_llm_implementation=true` 是默认值。没有可用 LLM 时 Forge 会失败，不会把 Native 合同模板当作领域 Skill 发布。

只有兼容测试或明确的调试场景才应设置：

```toml
require_llm_implementation = false
```

### 5.3 隐私配置

```toml
[privacy]
redact_secrets = true
store_raw_messages = false
store_raw_tool_arguments = false
allow_network_export = false
```

DeepSeek 和 OpenAI 属于外部 provider。只有 `allow_network_export=true` 或 `SATELLITE_ALLOW_NETWORK_EXPORT=true` 时才允许调用。

OpenClaw 本地 Gateway 可以在不启用外部网络导出的情况下使用脱敏历史案例。

### 5.4 路径隔离

生产调用方必须为每个用户或运行显式隔离：

- Registry 目录；
- result 文件；
- staging 目录；
- active Skills 目录；
- Cognition 文档目录；
- 用户历史数据库。

完整字段见 [配置说明](docs/satellite_configuration.md)。

## 6. 运行方式

### 6.1 检查配置

```bash
.venv/bin/python scripts/run_satellite.py config doctor
```

### 6.2 从 Markdown 历史生成提案

```bash
.venv/bin/python scripts/run_satellite.py run \
  --run-id proposal-001 \
  --source markdown \
  --hours 336 \
  --memory "$HOME/.openclaw/workspace/memory" \
  --proposal-only \
  --registry-dir "$HOME/.openclaw/workspace/.satellite/proposals/proposal-001/registry" \
  --result-file "$HOME/.openclaw/workspace/.satellite/proposals/proposal-001/result.json"
```

### 6.3 从旧 SQLite 历史生成提案

```bash
.venv/bin/python scripts/run_satellite.py run \
  --run-id sqlite-proposal-001 \
  --source sqlite \
  --db /path/to/history.db \
  --table interaction_logs \
  --proposal-only \
  --registry-dir /isolated/sqlite-proposal-001/registry \
  --result-file /isolated/sqlite-proposal-001/result.json
```

### 6.4 显式请求创建 Skill

```bash
.venv/bin/python scripts/run_satellite.py run \
  --run-id paper-digest-001 \
  --request "创建一个 Skill，把提供的论文整理成结构化摘要" \
  --proposal-only \
  --registry-dir /isolated/paper-digest-001/registry \
  --result-file /isolated/paper-digest-001/result.json
```

显式创建请求可以绕过 Candidate 的最低重复次数，但仍必须通过 SkillSpec、Forge、Evaluation 和 Shadow。

### 6.5 交互批准并发布

移除 `--proposal-only` 后，生命周期会在发布前请求批准。

```text
[Y]确认激活并发布 | [N]拒绝并保留审计记录
```

只有精确输入 `Y` 才会激活和发布。输入 `N`、EOF、异常或中断都不会发布新版本。

### 6.6 必填运行参数

所有 `run` 调用都必须提供：

- `--registry-dir`：本次运行使用的隔离 Registry root；
- `--result-file`：本次运行的权威 JSON 结果文件。

CLI 不会回退到跨用户或跨运行共享的隐式路径。

## 7. 生成的 Skill 包

Forge 生成以下目录结构：

```text
<workspace>/<skill-name>/
├── SKILL.md
├── manifest.json
├── executor.py
├── CHANGELOG.md
└── tests/
    ├── eval_cases.json
    └── test_executor.py
```

| 文件 | 来源 | 作用 |
| --- | --- | --- |
| `SKILL.md` | LLM Implementer | 描述真实行为、触发边界、输入输出、权限和限制 |
| `executor.py` | LLM Implementer | 提供 `run(**kwargs)` 领域实现 |
| `manifest.json` | 确定性 Forge | 保存身份、版本、权限、依赖和工作流 |
| `tests/eval_cases.json` | 确定性 Forge | 保存 SkillSpec 中的验收案例 |
| `tests/test_executor.py` | 确定性 Forge | 检查入口和必需输出合同 |
| `CHANGELOG.md` | 确定性 Forge | 保存版本和生成来源 |

LLM 只能替换 `executor.py` 和 `SKILL.md`。包身份、manifest、eval cases 和版本信息仍由 SkillSpec 与确定性 Forge 控制。

## 8. 结构化运行结果

`--result-file` 是调用方判断状态的权威来源。stdout 只用于显示简短的人类可读摘要。

当前结果 schema 版本为 `1`，主要字段包括：

- `run_id`、`terminal_state`、`current_stage`；
- 每个阶段的 `status`、`summary`、`warnings` 和 `errors`；
- `candidates`、`capability_decision` 和 `skill_spec`；
- `forge_summary`、`evaluation_summary` 和 `shadow_summary`；
- `evaluation_attempts`、`shadow_attempts` 和 `repair_rounds`；
- `registry_version`、`publication` 和 `cognition_proposal`；
- `artifacts`、`execution_options`、`warnings` 和 `errors`。

终态包括：

| 终态 | 含义 |
| --- | --- |
| `succeeded` | 已批准、激活并发布 |
| `proposal_ready` | 提案已生成，未激活 |
| `no_action` | 本次没有需要执行的变更 |
| `user_rejected` | 用户拒绝发布 |
| `failed` | 某个生命周期阶段失败 |
| `configuration_error` | 配置无法安全启动 |
| `running` | 中间持久化快照，不是最终结果 |

## 9. 测试方法

### 9.1 阶段测试速查

| 阶段 | 测试文件 |
| --- | --- |
| Configuration | `test_config_system.py`、`test_llm_code_generation.py` |
| Telemetry / Memory | `test_telemetry_ingestion.py`、`test_telemetry_event_collector.py`、`test_memory_store.py` |
| Context | `test_context_engine.py` |
| Cognition | `test_cognition_orchestrator.py` |
| Candidate | `test_candidate_system.py` |
| Capability Decision | `test_gateway_capability_decision.py` |
| SkillSpec | `test_skill_spec.py` |
| LLM Implementer / Forge | `test_llm_code_generation.py`、`test_forge_pipeline.py` |
| Evaluation / Replay / Shadow | `test_evaluation_pipeline.py`、`test_lifecycle_backend.py` |
| Registry / Publication | `test_feedback_registry_loop.py`、`test_lifecycle_backend.py` |
| Reporting / Feedback | `test_reporting_system.py`、`test_feedback_registry_loop.py` |
| Runtime Skill Gateway | `test_skill_gateway.py` |

### 9.2 运行单个阶段测试

```bash
.venv/bin/python meta_skill/test/test_forge_pipeline.py
```

测试脚本返回码为 `0` 表示该文件全部通过；非零返回码表示至少一个用例失败。

### 9.3 运行全部 Python 测试

```bash
for file in meta_skill/test/test_*.py; do
  .venv/bin/python "$file" || exit 1
done
```

部分负向测试会故意触发错误日志、usage 输出或 degraded warning。只要脚本最终返回 `0`，这些输出属于预期验收内容。

### 9.4 编译检查

```bash
.venv/bin/python -m compileall -q scripts meta_skill config
```

### 9.5 Patch 格式检查

```bash
git diff --check
```

### 9.6 推荐的完整验收命令

```bash
set -e

for file in meta_skill/test/test_*.py; do
  .venv/bin/python "$file"
done

.venv/bin/python -m compileall -q scripts meta_skill config
git diff --check
```

## 10. 安全边界与当前限制

- LLM 生成代码始终被视为不可信输入；
- executor 写入前会进行 AST、动态执行、权限和依赖检查；
- Evaluation 会在执行前重新进行静态检查和权限审计；
- DeepSeek/OpenAI 默认被 `privacy.allow_network_export=false` 阻断；
- 历史案例会再次脱敏、限制条数和单条大小；
- Markdown/旧 SQLite 摘要不会冒充真实 `replay_input`；
- executor 当前使用 `run(**kwargs)`，没有隐式 OpenClaw tool dispatcher；
- 可由声明依赖和权限实现的工具可以生成真实 Python 行为；
- 没有明确可执行接口的平台工具必须返回结构化 `unsupported_tool_runtime`；
- Offline Shadow 是子进程级隔离，不是 OS 容器或系统调用沙盒；
- 高风险工具仍需要部署环境提供资源限制和平台级权限隔离；
- Native Forge 只用于显式兼容测试，不应作为生产领域实现；
- Registry、result、历史数据库和 Cognition 路径必须按用户隔离。

## 11. 模块索引

| 路径 | 职责 |
| --- | --- |
| `scripts/run_satellite.py` | 配置管理和唯一生产 CLI |
| `config/` | 统一配置、路径解析、校验和 wiring |
| `meta_skill/telemetry/` | 历史导入、在线事件记录和脱敏 |
| `meta_skill/memory/` | SQLite schema、Repository 和 EventStore |
| `meta_skill/context/` | 当前任务、项目、兴趣和 habit snapshot |
| `meta_skill/cognition/` | Cognition 提案、应用和回滚 |
| `meta_skill/candidate/` | 工作流挖掘、评分、去重和选择 |
| `meta_skill/gateway_router.py` | 确定性 Capability Decision |
| `meta_skill/spec/` | SkillSpec 构建和安全校验 |
| `meta_skill/llm/` | OpenAI-compatible LLM client |
| `meta_skill/forge/` | Implementer、Forge、包生成、review 和 repair |
| `meta_skill/evaluation/` | 静态检查、测试、Replay、Judge 和 Shadow |
| `meta_skill/registry/` | Skill 安装、版本、激活、禁用和回滚 |
| `meta_skill/lifecycle/` | 生产编排、结果持久化和运行时发布事务 |
| `meta_skill/reporting/` | JSON、Markdown 和 compact 报告 |
| `meta_skill/feedback/` | 使用反馈、健康评估、升级和淘汰信号 |
| `meta_skill/skill_gateway.py` | 运行时 Skill 发现、匹配和调用 |

## 12. 延伸文档

- [配置说明](docs/satellite_configuration.md)
- [公共接口](docs/satellite_public_interfaces.md)
- [运维指南](docs/satellite_operations_guide.md)
- [系统设计](docs/satellite_final_architecture.md)
- [风险清单](docs/satellite_refactor_risks.md)
