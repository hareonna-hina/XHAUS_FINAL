# 沙盒设计梳理

更新时间：2026-07-03  
范围：`Sand_box/dynamic-sandbox`、`Sand_box/skills`、`XHUAS_WEBPAGE/backend` 的沙盒接入部分。

## 定位

这个沙盒不是静态 JSON mock，而是一个本地运行的“生活世界引擎”。它用 FastAPI 暴露餐厅、排队、天气、出行、娱乐、事件流和控场接口，内部用单进程内存状态模拟一个会随时间变化的世界。

核心目标有三个：

1. 给本地生活 Skill 提供稳定、可演示、可复现的数据源。
2. 让数据具备主动演化能力，例如餐厅自己坐满、排队自己推进、天气自己变化。
3. 给 7x24 主动协同提供事件流，例如剩 5 桌提醒、叫号提醒、下雨导致出行调整。

当前设计明确偏向本地 demo 和黑客松验证，不是生产后端。

## 总体结构

```text
用户消息
  -> XHUAS_WEBPAGE/backend
  -> builtinSkillExecutor
  -> node Sand_box/skills/<skill>/scripts/*.js
  -> Sand_box/skills/_shared/sandbox-client.js
  -> http://127.0.0.1:8787
  -> Sand_box/dynamic-sandbox FastAPI
  -> WorldState 内存世界
```

并行还有一条调试/前端代理链路：

```text
浏览器或调试工具
  -> http://127.0.0.1:3000/api/sandbox/*
  -> XHUAS_WEBPAGE/backend/src/routes/sandbox.js
  -> http://127.0.0.1:8787/*
```

沙盒自身结构：

```text
Sand_box/
  dynamic-sandbox/
    app/
      main.py              FastAPI 入口，启动后台时钟，注册 router
      config.py            时钟、概率、天气、排队、地图等可调参数
      models.py            API 入参模型
      providers/amap.py    高德 Web 服务适配器，失败回退沙盒
      routers/             HTTP API 层
      world/
        state.py           WorldState 和业务方法
        seed.py            初始餐厅、场所、区域、天气数据
        clock.py           后台世界时钟
        events.py          演化规则、事件、控场算子
  skills/
    _shared/               统一 HTTP 客户端、runner、摘要工具
    food-guide/            餐厅搜索、取号、查号、取消
    weather/               天气查询
    mobility-planner/      出行规划和路线
    entertainment-scout/   娱乐推荐
    sandbox-heartbeat/     轮询事件流和主动提醒
```

## 核心设计

### 1. 单进程内存世界

`WorldState` 是沙盒的状态中心，包含：

- `restaurants`：餐厅、座位、排队桌数、翻台速度、热门度。
- `queue`：以 `ticket_id` 为主键的排队票、前方桌数、ETA、状态、异常记录；`queue_code` 只作为对用户展示和兼容旧 Skill 的短码。
- `weather`：当前天气、是否下雨、三日预报。
- `venues`：娱乐场所、是否户外、雨天降权和关闭状态。
- `areas`：商圈坐标和地铁站。
- `events`：事件环形日志。
- `scripted_overrides`：控场锁定状态，例如强制下雨、锁定餐厅满座。

状态全在进程内存，重启即重置。这样适合演示，也避免引入数据库复杂度。代价是不能多实例部署，也没有持久化一致性。

### 2. 后台时钟主动演化

`main.py` 在 FastAPI lifespan 中启动 `world_clock_loop()`。循环每隔 `tick_seconds` 秒调用一次 `tick()`，推进世界时间：

```text
真实时间 tick_seconds 秒
  -> 世界时间前进 tick_seconds * time_scale 秒
  -> 天气低频演化
  -> 餐厅座位和排队演化
  -> 排队票 ahead / ETA / 叫号状态演化
  -> 天气联动
  -> 娱乐场所开闭和名额演化
```

这就是“活的世界”的关键：不是用户查询时临时随机生成结果，而是后台世界持续变化，用户查询只是读取某一刻的状态。

### 3. 锁和并发模型

沙盒必须单 worker 运行，`run.sh` 不使用 `--reload`。原因是世界状态存在进程内存，多 worker 或 reload 子进程会产生多个世界或丢失后台时钟。

并发约定：

- 所有成组读写都通过 `async with world.lock:` 保护。
- `clock.tick()` 整体持锁，避免请求读到演化一半的状态。
- router 只负责参数解析和响应，业务逻辑集中在 `WorldState` 和 `world/events.py`。
- pydantic 只用于 API 入参校验，内部实体用 dataclass，减少每 tick 的校验开销。

### 4. 时间模型

沙盒有自己的世界时间 `world.sim_now`。所有业务时间都读这个值：

- `time_scale=1`：世界时间和真实时间同速。
- demo 时可设置 `time_scale=20` 到 `60`，几十秒内看完十几分钟世界变化。
- `POST /admin/time/advance` 可以在一次请求内确定性推进世界时间，便于测试和演示。

