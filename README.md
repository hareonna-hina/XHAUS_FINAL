<div align="center">
  <img src="./logo.png" alt="XHAUS Logo" width="168">

  <h1>XHAUS · 栖屋</h1>

  <p><strong>本地优先、人格化、可进化的 AI 私人管家工作区</strong></p>
  <p>
    连接 Web 与微信小程序入口，整合 XHAUS 人格与 Skill 运行时、Satellite 自进化流水线、<br>
    动态生活沙盒及 MobileGym GUI 智能体环境。
  </p>

  <p>
    <a href="./QUICKSTART.md">
      <img src="https://img.shields.io/badge/Quick_Start-One--Click-111111?style=flat-square" alt="Quick Start">
    </a>
    <a href="https://www.python.org/downloads/">
      <img src="https://img.shields.io/badge/Python-3.10%2B-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.10+">
    </a>
    <a href="https://nodejs.org/">
      <img src="https://img.shields.io/badge/Node.js-18%2B-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 18+">
    </a>
    <a href="https://github.com/Purewhiter/mobilegym">
      <img src="https://img.shields.io/badge/MobileGym-Purewhiter%2Fmobilegym-181717?style=flat-square&logo=github&logoColor=white" alt="MobileGym">
    </a>
  </p>

  <p>
    <a href="#快速开始">快速开始</a> ·
    <a href="#系统架构">系统架构</a> ·
    <a href="#项目结构">项目结构</a> ·
    <a href="./docs-map.md">文档中心</a>
  </p>
</div>

> [!IMPORTANT]
> XHAUS 当前定位为本地单机演示与研发工作区，并非生产系统。请勿直接用于真实交易、公开多租户服务，或将未鉴权的 Gateway 与后端暴露到公网。

## 项目简介

XHAUS 将对话式 AI、人格配置、长期记忆、工具调用、移动端 GUI 操作和 Skill 自进化能力组织在同一个本地工作区中。项目提供统一启动器，可自动检查环境、创建 Python 虚拟环境、安装依赖、配置项目内 OpenClaw Gateway，并拉起全部服务。

### 核心能力

