#!/bin/bash
# XHAUS v4 一键启动 (macOS 双击运行)
ROOT="$(cd "$(dirname "$0")" && pwd)" || exit 1
cd "$ROOT" || exit 1
export PYTHONUTF8=1
export PYTHONIOENCODING=utf-8
export PIP_DISABLE_PIP_VERSION_CHECK=1
PY="$(command -v python3 || command -v python)"
if [ -z "$PY" ] || ! "$PY" -c 'import sys; raise SystemExit(sys.version_info < (3, 10))' 2>/dev/null; then
  echo "[错误] 未找到 Python3，请先安装: https://www.python.org/downloads/"
  read -r -p "按回车键关闭此窗口..."
  exit 1
fi
"$PY" "$ROOT/launcher.py" start
STATUS=$?
if [ "$STATUS" -ne 0 ]; then
  echo
  echo "[XHAUS] 启动失败。请运行: $PY \"$ROOT/launcher.py\" doctor"
  echo "[XHAUS] 日志: $ROOT/.run/launcher/launcher.log"
fi
echo
read -r -p "按回车键关闭此窗口 (服务会继续在后台运行)..."
exit "$STATUS"
