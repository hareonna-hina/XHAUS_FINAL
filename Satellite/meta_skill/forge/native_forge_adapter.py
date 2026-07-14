"""Native deterministic Forge backend."""

from __future__ import annotations

from pathlib import Path
from typing import Sequence

from spec import SkillSpec

from .forge_adapter import ForgeFailure, ForgeResult
from .implementer import implement_plan
from .planner import build_file_plan
from .repairer import repair_package


class NativeForgeAdapter:
    name = "native"

    def supports(self, spec: SkillSpec) -> bool:
        return True

    def generate(self, spec: SkillSpec, workspace: Path) -> ForgeResult:
        plan = build_file_plan(spec, adapter=self.name)
        try:
            generated = implement_plan(
                spec,
                workspace,
                adapter_name=self.name,
                plan=plan,
            )
        except Exception as exc:  # noqa: BLE001
            return ForgeResult.failed(
                skill_name=spec.name,
                version=spec.version,
                workspace=workspace,
                adapter=self.name,
                errors=[f"{type(exc).__name__}: {exc}"],
                metadata={"plan": plan.as_dict()},
            )
        return ForgeResult(
            success=False,
            skill_name=spec.name,
            version=spec.version,
            workspace=str(workspace),
            generated_files=generated,
            adapter=self.name,
            warnings=plan.warnings,
            metadata={"plan": plan.as_dict()},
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