- **人格化管家**：通过 Profile、Agent、记忆与 Skill 构建可持续使用的私人 AI 助手。
- **多端交互**：同时提供 Web 控制台、微信小程序后端与浏览器控制台。
- **GUI 智能体**：集成 [Purewhiter/mobilegym](https://github.com/Purewhiter/mobilegym)，支持移动应用模拟与视觉模型操作链路。
- **App Fusion**：将结构化计划、事件和工作区状态按用户持久化，并在 Web 端统一呈现。
- **Satellite 自进化**：从交互反馈生成、评估和发布 Skill；Web 端采用 proposal 审核流程。
- **动态生活沙盒**：以本地 mock 数据模拟餐厅、排队、出行和天气等生活服务，便于安全演示与联调。
- **本地优先**：运行状态、用户数据和服务配置默认保留在本机，便于隔离、调试与审计。

## 系统架构

```mermaid
flowchart LR
    User["用户"]

    subgraph Entry["交互入口"]
        Web["Web 控制台<br>:3000"]
        Mini["微信小程序 / 浏览器控制台<br>:3001"]
        Mobile["MobileGym<br>:3002"]
    end

    subgraph Core["智能体核心"]
        XHAUS["XHAUS<br>Profile · Agent · Memory · Skill"]
        Gateway["OpenClaw Gateway<br>:18790"]
        Satellite["Satellite<br>Skill 自进化流水线"]
    end

    Sandbox["动态生活沙盒<br>FastAPI :8787"]

    User --> Web
    User --> Mini
    User --> Mobile
    Web --> XHAUS
    Mini --> XHAUS
    Web --> Mobile
    XHAUS --> Gateway
    Web --> Satellite
    Mini --> Satellite
    Web --> Sandbox
    Satellite --> XHAUS
```

顶层 `XHAUS/`、`Satellite/` 与 `Sand_box/` 是共享能力的权威源；Web 和小程序仅作为产品入口，不维护这些运行时的副本。

## 快速开始

### 1. 环境要求

| 依赖 | 最低版本 | 建议 |
| --- | --- | --- |
| [Python](https://www.python.org/downloads/) | **3.10+** | 推荐 3.11+；Windows 安装时勾选 **Add Python to PATH** |
| [Node.js](https://nodejs.org/) | **18+** | MobileGym 推荐 22+ |
| 操作系统 | Windows / macOS / Linux | Windows 与 macOS 提供一键启动文件；Linux 使用命令行 |
| [Git LFS](https://git-lfs.com/) | 克隆仓库时建议安装 | 用于恢复图片、字体、音视频和 MobileGym 数据等大文件 |

> [!NOTE]
> 首次启动需要联网安装 npm / PyPI 依赖，耗时取决于网络和设备性能。启动器不会覆盖系统已有的 OpenClaw 配置；默认运行项目内的独立 Gateway。

### 2. 启动全部服务

| 平台 | 一键启动 | 命令行 |
| --- | --- | --- |
| Windows | 双击 `start.bat` 或 `一键启动.bat` | `py -3 launcher.py start` |
| macOS | 双击 `一键启动.command` | `python3 launcher.py start` |
| Linux | — | `python3 launcher.py start` |

启动器会依次完成：

1. 检查 Python、Node.js 和端口占用；
2. 创建 `.venv` 并安装 Python 依赖；
3. 安装各前端与 Node.js 后端依赖；
4. 准备项目内 OpenClaw Gateway 与演示配置；
5. 启动服务、执行健康检查并打开 Web 控制台。

启动成功后访问 **<http://127.0.0.1:3000>**。

### 3. 服务入口

| 地址 | 服务 | 用途 |
| --- | --- | --- |
| <http://127.0.0.1:3000> | Web 控制台 | 主要演示入口、管家对话与 App Fusion |
| <http://127.0.0.1:3001> | 小程序后端 | 微信小程序 API 与浏览器控制台 |
| <http://127.0.0.1:3002> | MobileGym | 手机模拟器与 GUI 手动操作界面 |
| <http://127.0.0.1:8787/docs> | Dynamic Sandbox | FastAPI 生活沙盒接口文档 |
| `ws://127.0.0.1:18790` | OpenClaw Gateway | 默认项目内对话网关 |

### 4. 状态与停止

```bash
# 查看所有服务状态
python launcher.py status

# 停止由启动器拉起的所有服务
python launcher.py stop
```

Windows 也可以双击 `stop.bat`，macOS 可以双击 `一键停止.command`。

更完整的首次运行、演示动线与故障排查请参阅 [QUICKSTART.md](./QUICKSTART.md)。

## 项目结构

```text
XHAUS_FINAL-main/
├── launcher.py                 # 跨平台统一启动器
├── XHAUS_WEBPAGE/              # Web 前端与 Node.js 后端
├── XHAUS_MINIPROGRAMM/         # 微信小程序与独立 Node.js 后端
├── XHAUS/                      # Profile、Agent、Memory、Skill 运行时
├── Satellite/                  # Skill 生成、评估、发布与反馈闭环
├── Sand_box/                   # 动态生活沙盒与本地生活 Skill
├── mobilegym/                  # MobileGym 移动端模拟与 GUI 环境
├── docs/                       # 项目级补充文档与历史记录
├── QUICKSTART.md               # 一键启动与演示指南
└── docs-map.md                 # 全量文档索引
```

如需将共享组件放置在其他目录，可使用 `XHUAS_WORKSPACE_ROOT` 指定工作区，或分别设置 `XHAUS_ROOT`、`SATELLITE_ROOT` 与 `SANDBOX_ROOT`。

## 配置

项目的一键启动流程会自动生成后端所需的本地 `.env`。需要自定义模型、Gateway 或第三方服务时，可参考以下入口：

| 配置文件 | 用途 |
| --- | --- |
| [`demo-llm.env.example`](./demo-llm.env.example) | 演示模型配置模板 |
| [`XHAUS_WEBPAGE/backend/.env.example`](./XHAUS_WEBPAGE/backend/.env.example) | Web 后端、Gateway、沙盒及地图服务配置 |
| [`XHAUS_MINIPROGRAMM/backend/.env.example`](./XHAUS_MINIPROGRAMM/backend/.env.example) | 小程序后端、微信与 Gateway 配置 |
| [`mobilegym/.env.example`](./mobilegym/.env.example) | MobileGym 可选环境配置 |

常用启动器环境变量：

| 变量 | 说明 |
| --- | --- |
| `XHAUS_GATEWAY_PORT` | 修改项目内 Gateway 端口，默认 `18790` |
| `XHAUS_USE_SYSTEM_GATEWAY=1` | 显式复用本机已运行的 OpenClaw Gateway |
| `XHAUS_ROOT` | 覆盖 XHAUS 源目录 |
| `SATELLITE_ROOT` | 覆盖 Satellite 源目录 |
| `SANDBOX_ROOT` | 覆盖 Sand_box 源目录 |

> [!CAUTION]
> 请勿提交 `.env`、API Key、Token、恢复码、个人地址或真实服务 IP。Gateway 与后端位于同一设备时，应优先使用本机或受控内网地址。

## 开发与验证

### Node.js 后端

```bash
# Web 后端
cd XHAUS_WEBPAGE/backend
npm test
npm run lint

# 小程序后端
cd ../../XHAUS_MINIPROGRAMM/backend
npm test
npm run lint
```

### Python 组件

```bash
# XHAUS 静态编译检查
python -m compileall -q XHAUS

# Satellite 测试（在 Satellite 目录执行）
for test_file in meta_skill/test/test_*.py; do python "$test_file" || exit 1; done

# Dynamic Sandbox 测试（在 Sand_box/dynamic-sandbox 目录执行）
for test_file in tests/test_*.py; do python "$test_file" || exit 1; done
```

真实 Gateway、LLM Provider、微信真机及 GUI 模型链路需要单独联调；离线测试通过不代表已经满足生产上线要求。

## 运行数据与安全边界

以下路径包含运行状态或生成数据，升级、归档和清理前请先备份：

- `XHAUS_WEBPAGE/server_runtime/`、`XHAUS_MINIPROGRAMM/server_runtime/`
- `XHAUS/runtime/`、`~/.xhaus/`、`~/.openclaw/`
- Satellite 的 `.satellite/`、数据库、runs、reports 与备份
- `sandbox_runtime/` 及沙盒快照和心跳状态
- `mobilegym/mobilegym-data/` 或 `mobilegym/demo-data/`

当前版本的主要边界：

- 生活沙盒使用 mock 数据，不代表真实下单、取号、支付或通知；
- Satellite 的真实模型产出仍需人工审核，Web 与小程序的应用策略不同；
- 公网发布、权限隔离、审计和多租户边界仍需进一步加固；
- Web 与小程序后端存在部分重复实现，配置与行为需要分别验证。

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [快速启动指南](./QUICKSTART.md) | 首次启动、演示动线与常见问题 |
| [文档地图](./docs-map.md) | 全部当前文档与历史资料索引 |
| [Web README](./XHAUS_WEBPAGE/README.md) | Web 后端、Gateway、Satellite 与运行数据 |
| [小程序 README](./XHAUS_MINIPROGRAMM/README.md) | 微信小程序、独立后端与联调方式 |
| [XHAUS README](./XHAUS/README.md) | Profile、Agent、Skill 与 Gateway Bridge |
| [Satellite README](./Satellite/README.md) | 自进化周期、CLI、配置与运维 |
| [Sand_box README](./Sand_box/README.md) | 动态沙盒、本地生活 Skill 与验收 |
| [MobileGym](https://github.com/Purewhiter/mobilegym) | 上游移动端智能体环境 |

## 致谢

项目的移动端模拟与 GUI 智能体能力基于 [Purewhiter/mobilegym](https://github.com/Purewhiter/mobilegym) 集成。感谢其为移动端智能体研究与开发提供的开源基础。
