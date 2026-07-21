# 动态沙盒后续设计方案（2026-07-06）

> **定位**：把 `dynamic-sandbox` 从「硬编码生活世界」演进为 **「外部 API 提供环境事实 + 本地时钟驱动业务模拟」** 的生活服务引擎。  
> **原则**：只有 **排队/点单/支付** 等美团侧无法稳定获取的业务逻辑在本地建模；天气、地理、导航、餐厅 POI 等尽量走外部 API，降低维护成本、提升真实性与可扩展性。

---

## 0. 结论先行（可行性判断）

| 维度 | 判断 |
|------|------|
| **整体方向** | ✅ 可行，且与现有代码高度契合（`providers/amap.py`、hybrid 路由、`/mobility/route` 已存在） |
| **天气 API 化** | ✅ 低风险首选；Open-Meteo 免费、无 key、有预报，可按 `sim_now` 索引 |
| **导航 API 化** | ✅ 高德 key 已验证（geocode / driving / transit 均 OK），hybrid 链路可直接激活 |
| **餐厅 POI API 化** | ✅ 可行，但必须在 **reset 时快照导入**，不能每次请求实时查（ID 不稳定、缺排队字段） |
| **排队/点单模拟** | ✅ 必须保留本地；这是沙盒核心价值，也是唯一拿不到真实 API 的部分 |
| **复杂度** | ⚠️ 不是「变简单」，而是 **把硬编码维护成本换成 Provider 集成成本**；净收益在扩展性与真实性 |

---

## 1. 当前基线（2026-07-06 已完成 vs 未完成）

### 1.1 已完成（P1 + P2，2026-07-06）

| 项 | 状态 | 说明 |
|----|------|------|
| 演化失衡（排队爆炸） | ✅ | `QUEUE_WAITING_HARD_MAX` + `queue_cap()` balking |
| 双时间轴混乱 | ✅ | `SIM_ANCHOR_REAL_CLOCK=True`，`sim_now` 锚定北京真实时钟 |
| 单用户世界 | ✅ | `user_id` 贯穿取号/查号/取消；`GET /queue/list` |
| 地理词表过小 | ✅（过渡） | `AREA_ALIASES` + `resolve_area()`；geocode/plan 兜底 |
| SKILL.md 泄漏智谱 key | ✅ 已删 | **仍建议尽快轮换**（曾进入 system prompt） |
| admin 无鉴权 | ✅ | `X-Admin-Token`；skills / Web 代理 / start-all 已适配 |
| skill 双源漂移 | ✅ | `Sand_box/skills/sync.sh` rsync 单向同步 |
| 真实 API 脚本混入 | ✅ | `mt-queue.js`、`crawl-*.js` 归档至 `archive/real-api-scripts/` |
| 高德 key 落位 | ✅ | `~/.config/sandbox/env`（`chmod 600`），**不进 git/workspace** |

### 1.2 仍未完成（原四阶段 + 平台项）

| 优先级 | 项 | 说明 |
|--------|-----|------|
| **P0** | 沙盒持久化 | 重启世界归零；无 snapshot 序列化/恢复 |
| **P0** | 进程守护 | 沙盒仍 `nohup uvicorn`；曾静默死亡；gateway 有 systemd，沙盒没有 |
| 阶段 1 余 | systemd user service | `openclaw-sandbox.service`，`EnvironmentFile=~/.config/sandbox/env` |
| 阶段 2 | 点单 + 两阶段支付 | 无 `orders` 模块；无菜单/订单/支付实体；无 `food-order` skill |
| 阶段 3 | 酒旅沙盒化 | `meituan-travel` 仍依赖真实 `mttravel` CLI，与「无真实 API」矛盾 |
| 阶段 4 | 导航会话 | 无 `nav.progress` 事件；路线为静态一次性结果 |
| 阶段 4 | 跨 skill 上下文 | 无结构化 `active-context.json`；靠 agent 自然语言传递 |
| 平台 | OpenClaw 长期记忆滞后 | `memory search` 查不到 session 已存信息 |
| 平台 | session 不隔离 | `--session-id` 自定义无效，全落 `agent:main:main` |
| 平台 | 13 个废弃 agent | 模型 `deepseek-v4-flash` 不存在，需清理或改模型 |
| 安全 | 智谱 key 轮换 | 泄漏 key 已从 SKILL 删除，但未在智谱后台轮换 |

