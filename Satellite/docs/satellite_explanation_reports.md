# Satellite Explanation Reports

Satellite 解释报告用于在 Skill 创建、升级、四文档建议和四文档实际应用后，向用户说明“从何而来、有什么用、如何使用、是否生效、验证情况和如何反馈”。

## 报告类型

- `SKILL_CREATED`：Forge 和 Evaluation 完成后生成。测试失败也会生成，并明确失败原因。
- `SKILL_UPGRADED`：升级流程完成后生成。
- `COGNITION_ADVICE`：四个自我认知文档产生建议后生成，不会自动写入 Markdown。
- `COGNITION_APPLIED`：用户确认并实际修改文档后生成，包含备份和回滚信息。

## 数据来源

Skill 报告只读取结构化数据：

- SkillCandidate；
- CapabilityDecision；
- SkillSpec；
- ForgeResult；
- EvaluationReport；
- Skill Registry status；
- Shadow result。

报告生成器不重新推断 Skill 用途，也不会把“生成成功”说成“已经启用”。

## 保存位置

默认保存到：

- `meta_skill/reports/json/<report_id>.json`
- `meta_skill/reports/markdown/<report_id>.md`

可用环境变量调整：

- `SATELLITE_EXPLANATION_REPORT_DIR`

Skill 包内可额外保存：

- `skill-name/reports/creation-report.md`
- `skill-name/reports/upgrade-report.md`

报告写入失败不会阻断 Skill 主流程，但会返回 warning。

## 隐私和脱敏

报告只展示脱敏摘要，不展示完整私密历史对话。

默认脱敏：

- API Key；
- Token；
- Password；
- Authorization；
- Cookie；
- 邮箱；
- 电话；
- 用户目录路径。

信息不足时报告必须写明：

- `当前未验证`
- `证据不足`
- `尚未启用`
- `等待用户确认`
- `无法可靠判断`

## Compact Summary 与 Full Report

每份报告都支持：

- Compact Summary：面向用户首次展示；
- Full Report：包含完整证据摘要、验证、权限、文件和限制。

不应默认把内部 JSON 直接展示给用户。
