#!/bin/bash
# XHAUS 一键启动 (macOS 双击运行)
cd "$(dirname "$0")" || exit 1
PY=$(command -v python3 || command -v python)
if [ -z "$PY" ]; then
  echo "[错误] 未找到 Python3，请先安装: https://www.python.org/downloads/"
  read -r -p "按回车键关闭此窗口..."
  exit 1
fi
"$PY" launcher.py start
echo
read -r -p "按回车键关闭此窗口 (服务会继续在后台运行)..."