---

## 2. 目标架构：「事实层 + 模拟层 + 时钟层」

```text
┌─────────────────────────────────────────────────────────────────┐
│  Agent / Web / Skills（只调 :8787，不直连外部 API）              │
└────────────────────────────┬────────────────────────────────────┘
                             │ HTTP
┌────────────────────────────▼────────────────────────────────────┐
│  dynamic-sandbox FastAPI（单 worker）                            │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐ │
│  │ Routers      │  │ WorldState   │  │ clock.tick() 5s      │ │
│  │ /restaurants │→ │ restaurants  │←│ 推进 sim_now         │ │
│  │ /queue       │  │ queue        │  │ 演化排队/座位        │ │
│  │ /weather     │  │ orders (新)  │  │ 拉取缓存的天气       │ │
│  │ /mobility    │  │ events       │  └──────────────────────┘ │
│  │ /geo         │  │ scripted_ovr │                            │
│  └──────┬───────┘  └──────┬───────┘                            │
│         │                 │                                      │
│  ┌──────▼─────────────────▼───────┐  ┌────────────────────────┐ │
│  │ Provider Layer（新增/扩展）     │  │ Persistence（P0 待做） │ │
│  │  OpenMeteoProvider  天气预报    │  │ snapshot.json / sqlite │ │
│  │  AmapProvider       地图/POI   │  │ 启动恢复 / 定时落盘    │ │
│  │  mode: mock|hybrid|real        │  └────────────────────────┘ │
│  └──────────────┬─────────────────┘                              │
└─────────────────┼────────────────────────────────────────────────┘
                  │ HTTPS（沙盒内部，带缓存/限额/降级）
     ┌────────────┼────────────┐
     ▼            ▼            ▼
 Open-Meteo    高德 Web     （未来）其他 POI
 天气预报       地理/导航
```

### 2.1 三层职责划分

| 层 | 职责 | 数据来源 | 是否随 tick 变 |
|----|------|----------|----------------|
| **事实层（Fact）** | 地理坐标、POI 元数据、天气预报、路线 polyline | 外部 API + reset 快照 | 天气按 sim_now 索引；POI 快照不变 |
| **模拟层（Sim）** | 排队状态机、座位演化、叫号/过号、点单/支付、事故注入 | 纯本地 | ✅ 每 tick |
| **控场层（Script）** | inject rain、强制满座、暂停取号 | admin API | 覆盖事实层/模拟层 |

**硬规则**：Skill 和 Agent **永不**直接调用高德/Open-Meteo；全部经沙盒 Provider，保证降级、缓存、鉴权、审计一处收敛。

---

## 3. 外部 API 集成设计

### 3.1 Provider 抽象（建议新增 `app/providers/base.py`）

```python
class ProviderMode(str, Enum):
    MOCK = "mock"      # 纯本地，CI/离线测试
    HYBRID = "hybrid"  # 有 key 用 API，失败降级本地（默认）
    REAL = "real"      # 强依赖 API，失败暴露 provider_error

class WeatherProvider(Protocol):
    async def get_weather(self, lat: float, lon: float, at: datetime) -> WeatherState: ...

class MapProvider(Protocol):
    def geocode(self, address: str, city: str) -> dict: ...
    def place_search(self, keyword: str, city: str, limit: int) -> list[dict]: ...
    def route(self, origin: str, dest: str, mode: str) -> dict: ...
```

配置统一入口（`config.py` + 环境变量）：

| 变量 | 默认 | 说明 |
|------|------|------|
| `SANDBOX_MAP_MODE` | `hybrid` | 地图 Provider 模式 |
| `SANDBOX_WEATHER_MODE` | `hybrid` | 天气 Provider 模式 |
| `AMAP_KEY` | 见 `~/.config/sandbox/env` | 高德 Web Service |
| `SANDBOX_ADMIN_TOKEN` | `sandbox-local-admin` | admin 鉴权 |
| `SANDBOX_PROVIDER_CACHE_TTL` | `300` | 地理/路线缓存秒数 |
| `SANDBOX_WEATHER_CACHE_TTL` | `600` | 天气缓存秒数（真实时间） |

启动加载 env（写入 systemd unit）：

