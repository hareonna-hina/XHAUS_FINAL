# 生活沙盒 · 技术总览

> XHAUS · 栖屋（全天候私人管家）子系统文档。现场演示见 [DEMO-RUNBOOK.md](../DEMO-RUNBOOK.md)。

---

## 1. 定位与原则

### 1.1 系统定位

`dynamic-sandbox`（`:8787`）是 **管家 Agent 的唯一事实与模拟后端**。Agent / Skill **不直连**高德、Open-Meteo 等外部 API，全部经沙盒 Provider 层收敛，以保证：

- 降级与缓存一处管理
- 演示控场（inject rain、满座等）不被真实 API 覆盖
- 密钥不进 Skill 目录与 git

### 1.2 三层架构

```text
┌─────────────────────────────────────────────────────────────┐
│  OpenClaw Agent / Web / Cron                                 │
│  exec skills/*.js  →  HTTP :8787                             │
└───────────────────────────┬─────────────────────────────────┘
                            │
┌───────────────────────────▼─────────────────────────────────┐
│  FastAPI（11 routers，单 worker，有状态）                       │
│  ┌─────────────┐  ┌──────────────┐  ┌─────────────────────┐ │
│  │ Routers     │→ │ WorldState   │←│ clock.tick (5s)     │ │
│  │ /restaurants│  │ queue/orders │  │ evolve 排队/厨房/导航│ │
│  │ /mobility   │  │ events       │  └─────────────────────┘ │
│  └──────┬──────┘  └──────┬───────┘                            │
│         │                │                                     │
│  ┌──────▼────────────────▼───────┐  ┌──────────────────────┐ │
│  │ Provider Layer                 │  │ persist.py           │ │
│  │ OpenMeteo / Amap (mock|hybrid) │  │ snapshot 60s + 关盘  │ │
│  └────────────────────────────────┘  └──────────────────────┘ │
└───────────────────────────────────────────────────────────────┘
```

### 1.3 时间模型

| 字段 | 含义 | 用途 |
|------|------|------|
| `real_time` | 系统时钟 | 缓存 TTL、日志 |
| `sim_now` | 世界时间（默认锚定北京真实时钟） | 营业、排队 ETA、天气索引 |
| `time_scale` | 1 真实秒 = N 模拟秒 | 演示加速 |
| `tick_count` | 单调计数 | 低频刷新、调试 |

---

## 2. 后端模块

### 2.1 目录结构

```text
dynamic-sandbox/app/
├── main.py                 # FastAPI 入口、lifespan、router 注册
├── config.py               # 环境变量与全局常量
├── models.py               # Pydantic 请求/响应模型
├── providers/
│   ├── amap.py             # 高德 geocode / place / route
│   └── open_meteo.py       # Open-Meteo 预报
├── routers/                # HTTP 契约层（持锁调 world）
└── world/
    ├── state.py            # WorldState 单例与实体
    ├── seed.py             # build_world(seed)
    ├── clock.py            # 后台 tick 循环
    ├── events.py           # inject / reset / evolve 编排
    ├── persist.py          # 快照序列化/恢复
    ├── places.py           # 地点解析（沙盒 → 别名 → geocode）
    ├── weather_engine.py   # 天气演化策略
    ├── poi_import.py       # 高德 POI 导入
    ├── orders_service.py   # 点单状态机
    ├── nav_service.py      # 导航会话
    ├── context_service.py  # 跨 skill 活跃上下文
    └── menus.py            # 餐厅菜单生成
```

### 2.2 持久化与进程守护

**文件**：`app/world/persist.py`

- 路径：`~/.openclaw/sandbox/world.snapshot.json`（`.bak` 备份）
- 策略：启动恢复 → 每 60s 异步写盘 → 进程关闭最终写盘
- 原子写：`.tmp` → `replace`
- `admin/reset` 删旧快照并立即写入新世界
- `schema_version` 当前为 **3**（含 orders、nav_sessions、active_context）

**systemd（Linux 部署可选）**：`~/.config/systemd/user/openclaw-sandbox.service`

```ini
EnvironmentFile=-%h/.config/sandbox/env
WorkingDirectory=Sand_box/dynamic-sandbox
ExecStart=/usr/bin/python3 -m uvicorn app.main:app --host 0.0.0.0 --port 8787
Restart=on-failure
```

`start-all.sh` 优先 `systemctl --user start openclaw-sandbox`，无 systemd 时回落后台进程；本地 demo 由仓库根 `launcher.py` 直接管理进程。

