# XHAUS 项目审查报告：整体架构、动态沙盒与本地生活 Skill

> 历史归档（2026-07-01）：风险与架构判断仅代表当时快照，当前入口和权威源见根 `README.md` 与 `docs-map.md`。

审查日期：2026-07-01  
审查范围：`XHAUS/`、`Satellite/`、`XHUAS_WEBPAGE/`、`XHUAS_MINIPROGRAMM/`、`Sand_box/dynamic-sandbox/`、`Sand_box/skills/`

## 1. 总体结论

这个项目已经具备一个可演示的 OpenClaw/XHAUS 全天候私人管家雏形：有 XHAUS 核心、Satellite 元技能探索、Web/小程序入口、动态沙盒、以及餐饮/天气/出行/娱乐/心跳类本地生活 Skill。沙盒和本地生活 Skill 已经能完成端到端验证。

但从严格工程视角看，当前系统仍主要处于“本地单机 demo / 黑客松集成态”，还不是可以开放给真实用户的全天候管家系统。主要短板集中在：

- 控制面与用户面权限未隔离。
- 动态沙盒是单进程内存世界，没有持久化和多实例一致性。
- 排队业务存在真实的数据正确性 bug。
- 事件流只能支撑 demo 级主动提醒，缺少可靠消费契约。
- Web 侧内置 Skill 执行器仍是规则抽取，不是强确认的行动编排。
- Satellite 与 XHAUS runtime 的集成边界仍不清晰，部分能力更像实验脚手架。

## 2. 当前结构

### 2.1 顶层模块

| 路径 | 角色 | 当前状态 |
| --- | --- | --- |
| `XHAUS/` | XHAUS 核心框架、CLI、技能管理、OpenClaw 连接 | 有较完整框架代码，但和沙盒生活能力不是同一个 runtime 主链路 |
| `Satellite/` | Meta-skill / 技能生成 / 网关探索 | 有桥接、路由、日志嗅探、测试，但风险较高，生产边界不清 |
| `XHUAS_WEBPAGE/` | Web 后端和前端 | 当前本地生活能力主要通过这里的 `builtinSkillExecutor` 触发 Node 脚本 |
| `XHUAS_MINIPROGRAMM/` | 小程序相关后端/入口 | 与 Web 后端有一定重复，需要明确源头 |
| `Sand_box/dynamic-sandbox/` | FastAPI 动态世界沙盒 | 已实现核心生活场景、事件流、时间推进和 admin 控场 |
| `Sand_box/skills/` | 本地生活 Skill Node 脚本 | 已接入沙盒，能完成餐饮、天气、出行、娱乐、心跳验证 |

### 2.2 沙盒与 Skill 链路

当前本地生活链路大致为：

```text
用户消息
  -> XHUAS_WEBPAGE/backend/src/services/builtinSkillExecutor.js
  -> spawn node Sand_box/skills/<skill>/scripts/*.js
  -> Sand_box/skills/_shared/sandbox-client.js
  -> FastAPI dynamic-sandbox http://127.0.0.1:8787
  -> 返回结构化 JSON + summary
  -> Web 后端把结果作为事实上下文交给管家回复
```

这个链路已经能跑通，但它是“Web 后端内置规则触发 + Node 脚本 + 本地沙盒”的实用集成，不是一个严格的 OpenClaw skill gateway 权限模型。

## 3. 已实现的能力

### 3.1 FastAPI 动态沙盒

已实现模块：

- 餐厅搜索：`GET /restaurants`、`GET /restaurants/{id}`
- 排队取号：`POST /queue/take`、`GET /queue/status`、`POST /queue/cancel`
- 天气查询：`GET /weather`
- 出行规划：`GET /mobility/areas`、`GET /mobility/plan`、`GET /mobility/route`
- 地理检索：`GET /geo/search`、`GET /geo/geocode`
- 娱乐推荐：`GET /entertainment`、`GET /entertainment/{id}`
- 事件流：`GET /events`、`GET /events/stream`
- 控场接口：`POST /admin/inject`、`POST /admin/clock`、`POST /admin/time/advance`、`POST /admin/reset`、`GET /admin/state`

实现特征：

- `WorldState` 是单进程内存世界。
- `world_clock_loop()` 后台持续推进模拟时间。
- 餐厅、排队、天气、娱乐、出行存在动态联动。
- 下雨会影响户外娱乐场所、打车加价、出行 ETA。
- admin 可以注入雨天、晴天、餐厅满座、暂停取号、叫号、前方取消等演示剧情。
- 高德 provider 存在，`/geo/*` 和 `/mobility/route` 支持高德优先、本地降级。

### 3.2 本地生活 Skill

已实现脚本：

| Skill | 脚本 | 能力 |
| --- | --- | --- |
| `food-guide` | `search-restaurants.js` | 餐厅搜索、按区域/菜系/预算/人数筛选 |
| `food-guide` | `queue-number.js` | 取号、查号、取消、演示推进 |
| `weather` | `weather-query.js` | 天气与三日预报 |
| `mobility-planner` | `mobility-plan.js` | 出行方案、本地路线、高德路线降级 |
| `entertainment-scout` | `entertainment-query.js` | 娱乐场所推荐 |
| `sandbox-heartbeat` | `poll-events.js`、`watch-queue.js` | 轮询事件流、盯排队号、生成主动提醒 |

