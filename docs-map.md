# XHUAS 文档地图

更新时间：2026-07-10

本页只索引当前存在的文档，并区分当前说明与历史记录。工作区总览从 [README.md](./README.md) 开始。

## 权威源与阅读顺序

顶层 `XHAUS/`、`Satellite/`、`Sand_box/` 是三个共享组件的唯一权威源。Web 和小程序只是产品入口，不再维护 bundled 运行时副本。

建议按以下顺序阅读：

1. [根 README](./README.md)：本地 demo 定位、目录、调用链、启动与数据保护。
2. [Web README](./XHUAS_WEBPAGE/README.md) 或 [小程序 README](./XHUAS_MINIPROGRAMM/README.md)：选择产品入口。
3. [XHAUS README](./XHAUS/README.md)：Profile、Agent、Gateway、Skill 安装与 Bridge。
4. [Satellite README](./Satellite/README.md)：统一 CLI、自进化周期和产品语义差异。
5. [Sand_box README](./Sand_box/README.md)：动态沙盒和本地生活 Skill。

## 产品入口

| 文档 | 用途 | 状态 |
| --- | --- | --- |
| [XHUAS_WEBPAGE/README.md](./XHUAS_WEBPAGE/README.md) | Web 后端、工作区发现、Gateway、Satellite、运行数据 | 当前 |
| [XHUAS_MINIPROGRAMM/README.md](./XHUAS_MINIPROGRAMM/README.md) | 微信小程序、3001 后端、共享运行时与数据安全 | 当前 |
| [XHUAS_MINIPROGRAMM/backend/README.md](./XHUAS_MINIPROGRAMM/backend/README.md) | 小程序后端补充说明 | 当前，简版 |

## App Fusion

App Fusion 是 Web 侧的结构化计划/事件工作台，状态按用户保存在 `server_runtime`：

| 文档 | 用途 |
| --- | --- |
| [app_fusion_event_contract.md](./XHUAS_WEBPAGE/docs/app_fusion_event_contract.md) | 事件契约 |
| [app_fusion_workspace_storage.md](./XHUAS_WEBPAGE/docs/app_fusion_workspace_storage.md) | 每用户持久化布局与安全规则 |
| [app_fusion_test_cases.md](./XHUAS_WEBPAGE/docs/app_fusion_test_cases.md) | 测试用例 |
| [app_fusion_execution_plan.md](./XHUAS_WEBPAGE/docs/app_fusion_execution_plan.md) | 实施记录与设计背景 |

## XHAUS

| 文档 | 用途 | 状态 |
| --- | --- | --- |
| [XHAUS/README.md](./XHAUS/README.md) | XHAUS 唯一权威说明、CLI、Profile、Skill 和 Gateway Bridge | 当前 |
| [XHAUS/xhaus/templates/profiles/README.md](./XHAUS/xhaus/templates/profiles/README.md) | Profile 模板与预设说明 | 当前 |
| [XHAUS/xhaus/templates/skills/README.md](./XHAUS/xhaus/templates/skills/README.md) | 内置 Skill 目录说明 | 当前 |

## Satellite

两个产品后端都调用唯一活动入口：

```text
Satellite/scripts/run_satellite.py run
```

Web 默认生成 proposal 并要求显式 apply；小程序直接 apply。不要把 `meta_skill` 内部模块当作另一个产品 CLI。