代码中只有事件的 `real_time` 用真实墙钟，目的是调试对时；业务逻辑不依赖真实墙钟。

## 世界演化规则

### 餐厅

餐厅演化由 `evolve_restaurant()` 驱动：

- 翻台释放座位。
- 到店人数按热门度、餐时段、天气系数随机到达。
- 热门店在低空桌数时有概率直接涨满。
- 有空桌且有排队时自动消化队列。
- 通过边沿触发事件，避免每个 tick 重复推送同一种状态。

典型事件：

- `restaurant.full`：从有空桌变为满座。
- `restaurant.has_seat`：从满座变为有空桌。
- `restaurant.queue_surge`：排队跨过阈值。

### 排队

排队由 `take_queue()`、`queue_status()`、`cancel_queue()` 和 `evolve_queue()` 共同构成。

Phase 1 后，排队票内部身份和展示号已拆开：

- `ticket_id` 是内部唯一主键，格式如 `qt-9e1a2b3c4d5e`。
- `queue_code` 是用户可读展示号，格式如 `R004-001`。
- `queue_code_index` 负责从展示号解析到 `ticket_id`，避免不同餐厅排队号覆盖同一张票。
- `idempotency_key` 会绑定请求指纹，同一个 key 不能被复用到不同餐厅、人数、桌型或演示场景。

取号返回的不只是排队号，还包括：

- `ticket_id`
- `queue_code`
- `ahead`
- `eta_min`
- `eta_range`
- `confidence`
- `eta_reason`
- `flow`
- `incidents`
- `possible_accidents`

后台 tick 会主动减少 `ahead`、刷新 ETA、触发剩余桌数提醒、叫号、自动取消或过号。

典型事件：

- `queue.threshold`：前方桌数跨到阈值以内，默认 5 桌。
- `queue.called`：已叫号。
- `queue.seated`：已入座。
- `queue.cancelled`：取消。
- `queue.expired`：叫号后未到，过号。

### 天气和联动

天气由 `evolve_weather()` 低频演化，使用马尔可夫转移和有界随机游走。

下雨会统一影响多个系统：

- 餐厅到店和排队需求提高。
- 户外娱乐场所关闭或降权。
- 打车 `surge` 变为雨天倍率。
- 打车和步行 ETA 变差。
- 事件流推送 `weather.changed`、`venue.closed`、`mobility.surge`。

这部分由 `apply_weather_linkage()` 负责，避免每个业务模块各自复制天气规则。

### 出行和地图

`/mobility/plan` 使用沙盒区域坐标和本地算法生成地铁、打车、步行方案；雨天时会调整打车加价和 ETA。

`/mobility/route` 和 `/geo/*` 支持高德 Web 服务：

- `mock`：只用本地沙盒。
- `hybrid`：有 Key 时优先高德，失败自动回退。
- `real`：强依赖高德，但仍尽量返回 fallback。

Provider 失败会在响应里保留 `provider_error`，方便前端或管家解释降级原因。

### 娱乐

娱乐场所分室内和户外。雨天会关闭或降权户外场所，并在响应中给出：

- `isOpenNow`
- `isOutdoor`
- `weatherDemoted`
- `weatherNote`

健身团课名额 `spotsLeft` 会随 tick 轻量减少，形成可见动态。

## API 边界

核心用户接口：

| 能力 | API |
| --- | --- |
| 健康和概览 | `GET /`、`GET /health` |
| 餐厅 | `GET /restaurants`、`GET /restaurants/{id}` |
| 排队 | `POST /queue/take`、`GET /queue/status`、`POST /queue/cancel` |
| 天气 | `GET /weather` |
| 出行 | `GET /mobility/areas`、`GET /mobility/plan`、`GET /mobility/route` |
| 地理 | `GET /geo/search`、`GET /geo/geocode` |
| 娱乐 | `GET /entertainment`、`GET /entertainment/{id}` |
| 事件 | `GET /events`、`GET /events/stream` |

控场接口：

| 能力 | API |
| --- | --- |
| 注入剧情 | `POST /admin/inject` |
| 改倍速和暂停 | `POST /admin/clock` |
| 确定性推进时间 | `POST /admin/time/advance` |
| 重置世界 | `POST /admin/reset` |
| 查看全局状态 | `GET /admin/state` |

详细字段契约以 [dynamic-sandbox/api.md](./dynamic-sandbox/api.md) 为准。

## Skill 接入

Skill 不直接读 mock 文件，而是通过 `_shared/sandbox-client.js` 请求沙盒 HTTP API。统一输出结构是：

```json
{
  "success": true,
  "action": "search_restaurants",
  "summary": "自然语言摘要，可直接复述",
  "data": {},
  "source": "sandbox",
  "sandbox": "http://127.0.0.1:8787"
}
```