### 2.3 天气

**文件**：`providers/open_meteo.py`、`world/weather_engine.py`

| 模式 | 行为 |
|------|------|
| `mock` | 本地马尔可夫模拟（CI/离线） |
| `hybrid`（默认） | Open-Meteo 优先，失败降级 mock |
| `real` | 强依赖 API，失败不覆盖天气 |

- 按商圈坐标拉 hourly 预报，用 **`sim_now` 索引最近小时**
- `scripted_overrides.weather_locked`（inject rain）跳过自然演化
- `GET /weather` 返回 `source`、`provider_mode`、`provider_error`

### 2.4 地图与导航推荐

**文件**：`world/places.py`

地点解析顺序：

1. 经纬度 `lon,lat`
2. 沙盒商圈 / 餐厅 / 场所实体
3. `AREA_ALIASES` 别名词表
4. 高德 `geocode`（hybrid 模式）

- `GET /mobility/plan`：`plans[]` 比价 + `navigation` + `recommendedRoute`
- `GET /mobility/route`：单条高德路线，失败本地估算
- `/health` 暴露 `map_provider_mode`、`amap` 调用统计

### 2.5 POI 导入（实景数据）

**文件**：`world/poi_import.py`

- `POST /admin/import/poi`：按商圈 + 关键词批量拉取高德 POI
- 主键：`r-{hash8}` / `v-{hash8}`（不用高德 poiid 作主键）
- 隐藏态启发式：`capacity`、`popularity`、`turnover` 由菜系+评分推导
- 不足 `min_restaurants` 时从种子数据补足
- `GET /restaurants?live=1`：本地结果外追加 `liveSupplements`（`source: amap`，不入库）
- Reset 钩子：请求体 `import_poi: true` 或 `SANDBOX_RESET_IMPORT_POI=1`；**演示默认关闭**（见 §6）

### 2.6 点单与两阶段支付

**文件**：`world/orders_service.py`、`routers/orders.py`、`world/menus.py`

状态机：

```text
draft → confirmed → preparing → ready → completed
draft|confirmed → cancelled
```

| 接口 | 说明 |
|------|------|
| `GET /orders/menu` | 按餐厅生成菜单 |
| `POST /orders/draft` | 生成草稿 |
| `POST /orders/confirm` | **用户确认**（支付前必须） |
| `POST /orders/pay` | 模拟支付（支持 `scenario=pay_failed`） |
| `GET /orders/{id}` | 查状态 |
| `POST /orders/cancel` / `complete` | 取消 / 取餐完成 |

**事件**：`order.paid`、`order.ready`（tick 推进厨房进度）。
**支付安全**：沙盒内模拟金额；`confirm` 前响应带 `requires_user_confirmation: true`。

### 2.7 导航会话与跨 Skill 上下文

**导航**（`world/nav_service.py`）：

| 接口 | 说明 |
|------|------|
| `POST /mobility/nav/start` | 创建 `nav_session`，写入 `context.navigation` |
| `GET /mobility/nav/{id}` | 查进度 |
| `POST /mobility/nav/end` | 结束/取消 |

- tick 内 `evolve_nav_sessions` 递减 ETA、推送 `nav.progress` / `nav.arrived`
- `admin/time/advance` 可确定性推进导航

**上下文**（`world/context_service.py`）：

| 块 | 写入时机 |
|----|----------|
| `dining` | 取号成功 `sync_dining_from_queue` |
| `mobility` | 出行规划成功 `sync_mobility_from_plan` |
| `navigation` | 导航会话变更 `sync_navigation` |
| `order` | 订单生命周期 `sync_order_from_order` |
| `travel` | 酒旅查询 stub |

`GET/POST /context/active?user_id=`；`default` 用户同步写 `~/.openclaw/workspace/active-context.json`。取消/完成订单时 `clear_order_context` 清空 `order` 块。

**酒旅**（`routers/travel.py`）：`GET /travel/search` 返回 stub 酒店/火车数据，`meituan-travel` skill 直接走沙盒。

---

## 3. Skill 层

### 3.1 架构约定

```text
skills/
├── _shared/
│   ├── sandbox-client.js   # HTTP 封装 + SandboxError 中文提示
│   ├── skill-runner.js     # CLI 解析、ok()、run()
│   ├── summaries.js        # 各 action 自然语言摘要
│   └── context-client.js   # GET/POST /context/active
├── food-guide/             # 搜餐 + 排队
├── food-order/             # 点单支付
├── mobility-planner/       # 出行 + nav-start/nav-status
├── weather/
├── entertainment-scout/
├── meituan-travel/
├── sandbox-heartbeat/      # 事件轮询 + Cron 主动提醒
└── sandbox-admin/          # 控场（非用户路径）
```

