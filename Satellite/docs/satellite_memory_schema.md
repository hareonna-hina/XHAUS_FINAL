# Satellite Memory Schema

Satellite 使用 SQLite `EventStore` 保存结构化事实和生命周期反馈。schema 迁移位于 `meta_skill/memory/migrations/`，Repository 集中在 `meta_skill/memory/repositories.py`。

主要实体：

- interaction events：用户意图、输入/输出摘要、结果状态、项目和来源；
- tool events：所属 interaction、顺序、参数/结果摘要、成功状态和错误类型；
- workflow patterns 与 skill candidates：由事实事件派生，可重建；
- skill usage、failure、eval runs：active Skill 的真实效果；
- cognition evidence：提案引用的 event ID，不保存未脱敏原文。

Telemetry 导入在写库前完成归一化、字段长度限制和 secret/PII/用户路径脱敏。Markdown/SQLite 导入使用稳定 event ID，因此同一批历史重复运行不会产生重复 interaction。

数据库写入使用 WAL、busy timeout、foreign keys 和自动迁移。数据库不可用时，具体 fail-open/fail-closed 行为由统一配置和调用阶段决定；生命周期会把降级或错误写入结构化 result。
