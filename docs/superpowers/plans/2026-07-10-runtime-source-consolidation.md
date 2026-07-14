# Runtime Source Consolidation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make top-level `XHAUS/`, `Satellite/`, and `Sand_box/` the only runtime sources for both Web and mini-program products, remove verified duplicate code, and make the documentation describe the resulting system.

**Architecture:** Keep each product's Node backend independent, but resolve shared Python/runtime components from the common `/home/ubuntu/meituan` workspace. Migrate Satellite callers from the removed legacy `meta_skill/main_satellite.py` entry to `scripts/run_satellite.py run`, preserving Web proposal review and mini-program direct-apply behavior.

**Tech Stack:** Node.js 18 (`node:test`), Python 3.10+, Express, OpenClaw, XHAUS, Satellite, FastAPI.

**Status (2026-07-10):** Implemented. Web, mini-program, XHAUS, and Sandbox focused/full local checks pass. Satellite still has five pre-existing failing test files caused by candidate assertions, missing Python 3.10 `tomli`, and legacy macOS Homebrew `init_skill.py` paths; see the root README for the active test commands and remaining limitations.

## Global Constraints

- Preserve `.env`, `server_runtime/`, `XHAUS/runtime/`, Sandbox snapshots, identity/history/Fusion data, and Satellite reports.
- Do not modify or search Cursor-managed worktrees.
- Do not commit, push, or alter Git configuration unless explicitly requested.
- Do not delete a duplicate directory until all runtime references have moved and focused tests pass.
- Keep `XHAUS_ROOT`, `SATELLITE_ROOT`, and `SANDBOX_ROOT` environment overrides.
- Do not extract a shared Node package in this phase.

---

### Task 1: Establish a Reproducible Baseline

**Files:**
- Inspect: `XHUAS_WEBPAGE/`
- Inspect: `XHUAS_MINIPROGRAMM/`
- Inspect: `XHAUS/`
- Inspect: `Satellite/`
- Inspect: `Sand_box/`

**Interfaces:**
- Consumes: current multi-repository workspace and unversioned Sandbox source.
- Produces: recorded Git state, reference inventory, and baseline test results.

- [ ] Record `git status --short`, `git diff --stat`, and current HEAD independently for the four Git repositories.
- [ ] Enumerate references to `XHUAS_WEBPAGE/XHAUS`, `XHUAS_WEBPAGE/Satellite`, `meta_skill/main_satellite.py`, and `XHUAS_WEBPAGE/Sand_box`.
- [ ] Run baseline syntax/tests:
  - `npm test` and `npm run lint` in `XHUAS_WEBPAGE/backend`
  - `python3 -m unittest discover -s meta_skill/test -p 'test_*.py'` in `Satellite`
  - `pytest -q` in `Sand_box/dynamic-sandbox`
- [ ] Treat pre-existing failures as baseline evidence; do not broaden the cleanup to fix unrelated behavior.

### Task 2: Make Web Workspace Discovery Testable

**Files:**
- Modify: `XHUAS_WEBPAGE/backend/src/services/projectPaths.js`
- Create: `XHUAS_WEBPAGE/backend/src/services/projectPaths.test.js`
- Modify: `XHUAS_WEBPAGE/backend/package.json`

**Interfaces:**
- Produces: `findWorkspaceRoot(startDir, explicitRoot)` and constants `PROJECT_ROOT`, `WORKSPACE_ROOT`, `XHAUS_ROOT`, `SATELLITE_ROOT`, `SANDBOX_ROOT`.
- `PROJECT_ROOT` remains the Web product root; `WORKSPACE_ROOT` is the parent containing shared runtimes.

- [ ] Write failing `node:test` cases using temporary directories:
  - discovers a parent containing `XHAUS/main.py`, `Satellite/scripts/run_satellite.py`, and `Sand_box/skills`
  - honors an explicit workspace root
  - throws an actionable error when no valid workspace exists
- [ ] Run `node --test src/services/projectPaths.test.js` and confirm failure because `findWorkspaceRoot` is absent.
- [ ] Implement workspace discovery without changing the meaning of `PROJECT_ROOT` or `BACKEND_ROOT`.
- [ ] Set default shared roots from `WORKSPACE_ROOT`, while retaining environment overrides.
- [ ] Change the Web test script to `node --test src/**/*.test.js`.
- [ ] Run the focused test and complete Web test suite.

### Task 3: Migrate Web Satellite to the Unified CLI

**Files:**
- Create: `XHUAS_WEBPAGE/backend/src/services/satelliteRuntime.js`
- Create: `XHUAS_WEBPAGE/backend/src/services/satelliteRuntime.test.js`
- Modify: `XHUAS_WEBPAGE/backend/src/services/satelliteService.js`

**Interfaces:**
- Produces: `resolveSatelliteRuntime(root)` returning:

```js
{
  script: path.join(root, "scripts", "run_satellite.py"),
  cwd: root,
  prefixArgs: ["run"],
}
```

- [ ] Write failing tests for the new CLI path, `run` prefix, and a clear missing-entry error.
- [ ] Run the focused test and confirm the module is missing.
- [ ] Implement `resolveSatelliteRuntime`.
- [ ] Replace the hard-coded legacy `meta_skill/main_satellite.py` path in `satelliteService.js`.
- [ ] Build process arguments as `[script, ...prefixArgs, "--hours", ...]`.
- [ ] Preserve Web's existing proposal staging, explicit apply endpoint, per-user paths, and `Y\n` confirmation input.
- [ ] Run focused tests, Web tests, and lint.

