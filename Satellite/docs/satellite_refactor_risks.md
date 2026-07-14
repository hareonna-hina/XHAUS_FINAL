# Satellite Residual Risk Register

## Generated code

Forge 产物仍是可执行 Python。缓解：写入前 AST 检查动态执行、权限和依赖，之后继续执行包复验、Replay、离线 Shadow和显式审批。外部系统级沙箱仍由 OpenClaw 部署环境负责。

## Historical evidence quality

Markdown/旧 SQLite 导入只能重建有限的交互和工具事实。这些摘要可以作为 Implementer 的历史案例，但不会再伪造成带虚构 `project_path/document` 的可执行 replay。只有在线事件明确保存的原始结构化 `replay_input` 才进入历史回放；否则 Evaluation 标记 replay 数据不足。证据不足时 Candidate 必须保持 observation/no-action；不得凭 Cognition 推断反向伪造行为证据。

发送给 Implementer 的 replay payload 会再次脱敏和限长。外部 LLM 只有在 `privacy.allow_network_export=true` 时才允许调用；默认关闭时 Forge 会 fail-closed。OpenClaw 本地 Gateway 可以在不开启网络导出的情况下使用历史案例。

## Tool runtime

当前 executor ABI 是 `run(**kwargs)`，没有隐式 OpenClaw tool dispatcher。生成器只能直接实现 SkillSpec 中可由声明依赖/权限执行的工具；平台专属工具若没有明确 API 必须 fail-closed。完整的 OpenClaw 工具桥仍属于部署集成边界。

## Cross-filesystem atomicity

Registry、运行时 Skills 和 Cognition 若配置到不同文件系统，无法依赖一次 rename 完成全局原子提交。当前做法是分层备份和补偿回滚；部署应尽量把每类原子替换目标放在同一文件系统。

## Concurrent product actions

Python Registry/Publisher 有文件锁，JS 产品后端使用 per-user 进程内锁。多实例 JS 部署仍需要共享分布式锁，否则两个实例可能同时处理同一 proposal。

## Relink external state

Registry/Skill/Cognition 提交后，OpenClaw workspace relink 是外部操作。失败不会撤销已安全提交的数据，而会返回 `applied_with_relink_warning`，需要运维重试 relink。

## Test runner

当前 Python 测试可直接执行，不强制 pytest。CI 应逐个运行 `meta_skill/test/test_*.py`、`compileall`，并额外执行 Web/小程序 Node 测试和隔离端口 smoke test。

## Provider compatibility flags

`--provider/--model` 现在只覆盖 LLM Forge，不影响确定性的 Gateway 或 Cognition。凭据仍只允许来自环境变量；result `execution_options` 必须区分 model-driven 与 provider-neutral 阶段。
