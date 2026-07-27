# XHAUS v4 发布清单（维护者）

> 本文只描述发布命令，不会自动执行 GitHub 写操作。

## 1. 本地验证并生成资产

```powershell
python .\build_submission_zip.py --check
python .\build_submission_zip.py
Get-FileHash .\dist\XHAUS-v4.zip -Algorithm SHA256
```

预期产物：

- `dist/XHAUS-v4.zip`
- `dist/XHAUS-v4.zip.sha256`
- `dist/SHA256SUMS.txt`

公开资产中不得包含 `demo-llm.env`、后端 `.env`、`.venv`、`node_modules`、
`openclaw_runtime/state` 或日志。

## 2. 从真正的 Git 仓库提交源码

当前 Release 解压目录不含 `.git`，不能直接打 tag。请在另一目录 clone：

```powershell
git clone https://github.com/hareonna-hina/XHAUS_FINAL.git XHAUS_FINAL-v4-source
Set-Location .\XHAUS_FINAL-v4-source
git switch main
git pull --ff-only origin main
```

将本次修改的源码文件复制到 clone 后，检查并提交：

```powershell
git status --short
git diff --check
git add launcher.py VERSION QUICKSTART.md RELEASE_NOTES_v4.md PUBLISH_v4.md `
  build_submission_zip.py demo-llm.env.example start.bat stop.bat doctor.bat `
  "一键启动.bat" "一键停止.bat" "诊断工具.bat" `
  "一键启动.command" "一键停止.command" `
  "Sand_box/dynamic-sandbox/requirements.txt" `
  "XHAUS/xhaus/core/connector/device_identity.py" `
  "XHAUS/xhaus/core/connector/gateway_ws.py"
git commit -m "release: harden one-click startup for v4"
git push origin main
```

确认 `demo-llm.env` 没有出现在 `git status` 或暂存区。

## 3. 创建并推送 v4 tag

```powershell
git tag -a v4 -m "XHAUS v4"
git push origin v4
```

## 4. 用 GitHub CLI 创建 Release

安装并登录（只需一次）：

```powershell
winget install --id GitHub.cli
gh auth login
```

从任意目录执行，替换资产路径为实际绝对路径：

```powershell
gh release create v4 `
  "D:\path\to\XHAUS\dist\XHAUS-v4.zip#XHAUS v4 complete package" `
  "D:\path\to\XHAUS\dist\XHAUS-v4.zip.sha256#SHA-256 checksum" `
  --repo hareonna-hina/XHAUS_FINAL `
  --verify-tag `
  --title "XHAUS v4" `
  --notes-file "D:\path\to\XHAUS\RELEASE_NOTES_v4.md" `
  --latest
```

发布后检查：

```powershell
gh release view v4 --repo hareonna-hina/XHAUS_FINAL --web
```
