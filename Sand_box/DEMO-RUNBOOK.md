# 演示稳态 Runbook（现场 3 条命令）

> 目标：每次演示前世界一致（种子餐厅、可控剧情），**不触发高德 POI 批量导入**。

---

## 演示前检查（30 秒）

```bash
# 1. 确认未开启 reset 自动 POI 导入（应为 0 或空）
grep SANDBOX_RESET_IMPORT_POI ~/.config/sandbox/env 2>/dev/null || echo "SANDBOX_RESET_IMPORT_POI 未设置（OK，默认关）"

# 2. 沙箱健康
curl -sf http://127.0.0.1:8787/health | jq '{tick_count, weather_source, map_provider_mode}'
```

若 `SANDBOX_RESET_IMPORT_POI=1`，演示 reset 会打大量高德请求且餐厅 ID 不可控——**演示前请改为 0 或删除该行**。

---

## 标准三连（推荐）

```bash
cd /home/ubuntu/meituan/Sand_box
set -a
source "$HOME/.config/sandbox/env"
set +a

# ① 启动（保留持久化世界；需要网关/心跳时加 --gateway --cron）
./scripts/start-all.sh

# ② 复位到演示种子（seed=42，不导入 POI，倍速 30x）
./scripts/demo-prep.sh

# ③ 自动化验收（7/7）+ 六条故事链
node scripts/acceptance-check.js
```

等价端到端故事（含 reset，与 demo-prep 一致）：

```bash
node demo/e2e-story.js
```

---

## 现场台词（六幕）

与 `demo.md` 一致，OpenClaw 对话时按序引导 agent `exec` 对应脚本：

| 幕 | 用户说法 | Skill / 脚本 |
|----|----------|----------------|
| 1 | 望京附近有什么日料？两个人，预算 300 | `search-restaurants.js` |
| 2 | 帮我在某店排个号，2 个人 | `queue-number.js take` |
| 3 | 下雨了，去三里屯怎么走？有什么室内活动？ | `weather-query` + `mobility-plan` + `entertainment-query` |
| 4 | 导航去三里屯，帮我盯着进度 | `mobility-plan.js nav-start` → `nav-status` |
| 5 | 等待时先点好招牌菜 | `food-order.js` menu → draft → confirm → pay |
| 6 | 周末想去武汉，有火车票吗？ | `travel-query.js` |

控场加速（可选）：

```bash
curl -s -X POST http://127.0.0.1:8787/admin/inject \
  -H 'Content-Type: application/json' \
  -H "X-Admin-Token: ${SANDBOX_ADMIN_TOKEN:?请先设置 SANDBOX_ADMIN_TOKEN}" \
  -d '{"kind":"rain"}'
```

---

## 演示后 / 故障恢复

```bash
# 服务状态
systemctl --user status openclaw-sandbox

# 日志
journalctl --user -u openclaw-sandbox -n 50 --no-pager

# 重新准备演示世界
./scripts/demo-prep.sh

# 完整 CI（mock 模式，无外链依赖）
./scripts/ci.sh
```

---

## 与 POI 导入演示的区别

| 场景 | reset 参数 | 餐厅数量 |
|------|------------|----------|
| **标准演示**（本 Runbook） | `seed:42, import_poi:false` | ~15 家种子店（含 r004 等） |
| POI 实景演示 | `POST /admin/import/poi` 或 `import_poi:true` | 数十~上百真实店名 |

标准演示用 `demo-prep.sh`；需要真实店名时再手动 `import/poi`。
