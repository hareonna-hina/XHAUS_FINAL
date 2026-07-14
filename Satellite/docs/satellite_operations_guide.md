# Satellite Operations Guide

## 查看 Candidate

使用 `EventStore.list_skill_candidates(status)`：

```python
from memory import EventStore
store = EventStore()
print(store.list_skill_candidates("candidate"))
```

## 查看 Skill 健康

```python
from feedback import compute_skill_health
report = compute_skill_health("project-analysis-to-cursor-plan", skill_version="0.1.0")
print(report.as_dict())
```

## 手动禁用 Skill

```python
from registry import SkillRegistry, disable_skill
disable_skill("project-analysis-to-cursor-plan", "0.1.0", registry=SkillRegistry(), reason="manual")
```

## 手动回滚

```python
from registry import SkillRegistry, rollback_skill
rollback_skill("project-analysis-to-cursor-plan", registry=SkillRegistry(), reason="manual")
```

## 查看评估报告

Registry entry 中的 `evaluation_report_path` 指向 JSON 报告。也可以查看阶段 9 默认目录：

`meta_skill/.evaluation_reports/<skill>/<timestamp>/evaluation_report.json`

## 清理测试数据库

测试应使用临时路径。若需要清理本地默认数据库，先确认路径：

```python
from memory import EventStore
print(EventStore().db_path)
```

确认后再删除，避免误删真实数据。

## 处理损坏 Skill

1. 将版本状态改为 `disabled`；
2. 保留包和报告；
3. 查看 `skill_usage_events` 和 `skill_eval_runs`；
4. 创建或等待 Upgrade Candidate；
5. 通过 SkillSpec -> Forge -> Evaluation -> Shadow 生成新版本；
6. 新版本通过后再激活。

## 调整阈值

- Evaluation Shadow 分数阈值：`EvaluationConfig(shadow_threshold=...)`
- Upgrade 阈值：`UpgradePolicy(...)`
- Health 低样本阈值：`analyze_usage_records(..., low_sample_threshold=...)`

## 关闭自动 Candidate 发现

不要调用 `detect_skill_candidates(..., persist=True)`，或在调度层关闭该步骤。当前 Gateway 不会自行生成 Candidate。

## 关闭 Shadow

不要调用 `run_offline_shadow(...)`，或安装策略中要求 Shadow 结果时不要安装。当前 `install_skill_package(...)` 默认要求 Shadow 成功。

## Active 状态来源

只以 Registry 为准：

```python
from registry import SkillRegistry
active = SkillRegistry().active_entry("project-analysis-to-cursor-plan")
```

不要通过目录存在判断 Skill 是否 Active。