共同基础：

- `_shared/sandbox-client.js` 统一封装 `SANDBOX_URL`、timeout、JSON 解析、错误处理。
- `_shared/skill-runner.js` 统一输出 `{ success, action, summary, data, source, sandbox }`。
- Web 后端通过 `spawn("node", [scriptPath, ...args], shell:false)` 调用，命令注入风险相对可控。

### 3.3 端到端验证

已执行验证：

- `python3 -m compileall -q Sand_box/dynamic-sandbox/app`：通过。
- `node --check Sand_box/skills/food-guide/scripts/queue-number.js`：通过。
- `node --check Sand_box/skills/mobility-planner/scripts/mobility-plan.js`：通过。
- 启动沙盒后执行 `node scripts/health-check.js --skills`：通过。

健康检查覆盖：

- `/health`
- `/restaurants`
- `/weather`
- `/events`
- `/events/stream`
- `/mobility/plan`
- `/entertainment`
- `POST/GET /queue`
- `food-guide`
- `weather`
- `mobility-planner`
- `entertainment-scout`
- `sandbox-heartbeat`

注意：`run.sh` 当前没有可执行权限，直接 `./run.sh` 会失败，需要 `bash run.sh` 或先 `chmod +x run.sh`。

## 4. 关键问题与风险

### P0：admin 控场无鉴权，且被 Web 后端代理

FastAPI admin 路由当前没有任何鉴权：

- `Sand_box/dynamic-sandbox/app/routers/admin.py`
- `/admin/inject`
- `/admin/clock`
- `/admin/time/advance`
- `/admin/reset`
- `/admin/state`

Web 后端也直接代理了这些接口：

- `XHUAS_WEBPAGE/backend/src/routes/sandbox.js`
- `/api/sandbox/admin/time/advance`
- `/api/sandbox/admin/inject`
- `/api/sandbox/admin/reset`
- `/api/sandbox/admin/state`

同时 FastAPI 和 Web 后端 CORS 都偏开放。实际风险是：任何能访问服务的人都可以重置世界、推进时间、强制下雨、强制叫号、关闭场所。这对 demo 可以接受，对真实用户系统不可接受。

建议：

- admin 接口加本地开发 token 或 session 权限。
- Web 后端不要默认代理 admin，至少要按环境开关控制。
- admin 操作加审计日志。
- 普通 Skill 不允许直接调用 admin。

### P1：排队号全局碰撞导致票据覆盖

当前排队号生成逻辑是：

```text
queue_code = 餐厅名首字 + 餐厅内递增序号
```

但 `world.queue` 是全局按 `queue_code` 存储。种子数据里已经存在同首字餐厅，例如：

- `海底捞火锅(望京店)`
- `海归小馆(中关村店)`

复现结果：

```text
海底捞火锅(望京店) -> 海01
海归小馆(中关村店) -> 海01
queue_size = 1
stored = r013 海归小馆(中关村店)
```

第二张票会覆盖第一张票。影响范围：

- 查号查到别人票。
- 取消错误票。
- 心跳提醒错人。
- admin 强制叫号操作错对象。

建议：

- 内部主键使用 `ticket_id`。
- `queue_code` 至少包含餐厅短码，如 `HDL-001`、`HGUI-001`。
- `/queue/status` 支持 `ticket_id` 或 `(restaurant_id, queue_code)`。
- 对旧 `queue_code` 做兼容，但不要再作为全局唯一主键。

### P1：普通生活 Skill 混入 admin 能力

`food-guide/scripts/queue-number.js` 不只做用户排队，还实现了：

- `reset`
- `advance`
- `advance-time`

这些会调用 `/admin/reset`、`/admin/inject`、`/admin/time/advance`。这会把演示控场能力暴露给普通生活 Skill。

建议：

- 拆出 `sandbox-admin.js` 或 `demo-control` Skill。
- `food-guide` 只保留用户能力：取号、查号、取消。
- Web 后端生产路径禁止调用 admin action。

### P1：事件流缺少可靠消费契约

当前事件日志是内存环形列表，超过 `EVENT_LOG_MAX = 500` 直接删除最旧事件。`GET /events` 返回 `latest_seq`，但不返回：

- `oldest_seq`
- `truncated`
- `gap_detected`
- `missed_count`

如果心跳进程停太久，再用旧 `since` 轮询，会静默漏事件。

`sandbox-heartbeat` 额外实现了 `watch-queue.js` 轮询 `/queue/status`，这是务实补丁，但也说明事件流本身还不够可靠。

建议：

- `read_events` 返回 `oldest_seq` 和 `truncated`。
- 如果 `since < oldest_seq - 1`，明确告诉客户端发生 gap。
- 心跳侧遇到 gap 后触发全量状态 reconcile。
- SSE 增加断连检测、连接数限制和心跳策略。

### P2：幂等键没有绑定请求参数

`idempotency_key` 当前只按 key 查旧票。如果同一个 key 被不同餐厅、不同人数、不同用户复用，会直接返回旧票。

