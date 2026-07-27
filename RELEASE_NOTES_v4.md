# XHAUS v4

面向 GitHub Release 下载用户的一键启动稳定性版本。

## 主要改进

- 修复中文 Windows 下 `pip` 以 GBK 读取 UTF-8 依赖文件导致的启动失败。
- Windows 启动脚本会验证 `py` 是否真的可用，并自动回退到 `python`。
- 损坏、搬家后失效或版本不兼容的 `.venv` 会自动安全重建。
- Python/npm 依赖使用锁文件指纹；未变化时跳过，半安装或版本变化时自动修复。
- 内置 OpenClaw 会校验精确版本并修复不完整安装。
- 修复隔离 OpenClaw 状态目录与首次设备权限升级，避免配对后仍缺少对话权限。
- 官方 PyPI/npm/Playwright 下载失败后自动切换国内镜像。
- 服务启动后立即退出时快速展示日志，不再盲等 90 秒。
- 端口冲突会显示占用进程名和 PID。
- 新增 `doctor.bat` / `诊断工具.bat` 和持久化总日志。
- 发布包构建会执行 CRC、Git LFS 指针、私密文件和 SHA-256 校验。

## 下载与启动

1. 下载 Release Assets 中的 `XHAUS-v4.zip` 与 `XHAUS-v4.zip.sha256`。
2. 完整解压到可写目录，不要直接在 ZIP 内运行。
3. 安装 Python 3.10+ 与 Node.js 18+（推荐 Node 22/24 LTS）。
4. Windows 双击 `一键启动.bat`；macOS 双击 `一键启动.command`。

不要使用 GitHub 自动生成的 Source code 压缩包替代完整资产。

## 模型配置与安全

公开 Release 不包含任何真实 API Key。需要联网模型时，将
`demo-llm.env.example` 复制为 `demo-llm.env` 并填写自己的供应商 Key。
生活沙盒、Web 页面和 MobileGym 本地内容不依赖这些 Key。
