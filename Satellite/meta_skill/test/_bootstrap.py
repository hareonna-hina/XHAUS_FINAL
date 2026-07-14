"""Shared path bootstrap for standalone test scripts."""

from __future__ import annotations

import sys
from pathlib import Path


def ensure_test_paths() -> None:
    tests_dir = Path(__file__).resolve().parent
    meta_skill_root = tests_dir.parent
    satellite_root = meta_skill_root.parent

    for path in (meta_skill_root, satellite_root):
        text = str(path)
        if text not in sys.path:
            sys.path.insert(0, text)

