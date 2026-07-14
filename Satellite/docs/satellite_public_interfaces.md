# Satellite Public Interfaces

本文档只记录最终生产链路仍受支持的接口。删除的旧嗅探、旧 LLM Gateway、Executor Bridge 和 Cycle Runner 不提供兼容 adapter。

## CLI

| 接口 | 契约 |
| --- | --- |
| `scripts/run_satellite.py config init/show/doctor` | 初始化、解析和检查统一配置 |
| `scripts/run_satellite.py run` | 唯一生产运行入口 |
| `--registry-dir` | 必填；本次运行明确使用的隔离 Registry root |
| `--result-file` | 必填；原子更新的 schema v1 生命周期结果 |
| `--proposal-only` | 停在可审核提案，不激活、不发布、不改 Cognition |
| `--request` | 当前显式用户请求，可触发无历史 Candidate 的明确 Skill 创建 |
| `--provider/--model` | 覆盖 LLM Forge provider/model；凭据仍来自环境变量 |

## Python 生命周期

```python
from lifecycle import LifecycleRunRequest, LifecycleRunResult, run_lifecycle
```

- `run_lifecycle(request) -> LifecycleRunResult` 是唯一生产编排接口。
- `LifecycleRunRequest` 必须包含 run、历史源、staging、active Skills、Registry、result 和 identity 路径。
- `LifecycleRunResult.as_dict()` 是 JS 产品集成的权威结构。
- `ResultStore.save()` 和 `atomic_write_json()` 保证同文件系统原子替换。

## Gateway

```python
from gateway_router import (
    CapabilityDecision,
    CapabilityDecisionType,
    decide_capability,
    is_explicit_skill_request,
)
```

Gateway 只接受结构化 Context/Candidate/Skill 信号并返回七类 `CapabilityDecisionType`。它不接受 provider client，不生成代码或 Cognition 文本。

## Telemetry 与 Memory

```python
from telemetry import ingest_telemetry, record_task
from memory import EventStore
```

- `ingest_telemetry(...)` 是 Markdown/SQLite 历史导入入口；输入先归一化和脱敏，再写 `EventStore`。
- `record_task(...)` 记录在线 interaction/tool 事实。
- 稳定 event ID 使重复导入幂等。

## SkillSpec、Forge、Evaluation

```python
from spec import SkillSpec, build_spec_from_candidate, validate_skill_spec
from forge import ForgeOrchestrator, LLMForgeAdapter, LLMImplementer
from evaluation import evaluate_forged_skill, aggregate_shadow_results
```

Forge 只能消费通过校验的 `SkillSpec`。生产配置默认要求模型客户端；LLM Implementer 接收 SkillSpec、模板和按 evidence ID 读取的有限、脱敏历史案例，只能返回 `executor.py` 与 `SKILL.md`。AST 安全/权限/依赖、包身份、语法和文档契约验证通过后才能覆盖模板。Evaluation 和所有 Shadow case 必须在每次 repair 后完整重跑，repair 必须继续使用最初生成包的 adapter，失败的模型修复也会消耗修复预算。

## Registry 与发布

```python
from registry import SkillRegistry, install_skill_package, activate_skill, rollback_skill
from lifecycle import (
    finalize_runtime_publication,
    publish_registry_entry,
    restore_runtime_publication,
)
```

- `SkillRegistry.locked()` 是跨线程/进程 mutation 边界。
- `install_skill_package()` 在同一锁内提交包、Spec、Evaluation report 和 Registry entry。
- `publish_registry_entry()` 按 Skill 加锁、发布前复验完整包与安装 digest、原子替换并保留唯一备份。
- `restore_runtime_publication()` 只恢复仍属于当前 publication digest 的目录。
- `finalize_runtime_publication()` 在事务提交后执行配置的备份保留策略。

## Reporting

`lifecycle.reporting_stage.generate_lifecycle_report()` 是生命周期到正式 Reporting 模块的显式适配器。它只使用解析后的配置路径，并将 JSON、Markdown、compact 报告路径写入 lifecycle `artifacts`。

## Cognition

```python
from cognition import generate_cognition_proposal, apply_cognition_changes
```

提案仅允许目标 `IDENTITY/SOUL/AGENTS/USER`，包含 evidence/confidence/frequency。应用操作去重、备份，并在任一文档失败时恢复全部文档。

## JS 产品契约

Web 与小程序后端均提供：

- `GET /api/xhaus/satellite/status`
- `GET /api/xhaus/satellite/proposal`
- `POST /api/xhaus/satellite/run`
- `POST /api/xhaus/satellite/apply`
- `POST /api/xhaus/satellite/reject`

新运行只解析 lifecycle JSON。stdout 解析仅可用于读取历史已保存 proposal，不能决定新运行状态。所有操作必须按验证后的用户身份隔离。
