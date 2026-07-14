"""Compatibility helpers for ~/.openclaw/openclaw.json."""

from __future__ import annotations

import json
import os
from pathlib import Path


def resolve_openclaw_config_path() -> Path:
    raw = os.environ.get("OPENCLAW_CONFIG_PATH", "").strip()
    if raw:
        return Path(raw).expanduser()
    return Path.home() / ".openclaw" / "openclaw.json"


def remove_unsupported_allow_symlink_targets(
    *,
    config_path: Path | None = None,
) -> tuple[bool, str | None]:
    """Remove legacy skills.load.allowSymlinkTargets when OpenClaw rejects it."""
    cfg_path = (config_path or resolve_openclaw_config_path()).expanduser()
    if not cfg_path.is_file():
        return False, None

    try:
        data = json.loads(cfg_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return False, f"无法读取 {cfg_path}: {exc}"

    if not isinstance(data, dict):
        return False, None

    skills = data.get("skills")
    load = skills.get("load") if isinstance(skills, dict) else None
    if not isinstance(load, dict) or "allowSymlinkTargets" not in load:
        return False, None

    del load["allowSymlinkTargets"]
    try:
        cfg_path.write_text(
            json.dumps(data, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
    except OSError as exc:
        return False, f"无法写入 {cfg_path}: {exc}"

    return True, None


def ensure_allow_symlink_targets(
    roots: list[Path],
    *,
    config_path: Path | None = None,
) -> tuple[list[str], list[str]]:
    """
    Keep compatibility with newer OpenClaw versions.

    Returns (added_paths, errors).
    """
    cfg_path = (config_path or resolve_openclaw_config_path()).expanduser()
    _changed, error = remove_unsupported_allow_symlink_targets(config_path=cfg_path)
    return [], [error] if error else []
