# Satellite User Feedback

用户反馈入口把自然语言意见转换为结构化 `FeedbackEvent`，供后续禁用、回滚、升级、修改 Trigger 或修改输出合同使用。

## 支持的反馈类型

- `accept`
- `reject`
- `modify`
- `trigger_correction`
- `output_correction`
- `permission_restriction`
- `missing_capability`
- `false_positive`
- `false_negative`
- `disable`
- `rollback`

## 示例

接受建议：

```text
接受 USER-20260701-001。
```

拒绝建议：

```text
拒绝 SOUL-20260701-002。
```

修改 Trigger：

```text
这个 trigger 太宽泛，请限定为论文总结。
```

禁用或回滚 Skill：

```text
禁用 paper-digest-workflow。
回滚到上一个版本。
```

## 模糊反馈

无法可靠解析时，系统会保留脱敏摘要，并将：

```text
parse_status = needs_review
```

报告系统不会假装理解模糊反馈。

## 四文档建议反馈

`COGNITION_ADVICE` 只代表建议，不代表写入。

用户可以：

- 接受；
- 拒绝；
- 修改建议文本；
- 限定适用范围；
- 要求继续观察。

只有明确用户确认后，才会进入 `COGNITION_APPLIED`，并在实际修改前生成备份。

## Skill 修改反馈

用户可以通过反馈说明：

- 哪些请求应该触发；
- 哪些请求不应该触发；
- 输出缺少哪些字段；
- 权限应该更窄；
- 是否禁用；
- 是否回滚。

这些反馈会进入后续 Usage Feedback、Health Monitor 和 Upgrade Candidate 流程。