```bash
# ~/.config/sandbox/env（已创建，chmod 600）
AMAP_KEY=<your-key>
SANDBOX_ADMIN_TOKEN=sandbox-local-admin
```

### 3.2 天气：Open-Meteo（阶段 A，首选）

**为什么不用高德天气**：Open-Meteo 免费、全球覆盖、hourly 预报 16 天、响应格式与现有 `weather_payload` 接近。

**与 sim_now 的耦合方案**（解决「加速 8h 天气不变」）：

```text
tick / 每 WEATHER_REFRESH_TICKS：
  1. 若 scripted_overrides.weather_locked → 跳过（保留 inject rain）
  2. 取商圈坐标 (lat, lon) — 来自 areas 或 geocode 结果
  3. 若缓存未过期 → 用缓存
  4. 否则请求 Open-Meteo Forecast API（一次拉 24~48h hourly）
  5. 用 world.sim_now 在 hourly 数组中插值/取最近小时
  6. 写回 world.weather；is_raining 跨边界 → push weather.changed
```

**降级**：API 失败 → 保留现有马尔可夫模拟器（`evolve_weather` 本地分支）。

**改动面**：
- 新增 `app/providers/open_meteo.py`
- `evolve_weather()` 改为「刷新策略」而非纯随机游走
- `GET /weather` 响应不变（skill 零改造）

### 3.3 地图/导航：高德（阶段 B，key 已就绪）

**现状**：`AmapClient` 已实现 `geocode`、`place_text`、`route(driving/transit/walking)`；`/geo/*`、`/mobility/route` 已 hybrid。

**待补齐**：

| 项 | 动作 |
|----|------|
| 激活 key | systemd `EnvironmentFile=~/.config/sandbox/env`；或 `run.sh` source |
| `/mobility/plan` 增强 | 区域无法识别时，先 geocode 再算路线（不限 15 商圈） |
| 任意地址导航 | `plan_route` 支持「地址字符串」而不仅是 `areas` 键 |
| 坐标系 | 高德返回 GCJ-02；内部 haversine 可继续用（同城误差可接受） |
| 限额 | 单进程内存缓存 + 按 endpoint 计数；日志告警 |

**导航会话（阶段 4 预研）**：

```text
POST /mobility/nav/start  → nav_session_id
GET  /mobility/nav/{id}   → 当前进度（结合高德 ETA + sim 时间推进）
tick  → push nav.progress（每 N 分钟或偏离路线）
POST /mobility/nav/end
```

初期可只做「会话记录 + ETA 递减模拟」，不必真做 GPS 轨迹。

### 3.4 餐厅/娱乐 POI：高德导入 + 本地快照（阶段 C）

**原则**：API 只负责 **reset 时灌数据**；运行时排队/座位/营业态仍由模拟层驱动。

**导入流程**（`POST /admin/import/poi` 或 reset 钩子）：

```text
1. 按商圈列表 + 关键词（美食/火锅/日料/电影院…）调高德 place/text
2. 归一化为 Restaurant / Venue dataclass：
   - id: 沙盒自生成 r-{hash8}（不用高德 poiid 作主键，避免下次 import 对不上）
   - amap_poi_id: 保留作溯源
   - name, address, rating(若有), tel, openHours(解析 typecode+营业时间文本)
   - 隐藏态启发式：capacity/popularity 从评分+人均+类型推导
3. 写入 world.restaurants / world.venues
4. 可选：序列化进 snapshot（持久化后）
```

**不能从 API 拿到的字段**（必须本地默认或模拟）：

- `queue_waiting`、`seats_free`、`turnover_min_per_table`
- 菜单、订单、支付状态
- 电影场次细节（可用模板 + 当晚 sim 时间生成）

**搜索接口**：

- `GET /restaurants`：先查本地快照；可选 `?live=1` 追加高德实时 POI 作补充（标记 `source: amap`）
- Agent 侧仍只 exec `search-restaurants.js`，不感知来源

---

## 4. 本地模拟：排队与点单（核心不变 + 扩展）

### 4.1 排队（已成熟，继续作为标杆）

保留现有能力：

- 状态机：`waiting → called → seated | expired | cancelled`
- 幂等指纹、`ticket_id` / `queue_code` 双轨
- 8 种事故 catalog、事件流 gap 检测
- `user_id` 多用户隔离（已完成）
- 演化上限 + balking（已完成）

**后续小优化**：

