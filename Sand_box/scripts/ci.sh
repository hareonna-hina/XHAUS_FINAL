#!/usr/bin/env bash
# 沙盒 CI — mock 模式跑 Python 测试 + Skill 验收（无外链/key 依赖）
#
# 用法:
#   ./scripts/ci.sh              # 使用已运行沙箱（若无则启动 mock 实例）
#   ./scripts/ci.sh --isolated   # 强制本脚本启动/停止沙箱（适合 GHA）
#   ./scripts/ci.sh --skip-e2e   # 仅 Python + skill verify

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SANDBOX_DIR="$ROOT/dynamic-sandbox"
PORT="${SANDBOX_PORT:-8787}"
BASE="http://127.0.0.1:${PORT}"
RUN_DIR="$ROOT/.run"
PID_FILE="$RUN_DIR/ci-sandbox.pid"
LOG_FILE="$RUN_DIR/ci-sandbox.log"

ISOLATED=false
SKIP_E2E=false
for arg in "$@"; do
  case "$arg" in
    --isolated) ISOLATED=true ;;
    --skip-e2e) SKIP_E2E=true ;;
  esac
done

export SANDBOX_MAP_MODE=mock
export SANDBOX_WEATHER_MODE=mock
export SANDBOX_RESET_IMPORT_POI=0

mkdir -p "$RUN_DIR"

sandbox_up() {
  curl -sf "${BASE}/health" >/dev/null 2>&1
}

start_isolated_sandbox() {
  if sandbox_up; then
    echo "ℹ️  :${PORT} 已有进程，isolated 模式将复用（请确保为 mock 或测试环境）"
    return 0
  fi
  echo "▶ 启动 CI 沙箱（mock 模式）..."
  python3 -m pip install -q -r "$SANDBOX_DIR/requirements.txt" 2>/dev/null || true
  (
    cd "$SANDBOX_DIR"
    nohup env SANDBOX_MAP_MODE=mock SANDBOX_WEATHER_MODE=mock SANDBOX_RESET_IMPORT_POI=0 \
      python3 -m uvicorn app.main:app --host 127.0.0.1 --port "$PORT" --no-access-log \
      >>"$LOG_FILE" 2>&1 &
    echo $! >"$PID_FILE"
    disown
  )
  for _ in $(seq 1 40); do
    if sandbox_up; then
      echo "✅ CI 沙箱已启动 (pid $(cat "$PID_FILE"), log: $LOG_FILE)"
      return 0
    fi
    sleep 0.5
  done
  echo "❌ CI 沙箱启动超时，见 $LOG_FILE" >&2
  tail -20 "$LOG_FILE" >&2 || true
  exit 1
}

stop_isolated_sandbox() {
  if [[ -f "$PID_FILE" ]]; then
    local pid
    pid="$(cat "$PID_FILE")"
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
      echo "▶ 已停止 CI 沙箱 pid=$pid"
    fi
    rm -f "$PID_FILE"
  fi
}

cleanup() {
  if $ISOLATED; then
    stop_isolated_sandbox
  fi
}
trap cleanup EXIT

echo "╔══════════════════════════════════════════════════╗"
echo "║           Sand_box CI（mock / 离线）              ║"
echo "╚══════════════════════════════════════════════════╝"
echo ""

echo "▶ Python 单元/集成测试 ..."
cd "$SANDBOX_DIR"
for t in tests/test_*.py; do
  echo "   · $(basename "$t")"
  SANDBOX_MAP_MODE=mock SANDBOX_WEATHER_MODE=mock python3 "$t"
done
echo "✅ Python tests OK"
echo ""

if $ISOLATED; then
  start_isolated_sandbox
elif ! sandbox_up; then
  echo "▶ 沙箱未运行，尝试 start-all.sh ..."
  bash "$ROOT/scripts/start-all.sh"
fi

echo "▶ 演示世界准备 ..."
bash "$ROOT/scripts/demo-prep.sh"
echo ""

echo "▶ Skills sync ..."
bash "$ROOT/skills/sync.sh" >/dev/null
echo ""

echo "▶ Skill verify ..."
VERIFY_SKILLS=(food-guide food-order weather mobility-planner entertainment-scout sandbox-heartbeat meituan-travel)
for s in "${VERIFY_SKILLS[@]}"; do
  node "$ROOT/skills/$s/scripts/verify.js"
done
echo "✅ Skill verify OK"
echo ""

if $SKIP_E2E; then
  echo "⏭  跳过 acceptance-check（--skip-e2e）"
  exit 0
fi

echo "▶ acceptance-check（7/7）..."
node "$ROOT/scripts/acceptance-check.js"
echo ""
echo "🎉 CI 全部通过"
