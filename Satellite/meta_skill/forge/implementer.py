"""Implementation step for Skill Forge."""

from __future__ import annotations

from pathlib import Path

from spec import SkillSpec

from .package_builder import write_package
from .planner import ForgePlan


def implement_plan(
    spec: SkillSpec,
    workspace: Path,
    *,
    adapter_name: str,
    plan: ForgePlan,
    allow_existing: bool = False,
) -> list[str]:
    return write_package(
        spec,
        workspace,
        adapter_name=adapter_name,
        plan=plan,
        allow_existing=allow_existing,
    )