- `queue_waiting` 与活跃票 `ahead` 一致性校验（防漂移）
- 按 `user_id` 限流（单用户同店同时仅 1 张 waiting 票）

### 4.2 点单 + 两阶段支付（阶段 2，未做）

**新增模块** `app/world/orders.py` + `routers/orders.py`：

```text
实体：
  MenuItem     菜品（可 per-restaurant 种子或 POI 导入后手工模板）
  Order        订单（draft → confirmed → paid → completed | cancelled）
  Payment      支付意图（awaiting_confirm → processing → success | failed）

流程：
  POST /orders/draft      生成草稿（菜单+人数+备注）
  POST /orders/confirm    agent 必须显式确认后才可支付
  POST /orders/pay        模拟支付（可 inject 失败/超时）
  GET  /orders/{id}       查状态
  tick → 厨房制作进度 → push order.ready

Skill：food-order（或扩展 food-guide）
  node food-order.js draft|confirm|pay|status
```

**与排队联动**：`order.ready` 事件可触发「您的餐已备好」；取号 `queue.called` 后可建议点单。

**支付安全**：沙盒内模拟金额，不接真实支付；`pay` 前响应里带 `requires_user_confirmation: true`。

---

## 5. 时间模型（统一口径）

| 概念 | 定义 | 用途 |
|------|------|------|
| `real_time` | `datetime.now()` | 事件戳记、缓存 TTL、日志 |
| `sim_now` | 世界时间（默认锚定北京真实时钟） | 营业判定、排队 ETA、天气索引 |
| `time_scale` | 1 real 秒 = N 模拟秒 | demo 加速 |
| `tick_count` | 单调计数 | 天气低频刷新、调试 |

**API 数据与时间**：

| 数据类型 | 绑定时间 | 说明 |
|----------|----------|------|
| 天气预报 | `sim_now` | 取 forecast 对应小时 |
| 驾车 ETA | `real_time` 或 `sim_now` | 接受「按当前路况」近似；demo 可说「约 N 分钟」 |
| 餐厅 POI | reset 时刻快照 | 不随 tick 变 |
| 排队/座位 | `sim_now` | 完全模拟 |

**演示加速**：`time_scale=30` 时，天气仍按 `sim_now` 推进取预报——这是正确行为；inject rain 覆盖优先级最高。

---

## 6. P0：持久化与进程守护（必须先做）

API 化之前建议先解决「重启归零」和「静默死亡」，否则导入的 POI 快照也会丢。

### 6.1 Snapshot 持久化

**文件**：`~/.openclaw/sandbox/world.snapshot.json`（或 `Sand_box/dynamic-sandbox/data/`）

**内容**（JSON，版本号 `schema_version`）：

```json
{
  "schema_version": 1,
  "saved_at": "ISO8601",
  "sim_now": "...",
  "tick_count": 0,
  "restaurants": { "...": { "seats_free": 3, "queue_waiting": 5 } },
  "queue": { "qt-xxx": { "...": "..." } },
  "weather": { "...": "..." },
  "venues": { "...": "..." },
  "events_tail": [ "最近 N 条" ],
  "event_seq": 123,
  "scripted_overrides": {},
  "next_seq_per_rest": {},
  "idempotency_index": {}
}
```

**策略**：

- 启动：`load_snapshot()` 若存在则恢复，否则 `build_world()` + 可选 POI import
- 定时：每 60s 或每 100 tick `async` 写盘（持锁外序列化拷贝）
- 关闭：lifespan finally 写一次
- `POST /admin/reset`：删 snapshot + 重建

**实现**：`app/world/persist.py`；`WorldState` 增加 `to_snapshot()` / `from_snapshot()`。

### 6.2 systemd user service

**文件**：`~/.config/systemd/user/openclaw-sandbox.service`

```ini
[Unit]
Description=OpenClaw Dynamic Sandbox
After=network.target

[Service]
Type=simple
WorkingDirectory=/home/ubuntu/meituan/Sand_box/dynamic-sandbox
EnvironmentFile=/home/ubuntu/.config/sandbox/env
ExecStart=/usr/bin/python3 -m uvicorn app.main:app --host 0.0.0.0 --port 8787 --no-access-log
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now openclaw-sandbox
```

**与 gateway 对齐**：两者均 user service；`start-all.sh` 改为优先 `systemctl --user start openclaw-sandbox`。