当前 Web 后端还通过 `builtinSkillExecutor.js` 做规则触发：

- 识别用户文本意图。
- 执行对应 Node 脚本。
- 解析脚本 JSON 输出。
- 把结构化结果作为上下文交给管家回复。

这条链路务实可用，但不是严格的 OpenClaw Skill Gateway 权限模型。

## 事件流和主动协同

事件产生入口是 `push_event()`。每条事件包含：

- `seq`：单调递增，幂等去重主键。
- `id`：字符串事件 ID。
- `type`：事件类型。
- `sim_time`：世界时间。
- `real_time`：真实墙钟，仅用于调试。
- `subject`：关联对象。
- `payload`：事件细节。
- `message`：可直接展示的人类可读消息。
- `severity`：`info`、`notice`、`alert`。

消费方式有两种：

```text
GET /events?since=<last_seq>
GET /events/stream?since=<last_seq>
```

`sandbox-heartbeat` 用轮询方式消费事件，并把 `last_seq` 记录在本地状态文件中。SSE 则适合浏览器或长连接客户端。

`GET /events` 响应包含 `oldest_seq`、`truncated`、`gap_detected`、`missed_count`。消费者发现 `gap_detected=true` 时，应执行一次全量状态核对，而不是继续假设事件完整。

## 控场设计

控场接口服务于 demo 和测试，能确定性制造关键剧情：

- 立刻下雨或转晴。
- 让餐厅满座或放出座位。
- 设置排队涨满。
- 暂停或恢复取号。
- 让某张票直接剩 5 桌或叫号。
- 推进世界时间。
- 重置世界并指定随机种子。

这解决了纯随机演化不可控的问题。演示时可以先用自然 tick 展示“世界在跑”，关键节点用 admin 接口兜底。

普通生活 Skill 不再混入 admin 动作。控场脚本已拆到 `sandbox-admin`，仅用于本地 demo、测试或明确授权的调试场景。

## Phase 1 变更状态

本轮已落地的优化见 [changes/2026-07-03-phase1-sandbox-hardening.md](./changes/2026-07-03-phase1-sandbox-hardening.md)。核心变化：

1. 排队票以 `ticket_id` 为唯一主键，`queue_code` 改为展示码并建立反查索引。
2. 幂等键绑定请求指纹，避免同一 key 覆盖不同取号请求。
3. 事件流增加截断和漏读元数据，心跳脚本会提示全量核对。
4. 控场能力拆出 `sandbox-admin`，普通 `food-guide` 只保留取号、查号、取消。
5. 增加 Phase 1 invariant 测试覆盖票据身份、幂等冲突、事件缺口、手动推进和索引清理。

## 已知风险

1. `admin` 无鉴权，且 Web 后端代理了部分 admin 接口。只能用于本地 demo；公网或多人环境必须加权限和环境开关。
2. `WorldState` 是单进程内存状态，不能多实例运行，也没有持久化。
3. 事件日志仍是内存环形列表；虽然能报告缺口，但不能补发已经截断的历史事件。
4. `queue_code` 已不再作为内部主键，但仍是普通 Skill 的默认操作入口；后续要逐步让上层链路携带 `ticket_id`。
5. Web 侧 `builtinSkillExecutor` 主要靠规则抽取触发动作，没有强确认、权限分层和可靠行动编排。

## 设计取舍

| 取舍 | 当前选择 | 原因 | 代价 |
| --- | --- | --- | --- |
| 状态存储 | 内存 `WorldState` | demo 简洁、启动快、容易 reset | 无持久化、不可多实例 |
| 演化方式 | 后台 tick 主动演化 | 数据是真正在变化 | 需要单 worker，测试要控时 |
| 随机性 | `world.rng` 可 seed | 随机但可复盘 | 仍需 admin 保证演示稳定 |
| API 兼容 | 保持旧 Skill 字段 | Skill 改动小 | 响应里有新旧字段混合 |
| 地图 | 高德优先、本地降级 | 真实能力和 demo 稳定性兼顾 | provider 分支复杂 |
| 事件流 | 内存增量 + SSE + 缺口元数据 | 实现快，足够 demo；消费者能知道自己漏读 | 不能补发被截断的历史 |

## 维护建议

短期建议：

1. 给 `/admin/*` 增加本地 token 或 session 权限。
2. 给 `builtinSkillExecutor` 的动作型能力补显式确认策略。
3. 让 Web 和 Skill 调用链优先保存 `ticket_id`，`queue_code` 只作为展示和人工输入兜底。
4. 为 admin 控场建立审计日志，记录谁在何时 reset/inject/advance。

中期建议：

1. 若要多人使用，引入持久化状态或明确每用户独立沙盒实例。
2. 把事件流改成可恢复队列或持久化日志。
3. 将 admin 代理从 Web 生产路径中移除或按环境关闭。
4. 建立端到端测试覆盖：沙盒启动、Skill 脚本、Web 代理、事件消费。
