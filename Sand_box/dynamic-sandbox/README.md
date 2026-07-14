# dynamic-sandbox

`dynamic-sandbox` 是 `Sand_box` 唯一的 FastAPI 世界引擎。它以单 worker 运行 `WorldState`，后台 tick 推进天气、排队、订单和导航，并通过 snapshot 在服务重启后恢复最近状态。

## 启动

推荐从项目根目录启动，以便同时完成 systemd 复用、健康检查和 Skill 挂载：

```bash
cd /home/ubuntu/meituan/Sand_box
./scripts/start-all.sh
```

无 systemd 时可直接运行：

```bash
cd /home/ubuntu/meituan/Sand_box/dynamic-sandbox
./run.sh
```

不要使用多 worker。snapshot 负责重启恢复，但世界演化仍依赖单进程内存状态。

## 当前组成

`app/main.py` 注册 11 个 router：

1. `restaurants`
2. `queue`
3. `orders`
4. `weather`
5. `mobility`
6. `geo`
7. `entertainment`
8. `events`
9. `admin`
10. `context`
11. `travel`

除 `/`、`/health` 外，完整路由矩阵与调用示例见 [api.md](./api.md)，运行时 OpenAPI 见 `http://127.0.0.1:8787/docs`。

已实现的关键链路包括：

- 餐厅筛选、取号/查号/取消和排队列表
- 菜单、订单草稿、用户确认、模拟支付和订单列表
- 出行比价、真实路线降级、导航会话
- dining、mobility、navigation、order、travel active context
- 天气、娱乐、POI/geocode 和酒旅查询 stub
- 增量事件与 SSE
- Admin POI 导入、内存状态和持久化 snapshot

## 持久化与守护

- systemd unit：`openclaw-sandbox.service`
- snapshot：`~/.openclaw/sandbox/world.snapshot.json`
- 策略：启动恢复、默认每 60 秒保存、正常关停保存
- `scripts/start-all.sh` 日常启动不 reset；`scripts/demo-prep.sh` 才显式准备确定性演示世界

## Admin 安全

全部 `/admin/*` 请求必须带 `X-Admin-Token`，token 由运行环境的 `SANDBOX_ADMIN_TOKEN` 提供。不要在文档、代码或仓库中保存 token。普通用户能力走业务 router，Admin 只用于本地 demo/test 或明确授权调试。

## 验证

```bash
cd /home/ubuntu/meituan/Sand_box
node scripts/acceptance-check.js --boot
./scripts/ci.sh
```

详细架构见 [../docs/TECHNICAL-OVERVIEW-2026-07-06.md](../docs/TECHNICAL-OVERVIEW-2026-07-06.md)。原始 `spec.md` 已移至 [../docs/archive/legacy/spec.md](../docs/archive/legacy/spec.md)，仅供历史追溯。
