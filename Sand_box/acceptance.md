# 最终验收标准（当前 7 项）

`scripts/acceptance-check.js` 是 7 项验收的可执行依据；`scripts/ci.sh` 还会运行 Python 测试和 7 个可验证 Skill。

## 七项标准

| # | 标准 | 自动验证 |
|---|---|---|
| 1 | OpenClaw Skill 通过 `_shared/sandbox-client.js` 调用 dynamic-sandbox HTTP | `food-guide`、`food-order`、`weather`、`mobility-planner`、`entertainment-scout`、`sandbox-heartbeat` 共 6 个 verify，并检查天气来源 |
| 2 | 数据实时演化而非静态 JSON | 注入雨天后天气/事件变化，等待 tick 后 `tick_count` 增长，餐厅响应含 `sim_now` |
| 3 | 事件既可轮询也可 SSE 连接 | `GET /events` 与 `GET /events/stream` |
| 4 | 至少 3 条自然语言链路 | 实际运行 `demo/e2e-story.js --no-reset` 的 6 条故事链 |
| 5 | 启动文档齐全且连接失败报错可读 | 检查入口文件，并验证 `SandboxError` 中文提示 |
| 6 | Skill 结构清晰、易扩展 | `_shared` 四个公共模块、`skills/scripts.md`、逐 Skill `verify.js` |
| 7 | 上下文、导航、酒旅、点单 API 可用 | 实调 `/context/active`、`/mobility/nav/*`、`/travel/search`、`/orders/menu` |

`scripts/ci.sh` 额外执行 `meituan-travel/scripts/verify.js`。`sandbox-admin` 是控场路径，不纳入普通用户 Skill verify。

## 当前命令

```bash
cd /home/ubuntu/meituan/Sand_box
set -a
source "$HOME/.config/sandbox/env"
set +a

# 保留当前持久化世界，启动后验收
./scripts/start-all.sh
node scripts/acceptance-check.js

# 沙箱未启动时由验收脚本自动启动
node scripts/acceptance-check.js --boot

# 完整离线/mock CI：Python tests + demo-prep + 7 个 Skill verify + 7/7 验收
./scripts/ci.sh

# 无 systemd 的隔离环境
./scripts/ci.sh --isolated
```

验收会改变沙盒状态。演示前需要确定性世界时，先执行：

```bash
./scripts/demo-prep.sh
node demo/e2e-story.js --no-reset
```

运行 `demo-prep.sh` 或验收前应按上例把运行配置加载到当前 shell；脚本显式使用 `seed=42`、`import_poi=false` 和 `time_scale=30`。日常 `start-all.sh` 不会自动 reset，重启后从 snapshot 恢复。

## 六条故事链

| 链路 | 用户说法 | Skill 脚本 |
|---|---|---|
| 搜餐厅 | 望京附近日料，2 人预算 300 | `food-guide/scripts/search-restaurants.js` |
| 取号叫号 | 帮我在某店排号 | `food-guide/scripts/queue-number.js` + `sandbox-heartbeat/scripts/poll-events.js` |
| 下雨联动 | 下雨了怎么去三里屯，有什么室内活动 | `weather-query.js` + `mobility-plan.js` + `entertainment-query.js` |
| 导航进度 | 导航去某地并盯进度 | `mobility-plan.js nav-start` / `nav-status` |
| 点单支付 | 等待时先点招牌菜 | `food-order/scripts/food-order.js` |
| 酒旅查询 | 周末武汉火车票 | `meituan-travel/scripts/travel-query.js` |

排队叫号、雨天和时间推进只能由 `sandbox-admin` 或带 `X-Admin-Token` 的明确控场调用加速，不能由普通用户意图自动触发。

## 人工 OpenClaw 验收

1. 执行 `./scripts/start-all.sh --gateway --cron`。
2. 确认本项目 `skills/` 已由 `skills/install.sh` 挂载。
3. 按 [demo.md](./demo.md) 六幕台词对话；Agent 应执行对应脚本并复述顶层 `summary`。

OpenClaw Gateway 对话依赖本机 CLI，因此自动化主要覆盖 Skill → 沙箱 HTTP；Web 侧 `user_id` 端到端贯通仍是当前限制。
