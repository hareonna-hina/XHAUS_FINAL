# Satellite 当前生产架构

> 更新日期：2026-07-14。本文描述当前代码，而不是迁移前的旧执行链。历史设计资料只保存在 `docs/archive/legacy/`。

## 1. 唯一生产入口

唯一 CLI 入口是：

```text
scripts/run_satellite.py run
  -> LifecycleRunRequest
  -> lifecycle.run_lifecycle()
  -> versioned lifecycle result JSON
```

调用方必须显式传入 `--registry-dir` 和 `--result-file`，避免不同用户或不同运行共享 Registry 与结果文件。Capability 与 Cognition 仍是确定性、provider-neutral 阶段；`--provider`、`--model` 只覆盖 LLM Forge，凭据始终来自环境变量。

旧的 `cycle_runner.py`、`log_sniffer.py`、`executor_bridge.py`、`main_satellite.py`，以及旧 `GatewayDecision`/`evaluate_habits()` API 已删除。生产代码没有 legacy fallback。

## 2. 生命周期

当前阶段顺序为：

```text
Telemetry ingestion
  -> Context Snapshot
  -> Cognition proposal
  -> Candidate selection
  -> Capability Decision
  -> SkillSpec
  -> Forge
  -> Evaluation + bounded repair
  -> multi-case offline Shadow
  -> Registry install (shadow)
  -> explicit approval
  -> Registry activation
  -> atomic runtime publication
  -> Reporting / feedback
```

`meta_skill/lifecycle/lifecycle_orchestrator.py` 是唯一编排器。每个阶段的 `pending/running/succeeded/skipped/failed` 状态都会经 `ResultStore` 原子写入结构化结果。终态包括 `succeeded`、`proposal_ready`、`no_action`、`user_rejected`、`failed` 与 `configuration_error`。

## 3. Telemetry、Context 与 Candidate

- `telemetry/ingestion.py` 摄取 Markdown 或旧 SQLite 历史，经过 normalization、redaction 与稳定 event ID 后写入 EventStore。
- `context/context_aggregator.py` 从结构化事件生成当前焦点、项目、稳定兴趣、使用习惯、工具偏好和低置信度推断。
- `candidate/candidate_detector.py` 挖掘重复工作流，检查现有 Skill 重叠并生成可解释评分。
- 统一配置中的频率、置信度、分数、top-k 与每轮上限都会在检测或选择阶段实际生效。
- 只有用户当前请求明确要求创建 Skill 时，才会设置 explicit request；历史周期运行不会伪装成明确请求。

## 4. Capability Decision 与 SkillSpec

`gateway_router.decide_capability()` 处理：直接回答、使用现有 Skill、组合现有 Skill、只记录、创建新 Skill、升级现有 Skill和通用回退。

只有创建与升级会进入 Forge。`spec/` 先生成 canonical `SkillSpec`，再对证据、Trigger/anti-trigger、输入输出、成功标准、权限、依赖、升级关系和 eval cases 做硬校验。验证失败不会生成或安装包。

## 5. Forge、Evaluation 与 Shadow

Forge 在每次运行的隔离 staging workspace 中生成完整包：

- `SKILL.md`
- `manifest.json`
- `executor.py`
- `tests/eval_cases.json`
- `tests/test_executor.py`
- `CHANGELOG.md`

Forge review/validation 有有限修复循环。生产编排不读取 `SATELLITE_FORGE_BACKEND` 等阶段私有环境默认值，adapter 和 workspace 来自解析后的统一配置。

存在 `SATELLITE_LLM_*`、DeepSeek、OpenAI 或 OpenClaw Gateway 配置时，Forge 选择 LLM adapter。Implementer 向模型提供 canonical SkillSpec、Native Forge 模板，以及按 evidence ID 从 EventStore 读取的有限、脱敏历史案例；模型只返回 `executor.py` 和 `SKILL.md`。这两个文件在覆盖模板前必须通过 JSON、Python AST、顶层 `run(...)`、未声明权限/依赖、动态执行、Skill 名称、必需章节、Trigger 和 anti-trigger 校验。模型不可用时默认 fail-closed；只有显式把 `skill_generation.require_llm_implementation=false` 才允许 Native 兼容模板。外部 provider 还受 `privacy.allow_network_export` 约束，关闭时禁止调用；OpenClaw 本地 Gateway 除外。

Evaluation 包括静态检查、依赖检查、权限审计、Trigger 评估、单元测试、历史回放和聚合评分。权限违规、Trigger 冲突等不可修复问题立即阻断；缺文件、语法、测试、必需输出等问题会回到最初生成包的 adapter 修复，LLM 包不会被 Native 模板覆盖，修复后重新执行完整 Evaluation 与 Shadow。

历史候选默认强制历史回放。Markdown/旧 SQLite 的摘要只供 Implementer 理解案例，不会被伪装成结构化 replay 输入；只有在线事件明确保存的 `replay_input` 才能通过该门禁。首次“明确创建 Skill”没有历史 replay 数据时，历史回放降为可选限制，但静态检查、权限、Trigger、单测、最低分和 Shadow 仍全部强制执行。

Shadow 对所有选定 eval cases 独立运行，再按成功率、必需输出、错误、耗时与 baseline comparison 聚合；结果与 case 顺序无关。未达到统一阈值不得安装。

## 6. Registry、激活、发布与回滚

通过门禁的版本先以 `shadow` 状态安装到调用方的隔离 Registry。安装记录 package digest、SkillSpec、Evaluation、Shadow 与 Forge 摘要。

