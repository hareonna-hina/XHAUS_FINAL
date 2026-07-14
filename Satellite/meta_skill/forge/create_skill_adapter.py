"""Adapter boundary for OpenClaw skill-creator/create-skill."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path
from typing import Sequence

from spec import SkillSpec

from .forge_adapter import ForgeFailure, ForgeResult
from .implementer import implement_plan
from .planner import build_file_plan
from .repairer import repair_package


DEFAULT_INIT_SKILL = Path(
    "/opt/homebrew/lib/node_modules/openclaw/skills/skill-creator/scripts/init_skill.py"
)


class CreateSkillAdapter:
    name = "create-skill"

    def __init__(
        self,
        *,
        init_skill_path: Path | None = None,
        enabled: bool = False,
        timeout_seconds: int = 900,
    ) -> None:
        configured_path = init_skill_path or DEFAULT_INIT_SKILL
        self.init_skill_path = (
            configured_path / "scripts" / "init_skill.py"
            if configured_path.is_dir()
            else configured_path
        )
        self.enabled = enabled
        self.timeout_seconds = timeout_seconds

    def supports(self, spec: SkillSpec) -> bool:
        return self.enabled and self.init_skill_path.exists()

    def generate(self, spec: SkillSpec, workspace: Path) -> ForgeResult:
        if not self.supports(spec):
            return ForgeResult.failed(
                skill_name=spec.name,
                version=spec.version,
                workspace=workspace,
                adapter=self.name,
                errors=[
                    "create-skill adapter is disabled or init_skill.py is unavailable; "
                    "set create_skill.enabled=true and configure create_skill.path to enable."
                ],
            )
        plan = build_file_plan(spec, adapter=self.name)
        try:
            proc = subprocess.run(
                [
                    sys.executable,
                    str(self.init_skill_path),
                    spec.name,
                    "--path",
                    str(workspace),
                    "--resources",
                    "scripts",
                ],
                capture_output=True,
                text=True,
                timeout=self.timeout_seconds,
            )
        except subprocess.TimeoutExpired:
            return ForgeResult.failed(
                skill_name=spec.name,
                version=spec.version,
                workspace=workspace,
                adapter=self.name,
                errors=[f"init_skill.py timed out after {self.timeout_seconds} seconds"],
            )
        if proc.returncode != 0:
            return ForgeResult.failed(
                skill_name=spec.name,
                version=spec.version,
                workspace=workspace,
                adapter=self.name,
                errors=[f"init_skill.py failed: {proc.stderr or proc.stdout}"],
                metadata={"plan": plan.as_dict()},
            )
        generated = implement_plan(
            spec,
            workspace,
            adapter_name=self.name,
            plan=plan,
            allow_existing=True,
        )
        return ForgeResult(
            success=False,
            skill_name=spec.name,
            version=spec.version,
            workspace=str(workspace),
            generated_files=generated,
            adapter=self.name,
            warnings=["create-skill scaffold was normalized and filled from SkillSpec."],
            metadata={"plan": plan.as_dict(), "init_skill_path": str(self.init_skill_path)},
        )

    def repair(
        self,
        spec: SkillSpec,
        previous_result: ForgeResult,
        failures: Sequence[ForgeFailure],
    ) -> ForgeResult:
        return repair_package(
            spec,
            previous_result,
            failures,
            adapter_name=self.name,
        )
