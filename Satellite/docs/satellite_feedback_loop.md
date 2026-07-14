# Satellite Feedback Loop

阶段 10 建立真实使用反馈闭环，用于判断 Skill 是否健康、是否需要升级、是否应回滚或淘汰。

## 记录内容

每次 Skill 执行后通过 `record_skill_usage(...)` 写入 `skill_usage_events`：

- `skill_name`
- `skill_version`
- `trigger_reason`
- `task_id`
- `success`
- `error_type`
- `fallback_used`
- `user_retried`
- `user_modified_result`
- `duration`
- `tool_calls`
- `metadata`

数据库写入失败时返回失败结果，但不阻断用户任务。

## 健康指标

`compute_skill_health(...)` 计算：

- `trigger_precision`
- `task_success_rate`
- `fallback_rate`
- `user_revision_rate`
- `repeat_usage_rate`
- `average_tool_calls`
- `average_duration`
- `error_rate`
- `shadow_comparison_score`

低样本会标记 `low_sample`，不会给出虚假的稳定结论。

## 升级候选

`detect_upgrade_candidate(...)` 在以下情况生成 Upgrade Candidate：

- 错误率过高；
- fallback 过高；
- 用户修订率过高；
- trigger precision 过低；
- 用户反复要求同一缺失字段。

Upgrade Candidate 包含：

- `base_skill`
- `base_version`
- `evidence_ids`
- `health_metrics`
- `failure_patterns`
- `proposed_changes`
- `urgency`
- `confidence`
- `rollback_risk`

## Markdown Memory

阶段 10 只提供 `MemorySyncProposal`，不会自动写入 Markdown Memory。

只有高置信度、长期稳定、对未来任务有价值、隐私风险低的信息才建议同步。每次工具调用、短期错误、低置信度兴趣和 Skill 运行日志不应写入 Markdown Memory。
