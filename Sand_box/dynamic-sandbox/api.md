# Dynamic Sandbox API

> Base URL：`http://127.0.0.1:8787`  
> 当前权威实现：`app/main.py` 与 `app/routers/*.py`。交互式 schema 见启动后的 `/docs`。  
> FastAPI 当前注册 11 个业务 router，共 39 个 HTTP 路由（含 `/`、`/health` 两个 meta 路由）。

## 通用约定

- `sim_now`、`*_at` 是世界时间；`real_time` 是墙钟时间。
- 动态世界以单 worker 运行，快照默认启动恢复、每 60 秒保存并在正常关停时保存。
- `user_id` 默认为 `default`。排队、订单、导航、上下文和酒旅调用应沿链路复用同一个值。
- `/admin/*` 全部要求 `X-Admin-Token`。缺失或错误时返回 HTTP 401。
- 资源路径可能返回 HTTP 404；Pydantic 入参错误返回 HTTP 422；部分业务失败为 HTTP 200 + `success:false`。

## 权威路由矩阵

### Meta

| Method | Path | 主要参数 | 用途 |
|---|---|---|---|
| GET | `/` | — | 世界概览 |
| GET | `/health` | — | 健康、Provider 与 snapshot 状态 |

### Restaurants router

| Method | Path | 主要参数 | 用途 |
|---|---|---|---|
| GET | `/restaurants` | `area,cuisine,tag,budget,people,sort,limit,live` | 餐厅筛选；`live=1` 追加实时 POI 补充 |
| GET | `/restaurants/{rid}` | path `rid` | 餐厅详情 |

### Queue router

| Method | Path | 主要参数 | 用途 |
|---|---|---|---|
| POST | `/queue/take` | `restaurant_id,people,customer_name,user_id,idempotency_key,scenario` | 取号 |
| GET | `/queue/status` | `ticket_id` 或 `queue_code`；可带 `user_id` | 查单张票 |
| GET | `/queue/list` | `user_id,include_finished` | 列出排队票 |
| POST | `/queue/cancel` | `ticket_id` 或 `queue_code`；可带 `user_id` | 取消排队 |

### Orders router

| Method | Path | 主要参数 | 用途 |
|---|---|---|---|
| GET | `/orders/menu` | `restaurant_id` | 获取菜单 |
| POST | `/orders/draft` | `restaurant_id,lines,user_id,customer_name,people,note,queue_code` | 创建点单草稿 |
| POST | `/orders/confirm` | `order_id,user_id` | 用户确认订单 |
| POST | `/orders/pay` | `order_id,payment_method,user_id,idempotency_key,scenario` | 确认后模拟支付 |
| GET | `/orders/list` | `user_id,include_finished` | 列订单 |
| GET | `/orders/{order_id}` | path `order_id`；可带 `user_id` | 查订单状态 |
| POST | `/orders/cancel` | `order_id,user_id` | 取消订单 |
| POST | `/orders/complete` | `order_id,user_id` | 完成取餐 |

### Weather router

| Method | Path | 主要参数 | 用途 |
|---|---|---|---|
| GET | `/weather` | `area` 或 `lat,lon` | Open-Meteo 风格天气快照 |

### Mobility router

| Method | Path | 主要参数 | 用途 |
|---|---|---|---|
| GET | `/mobility/areas` | — | 区域与交通配置 |
| GET | `/mobility/plan` | `from,to,time,mode,city` | 多方案对比与导航推荐 |
| GET | `/mobility/route` | `from,to,mode,time,city` | 高德优先、沙盒降级的单路线 |
| POST | `/mobility/nav/start` | `from,to,mode,user_id,city` | 开始导航会话 |
| GET | `/mobility/nav/{nav_id}` | path `nav_id`；可带 `user_id` | 查导航进度 |
| POST | `/mobility/nav/end` | `nav_id,user_id,reason` | 结束或取消导航 |

### Geo router

| Method | Path | 主要参数 | 用途 |
|---|---|---|---|
| GET | `/geo/search` | `keyword,city,limit` | POI 搜索 |
| GET | `/geo/geocode` | `address,city` | 地址转坐标 |

### Entertainment router

| Method | Path | 主要参数 | 用途 |
|---|---|---|---|
| GET | `/entertainment` | `area,type,time,people,budget,mood,limit` | 娱乐筛选 |
| GET | `/entertainment/{vid}` | path `vid` | 娱乐场所详情 |

### Events router

| Method | Path | 主要参数 | 用途 |
|---|---|---|---|
| GET | `/events` | `since,limit,type` | 增量事件；`seq` 用于幂等续读 |
| GET | `/events/stream` | `since,type` | SSE 事件流 |

### Context router

| Method | Path | 主要参数 | 用途 |
|---|---|---|---|
| GET | `/context/active` | `user_id` | 读取活跃上下文 |
| POST | `/context/active` | `user_id`，及 `dining,mobility,navigation,order,travel,clear` | 合并更新或清理上下文块 |

### Travel router

| Method | Path | 主要参数 | 用途 |
|---|---|---|---|
| GET | `/travel/search` | `query,city,user_id` | 酒店/车次沙盒 stub，并写入 travel context |

### Admin router（全部需 `X-Admin-Token`）

