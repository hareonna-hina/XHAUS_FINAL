# 全天候私人管家 · 启动与演示指南

## 前置条件

| 依赖 | 用途 |
|---|---|
| Python 3.10+ | 沙箱后端 |
| Node.js 18+ | Skill 脚本 |
| OpenClaw CLI | Agent + Cron（可选）|
| curl | 健康检查 |

默认端口：沙箱 **8787** · Gateway **18789**

## 一键启动（推荐）

```bash
cd /home/ubuntu/meituan/Sand_box
./scripts/start-all.sh
```

`start-all.sh` 优先启动/复用用户级 `openclaw-sandbox.service`；未安装该 unit 时回退到项目 `.run/` 下的后台进程。日常启动保留现有世界，不会隐式 reset。

可选参数：

```bash
./scripts/start-all.sh --all
./scripts/start-all.sh --gateway --cron --demo
./scripts/start-all.sh --reset-demo
```

| 参数 | 作用 |
|---|---|
| `--all` | Gateway + Cron + 打开 UI |
| `--gateway` | 后台启动 `openclaw gateway` |
| `--cron` | 注册管家心跳（每 30s）|
| `--demo` | 跑 `demo/e2e-story.js` |
| `--reset-demo` | 显式复位为 `seed=42`、不导入 POI、倍速 30x |

## systemd 与持久化

沙盒保持单 worker，由用户级 systemd unit 守护：

```bash
systemctl --user status openclaw-sandbox
systemctl --user restart openclaw-sandbox
journalctl --user -u openclaw-sandbox -f
```

默认快照：

- 主文件：`~/.openclaw/sandbox/world.snapshot.json`
- 备份：同目录 `.bak`
- 保存时机：启动恢复、默认每 60 秒、正常关停
- 内容：排队、订单、导航会话、active context、事件序号等世界状态

因此服务重启通常恢复最近快照；`/admin/reset` 才会明确重建世界。仍必须单 worker 运行，不能用多 worker 共享这份进程内状态。

## 手动启动顺序

### 1. 沙箱（无 systemd 时）

```bash
cd /home/ubuntu/meituan/Sand_box/dynamic-sandbox
./run.sh
curl -s http://127.0.0.1:8787/health
```

### 2. 挂载 Skills

```bash
cd /home/ubuntu/meituan/Sand_box
bash skills/install.sh
```

### 3. Gateway 与心跳（可选）

```bash
openclaw gateway --port 18789
bash skills/sandbox-heartbeat/install-cron.sh
```

## 健康、Admin 与快照检查

```bash
node scripts/health-check.js           # 沙箱 API
node scripts/health-check.js --skills  # 沙箱 + 全部 Skill
curl -s http://127.0.0.1:8787/health
```

所有 Admin API 都要求 token。不要把 token 写进文档或仓库；需要手工调用时从运行配置加载：

```bash
set -a
source "$HOME/.config/sandbox/env"
set +a

curl -s http://127.0.0.1:8787/admin/snapshot \
  -H "X-Admin-Token: ${SANDBOX_ADMIN_TOKEN:?请先设置 SANDBOX_ADMIN_TOKEN}"
```

## 端到端演示

```bash
cd /home/ubuntu/meituan/Sand_box
set -a
source "$HOME/.config/sandbox/env"
set +a
./scripts/demo-prep.sh
node demo/e2e-story.js --no-reset
```

六条故事：搜餐厅 → 取号叫号 → 下雨联动 → 导航进度 → 点单支付 → 酒旅查询。

OpenClaw 对话测试见 [demo.md](./demo.md)。

## 最终验收

```bash
cd /home/ubuntu/meituan/Sand_box
set -a
source "$HOME/.config/sandbox/env"
set +a
node scripts/acceptance-check.js --boot
./scripts/ci.sh
```

对照当前 7 项标准见 [acceptance.md](./acceptance.md)。

## 停止

```bash
./scripts/stop-all.sh --gateway --cron

# systemd 服务也可单独停止
systemctl --user stop openclaw-sandbox
```

正常停止会在退出阶段再次保存 snapshot。
