# OpenClaw Redundancy Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove verified dead OpenClaw Skill links and the stale installed Satellite source copy without deleting Agent or user runtime data.

**Architecture:** Keep `/home/ubuntu/meituan/Satellite` as the only Satellite source. Remove the two unusable links from the default OpenClaw workspace and remove the old `~/.xhaus/skills/Satellite` installation cache after verifying that it contains no reports, runtime state, registry, or generated user data.

**Tech Stack:** OpenClaw CLI, POSIX filesystem, Python 3.

## Global Constraints

- Preserve `/home/ubuntu/.openclaw/agents`, all `workspace*` directories, cognition documents, memory, sessions, `.satellite`, Sandbox state, and configuration backups.
- Preserve all installed life-service Skills.
- Do not modify Git configuration or create a commit.
- Delete only the three exact paths listed below.

---

### Task 1: Remove Dead Workspace Skill Links

**Files:**
- Delete: `/home/ubuntu/.openclaw/workspace/skills/demo-skill`
- Delete: `/home/ubuntu/.openclaw/workspace/skills/Satellite`

**Interfaces:**
- Consumes: broken test link and OpenClaw-rejected external Satellite link.
- Produces: a default workspace with no dead or skipped custom Skill links.

- [x] Confirm both paths are symbolic links and record their targets.
- [x] Remove only those two links.
- [x] Confirm all seven life-service Skills remain present.

### Task 2: Remove Stale Satellite Installation Cache

**Files:**
- Delete: `/home/ubuntu/.xhaus/skills/Satellite`

**Interfaces:**
- Consumes: obsolete installed copy containing legacy `meta_skill/main_satellite.py`.
- Produces: `/home/ubuntu/meituan/Satellite` as the sole Satellite source.

- [x] Reconfirm the old copy has no reports, runtime state, registry, evaluation reports, or forge output.
- [x] Remove the old physical installation directory.
- [x] Confirm `/home/ubuntu/meituan/Satellite/scripts/run_satellite.py` remains available.

### Task 3: Verify Runtime Safety

**Files:**
- Verify: `/home/ubuntu/.openclaw`
- Verify: `/home/ubuntu/meituan/Satellite`

**Interfaces:**
- Consumes: cleaned filesystem.
- Produces: evidence that OpenClaw and the unified Satellite CLI remain usable.

- [x] Run `python3 scripts/run_satellite.py --help` from the canonical Satellite source.
- [x] Run `openclaw skills list --json` and confirm the seven life-service Skills remain eligible.
- [x] Confirm protected runtime/data paths still exist.
- [x] Report removed paths and deferred cleanup candidates.
