#!/bin/bash
# XHAUS 一键停止 (macOS 双击运行)
cd "$(dirname "$0")" || exit 1
PY=$(command -v python3 || command -v python)
if [ -z "$PY" ]; then
  echo "[错误] 未找到 Python3。"
  read -r -p "按回车键关闭此窗口..."
  exit 1
fi
"$PY" launcher.py stop
echo
read -r -p "按回车键关闭此窗口..."
