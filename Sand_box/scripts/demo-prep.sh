#!/usr/bin/env bash
# 演示前复位 — seed=42、不导入 POI、倍速 30x
#
# 用法: ./scripts/demo-prep.sh [--check-only]

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${SANDBOX_PORT:-8787}"
BASE="http://127.0.0.1:${PORT}"
ADMIN_TOKEN="${SANDBOX_ADMIN_TOKEN:-sandbox-local-admin}"

check_poi_env() {
  local flag="${SANDBOX_RESET_IMPORT_POI:-}"
  if [[ -f "$HOME/.config/sandbox/env" ]]; then
    # shellcheck disable=SC1091
    source "$HOME/.config/sandbox/env"
    flag="${SANDBOX_RESET_IMPORT_POI:-$flag}"
  fi
  case "${flag,,}" in
    1|true|yes)
      echo "⚠️  ~/.config/sandbox/env 中 SANDBOX_RESET_IMPORT_POI 已开启"
      echo "    演示 reset 可能触发高德批量导入；建议改为 0 或删除该行"
      return 1
      ;;
    *)
      echo "✅ SANDBOX_RESET_IMPORT_POI 未开启（演示安全）"
      return 0
      ;;
  esac
}

if [[ "${1:-}" == "--check-only" ]]; then
  check_poi_env
  exit $?
fi

command -v curl >/dev/null || { echo "缺少 curl" >&2; exit 1; }

check_poi_env || true

if ! curl -sf "${BASE}/health" >/dev/null; then
  echo "❌ 沙箱未运行。请先: ./scripts/start-all.sh" >&2
  exit 1
fi

echo "▶ 复位演示世界 seed=42（import_poi=false）..."
RESET_JSON='{"seed":42,"randomize":true,"import_poi":false}'
RESET_RESP="$(curl -sf -X POST "${BASE}/admin/reset" \
  -H 'Content-Type: application/json' \
  -H "X-Admin-Token: ${ADMIN_TOKEN}" \
  -d "${RESET_JSON}")"

REST_COUNT="$(echo "$RESET_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin).get('counts',{}).get('restaurants','?'))" 2>/dev/null || echo "?")"
echo "   餐厅数: ${REST_COUNT}（种子世界，非 POI 导入）"

curl -sf -X POST "${BASE}/admin/clock" \
  -H 'Content-Type: application/json' \
  -H "X-Admin-Token: ${ADMIN_TOKEN}" \
  -d '{"time_scale":30}' >/dev/null

echo "✅ 演示世界已就绪（seed=42, time_scale=30x）"
echo "   下一步: node demo/e2e-story.js --no-reset"
echo "           node scripts/acceptance-check.js"
