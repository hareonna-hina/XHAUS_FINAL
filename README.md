# XHUAS 本地 Demo 工作区

这是一个面向本地联调和演示的 OpenClaw / XHAUS 私人管家工作区，包含 Web、小程序、人格与 Skill 运行时、Satellite 自进化流水线，以及动态生活沙盒。当前实现不是生产系统，不应直接承载真实交易、公开多租户服务或无鉴权的公网流量。

## 目录与权威源

```text
meituan/
├── XHUAS_WEBPAGE/       # Web 前端与 Node 后端，端口 3000
├── XHUAS_MINIPROGRAMM/  # 微信小程序与独立 Node 后端，当前端口 3001
├── XHAUS/               # 唯一权威 XHAUS 源
├── Satellite/           # 唯一权威 Satellite 源
├── Sand_box/            # 唯一权威沙盒与本地生活 Skill 源，端口 8787
└── docs-map.md          # 当前文档地图与历史文档入口
```

`XHUAS_WEBPAGE/` 不再内置 XHAUS、Satellite 或 Sand_box 副本。Web 默认从父工作区发现上述三个顶层组件；可用 `XHUAS_WORKSPACE_ROOT` 指定工作区，或分别用 `XHAUS_ROOT`、`SATELLITE_ROOT`、`SANDBOX_ROOT` 覆盖。

## 调用链

```text
Web / 微信小程序
  -> 各自 Node 后端
     -> 顶层 XHAUS -> OpenClaw Gateway（地址和端口可配置）
     -> 顶层 Satellite/scripts/run_satellite.py run
     -> 顶层 Sand_box/skills -> dynamic-sandbox :8787
```

- Web 的 Satellite 默认生成每用户 proposal，审核后再显式 apply。
- 小程序调用同一 Satellite CLI，但直接 apply。
- Web 的 App Fusion 将结构化计划与事件保存在每用户 `server_runtime` 中；详见 [Web README](./XHUAS_WEBPAGE/README.md)。

## 启动顺序

1. 安装 Node.js 18+、Python 3.10+、OpenClaw CLI，以及各组件依赖。
2. 启动沙盒：

   ```bash
   cd Sand_box
   ./scripts/start-all.sh
   ```

3. 启动 OpenClaw Gateway。Gateway 端口不属于项目固定契约，请在各后端 `.env` 中同步配置 HTTP、WebSocket 和 Token。
4. 启动 Web：

   ```bash
   cd XHUAS_WEBPAGE/backend
   npm install
   npm start
   ```

   访问 `http://127.0.0.1:3000`。

5. 需要微信端时，再启动小程序后端，并在 `backend/.env` 中设置 `PORT=3001`：

   ```bash
   cd XHUAS_MINIPROGRAMM/backend
   npm install
   npm start
   ```

   同时让小程序 `apiBase` 指向该后端。不要在文档或仓库中保存真实公网地址。

## 配置与密钥

- 从各后端的 `.env.example` 创建本机 `.env`；至少设置随机 `JWT_SECRET`。
- Gateway 地址、WebSocket、Token、LLM Provider/Key、地图或搜索服务 Key 均通过环境变量提供。
- 不要提交 `.env`、Token、API Key、恢复码、个人地址或真实服务 IP。
- Gateway 与后端同机时应走本机或内网地址，不要为方便调试直接暴露 Gateway。

## 运行数据保护

以下内容不是可随意清理的源码：

- `XHUAS_WEBPAGE/server_runtime/`、`XHUAS_MINIPROGRAMM/server_runtime/`
- `XHAUS/runtime/`、`~/.xhaus/`、`~/.openclaw/`
- Satellite 的 `.satellite/` 状态、数据库、runs、reports 与备份
- 沙盒快照（默认位于 `~/.openclaw/sandbox/`）和心跳状态

升级、归档或清理前先备份；不要用源码目录整理命令删除这些路径。

## 测试

```bash
(cd XHUAS_WEBPAGE/backend && npm test && npm run lint)
(cd XHUAS_MINIPROGRAMM/backend && npm test && npm run lint)
(cd Satellite && for test_file in meta_skill/test/test_*.py; do python3 "$test_file" || exit 1; done)
(cd Sand_box/dynamic-sandbox && for test_file in tests/test_*.py; do python3 "$test_file" || exit 1; done)
python3 -m compileall -q XHAUS
```

测试依赖本机环境；真实 Gateway、LLM 和微信真机链路需要另行联调，不能仅凭离线测试判定可上线。

## 已知限制

- 系统定位是本地单机 demo；公网发布、权限隔离、审计和多租户边界仍需加固。
- 沙盒能力主要用于模拟生活服务，不代表真实下单、取号、支付或通知。
- Satellite 的真实模型产出需要人工审核；Web 已采用 proposal 流程，小程序当前仍是直接 apply。
- Satellite 的部分旧 executor 测试仍硬编码 macOS Homebrew `init_skill.py` 路径；Linux 测试基线尚未全绿。
- Web 与小程序后端仍有重复实现，配置和行为需分别验证。

更多入口见 [docs-map.md](./docs-map.md)。