| 文档 | 用途 | 状态 |
| --- | --- | --- |
| [Satellite/README.md](./Satellite/README.md) | 统一 CLI、模块能力、数据流、产品集成和限制 | 当前主入口 |
| [satellite_final_architecture.md](./Satellite/docs/satellite_final_architecture.md) | 当前总体闭环和责任边界 | 当前 |
| [satellite_configuration.md](./Satellite/docs/satellite_configuration.md) | 配置优先级、路径、安全默认值和 CLI | 当前 |
| [satellite_public_interfaces.md](./Satellite/docs/satellite_public_interfaces.md) | Python/CLI 公共接口清单 | 当前接口参考 |
| [satellite_memory_schema.md](./Satellite/docs/satellite_memory_schema.md) | SQLite 行为数据库 | 当前 |
| [satellite_feedback_loop.md](./Satellite/docs/satellite_feedback_loop.md) | 使用反馈、健康和升级闭环 | 当前 |
| [satellite_user_feedback.md](./Satellite/docs/satellite_user_feedback.md) | 用户反馈类型与处理 | 当前 |
| [satellite_explanation_reports.md](./Satellite/docs/satellite_explanation_reports.md) | 报告、来源、落盘与脱敏 | 当前 |
| [skill_lifecycle.md](./Satellite/docs/skill_lifecycle.md) | Skill 生命周期 | 当前 |
| [skill_versioning.md](./Satellite/docs/skill_versioning.md) | 版本、Registry 与切换 | 当前 |
| [satellite_operations_guide.md](./Satellite/docs/satellite_operations_guide.md) | 运维、禁用、回滚、报告和清理 | 当前 |
| [satellite_config_audit.md](./Satellite/docs/satellite_config_audit.md) | 配置迁移审计 | 审计参考 |
| [satellite_refactor_risks.md](./Satellite/docs/satellite_refactor_risks.md) | 重构风险清单 | 风险参考 |

早期现状、目标和升级草案已经归档：

- [satellite_current_architecture.md](./Satellite/docs/archive/legacy/satellite_current_architecture.md)
- [satellite_target_architecture.md](./Satellite/docs/archive/legacy/satellite_target_architecture.md)
- [satellite_upgrade_overview.md](./Satellite/docs/archive/legacy/satellite_upgrade_overview.md)

这些文件用于追溯，不代表当前入口或当前目录关系。

## Sand_box 与生活 Skill

| 文档 | 用途 | 状态 |
| --- | --- | --- |
| [Sand_box/README.md](./Sand_box/README.md) | 沙盒与 Skill 总入口 | 当前 |
| [TECHNICAL-OVERVIEW-2026-07-06.md](./Sand_box/docs/TECHNICAL-OVERVIEW-2026-07-06.md) | 当前技术总览 | 当前 |
| [Sand_box/start-guide.md](./Sand_box/start-guide.md) | 启动、健康检查和演示 | 当前 |
| [Sand_box/DEMO-RUNBOOK.md](./Sand_box/DEMO-RUNBOOK.md) | 演示 Runbook | 当前 |
| [Sand_box/demo.md](./Sand_box/demo.md) | 演示故事 | 当前 |
| [Sand_box/acceptance.md](./Sand_box/acceptance.md) | 验收标准 | 当前 |
| [Sand_box/architecture.md](./Sand_box/architecture.md) | 沙盒架构细节 | 当前 |
| [dynamic-sandbox/README.md](./Sand_box/dynamic-sandbox/README.md) | FastAPI 世界引擎 | 当前 |
| [dynamic-sandbox/api.md](./Sand_box/dynamic-sandbox/api.md) | HTTP API 契约 | 当前接口参考 |
| [skills/scripts.md](./Sand_box/skills/scripts.md) | Skill 脚本和统一输出 | 当前 |
| [phase1 sandbox hardening](./Sand_box/changes/2026-07-03-phase1-sandbox-hardening.md) | 加固变更记录 | 历史变更 |

各 Skill 的使用说明位于 `Sand_box/skills/<skill-name>/SKILL.md`。其中 `sandbox-admin` 是本地 demo 控制能力，不应作为普通用户或公网能力开放。

早期路线图、设计、规格和状态记录已移至 [Sand_box/docs/archive/legacy/](./Sand_box/docs/archive/legacy/)；仅供追溯。

## 历史项目文档

以下 2026-07-01 文档保留原文用于追溯，包含已经失效的 bundled 路径和当时风险判断：

- [cleanup-audit.md](./docs/archive/2026-07-01/cleanup-audit.md)
- [project-review.md](./docs/archive/2026-07-01/project-review.md)

历史文档中的路径、端口或“当前”描述不能替代本页和各组件当前 README。

## 运行数据不是文档

`server_runtime/`、`XHAUS/runtime/`、`~/.openclaw/`、`~/.xhaus/`、Satellite reports/runs/database、沙盒 snapshot 和心跳 state 都是运行数据或生成输出。阅读、移动或清理文档时不要删除这些内容。