---

## 7. 阶段 3–4 与其他系统

### 7.1 酒旅沙盒化（`meituan-travel`）

**问题**：skill 依赖真实 `mttravel` CLI，与沙盒前提矛盾。

**方案**：

- 新增 `routers/travel.py`：酒店/机票 **搜索快照 + 价格随机游走**（仿排队模式）
- 或降级为「推荐 + 外链占位」，不做预订状态机
- skill 改为只调 `:8787`，删除 CLI 依赖

### 7.2 跨 Skill 上下文（阶段 4）

**文件**：`~/.openclaw/workspace/active-context.json`（或沙盒 `GET /context/active`）

```json
{
  "updated_at": "ISO8601",
  "user_id": "default",
  "dining": {
    "restaurant": "海底捞",
    "restaurant_id": "r004",
    "area": "望京",
    "people": 2,
    "queue_code": "R004-001",
    "eta_end": "2026-07-06T20:30:00"
  },
  "mobility": { "from": "...", "to": "..." }
}
```

**写入**：`queue-number.js` take 成功、`mobility-plan.js` plan 成功时 POST 沙盒  
**读取**：各 skill 启动时 GET，注入 summary

### 7.3 OpenClaw 平台项（沙盒外，但阻塞体验）

| 项 | 建议 |
|----|------|
| 长期记忆滞后 | 查 `openclaw memory` 索引配置；确认 session → memory 落盘钩子 |
| session 不隔离 | 报 OpenClaw bug 或改用不同 agent id；短期用 `user_id` 在沙盒层隔离 |
| 13 个废弃 agent | 批量改 `zhipu/glm-5.2` 或删除 Web 残留 |
| exec 无边界 | workspace 规则限制 agent 只能 exec skills 目录脚本 |

---

## 8. 安全与密钥

| 密钥 | 存储 | 禁止 |
|------|------|------|
| 高德 `AMAP_KEY` | `~/.config/sandbox/env` | skill 目录、SKILL.md、git |
| `SANDBOX_ADMIN_TOKEN` | 同上 | 默认值仅用于本地 demo |
| 智谱 key | `openclaw.json` only | **已从 SKILL 删除；请轮换泄漏过的 key** |

**轮换检查清单**：

- [ ] 智谱开放平台轮换曾写入 `food-guide/SKILL.md` 的 key
- [ ] 确认 `openclaw.json` 内 zhipu key 未进 session 导出
- [ ] 高德 key 配额监控（日调用上限）

---

## 9. 实施路线图（建议顺序）

### Phase 0 — 稳态基础（1–2 天）【P0，阻塞一切】✅ 2026-07-06 完成

- [x] `persist.py` snapshot 存取
- [x] `openclaw-sandbox.service` + `EnvironmentFile`
- [x] `run.sh` / `start-all.sh` 对接 systemd（`--reset-demo` 可选复位）
- [x] 验证：restart 后排队票、sim_now 恢复

### Phase A — 天气 API 化（1 天）

- [ ] `OpenMeteoProvider` + hybrid 降级
- [ ] `evolve_weather` 改为 forecast 索引
- [ ] 测试：inject rain 仍优先；加速 2h sim_now 天气随之变
- [ ] `SANDBOX_WEATHER_MODE=mock` 用于 CI

### Phase B — 地图/导航激活（1 天）

- [ ] systemd 加载 `AMAP_KEY`（已验证 key 有效）
- [ ] `/geo/geocode`「光熙家园」走 amap 真坐标（别名作 fallback）
- [ ] `/mobility/route` 作为默认推荐；`/mobility/plan` 保留比价摘要
- [ ] 文档更新：不再维护扩展 `AREA_ALIASES`（逐步废弃）

### Phase C — POI 导入（2–3 天）

- [ ] `POST /admin/import/poi` + reset 钩子
- [ ] 种子逻辑：`build_world(seed)` vs `import_from_amap(areas, keywords)`
- [ ] 隐藏态启发式 + 最小 10 家餐厅保证
- [ ] skill 无感（响应 schema 不变）

### Phase D — 点单支付（3–5 天）【原阶段 2】✅ 2026-07-06 完成

- [x] `orders` 模块 + `food-order` skill
- [x] 两阶段 confirm → pay + 事件 `order.paid` / `order.ready`
- [x] `tests/test_orders_flow.py` + skill verify

