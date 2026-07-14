# Skill Lifecycle

本文档描述 Satellite 阶段 10 后的 Skill 生命周期。Satellite 是唯一的用户感知、决策、评估、Registry 和版本状态来源；create-skill 仅作为下游 Skill 构建后端。

## 状态

- `observed`：行为数据库中出现过相关事实，但还不是候选能力。
- `candidate`：重复工作流或显式请求形成 Skill Candidate。
- `specified`：Candidate 或显式请求被转成 SkillSpec。
- `generated`：Forge 生成 Skill 包，但尚未评估通过。
- `testing`：正在进行静态检查、单测、历史回放和评估。
- `shadow`：通过评估并安装到 Registry，可做离线 Shadow 或灰度比较。
- `active`：Registry 明确启用的版本。
- `disabled`：保留但不参与触发。
- `deprecated`：不再建议使用，保留审计记录。
- `rolled_back`：曾经激活但因失败回滚的版本。

## 数据流

```mermaid
flowchart TD
    U["User behavior"] --> T["Telemetry"]
    T --> C["Context Engine"]
    C --> W["Workflow Miner"]
    W --> K["Skill Candidate"]
    K --> G["Gateway Decision"]
    G --> S["SkillSpec"]
    S --> F["Skill Forge"]
    F --> E["Evaluation"]
    E --> SH["Shadow"]
    SH --> I["Registry Install"]
    I --> A["Activation"]
    A --> R["Usage Feedback"]
    R --> H["Health Monitor"]
    H --> UPG["Upgrade Candidate"]
    UPG --> S
    H --> RB["Rollback / Retirement"]
```

## 激活原则

未经测试的 Skill 不得激活。激活必须满足：

- SkillSpec 合法；
- ForgeResult 成功；
- Evaluation 无硬性 Gate；
- Evaluation 允许进入 Shadow；
- Shadow 结果成功；
- Registry 中已有安装记录；
- 不覆盖旧版本目录；
- 激活通过 Registry 原子状态切换完成。

## 回滚原则

回滚不会删除失败版本。流程为：

1. 当前 active 版本标记为 `rolled_back`；
2. 恢复上一个稳定版本为 `active`；
3. Registry 记录 rollback event；
4. 可选写入 repair/upgrade candidate；
5. 失败版本保留包、Spec、评估报告和健康数据。