批准后的事务边界是：

```text
Registry active switch
  -> copy Registry package to runtime sibling temp
  -> full package validation
  -> installed digest verification
  -> old runtime backup
  -> atomic rename
  -> Registry publication event
  -> optional Cognition application
```

Registry 和 runtime 对同一 Skill 分别使用文件锁，防止并发发布相互覆盖。任一阶段失败或进程中断都会恢复旧 runtime、旧 active Registry 版本和已应用的 Cognition 文件。恢复前还会核对 runtime digest，避免旧事务覆盖更新的发布。备份是否保留由 `publication.retain_backup` 控制。

首次运行会把现有 runtime Skill 以 `0.0.0-imported` 注册为只读基线，不改写原目录。

## 7. Cognition

`cognition/cognition_orchestrator.py` 从稳定、未拒绝、未 supersede 的 Context 信号生成结构化 proposal，并受置信度、证据数与四个目标文件开关约束。

proposal-only 不写正式 `IDENTITY.md`、`SOUL.md`、`AGENTS.md`、`USER.md`。批准后才进行去重追加、备份和原子替换；任何失败或中断都会恢复全部目标文件。

## 8. Reporting

Reporting 不再是占位阶段。`lifecycle/reporting_stage.py` 调用正式 reporting 模块，并根据统一配置生成：

- 结构化 JSON 报告；
- 完整 Markdown 报告；
- 紧凑文本摘要；
- 可选 package report mirror。

报告路径写入 lifecycle result 的 `artifacts`。Skill proposal、成功激活和 Cognition-only proposal 都会进入 Reporting 阶段。

## 9. Web 与小程序审核语义

Web 默认端口 3000；小程序后端代码默认端口 3000，部署客户端继续连接 3001。

两端统一为：

```text
run --proposal-only
  -> read lifecycle-result.json
  -> show Skill / Evaluation / Shadow / Cognition summary
  -> user Apply or Reject
```

生成阶段只写 per-user proposal Registry、staging 和结果。Apply 会再次校验包结构、manifest identity、路径 containment、symlink 与 digest，然后在一个补偿事务内同步 durable Registry、发布正式 Skill、合并 Cognition 并 relink。relink 失败会回滚全部正式状态，proposal 继续保持 pending。损坏的 durable Registry 不会被当成空 Registry 覆盖。

小程序所有请求携带 `x-user-id` 和 `x-bind-code`，运行锁按用户隔离，页面重开会恢复 pending proposal。

## 10. 当前代码基线与验证状态

当前生产代码由以下边界组成：

- `scripts/run_satellite.py`：统一 CLI，仅负责解析配置、构造 `LifecycleRunRequest` 和呈现退出码；
- `meta_skill/lifecycle/`：唯一编排、结果存储、运行时发布和报告阶段；
- `meta_skill/telemetry/`、`context/`、`candidate/`：事实摄取、上下文聚合与候选筛选；
- `meta_skill/spec/`、`forge/`、`evaluation/`、`registry/`：规范、生成、质量门禁、安装/激活/回滚；
- `meta_skill/cognition/`、`reporting/`、`feedback/`：认知提案、运行报告与后续健康反馈。

直接执行的验证覆盖：

- 全部 Satellite Python 测试与 `compileall`；
- proposal-only、CLI `N`、CLI `Y` 隔离运行；
- Evaluation、multi-case Shadow、Registry active、runtime digest；
- 发布校验失败、digest 不一致、中断与并发恢复；
- Web proposal/apply/reject、损坏 Registry、digest 篡改、relink 回滚；
- 小程序身份 Header、路由、per-user lock、页面恢复与部署端口；
- Web 弹窗背景模糊层与弹窗交互层级。

验证方式是逐个执行 `meta_skill/test/test_*.py` 脚本、`compileall`、配置 doctor、Node 服务测试和 lint；仓库当前没有把这些 Python 脚本迁移为 pytest suite，因此不能把“全部测试通过”理解为 pytest 汇总结果。旧资料目录中的 legacy 符号属于历史文档，不是生产导入路径。

## 11. 运行约束与已知限制

- 每次运行都必须使用调用方提供的独立 `--registry-dir` 和 `--result-file`；Web/小程序还必须提供每用户 `--db`，否则不同用户可能共享历史上下文。
- `--provider` 和 `--model` 驱动 LLM Forge 的 provider/model 覆盖，但不会改变 Capability 或 Cognition；API key 不允许通过 CLI 或配置文件传入。
- `create_skill` adapter 只能通过解析后的 `create_skill.enabled/path/timeout_seconds` 配置启用，生产代码不再读取旧环境开关。
- 未配置 LLM 时默认 fail-closed；显式启用的 Native Forge 仍只是兼容用 contract implementation。LLM 生成代码也必须被视为不可信产物，当前 Shadow 是离线 replay 隔离，而不是 OS 级容器沙盒。
- executor 运行时只接收 `run(**kwargs)` 输入，没有隐式 OpenClaw tool dispatcher。可由声明权限和依赖实现的工具必须生成真实 Python 行为；没有可执行接口的平台工具必须返回 `unsupported_tool_runtime`，不能臆造 API。
- 发布事务提供文件锁、原子替换、digest 校验和补偿回滚，但它不能替代跨进程部署编排或平台级权限控制。
- 真正执行高风险外部工具前仍应增加 hardened sandbox、资源配额、超时和平台级权限隔离。