### Task 4: Migrate Mini-Program Satellite to the Unified CLI

**Files:**
- Create: `XHUAS_MINIPROGRAMM/backend/src/services/satelliteRuntime.js`
- Create: `XHUAS_MINIPROGRAMM/backend/src/services/satelliteRuntime.test.js`
- Modify: `XHUAS_MINIPROGRAMM/backend/src/services/satelliteService.js`
- Modify: `XHUAS_MINIPROGRAMM/backend/package.json`

**Interfaces:**
- Produces the same local `resolveSatelliteRuntime(root)` contract as the Web backend.

- [ ] Write the same focused runtime-resolution tests.
- [ ] Run them and confirm failure before implementation.
- [ ] Implement the helper and replace the legacy entry path.
- [ ] Preserve the mini-program's existing direct-apply behavior and per-user runtime paths.
- [ ] Add `test` and `lint` scripts to the mini-program backend.
- [ ] Run tests and lint.

### Task 5: Verify Shared Runtime Integration Before Deletion

**Files:**
- Verify: `XHAUS/main.py`
- Verify: `Satellite/scripts/run_satellite.py`
- Verify: both Node backends.

**Interfaces:**
- Consumes: migrated path and command resolution.
- Produces: evidence that both products resolve top-level sources.

- [ ] Require each product's path/runtime module in a fresh Node process and assert resolved paths are under `/home/ubuntu/meituan/XHAUS`, `/Satellite`, and `/Sand_box`.
- [ ] Run `python3 Satellite/scripts/run_satellite.py --help`.
- [ ] Run `python3 Satellite/scripts/run_satellite.py config doctor` and record environment-only warnings without changing credentials.
- [ ] Start no duplicate long-running service; use existing service health endpoints if running.
- [ ] Run a Web activation/status smoke test and mini-program backend status smoke test where available.
- [ ] Re-scan active code for bundled runtime and legacy entry references; only documentation/archive references may remain.

### Task 6: Remove Proven Duplicate and Dead Files

**Files:**
- Delete after verification: `XHUAS_WEBPAGE/XHAUS/`
- Delete after verification: `XHUAS_WEBPAGE/Satellite/`
- Delete after verification: `XHUAS_WEBPAGE/Sand_box` alias
- Review/delete: `XHUAS_WEBPAGE/backend/public/_backup_bgm_*/`
- Review/delete: `XHUAS_WEBPAGE/backend/public/ui-final.css`
- Review/delete: `XHUAS_WEBPAGE/backend/public/ui-polish.css`

**Interfaces:**
- Consumes: zero-reference scan and passing integration tests.
- Produces: one physical source per shared runtime.

- [ ] Inspect `XHUAS_WEBPAGE/XHAUS/runtime/` and migrate any unique user/runtime data to the preserved top-level or per-user runtime before deleting source.
- [ ] Compare each old UI file against active styles/scripts and confirm no unique referenced behavior.
- [ ] Delete only the listed verified paths.
- [ ] Re-run reference scans to ensure no source import or runtime path points to deleted files.
- [ ] Run Web and mini-program tests/lint again.

### Task 7: Replace Stale Documentation with Current Documentation

**Files:**
- Create: `README.md`
- Modify: `docs-map.md`
- Modify: `XHUAS_WEBPAGE/README.md`
- Modify: `XHUAS_MINIPROGRAMM/README.md`
- Modify: `XHAUS/README.md`
- Modify: `Satellite/README.md`
- Modify: `Sand_box/README.md`
- Modify: `Sand_box/dynamic-sandbox/api.md`
- Modify: `Sand_box/acceptance.md`
- Modify: `Sand_box/skills/scripts.md`
- Archive: superseded audit, roadmap, design, spec, status, and Satellite architecture drafts.

**Interfaces:**
- Produces: one root onboarding path and explicit current/historical labels.

- [ ] Write root README sections for project scope, canonical sources, real data flow, five-minute startup, configuration, runtime data, tests, and known limitations.
- [ ] Rewrite `docs-map.md` with current document paths and archive links; remove nonexistent links.
- [ ] Update product READMEs to use sibling top-level runtime paths and the unified Satellite CLI.
- [ ] Update Sandbox API/Admin examples, orders/navigation/context/travel endpoints, acceptance count, and Skill inventory.
- [ ] Move superseded documents to component-local `docs/archive/` directories; do not present historical claims as current state.
- [ ] Scan current docs for removed bundled paths, legacy Satellite entry, missing Admin token examples, and unsupported model names.

### Task 8: Final Verification

**Files:**
- Verify all modified and remaining files.

**Interfaces:**
- Produces: final test evidence and a deletion/migration report.

- [ ] Run Web tests and lint.
- [ ] Run mini-program tests and lint.
- [ ] Run all Satellite tests.
- [ ] Run all Sandbox tests and `Sand_box/scripts/ci.sh --isolated` if its prerequisites are available.
- [ ] Compile XHAUS Python sources with `python3 -m compileall -q XHAUS`.
- [ ] Validate all modified JSON files with Python's JSON parser.
- [ ] Confirm protected runtime/data paths still exist.
- [ ] Report changed files, deleted paths, test totals, pre-existing failures, and remaining follow-up risks.
