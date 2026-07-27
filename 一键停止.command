#!/bin/bash
# XHAUS v4 一键停止 (macOS 双击运行)
ROOT="$(cd "$(dirname "$0")" && pwd)" || exit 1
cd "$ROOT" || exit 1
export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8
PY="$(command -v python3 || command -v python)"
if [ -z "$PY" ]; then
  echo "[错误] 未找到 Python3。"
  read -r -p "按回车键关闭此窗口..."
  exit 1
fi
"$PY" "$ROOT/launcher.py" stop
STATUS=$?
echo
read -r -p "按回车键关闭此窗口..."
exit "$STATUS"