### Phase E — 导航会话 + 上下文（2–3 天）【原阶段 4】

- [ ] `nav_session` + `nav.progress` 事件
- [ ] `active-context.json` 结构化传递
- [ ] `meituan-travel` 沙盒化或降级

### Phase F — 平台清理（并行）

- [ ] 智谱 key 轮换
- [ ] 废弃 agent 清理
- [ ] OpenClaw memory/session 问题跟进

---

## 10. API 契约变更预览

**保持兼容（skill 不改）**：

- `GET /weather`、`GET /restaurants`、`POST /queue/take`、`GET /mobility/plan`

**新增**：

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/admin/import/poi` | 从高德拉取并刷新快照 |
| GET | `/admin/snapshot` | 导出当前快照（debug） |
| POST | `/orders/draft` | 点单草稿 |
| POST | `/orders/confirm` | 用户确认 |
| POST | `/orders/pay` | 模拟支付 |
| GET | `/orders/{id}` | 订单状态 |
| POST | `/mobility/nav/start` | 导航会话（Phase E） |
| GET | `/context/active` | 跨 skill 上下文 |

**废弃（渐进）**：

- 纯本地 `areas` 15 商圈限制 → 改为 geocode 动态解析
- `AREA_ALIASES` 手工表 → POI+geocode 后仅作 offline fallback

---

## 11. 测试策略

| 层级 | 内容 |
|------|------|
| 单元 | `test_phase1_invariants.py` 保留；加 `test_persist_roundtrip`、`test_weather_provider_mock` |
| 集成 | `SANDBOX_MAP_MODE=mock` 全链路；`hybrid` 有 key 时抽测 geocode |
| 回归 | `node skills/food-guide/scripts/verify.js`；`acceptance-check.js` |
| 演示 | `demo/e2e-story.js`：真实地址导航 + 取号 + 推进时间 |

**CI 原则**：默认 `mock`，不依赖外网和 key。

---

## 12. 运维速查（目标态）

```bash
# 环境变量
source ~/.config/sandbox/env

# 沙盒（systemd）
systemctl --user status openclaw-sandbox
systemctl --user restart openclaw-sandbox
journalctl --user -u openclaw-sandbox -f

# Gateway
systemctl --user restart openclaw-gateway

# Skills 同步
/home/ubuntu/meituan/Sand_box/skills/sync.sh

# 健康检查
curl -s :8787/health | jq .
curl -s -H "X-Admin-Token: $SANDBOX_ADMIN_TOKEN" :8787/admin/state | jq .sim_now

# 手动导入 POI（Phase C 后）
curl -s -X POST :8787/admin/import/poi \
  -H "X-Admin-Token: $SANDBOX_ADMIN_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"areas":["望京","三里屯"],"keywords":["美食","火锅"]}'
```

---

## 13. 风险与对策

| 风险 | 对策 |
|------|------|
| 高德配额耗尽 | 缓存 + reset 时批量导入；运行时少调 API |
| 外网不可用 | hybrid 自动降级本地；health 里暴露 `provider_degraded: true` |
| sim_now 与预报时间错位 | 预报只缓存「起报时间+hourly 数组」，按 sim_now 取 index |
| POI 数据质量参差 | 导入后人工种子补丁；保留 `r001` 等演示店 |
| 持久化损坏 | snapshot 写临时文件再 rename；保留 `world.snapshot.bak` |
| demo 不可控 | `scripted_overrides.weather_locked` + inject 保留 |

---

## 14. 与「完备方案」的对照

本方案覆盖：

1. ✅ 用户提出的 **API 化环境 + 本地排队模拟** 架构  
2. ✅ 原四阶段路线图中 **未完成** 的 P0、点单支付、酒旅、导航会话、上下文  
3. ✅ 已完成的 P1/P2 作为基线，避免重复劳动  
4. ✅ 密钥安全、systemd、持久化、测试、运维闭环  

**建议下一步执行**：**Phase 0（持久化 + systemd）** → **Phase A（天气）** → **Phase B（激活高德）**。  
Phase 0 完成后，POI 导入和点单模块才有意义。

---

*文档版本：2026-07-06 v1*  
*高德 key 已验证并写入 `~/.config/sandbox/env`（勿提交 git）*