| Method | Path | 主要参数 | 用途 |
|---|---|---|---|
| POST | `/admin/inject` | `kind` 及场景参数 | 注入雨天、满座、叫号等剧情 |
| POST | `/admin/clock` | `time_scale,tick_seconds,paused` | 调整世界时钟 |
| POST | `/admin/time/advance` | `minutes,reason,step_minutes` | 确定性推进世界时间 |
| POST | `/admin/reset` | `seed,randomize,import_poi` | 重置世界并刷新快照 |
| POST | `/admin/import/poi` | `areas,restaurant_keywords,venue_keywords,replace,randomize,min_restaurants` | 导入 POI |
| GET | `/admin/state` | — | 当前内存世界状态 |
| GET | `/admin/snapshot` | — | 磁盘快照优先的持久化视图 |

## 用户路径调用示例

### 餐厅、排队与列表

```bash
curl -sG http://127.0.0.1:8787/restaurants \
  --data-urlencode 'area=望京' \
  --data-urlencode 'cuisine=日料' \
  --data-urlencode 'people=2' \
  --data-urlencode 'budget=300'

curl -s -X POST http://127.0.0.1:8787/queue/take \
  -H 'Content-Type: application/json' \
  -d '{"restaurant_id":"r004","people":2,"customer_name":"宋先生","user_id":"web-user-42","idempotency_key":"web-user-42-dinner"}'

curl -sG http://127.0.0.1:8787/queue/list \
  --data-urlencode 'user_id=web-user-42'
```

取号结果中的 `ticket_id` 是程序主键，`queue_code` 适合展示或人工输入。查票与取消时传 `user_id` 可校验归属。

### 点单两阶段确认

```bash
curl -sG http://127.0.0.1:8787/orders/menu \
  --data-urlencode 'restaurant_id=r004'

curl -s -X POST http://127.0.0.1:8787/orders/draft \
  -H 'Content-Type: application/json' \
  -d '{"restaurant_id":"r004","user_id":"web-user-42","people":2,"lines":[{"item_id":"r004-sig-0","quantity":1}]}'

curl -s -X POST http://127.0.0.1:8787/orders/confirm \
  -H 'Content-Type: application/json' \
  -d '{"order_id":"ord-示例","user_id":"web-user-42"}'

curl -s -X POST http://127.0.0.1:8787/orders/pay \
  -H 'Content-Type: application/json' \
  -d '{"order_id":"ord-示例","user_id":"web-user-42","payment_method":"wechat","idempotency_key":"web-user-42-pay-1"}'
```

必须按 `draft → confirm → pay` 调用；支付是沙盒模拟，不接真实支付渠道。

### 出行、导航与 active context

```bash
curl -sG http://127.0.0.1:8787/mobility/plan \
  --data-urlencode 'from=望京' \
  --data-urlencode 'to=三里屯' \
  --data-urlencode 'mode=all'

curl -s -X POST http://127.0.0.1:8787/mobility/nav/start \
  -H 'Content-Type: application/json' \
  -d '{"from":"望京","to":"三里屯","mode":"driving","user_id":"web-user-42"}'

curl -sG http://127.0.0.1:8787/context/active \
  --data-urlencode 'user_id=web-user-42'
```

### 酒旅与事件

```bash
curl -sG http://127.0.0.1:8787/travel/search \
  --data-urlencode 'query=周末武汉火车票' \
  --data-urlencode 'city=北京' \
  --data-urlencode 'user_id=web-user-42'

curl -sG http://127.0.0.1:8787/events \
  --data-urlencode 'since=0' \
  --data-urlencode 'limit=20'

curl -N -H 'Accept: text/event-stream' \
  'http://127.0.0.1:8787/events/stream?since=0'
```

## Admin 调用示例

先在当前 shell 安全加载运行配置，不要把 token 写进文档、命令历史或仓库：

```bash
set -a
source "$HOME/.config/sandbox/env"
set +a
test -n "${SANDBOX_ADMIN_TOKEN:-}" || { echo 'SANDBOX_ADMIN_TOKEN 未设置' >&2; exit 1; }
```

### 注入、推进与重置

```bash
curl -s -X POST http://127.0.0.1:8787/admin/inject \
  -H "X-Admin-Token: ${SANDBOX_ADMIN_TOKEN:?}" \
  -H 'Content-Type: application/json' \
  -d '{"kind":"rain"}'

curl -s -X POST http://127.0.0.1:8787/admin/time/advance \
  -H "X-Admin-Token: ${SANDBOX_ADMIN_TOKEN:?}" \
  -H 'Content-Type: application/json' \
  -d '{"minutes":8,"reason":"demo","step_minutes":1}'

curl -s -X POST http://127.0.0.1:8787/admin/reset \
  -H "X-Admin-Token: ${SANDBOX_ADMIN_TOKEN:?}" \
  -H 'Content-Type: application/json' \
  -d '{"seed":42,"randomize":true,"import_poi":false}'
```

### POI 导入与持久化快照

```bash
curl -s -X POST http://127.0.0.1:8787/admin/import/poi \
  -H "X-Admin-Token: ${SANDBOX_ADMIN_TOKEN:?}" \
  -H 'Content-Type: application/json' \
  -d '{"areas":["望京"],"replace":false,"min_restaurants":10}'

curl -s http://127.0.0.1:8787/admin/snapshot \
  -H "X-Admin-Token: ${SANDBOX_ADMIN_TOKEN:?}"
```

Admin 只用于本地 demo/test 或明确授权调试。普通用户生活请求应走 Restaurants、Queue、Orders、Mobility、Context、Travel 等业务路由。
