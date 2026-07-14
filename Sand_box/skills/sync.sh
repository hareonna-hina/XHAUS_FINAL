#!/usr/bin/env bash
# 把本目录（skill 源头）同步到 OpenClaw workspace，消除双源漂移。
# OpenClaw 安全策略拒绝 symlink，所以用 rsync 拷贝；--delete 保证源头删除的文件
# （如已归档的 mt-queue.js / crawl-*.js）也会从 workspace 消失。
#
# 用法:
#   ./sync.sh            # 同步到所有存在的 workspace
#   ./sync.sh --dry-run  # 只看会改什么
#
# 说明:
#   - sandbox-admin 不同步（demo 控场能力，不下发给日常 agent）。
#   - 各 skill 的运行时状态文件（assets/state.json / crawl-state.json）不覆盖不删除。
#   - workspace 独有的 skill（Satellite / demo-skill 等）不受影响。

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
DRY_RUN=""
if [[ "${1:-}" == "--dry-run" ]]; then
  DRY_RUN="--dry-run -v"
fi

WORKSPACES=(
  "$HOME/.openclaw/workspace"
  "$HOME/.openclaw/workspace-hausmeister"
  "$HOME/.openclaw/workspace-toru"
  "$HOME/.openclaw/workspace-sebas-tian"
  "$HOME/.openclaw/workspace-emma"
)

EXCLUDE_SKILLS=("sandbox-admin")

skills=()
while IFS= read -r d; do
  name="$(basename "$d")"
  skip=false
  for ex in "${EXCLUDE_SKILLS[@]}"; do
    [[ "$name" == "$ex" ]] && skip=true
  done
  $skip || skills+=("$name")
done < <(find "$SCRIPT_DIR" -mindepth 1 -maxdepth 1 -type d ! -name '.*' | sort)

for ws in "${WORKSPACES[@]}"; do
  dest="$ws/skills"
  [[ -d "$dest" ]] || continue
  for skill in "${skills[@]}"; do
    rsync -a --delete $DRY_RUN \
      --exclude 'assets/state.json' \
      --exclude 'assets/crawl-state.json' \
      "$SCRIPT_DIR/$skill/" "$dest/$skill/"
  done
  echo "✅ synced ${#skills[@]} skills -> $dest"
done
