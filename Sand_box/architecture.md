# Sand_box 当前架构速览

`/home/ubuntu/meituan/Sand_box` 是唯一运行源。旧网页目录别名已删除；后端、Skills、脚本和文档都以本目录为准。

## 运行链路

```text
OpenClaw / 用户
  ├─ food-guide / food-order / weather / mobility-planner
  ├─ entertainment-scout / meituan-travel
  └─ sandbox-heartbeat（主动消费 events）
                 │
                 ▼
        FastAPI :8787（单 worker）
  ┌────────────────────────────────────┐
  │ 11 routers                        │
  │ restaurants / queue / orders      │
  │ weather / mobility / geo          │
  │ entertainment / events / admin    │
  │ context / travel                  │
  ├────────────────────────────────────┤
  │ WorldState + clock tick            │
  │ queue / orders / nav / context     │
  │ Provider mock|hybrid|real          │
  │ snapshot restore + periodic save   │
  └────────────────────────────────────┘

演示/测试控场
  └─ sandbox-admin ──X-Admin-Token──> /admin/*
```

## 模块职责

| 模块 | 当前职责 |
|---|---|
| `dynamic-sandbox/app/main.py` | lifespan、时钟/持久化任务、11 个 router 注册 |
| `dynamic-sandbox/app/routers/` | 当前 HTTP 契约；完整矩阵见 `dynamic-sandbox/api.md` |
| `dynamic-sandbox/app/world/state.py` | 单进程世界状态与查询/排队行为 |
| `orders_service.py` / `menus.py` | 菜单、订单状态机与两阶段确认 |
| `nav_service.py` | 导航会话与 tick 进度 |
| `context_service.py` | dining、mobility、navigation、order、travel 活跃上下文 |
| `persist.py` | snapshot 序列化、启动恢复、定时与关停写盘 |
| `providers/` | 高德/Open-Meteo 的 mock、hybrid、real 模式 |
| `skills/` | 用户路径、心跳路径与独立的 Admin 控场路径 |

## 状态与运行

- 服务由用户级 `openclaw-sandbox.service` 守护；`scripts/start-all.sh` 优先复用 systemd，必要时回退到项目后台进程。
- 默认快照位于 `~/.openclaw/sandbox/world.snapshot.json`，并保留 `.bak`。
- 快照包含 queue、orders、nav sessions、active context 和事件序号；服务重启恢复最近快照。
- 世界仍是单 worker 内存模型，snapshot 解决重启恢复，但不提供多实例并发一致性。
- `scripts/demo-prep.sh` 才会显式重置演示世界；普通启动不覆盖持久化状态。

## API 与边界

- 业务族：restaurants、queue（含 list）、orders、weather、mobility（含 nav）、geo、entertainment、events、context、travel。
- 控场族：inject、clock、time advance、reset、POI import、state、snapshot。
- 所有 `/admin/*` 都要求 `X-Admin-Token`，普通用户请求不得自动触发。
- 支付、排队、导航和酒旅供给均为沙盒模拟；酒旅当前是查询 stub，不是实际预订。
- `user_id` 已在 queue、orders、nav、context、travel API 中提供，但 Web 入口还没有完整端到端贯通，是当前多用户隔离限制。

详细说明见 [docs/TECHNICAL-OVERVIEW-2026-07-06.md](./docs/TECHNICAL-OVERVIEW-2026-07-06.md)。早期架构与网页代理设计已归档到 [docs/archive/legacy/](./docs/archive/legacy/)，仅供历史追溯。