- Agent **必须 `exec` 脚本**，禁止联网搜餐厅/编数据
- 输出统一 JSON：`{ success, action, summary, ...data }`
- 同步：`skills/sync.sh` → OpenClaw workspace

### 3.2 关键脚本职责

| Skill | 脚本 | 职责 |
|-------|------|------|
| food-guide | `search-restaurants.js` | 搜餐；`--live 1` 追加高德实景补充 |
| food-guide | `queue-number.js` | 排队取号；成功写 `context.dining` |
| food-order | `food-order.js` | menu → draft → confirm → pay → status |
| mobility-planner | `mobility-plan.js` | 出行比价；子命令 `nav-start` / `nav-status` / `nav-end` |
| meituan-travel | `travel-query.js` | 酒旅查询（`/travel/search`） |
| sandbox-heartbeat | `poll-events.js` | 消费 `order.ready`、`nav.progress` 等事件 |

### 3.3 verify 与动态餐厅 ID

POI 导入后世界可能没有种子店 `r004`。`verify.js` / `e2e-story.js` **动态选取**搜索结果中第一家可用餐厅，避免硬编码 ID 失败。

---

## 4. API 契约

### 4.1 Admin（需请求头 `X-Admin-Token: <SANDBOX_ADMIN_TOKEN>`）

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/admin/reset` | 重置世界；支持 `seed`、`randomize`、`import_poi` |
| POST | `/admin/import/poi` | 从高德拉取 POI |
| POST | `/admin/inject` | 控场（rain、queue_called、order_ready 等） |
| POST | `/admin/clock` | 倍速 / 暂停 |
| POST | `/admin/time/advance` | 确定性推进时间 |
| GET | `/admin/state` | 内存世界快照（debug） |
| GET | `/admin/snapshot` | 磁盘持久化快照（优先读文件） |

### 4.2 业务接口

| 前缀 | 主要路径 |
|------|----------|
| `/restaurants` | 搜索（`live=1` 追加实景补充）、排队取号 |
| `/orders/*` | menu, draft, confirm, pay, list, cancel, complete |
| `/mobility/*` | plan, route, nav/start, nav/{id}, nav/end |
| `/context/*` | active |
| `/travel/*` | search |
| `/weather` | 当前天气（含 `source`、`provider_mode`） |
| `/health` | 健康与 Provider 统计 |
| `/events` | 事件轮询 + SSE |

完整字段契约见 [dynamic-sandbox/api.md](../dynamic-sandbox/api.md)。

---

## 5. 配置与环境变量

密钥与配置统一放在 `~/.config/sandbox/env`（`chmod 600`），**不进 git**。

| 变量 | 默认 | 说明 |
|------|------|------|
| `AMAP_KEY` | — | 高德 Web Service |
| `SANDBOX_ADMIN_TOKEN` | 运行环境配置 | admin 鉴权；不写入仓库 |
| `SANDBOX_MAP_MODE` | `hybrid` | `mock` / `hybrid` / `real` |
| `SANDBOX_WEATHER_MODE` | `hybrid` | 天气 Provider 模式 |
| `SANDBOX_SNAPSHOT` | `1` | 是否启用快照 |
| `SANDBOX_SNAPSHOT_INTERVAL` | `60` | 落盘间隔（秒） |
| `SANDBOX_RESET_IMPORT_POI` | `0` | reset 后是否自动 POI 导入 |
| `SANDBOX_URL` | `http://127.0.0.1:8787` | Skill 侧沙盒地址 |
| `SANDBOX_USER_ID` | `default` | 多用户隔离 |

**CI / 离线演示推荐**：

```bash
export SANDBOX_MAP_MODE=mock
export SANDBOX_WEATHER_MODE=mock
export SANDBOX_RESET_IMPORT_POI=0
```

---

## 6. 演示模式

POI 导入后餐厅 ID/数量不可控，且每次 reset 会打大量高德请求。因此演示采用固定种子的稳态方案：

1. **`scripts/demo-prep.sh`**：显式 `POST /admin/reset` 带 `import_poi: false`，`seed: 42`，`time_scale: 30`
2. **`e2e-story.js`** / **`start-all.sh --reset-demo`**：同样传 `import_poi: false`
3. **`DEMO-RUNBOOK.md`**：现场三连与六幕台词

| 模式 | 触发 | 餐厅 |
|------|------|------|
| 标准演示（默认） | `demo-prep.sh` | ~16 家种子店（r001–r015 等） |
| 实景 POI | `POST /admin/import/poi` 或 `import_poi: true` | 数十~上百真实店名 |

---

## 7. 测试与验收

### 7.1 Python 测试（`dynamic-sandbox/tests/`）

| 文件 | 覆盖 |
|------|------|
| `test_phase1_invariants.py` | 排队不变量 |
| `test_persist_roundtrip.py` | 快照往返 |
| `test_weather_provider.py` | 天气 mock/hybrid |
| `test_mobility_geocode.py` | 地点解析 |
| `test_poi_import.py` | POI 导入（mock 高德） |
| `test_orders_flow.py` | 点单 + `context.order` |
| `test_nav_context.py` | 导航 + 上下文 patch |

### 7.2 Node 验收

| 脚本 | 作用 |
|------|------|
| `scripts/health-check.js` | 沙盒端点 + 可选 skill verify |
| `scripts/acceptance-check.js` | 7 项最终验收 |
| `demo/e2e-story.js` | 六条故事链（搜餐→排队→下雨→导航→点单→酒旅） |
| `scripts/ci.sh` | Python 全量 + demo-prep + verify + acceptance |

```bash
./scripts/ci.sh              # 本地完整 CI
./scripts/ci.sh --isolated   # 无 systemd 环境（如 GitHub Actions）
```

### 7.3 验收标准（7 项）

1. Skill → 沙盒 HTTP（6+ verify）
2. 数据实时演化（tick、inject rain）
3. `/events` 轮询 + SSE
4. e2e-story 六链
5. 文档齐全 + 中文 SandboxError
6. `_shared` + verify 结构
7. context / nav / travel / orders API

---

## 8. 安全边界

| 项 | 措施 |
|----|------|
| 外部 API key | 仅 `~/.config/sandbox/env` 或运行配置 |
| admin 接口 | `X-Admin-Token` 必填 |
| Skill 目录 | 无真实 API 脚本 |
| Agent 调用 | 只 exec `skills/` 下脚本，只访问 `:8787` |
| 支付 | 沙盒模拟，不接真实支付渠道 |

---

## 9. 运维速查

```bash
# 本地 demo：由仓库根 launcher.py 统一管理
python3 ../launcher.py status

# 沙盒单独启动与演示
./scripts/start-all.sh
./scripts/demo-prep.sh
node demo/e2e-story.js --no-reset
node scripts/acceptance-check.js

# Skills 同步
./skills/sync.sh

# 健康
curl -s http://127.0.0.1:8787/health | jq .

# Admin token 从运行配置加载，不打印、不硬编码
set -a
source "$HOME/.config/sandbox/env"
set +a
curl -s -H "X-Admin-Token: ${SANDBOX_ADMIN_TOKEN:?}" \
  http://127.0.0.1:8787/admin/snapshot | jq '.schema_version, .saved_at, .counts'

# 手动 POI 导入（非演示默认）
curl -X POST http://127.0.0.1:8787/admin/import/poi \
  -H "X-Admin-Token: ${SANDBOX_ADMIN_TOKEN:?}" \
  -H 'Content-Type: application/json' \
  -d '{"areas":["望京"],"replace":true}'
```

Linux systemd 部署时另可用 `systemctl --user status/restart openclaw-sandbox`。

---

## 10. 已知限制

| 项 | 说明 |
|----|------|
| 酒旅 | 仅 stub，无预订状态机 |
| Web 多用户 | queue/orders/nav/context/travel 已支持 `user_id`，Web 入口尚未完整端到端贯通 |
| 高德配额 | 批量 POI 导入需控制 QPS；`POI_IMPORT_QUERY_DELAY_SECONDS=0.15` |

---

## 11. 相关文档索引

| 文档 | 用途 |
|------|------|
| [DEMO-RUNBOOK.md](../DEMO-RUNBOOK.md) | 现场演示三连 |
| [demo.md](../demo.md) | 六幕台词 |
| [acceptance.md](../acceptance.md) | 验收标准 |
| [start-guide.md](../start-guide.md) | 启动说明 |
| [dynamic-sandbox/api.md](../dynamic-sandbox/api.md) | HTTP API 契约 |
| [skills/scripts.md](../skills/scripts.md) | Skill 脚本索引 |
