#!/usr/bin/env python3
"""XHAUS skill loading example (metadata only, no execution)."""

from __future__ import annotations

import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from xhaus.skills import SkillManager, load_skills_default  # noqa: E402


def main() -> int:
    print("XHAUS Skill Loader 示例")
    print("=" * 40)

    result = load_skills_default()
    print(result.report())
    print()

    manager = SkillManager()
    bundle = manager.build_injection_bundle()
    print(f"注入预留 bundle: {len(bundle.skills)} 个启用 skill")
    for skill in bundle.skills:
        desc = skill.description
        if len(desc) > 60:
            desc = desc[:60] + "..."
        print(f"  - {skill.name}: {desc}")
    print()
    print("Bridge payload keys:", list(manager.prepare_bridge_payload().keys()))
    return 0 if result.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
