# Sand_box · 动态生活服务沙盒

`/home/ubuntu/meituan/Sand_box` 是沙盒后端、Skills 和运行文档的唯一来源。旧网页目录别名已删除，不要从其他同名目录启动或同步。

## 当前入口

```bash
cd /home/ubuntu/meituan/Sand_box
./scripts/start-all.sh                 # 启动/复用 systemd 沙盒、挂载 Skills、健康检查
./scripts/start-all.sh --all           # 额外启动 Gateway、心跳 Cron 和 UI
set -a; source "$HOME/.config/sandbox/env"; set +a
./scripts/demo-prep.sh                 # 明确复位演示世界；日常启动不会覆盖持久化状态
node scripts/acceptance-check.js       # 当前 7 项验收
./scripts/ci.sh                        # Python 测试 + Skill verify + 7 项验收
```

详细命令见 [start-guide.md](./start-guide.md)，演示见 [demo.md](./demo.md) 和 [DEMO-RUNBOOK.md](./DEMO-RUNBOOK.md)。

## 当前架构

```text
用户 / OpenClaw
  └─ 用户路径 Skills ──HTTP──> FastAPI :8787（11 个 router）
                              ├─ WorldState + tick
                              ├─ orders / queue / nav / active context / travel
                              ├─ events → sandbox-heartbeat 主动提醒
                              ├─ Provider（mock / hybrid / real）
                              └─ snapshot 定时与关停落盘

演示或测试人员
  └─ sandbox-admin ──X-Admin-Token──> /admin/*
```

- `openclaw-sandbox.service` 负责单 worker 守护；`start-all.sh` 在服务不可用时才回退到本地后台进程。
- 世界快照默认写入 `~/.openclaw/sandbox/world.snapshot.json`，启动恢复、定时保存并在正常关停时再保存一次。
- Admin 路由全部要求 `X-Admin-Token`；普通用户路径不得调用控场能力。
- Web 侧 `user_id` 还没有完整端到端贯通，多用户演示应显式传 `SANDBOX_USER_ID` 或 API 的 `user_id`。

## 文档导航

| 文档 | 用途 |
|---|---|
| [dynamic-sandbox/api.md](./dynamic-sandbox/api.md) | 当前权威路由矩阵与调用示例 |
| [acceptance.md](./acceptance.md) | 当前 7 项验收与命令 |
| [skills/scripts.md](./skills/scripts.md) | 8 个 Skill 的用户路径/控场路径 |
| [docs/TECHNICAL-OVERVIEW-2026-07-06.md](./docs/TECHNICAL-OVERVIEW-2026-07-06.md) | 当前详细技术总览 |
| [architecture.md](./architecture.md) | 当前架构速览 |

历史设计仅供追溯，不代表当前契约：

- [路线图（历史）](./docs/archive/legacy/SANDBOX-ROADMAP-2026-07-06.md)
- [设计说明（历史）](./docs/archive/legacy/design.md)
- [原始规格（历史）](./docs/archive/legacy/spec.md)
- [2026-07-01 状态记录（历史）](./docs/archive/legacy/status-2026-07-01.md)

## 目录

| 路径 | 说明 |
|---|---|
| `dynamic-sandbox/` | FastAPI 世界引擎与测试 |
| `skills/` | OpenClaw Skills；`skills/sync.sh` 单向同步 |
| `scripts/` | 启动、健康检查、演示准备与 CI |
| `demo/` | 六条端到端故事链 |
| `docs/archive/legacy/` | 不再作为当前依据的历史设计 |
