# XHAUS / Meituan Project Cleanup Audit

> 历史归档（2026-07-01）：记录当时状态，bundled 路径和主线判断已失效；当前说明见根 `README.md` 与 `docs-map.md`。

Date: 2026-07-01

## Cleanup Progress

Completed on 2026-07-01:

- Removed Phase 1 duplicate/backup directories.
- Removed source-level generated files: `.DS_Store`, old `.bak` files, `nohup.out`, and test logs.
- Reduced root workspace size from about 578 MB to about 258 MB.
- Verified `XHUAS_WEBPAGE` health endpoint and `/api/sandbox/status` after pruning.

## Current Mainline

Keep these as the active project surface:

- `XHUAS_WEBPAGE/` - active web product. Current web backend runs from `XHUAS_WEBPAGE/backend` on port `3000`.
- `XHUAS_WEBPAGE/XHAUS/` - XHAUS copy used by the web backend by default.
- `XHUAS_WEBPAGE/Satellite/` - Satellite copy used by the web backend by default.
- `Sand_box/` - active dynamic sandbox and built-in local-life skills. Current sandbox runs from `Sand_box/dynamic-sandbox` on port `8787`.
- `XHUAS_MINIPROGRAMM/` - current miniprogram project, if mobile/miniprogram support is still needed.
- `XHAUS/` and `Satellite/` at repo root - top-level standalone copies. Keep for now until we decide whether to make the web app depend on root copies instead of bundled copies.

## Current Runtime Wiring

- Web URL: `http://127.0.0.1:3000/`
- Sandbox URL: `http://127.0.0.1:8787`
- Web backend sandbox proxy: `/api/sandbox/*`
- Sandbox source of truth: `Sand_box/dynamic-sandbox`
- Sandbox skills source of truth: `Sand_box/skills`

## Main Sources of Clutter

- Multiple full web backups: `XHUAS_WEBPAGE_BACKUP_*`
- Manual duplicate folders: names containing `- 副本`
- Extracted macOS metadata: `__MACOSX/`
- Old extracted miniprogram copy: `miniprogram-1/`
- Codex backup bundles: `codex_backups/`
- Runtime/generated files: `server_runtime/`, `nohup.out`, `*.log`, `*.bak.*`, `.DS_Store`
- Nested duplicate product copies: root `XHAUS/` and `Satellite/` plus bundled `XHUAS_WEBPAGE/XHAUS/` and `XHUAS_WEBPAGE/Satellite/`

## Phase 1: Safe Prune Candidates

These are not part of the current runtime path and can be removed first:

- Done: `XHUAS_WEBPAGE_BACKUP_AWARD_UI_20260626_114223/`
- Done: `XHUAS_WEBPAGE_BACKUP_FINAL_POLISH_20260626_114355/`
- Done: `XHUAS_WEBPAGE_BACKUP_HIDE_CONSOLE_20260626_111902/`
- Done: `XHUAS_WEBPAGE_BACKUP_UI_20260626_095919/`
- Done: `XHUAS_WEBPAGE_BACKUP_UI_FIX_20260626_111819/`
- Done: `XHUAS_WEBPAGE_BACKUP_WARM_UI_/`
- Done: `XHUAS_WEBPAGE_BACKUP_WARM_UI_20260626_120458/`
- Done: `XHUAS_WEBPAGE - 副本/`
- Done: `XHUAS_MINIPROGRAMM - 副本/`
- Done: `miniprogram-1/`
- Done: `__MACOSX/`
- Done: `test-skill/`
- Done: `test-skill-plain/`
- Done: root `nohup.out`

Estimated space recovered from these directories: about 320 MB, not counting generated logs inside active projects.

## Phase 2: Confirm Before Removing

These are likely removable, but keep until we explicitly decide recovery value:

- `codex_backups/` - about 168 MB of old generated backups.
- `XHUAS_WEBPAGE/server_runtime/` - runtime user state; not source code, but deleting it resets web identities, user skills, self-cognition, and history.
- top-level `XHAUS/` and `Satellite/` - duplicate the bundled web copies, but may still be useful for standalone CLI testing.

## Phase 3: Structural Cleanup

After Phase 1, decide one of these layouts:

Option A: keep `XHUAS_WEBPAGE` self-contained.

- `XHUAS_WEBPAGE/backend`
- `XHUAS_WEBPAGE/XHAUS`
- `XHUAS_WEBPAGE/Satellite`
- root `Sand_box`

Option B: make root packages canonical and remove bundled duplicates later.

- `XHUAS_WEBPAGE/backend`
- root `XHAUS`
- root `Satellite`
- root `Sand_box`
- set `XHAUS_ROOT` and `SATELLITE_ROOT` in `XHUAS_WEBPAGE/backend/.env`

Recommendation: use Option A for now because the current web backend already defaults to bundled `XHAUS` and `Satellite`. Move to Option B only after comparing the root and bundled copies and updating docs/scripts.
