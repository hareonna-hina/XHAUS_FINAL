# Phase 1 沙盒优化记录

日期：2026-07-03  
范围：`Sand_box/dynamic-sandbox`、`Sand_box/skills`、沙盒文档入口。

> 历史变更记录：以下“本次变更”描述 2026-07-03 的阶段成果。后续已补齐 Admin token 鉴权、snapshot/systemd 持久化、orders/nav/context/travel 等能力；当前契约以根 `README.md`、`dynamic-sandbox/api.md` 和技术总览为准。

## 背景

本阶段先处理会影响后续扩展稳定性的基础契约：

1. 排队票身份不能依赖可读展示号。
2. 幂等键不能只按字符串命中，否则可能错误复用到不同请求。
3. 事件流必须能告诉消费者是否漏读。
4. 普通用户 Skill 和 demo/admin 控场能力需要拆开。
5. 每次优化需要轻量文档留存，便于协作审查。

## 本次变更

1. `WorldState.queue` 改为以 `ticket_id` 存储排队票，`queue_code` 改为用户展示码，并新增 `queue_code_index` 反查。
2. `/queue/status`、`/queue/cancel` 支持 `ticket_id` 或 `queue_code`；普通 `food-guide` 暂继续使用 `queue_code` 以保持兼容。
3. `idempotency_key` 绑定请求指纹。相同 key 复用到不同餐厅、人数、桌型或场景会返回 `idempotency_conflict`。
4. `GET /events` 增加 `oldest_seq`、`truncated`、`gap_detected`、`missed_count`，心跳脚本在检测到缺口时提示全量核对。
5. `food-guide/scripts/queue-number.js` 移除 admin/reset/inject/advance-time 动作，只保留 `take|status|cancel`。
6. 新增 `sandbox-admin` Skill，承载 `reset`、`inject`、`advance-time` 控场脚本。
7. 增加 `tests/test_phase1_invariants.py`，覆盖票据不覆盖、幂等冲突、事件缺口、手动推进、索引清理。

## 协作约定

- 普通用户流程优先使用 `ticket_id` 作为程序内主键；`queue_code` 只用于展示、人工输入和旧 Skill 兼容。
- `sandbox-admin` 只能用于本地 demo/test 或明确授权调试，不应由普通用户意图自动触发。
- 后续每一阶段继续在 `Sand_box/changes/` 下新增短记录，避免只改代码不留上下文。

## 当时风险的当前状态

1. Admin 鉴权已补齐：所有 `/admin/*` 必须携带 `X-Admin-Token`。
2. snapshot 与用户级 systemd 已补齐，可在单 worker 服务重启后恢复最近状态；多实例一致性仍不支持。
3. 事件流能报告截断，但不能补发已经被内存环丢弃的历史事件。
4. Web 侧 `user_id` 尚未完整端到端贯通，仍需继续收口多用户隔离。

## 当时验证（2026-07-03）

已运行最小验证：

- `python3 -m compileall -q Sand_box/dynamic-sandbox/app`：通过。
- `python3 Sand_box/dynamic-sandbox/tests/test_phase1_invariants.py`：通过，输出 `phase1 invariants OK`。
- `node --check Sand_box/skills/food-guide/scripts/queue-number.js`：通过。
- `node --check Sand_box/skills/sandbox-admin/scripts/control.js`：通过。
- `node --check Sand_box/skills/sandbox-heartbeat/scripts/poll-events.js`：通过。
- `node --check Sand_box/scripts/acceptance-check.js`：通过。
