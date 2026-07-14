# Satellite Final Architecture

阶段 10 后，Satellite 形成从行为采集到 Skill 生命周期治理的闭环。

## 总架构

```mermaid
flowchart LR
    subgraph Satellite
        T["Telemetry"]
        M["SQLite Memory"]
        C["Context Engine"]
        W["Workflow Miner"]
        K["Candidate System"]
        G["Gateway Router"]
        CP["Cognition Proposal"]
        S["SkillSpec"]
        I["LLM Implementer"]
        E["Evaluation"]
        R["Registry"]
        P["Runtime Publisher"]
        FB["Feedback"]
    end

    F["Forge Package Builder"] --> E
    S --> I
    I --> F
    T --> M
    M --> C
    C --> CP
    M --> W
    C --> G
    W --> K
    K --> G
    G --> S
    E --> R
    R --> P
    R --> FB
    FB --> K
```

## 责任边界

- Telemetry：采集事实事件。
- Memory：保存行为事件、工具事件、候选、使用和评估记录。
- Context：推断当前状态、项目、兴趣和习惯。
- Candidate：发现重复工作流，不生成代码。
- Gateway：能力决策，不直接生成 executor。
- Cognition：独立生成四文档建议，不借用 Skill schema。
- SkillSpec：描述 Skill 应该做什么。
- LLM Implementer：根据 SkillSpec、模板和脱敏历史案例生成真实 `executor.py` 与 `SKILL.md`。
- Forge：组装、审查、校验并修复 Skill 包；默认要求 LLM 实现，模型不可用时 fail-closed。
- Evaluation：验证是否真正解决任务。
- Registry：安装、激活、禁用、版本和回滚。
- Runtime Publisher：复验 Registry 包、原子发布并在失败时恢复。
- Feedback：记录真实效果，发现升级或淘汰需求。

## 当前实现边界

已实现：

- SQLite 行为数据库；
- Telemetry 结构化记录；
- Context Snapshot；
- Workflow Pattern 和 Candidate；
- Gateway 七类决策；
- SkillSpec 模型和校验；
- Forge Pipeline；
- Evaluation、Replay、Shadow；
- Registry、使用反馈、健康、升级候选、回滚和淘汰策略。

仍依赖外部或部署集成：

- OpenClaw workspace relink/restart；
- create-skill 的真实后端接口默认 feature flag 控制；
- LLM Judge 默认关闭，仅保留注入边界；
- Markdown Memory 只生成同步建议，不自动写入。

本项目仅采用 Satellite + create-skill 的边界，不引入额外 Skill 构建引擎。