建议：

- 幂等索引存储请求签名：`restaurant_id + people + customer_name + scenario`。
- 同 key 同签名返回旧结果。
- 同 key 不同签名返回 409 或 `{success:false, incident:"idempotency_conflict"}`。

### P2：参数校验偏松

当前主要问题：

- `/restaurants` 的 `limit` 只有下界，没有上界。
- `/entertainment` 的 `limit` 没有上界。
- `ClockRequest.time_scale`、`tick_seconds` 没有上界。
- `InjectRequest.kind` 是普通字符串，虽然算子内有 allowed set，但模型层没有枚举。
- 天气未知区域静默 fallback 到“望京”，没有提示。

建议：

- 路由层为 `limit` 加 `le=50` 或更小。
- `ClockRequest` 增加合理上界，例如 `time_scale <= 3600`、`tick_seconds <= 60`。
- admin kind 使用 `Literal[...]`。
- 天气响应返回 `requested_area`、`resolved_area`、`fallback: true`。

### P2：Web 内置 Skill 执行器仍是规则抽取

`builtinSkillExecutor.js` 能把用户意图映射到脚本，但当前仍有明显局限：

- 区域默认落到“望京”。
- 路线无法抽取时默认目的地可能是“国贸”。
- 娱乐类型会把“电影/汤泉/游戏”等中文词直接传给沙盒 `type`，但沙盒按英文 `movie/bar/ktv/...` 精确匹配。
- 取号确认主要依赖是否解析出明确餐厅，缺少更强的行动确认模型。

建议：

- 把参数抽取结果作为显式中间结构返回，要求高风险动作确认。
- 中文娱乐类型映射到沙盒枚举，如 `电影 -> movie`。
- 无明确出发地/目的地时不要默认国贸，应追问。
- 取号前必须确认餐厅、人数和用户授权。

### P3：启动脚本权限和文档不一致

文档多处写 `cd dynamic-sandbox && ./run.sh`，但当前 `run.sh` 权限为 `664`，不可直接执行。

建议：

- 将 `run.sh` 标记为可执行。
- 或统一文档写 `bash run.sh`。
- `_shared/sandbox-client.js` 的错误提示也应改成仓库真实路径，例如 `cd Sand_box/dynamic-sandbox && bash run.sh`。

## 5. 未完成或不应误认为已完成的部分

### 5.1 沙盒不是生产后端

当前动态沙盒：

- 无数据库。
- 无多用户隔离。
- 无持久化。
- 无分布式一致性。
- 无重启恢复。
- 无真实订单/真实取号。
- 单 worker 运行，不能水平扩展。

它适合：

- demo
- e2e 验证
- 本地生活能力联调
- 管家主动协同故事线演示

不适合：

- 真实用户取号
- 真实交易
- 生产级事件通知
- 多租户状态管理

### 5.2 OpenClaw 架构集成仍不彻底

虽然项目有 XHAUS、Satellite、Skill 目录，但当前本地生活能力的实际主链路主要走 Web 后端内置执行器和 Node 脚本，不是完整的 OpenClaw Gateway 权限模型。

后续需要明确：

- XHAUS runtime 是否直接管理这些 Skill。
- Web 后端是否只是 UI/API 层。
- Satellite 生成/发现能力是否能进入正式技能注册。
- admin 控场是否只属于开发者控制面。

## 6. 建议修复顺序

### 第一优先级：防止错误状态和越权控制

1. 修复排队号碰撞。
2. admin 接口加鉴权，Web 代理默认关闭。
3. 从普通 `food-guide` 中移除 admin action。
4. 取号前加入明确确认机制。

### 第二优先级：提高主动协同可靠性

1. 事件流加入 `oldest_seq/truncated/gap_detected`。
2. 心跳遇到 gap 后做全量 reconcile。
3. 盯号状态和事件消费状态统一管理。
4. SSE 增加连接控制和断连感知。

### 第三优先级：收紧输入和技能映射

1. 所有 `limit`、`time_scale`、`tick_seconds` 加上界。
2. admin request model 使用枚举。
3. 修复娱乐类型中文到枚举映射。
4. 未识别区域/路线时追问，不默认硬落点。

### 第四优先级：架构收敛

1. 明确 `Sand_box/dynamic-sandbox` 是唯一沙盒源。
2. 明确 `Sand_box/skills` 是唯一生活 Skill 源。
3. 清理或归档重复/历史入口。
4. 把 Web、小程序、XHAUS runtime 对 Skill 的调用路径统一成一套契约。

## 7. 可接受的当前定位

如果当前目标是黑客松展示或本地 demo，这个模块已经基本达标：

- 能搜索餐厅。
- 能取号、查号、取消。
- 能模拟排队推进和叫号。
- 能查询天气。
- 能根据雨天影响出行和娱乐推荐。
- 能通过事件流/心跳做主动提醒。
- 能通过 admin 控场稳定复现故事线。

如果目标是“全天候私人管家”的真实可用基础设施，当前还需要把权限、安全、事件可靠性、状态持久化、多用户隔离和行动确认补齐。

