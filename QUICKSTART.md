# XHAUS · 栖屋 v4 — 一键启动指南

> 全天候私人管家 · 守护隐私，越来越懂你

macOS 与 Windows 均支持**一键部署启动**：依赖安装、对话网关配置、服务拉起和健康
检查自动完成（首次运行需联网）。v4 会校验依赖指纹，自动修复损坏的 `.venv`、不完整
的 `node_modules` 和内置 OpenClaw，并把诊断信息写入 `.run/launcher/launcher.log`。

> 请从 GitHub Releases 下载 **`XHAUS-v4.zip`** 并完整解压。不要下载 GitHub 自动生成的
> “Source code (zip/tar.gz)”——它可能不含完整 Git LFS / MobileGym 数据。

## 1. 环境要求（仅两项）

| 依赖 | 版本 | 下载 |
| --- | --- | --- |
| Node.js | 18+（推荐 22+） | <https://nodejs.org>（Windows 也可 `winget install OpenJS.NodeJS.LTS`） |
| Python | 3.10+（推荐 3.12/3.13） | <https://www.python.org/downloads>（Windows 安装时勾选 **Add Python to PATH**） |

## 2. 启动

| 系统 | 操作 |
| --- | --- |
| macOS | 双击仓库根目录的 **`一键启动.command`** |
| Windows | 双击仓库根目录的 **`一键启动.bat`**（若解压后文件名乱码，用等效的 `start.bat`） |
| 命令行（任意系统） | `python3 launcher.py start` |

脚本自动完成：发布包完整性检查 → 环境检查 → 创建/修复 `.venv` 并安装 Python 依赖 →
创建/修复 npm 依赖 → 生成 `.env`（随机 `JWT_SECRET`；若本地存在 `demo-llm.env`，
则合并其中的模型配置）→
**自动安装并配置 OpenClaw 对话网关**（本机没有 openclaw 时自动 npm 安装至项目内
`openclaw_runtime/`，含 4 个人格 Agent、演示模型注入与设备自动配对，不影响系统
环境）→ 依次启动服务并健康检查 → 自动打开浏览器。

首次运行约 3–10 分钟，之后未修改依赖时会通过指纹校验直接跳过安装。Python、npm、
OpenClaw 和 Playwright 默认走官方源，官方源异常时脚本
自动切换国内镜像（npmmirror / 清华 PyPI / npmmirror Playwright CDN）重试。

- **macOS 提示**：若双击提示「无法打开」，右键该文件 → 打开；或执行
  `xattr -d com.apple.quarantine 一键启动.command`。
- 默认使用项目内隔离的 OpenClaw，不污染用户已有配置；仅设置
  `XHAUS_USE_SYSTEM_GATEWAY=1` 时才复用系统网关。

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

- **管家对话**：支持 DeepSeek、GLM、Qwen、HY3、LongCat 等模型；公开 Release
  不分发真实 API Key，请复制 `demo-llm.env.example` 为 `demo-llm.env` 后填写自己的 Key。
- **GUI 手机操作**：支持 AutoGLM、Qwen、GPT、Doubao 等视觉模型；联网调用同样需要
  对应供应商配置。
- **生活沙盒**（餐厅/排队/出行/天气）：内置 mock 数据，完整可用，无需外部服务。
- `demo-llm.env` 只保存在本地，并被 Git 与 v4 打包器排除；更换配置后重新启动即可。

## 6. 故障排除

- **一键诊断**：双击 `doctor.bat` / `诊断工具.bat`，或运行
  `python launcher.py doctor`；输出不会显示 API Key 内容。
- **端口被占用**：脚本会提示端口号、进程名与 PID（8787 / 3000 / 3001 / 3002 / 18790），
  先 `python3 launcher.py stop` 或关闭占用程序后重试。
- **日志**：总日志为 `.run/launcher/launcher.log`，服务日志为
  `.run/launcher/<服务名>.log`。
- **依赖损坏**：直接重新启动；v4 会按锁文件指纹自动修复。一般无需手动删除目录。
- **对话报模型错误**：检查 `demo-llm.env` 中的 API Key 是否有效、额度是否用尽。
- **页面只有米色底、没有美术素材**：项目包内图片仍是 Git LFS 指针（GitHub
  「Download ZIP」不含 LFS 内容）。请使用附带完整资源的项目包，或安装
  [git-lfs](https://git-lfs.com) 后重新 `git clone` 本仓库。
- **MobileGym App 内图片缺失 / 锁屏小组件「WMR 渲染失败」**：应用数据未恢复。
  确认 `mobilegym/mobilegym-data/` 或 `mobilegym/demo-data/` 分卷存在后重新
  一键启动即可自动恢复。

---
