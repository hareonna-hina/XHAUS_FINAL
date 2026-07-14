"""File planning for Skill Forge."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


@dataclass(slots=True)
class FilePlan:
    path: str
    purpose: str
    required: bool = True

    def as_dict(self) -> dict[str, Any]:
        return {
            "path": self.path,
            "purpose": self.purpose,
            "required": self.required,
        }


@dataclass(slots=True)
class ForgePlan:
    skill_name: str
    files: list[FilePlan]
    adapter: str = ""
    warnings: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "skill_name": self.skill_name,
            "adapter": self.adapter,
            "files": [item.as_dict() for item in self.files],
            "warnings": list(self.warnings),
            "metadata": dict(self.metadata),
        }


def build_file_plan(spec: Any, *, adapter: str = "native") -> ForgePlan:
    files = [
        FilePlan("SKILL.md", "Human-readable Skill contract generated from SkillSpec."),
        FilePlan("manifest.json", "Machine-readable package metadata and permissions."),
        FilePlan("executor.py", "Primary execution entrypoint with run(...)."),
        FilePlan("tests/eval_cases.json", "SkillSpec eval cases for stage 9 evaluation."),
        FilePlan("tests/test_executor.py", "Contract test for the generated executor entrypoint."),
        FilePlan("CHANGELOG.md", "Version history and generation notes."),
    ]
    warnings: list[str] = []
    if not getattr(spec, "tools_required", None):
        warnings.append("Spec declares no tools; Native Forge will generate a pure contract executor.")
    return ForgePlan(
        skill_name=spec.name,
        adapter=adapter,
        files=files,
        warnings=warnings,
        metadata={
            "workflow_steps": len(getattr(spec, "workflow", []) or []),
            "eval_cases": len(getattr(spec, "eval_cases", []) or []),
        },
    )
