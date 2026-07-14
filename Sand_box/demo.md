# 演示剧本（90 秒）

## 准备

```bash
cd /home/ubuntu/meituan/Sand_box
set -a
source "$HOME/.config/sandbox/env"
set +a
./scripts/start-all.sh --gateway --cron
./scripts/demo-prep.sh          # 演示稳态：seed=42，不导入 POI
node demo/e2e-story.js --no-reset
```

`start-all.sh` 优先使用 `openclaw-sandbox.service`，日常启动会恢复 snapshot；只有 `demo-prep.sh` 在演示前显式 reset。先把运行配置加载到当前 shell，让脚本从环境读取 Admin token；文档不保存 token。

详见 [DEMO-RUNBOOK.md](./DEMO-RUNBOOK.md)。

## 三幕台词（扩展为六条自动化链路）

### 第一幕：搜日料

> 望京附近有什么日料？两个人，预算 300。

Agent exec `search-restaurants.js`，复述 `summary`（评分、等位、推荐）。

### 第二幕：取号叫号

> 帮我在松子那家排个号，2 个人。

返回 `queue_code` 和前方桌数；`GET /context/active` 应写入 `dining`。Cron 心跳或注入叫号后主动提醒就座。

### 第三幕：下雨联动

> 下雨了，从望京去三里屯怎么走？有什么室内活动？

预期：推荐地铁、室内电影；户外公园被降权；`context.mobility` 有记录。

### 第四幕：导航进度

> 导航去三里屯，帮我盯着进度。

用户路径执行 `mobility-plan.js nav-start` → `nav-status`；事件流可产生 `nav.progress`。若现场需要加速，控场人员另行执行 `sandbox-admin/scripts/control.js advance-time`，不能让普通用户意图直接调用 Admin。

### 第五幕：点单支付

> 等待时先点好招牌菜。

`food-order.js`：menu → draft → confirm → pay。

### 第六幕：酒旅（沙盒 stub）

> 周末想去武汉，有火车票吗？

`travel-query.js`（无需 mttravel CLI）。

控场注入雨天：

```bash
curl -X POST http://127.0.0.1:8787/admin/inject \
  -H "X-Admin-Token: ${SANDBOX_ADMIN_TOKEN:?请先设置 SANDBOX_ADMIN_TOKEN}" \
  -H 'Content-Type: application/json' \
  -d '{"kind":"rain"}'
```

## 自动化演示

```bash
node demo/e2e-story.js
```

手工复位：

```bash
curl -X POST http://127.0.0.1:8787/admin/reset \
  -H "X-Admin-Token: ${SANDBOX_ADMIN_TOKEN:?请先设置 SANDBOX_ADMIN_TOKEN}" \
  -H 'Content-Type: application/json' \
  -d '{"seed":42,"randomize":true,"import_poi":false}'
```

演示后不复位时，当前排队、订单、导航和 active context 会按快照策略持久化；需要回到确定性演示状态再运行 `./scripts/demo-prep.sh`。
