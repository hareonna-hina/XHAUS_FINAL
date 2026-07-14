# Skill Versioning

Satellite 使用语义版本管理 Skill。

## 版本类型

- `PATCH`：修复 bug，不改变主要行为和输入输出合同。
- `MINOR`：增加兼容能力，保持旧输入输出可用。
- `MAJOR`：不兼容变更，需要明确迁移说明和更严格评估。

## 版本资产

每个版本至少保留：

- SkillSpec JSON；
- Skill 包目录；
- Evaluation Report；
- Shadow 结果摘要；
- CHANGELOG；
- 安装时间；
- 激活时间；
- 健康指标；
- 回滚状态和原因。

## Registry 结构

默认 Registry 路径：

- `SATELLITE_SKILL_REGISTRY_PATH` 显式指定时优先；
- 否则使用 `meta_skill/.skill_registry/registry.json`。

默认包目录：

- `SATELLITE_SKILL_REGISTRY_ROOT` 显式指定时优先；
- 否则使用 `meta_skill/.skill_registry/`。

Registry 是状态事实来源，不通过目录是否存在判断 Active。

## 版本切换

```mermaid
stateDiagram-v2
    [*] --> shadow: install passed package
    shadow --> active: activate
    active --> disabled: newer version activated
    active --> rolled_back: rollback current
    disabled --> active: restore previous
    disabled --> deprecated: retirement
    rolled_back --> disabled: manual review
```

## API

- `bump_version(version, "PATCH" | "MINOR" | "MAJOR")`
- `install_skill_package(...)`
- `activate_skill(skill_name, version, ...)`
- `rollback_skill(skill_name, ...)`
- `match_registry_skills(user_request, ...)`
