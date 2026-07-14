"""Forge adapter that replaces deterministic templates with LLM business logic."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Sequence

from spec import SkillSpec

from .forge_adapter import ForgeFailure, ForgeResult
from .implementer import implement_plan
from .llm_implementer import LLMImplementationError, LLMImplementer
from .planner import build_file_plan


class LLMForgeAdapter:
    name = "llm"

    def __init__(
        self,
        client: Any,
        *,
        event_store: Any | None = None,
        max_attempts: int = 2,
        max_historical_cases: int = 5,
    ) -> None:
        self.implementer = LLMImplementer(
            client,
            event_store=event_store,
            max_attempts=max_attempts,
            max_historical_cases=max_historical_cases,
        )

    def supports(self, spec: SkillSpec) -> bool:
        return self.implementer.client is not None

    def generate(self, spec: SkillSpec, workspace: Path) -> ForgeResult:
        plan = build_file_plan(spec, adapter=self.name)
        try:
            generated = implement_plan(
                spec,
                workspace,
                adapter_name=self.name,
                plan=plan,
            )
            skill_dir = workspace / spec.name
            implementation = self.implementer.generate(
                spec,
                template_executor=(skill_dir / "executor.py").read_text(encoding="utf-8"),
                template_skill_md=(skill_dir / "SKILL.md").read_text(encoding="utf-8"),
            )
            (skill_dir / "executor.py").write_text(implementation.executor_py, encoding="utf-8")
            (skill_dir / "SKILL.md").write_text(implementation.skill_md, encoding="utf-8")
        except Exception as exc:  # noqa: BLE001 - converted to the Forge result boundary.
            return ForgeResult.failed(
                skill_name=spec.name,
                version=spec.version,
                workspace=workspace,
                adapter=self.name,
                errors=[f"{type(exc).__name__}: {exc}"],
                metadata={"plan": plan.as_dict(), "implementation_mode": "llm"},
            )
        return ForgeResult(
            success=False,
            skill_name=spec.name,
            version=spec.version,
            workspace=str(workspace),
            generated_files=generated,
            adapter=self.name,
            warnings=plan.warnings,
            metadata={
                "plan": plan.as_dict(),
                "implementation_mode": "llm",
                "llm_attempts": implementation.attempts,
                "historical_case_count": implementation.historical_case_count,
            },
        )

    def repair(
        self,
        spec: SkillSpec,
        previous_result: ForgeResult,
        failures: Sequence[ForgeFailure],
    ) -> ForgeResult:
        skill_dir = Path(previous_result.workspace) / spec.name
        try:
            implementation = self.implementer.generate(
                spec,
                template_executor=(skill_dir / "executor.py").read_text(encoding="utf-8"),
                template_skill_md=(skill_dir / "SKILL.md").read_text(encoding="utf-8"),
                previous_failures=[failure.message for failure in failures],
            )
            (skill_dir / "executor.py").write_text(implementation.executor_py, encoding="utf-8")
            (skill_dir / "SKILL.md").write_text(implementation.skill_md, encoding="utf-8")
            previous_result.repair_count += 1
            previous_result.metadata.setdefault("llm_repair_history", []).append(
                {
                    "attempt": previous_result.repair_count,
                    "failure_codes": [failure.code for failure in failures],
                    "llm_attempts": implementation.attempts,
                }
            )
        except LLMImplementationError as exc:
            previous_result.errors.append(str(exc))
        return previous_result

