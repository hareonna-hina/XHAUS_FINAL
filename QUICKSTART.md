# XHAUS · 栖屋 — 一键启动指南

> 全天候私人管家 · 守护隐私，越来越懂你

macOS 与 Windows 均支持**一键部署启动**：依赖安装、对话网关配置、模型注入、服务
拉起全自动完成，无需任何手工配置即可体验完整功能（首次运行需联网）。

## 1. 环境要求（仅两项）

| 依赖 | 版本 | 下载 |
| --- | --- | --- |
| Node.js | 18+（推荐 22+） | <https://nodejs.org>（Windows 也可 `winget install OpenJS.NodeJS.LTS`） |
| Python | 3.10+ | <https://www.python.org/downloads>（Windows 安装时勾选 **Add Python to PATH**） |

## 2. 启动

| 系统 | 操作 |
| --- | --- |
| macOS | 双击仓库根目录的 **`一键启动.command`** |
| Windows | 双击仓库根目录的 **`一键启动.bat`**（若解压后文件名乱码，用等效的 `start.bat`） |
| 命令行（任意系统） | `python3 launcher.py start` |

脚本自动完成：环境检查 → 创建 `.venv` 并安装 Python 依赖 → 安装 npm 依赖 →
生成 `.env`（随机 `JWT_SECRET`，并合并 `demo-llm.env` 中的演示模型配置）→
**自动安装并配置 OpenClaw 对话网关**（本机没有 openclaw 时自动 npm 安装至项目内
`openclaw_runtime/`，含 4 个人格 Agent、演示模型注入与设备自动配对，不影响系统
环境）→ 依次启动服务并健康检查 → 自动打开浏览器。

首次运行约 3–5 分钟，之后每次启动约 15 秒。**全程无需科学上网**：作品包已内置
OpenClaw 网关组件（免下载）；其余依赖走 npm / PyPI 官方源，官方源异常时脚本
自动切换国内镜像（npmmirror / 清华 PyPI / npmmirror Playwright CDN）重试。

- **macOS 提示**：若双击提示「无法打开」，右键该文件 → 打开；或执行
  `xattr -d com.apple.quarantine 一键启动.command`。
- 若本机已安装并运行 OpenClaw，脚本会直接复用，不再重复安装。

## 3. 启动后入口

| 地址 | 内容 |
| --- | --- |
| <http://127.0.0.1:3000> | **Web 控制台（主演示入口）**：点启动页「开始使用」进入管家界面 |
| <http://127.0.0.1:3002> | MobileGym 手机模拟器（也可从控制台侧栏「📱 手机模拟器」打开手动操作壳） |
| <http://127.0.0.1:3001> | 小程序后端 + 浏览器控制台（无需微信开发者工具） |
| <http://127.0.0.1:8787/docs> | 生活沙盒 API 文档（FastAPI） |

**推荐演示动线**（约 5 分钟）：

1. 启动页点「开始使用」进入管家界面；
2. 对管家说「帮我推荐一家附近的餐厅」——观察沙盒技能调用与 App Fusion 工作台自动展开；
3. 底部下拉框切换对话「主模型」（7 个可选）；
4. 输入「打开计算器，计算 3+5」→ 选择「GUI 操作」模型 → 点「GUI」——观看视觉模型逐步操作模拟手机；
5. 点侧栏「📱 手机模拟器」亲手把玩 37+ 个模拟 App；
6. 右侧面板查看 记忆 / Skill / Satellite 总结。

## 4. 停止

macOS 双击 **`一键停止.command`**；Windows 双击 **`一键停止.bat`**（或 `stop.bat`）；
或 `python3 launcher.py stop`。查看状态：`python3 launcher.py status`。

## 5. 功能说明

- **管家对话**：开箱即用，内置 7 个可选模型（DeepSeek V4 Pro/Flash、GLM-5.2、
  Qwen3.7-Max、HY3、GPT-5.6 Sol、LongCat-2.0），默认 DeepSeek V4 Flash。
- **GUI 手机操作**：开箱即用，内置 4 个视觉模型（AutoGLM、Qwen3.7-Plus、
  GPT-5.6 Sol、Doubao-Seed-2.1-Pro）。
- **生活沙盒**（餐厅/排队/出行/天气）：内置 mock 数据，完整可用，无需外部服务。
- 演示模型配置均在 `demo-llm.env`（随包分发），更换/增配模型后重新一键启动即可。

## 6. 故障排除

- **端口被占用**：脚本会明确提示端口号（8787 / 3000 / 3001 / 3002 / 18790），
  先 `python3 launcher.py stop` 或关闭占用程序后重试。
- **服务日志**：`.run/launcher/<服务名>.log`（含 `openclaw-gateway.log`）。
- **重装依赖**：删除 `.venv`、对应目录的 `node_modules` 或 `openclaw_runtime/`
  后重新一键启动。
- **对话报模型错误**：检查 `demo-llm.env` 中的 API Key 是否有效、额度是否用尽。
- **页面只有米色底、没有美术素材**：项目包内图片仍是 Git LFS 指针（GitHub
  「Download ZIP」不含 LFS 内容）。请使用附带完整资源的项目包，或安装
  [git-lfs](https://git-lfs.com) 后重新 `git clone` 本仓库。
- **MobileGym App 内图片缺失 / 锁屏小组件「WMR 渲染失败」**：应用数据未恢复。
  确认 `mobilegym/mobilegym-data/` 或 `mobilegym/demo-data/` 分卷存在后重新
  一键启动即可自动恢复。

---
