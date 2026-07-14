# OpenClaw Skill 可执行脚本索引

Agent 必须通过 `exec` 运行脚本获取沙盒事实，禁止自行编造。脚本输出 JSON，优先向用户复述顶层 `summary`，细节再读同级结构化字段。

环境变量：

- `SANDBOX_URL`：默认 `http://127.0.0.1:8787`
- `SANDBOX_USER_ID`：排队、订单、导航、context 与酒旅共用的用户标识
- `SANDBOX_ADMIN_TOKEN`：只供 `sandbox-admin` 控场；脚本自动加入 `X-Admin-Token`

## 用户路径

普通生活请求只走下列用户能力，不得自动转成 `/admin/*` 控场。

| 能力 | Skill | 主脚本 / action | 验证 |
|---|---|---|---|
| 搜餐厅 | `food-guide` | `scripts/search-restaurants.js` | `scripts/verify.js` |
| 取号、查号、取消 | `food-guide` | `scripts/queue-number.js take|status|cancel` | 同上 |
| 菜单、草稿、确认、支付、状态 | `food-order` | `scripts/food-order.js menu|draft|confirm|pay|status|cancel|complete` | `scripts/verify.js` |
| 天气 | `weather` | `scripts/weather-query.js` | `scripts/verify.js` |
| 出行、路线、导航会话 | `mobility-planner` | `scripts/mobility-plan.js`、`route`、`nav-start`、`nav-status` | `scripts/verify.js` |
| 娱乐 | `entertainment-scout` | `scripts/entertainment-query.js` | `scripts/verify.js` |
| 酒店/车次沙盒查询 | `meituan-travel` | `scripts/travel-query.js` | `scripts/verify.js` |

### food-order

必须遵守两阶段确认：`menu → draft → 向用户复述并获得确认 → confirm → pay`，不能跳过用户确认。

```bash
node skills/food-order/scripts/food-order.js menu --restaurant-id r004
node skills/food-order/scripts/food-order.js draft --restaurant-id r004 --item r004-sig-0 --qty 1 --people 2 --user web-user-42
node skills/food-order/scripts/food-order.js confirm --order-id '<order_id>' --user web-user-42
node skills/food-order/scripts/food-order.js pay --order-id '<order_id>' --method wechat --user web-user-42
```

### meituan-travel

当前沙盒主路径不依赖 `mttravel` CLI：

```bash
node skills/meituan-travel/scripts/travel-query.js --city 北京 --query '周末武汉火车票' --user web-user-42
```

返回酒店/车次演示快照并写入 `context.travel`，不代表真实库存或已完成预订。

## 主动协同路径

`sandbox-heartbeat` 读取 `/events?since=`，按 `seq` 去重并主动处理排队、订单、导航和天气事件。

| 能力 | 脚本 |
|---|---|
| 单次轮询 | `sandbox-heartbeat/scripts/poll-events.js` |
| 持续循环 | `sandbox-heartbeat/scripts/run-loop.js` |
| SSE 单次连接 | `sandbox-heartbeat/scripts/stream-once.js` |
| 盯排队票 | `sandbox-heartbeat/scripts/watch-queue.js` |

安装 Cron：`bash sandbox-heartbeat/install-cron.sh`。`start-all.sh` 会把默认状态文件指向项目 `.run/heartbeat-state.json`；也可通过 `SANDBOX_HEARTBEAT_STATE` 覆盖。

## 控场路径

`sandbox-admin` 只用于本地 demo/test 或明确授权调试，与用户路径严格分离。它可 reset、推进时间和注入剧情，但普通用户的“帮我排号/导航/点单”不能触发这些动作。

```bash
node skills/sandbox-admin/scripts/control.js reset --seed 42
node skills/sandbox-admin/scripts/control.js advance-time --minutes 8
node skills/sandbox-admin/scripts/control.js inject --kind rain
node skills/sandbox-admin/scripts/control.js inject --kind queue_called --queue-code R004-001
```

运行前由环境提供 `SANDBOX_ADMIN_TOKEN`，不要把 token 写入脚本、文档或仓库。直接调用 API 时也必须带 `X-Admin-Token`。

## 验证

```bash
cd /home/ubuntu/meituan/Sand_box
./scripts/start-all.sh
./scripts/ci.sh --skip-e2e     # Python tests + 7 个用户/心跳 Skill verify
node scripts/acceptance-check.js
```

`sandbox-admin` 不做常规 verify，避免验证过程意外重置或改写世界。
