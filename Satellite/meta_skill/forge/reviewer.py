"""Review generated Skill packages against SkillSpec."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from spec import SkillSpec

from .forge_adapter import ForgeFailure
from .implementation_contract import (
    ImplementationContractError,
    REQUIRED_SKILL_MD_SECTIONS,
    validate_run_entrypoint,
)
from .planner import ForgePlan


@dataclass(slots=True)
class ReviewReport:
    findings: list[ForgeFailure]

    @property
    def passed(self) -> bool:
        return not any(item.severity == "error" for item in self.findings)

    def as_dicts(self) -> list[dict[str, Any]]:
        return [item.as_dict() for item in self.findings]


def review_package(spec: SkillSpec, skill_dir: Path, plan: ForgePlan) -> ReviewReport:
    findings: list[ForgeFailure] = []
    for item in plan.files:
        path = skill_dir / item.path
        if item.required and not path.exists():
            findings.append(
                ForgeFailure(
                    code="missing_file",
                    message=f"Required package file is missing: {item.path}",
                    file=item.path,
                )
            )

    skill_md = skill_dir / "SKILL.md"
    if skill_md.exists():
        text = skill_md.read_text(encoding="utf-8", errors="replace")
        for section in REQUIRED_SKILL_MD_SECTIONS:
            if section not in text:
                findings.append(
                    ForgeFailure(
                        code="skill_md_missing_section",
                        message=f"SKILL.md missing section {section}",
                        file="SKILL.md",
                    )
                )
        for trigger in spec.triggers:
            if trigger.phrase not in text:
                findings.append(
                    ForgeFailure(
                        code="skill_md_missing_trigger",
                        message=f"SKILL.md missing trigger from spec: {trigger.phrase}",
                        file="SKILL.md",
                    )
                )

    manifest_path = skill_dir / "manifest.json"
    if manifest_path.exists():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            findings.append(
                ForgeFailure(
                    code="manifest_invalid_json",
                    message=f"manifest.json is not valid JSON: {exc}",
                    file="manifest.json",
                )
            )
            manifest = {}
        if manifest:
            if manifest.get("name") != spec.name:
                findings.append(
                    ForgeFailure(
                        code="manifest_name_mismatch",
                        message="manifest name does not match SkillSpec name",
                        file="manifest.json",
                    )
                )
            if manifest.get("version") != spec.version:
                findings.append(
                    ForgeFailure(
                        code="manifest_version_mismatch",
                        message="manifest version does not match SkillSpec version",
                        file="manifest.json",
                    )
                )
            if manifest.get("entrypoint") != "executor.py":
                findings.append(
                    ForgeFailure(
                        code="manifest_entrypoint_invalid",
                        message="manifest entrypoint must be executor.py",
                        file="manifest.json",
                    )
                )

    executor = skill_dir / "executor.py"
    if executor.exists():
        text = executor.read_text(encoding="utf-8", errors="replace")
        try:
            validate_run_entrypoint(text)
        except ImplementationContractError as exc:
            findings.append(
                ForgeFailure(
                    code="executor_missing_run",
                    message=str(exc),
                    file="executor.py",
                )
            )

    if (skill_dir / "executor.py").exists() and plan.adapter != "llm":
        findings.append(
            ForgeFailure(
                code="native_executor_placeholder",
                message=(
                    "Native executor preserves the SkillSpec contract but does not yet "
                    "implement domain-specific tool automation."
                ),
                file="executor.py",
                severity="warning",
            )
        )
    return ReviewReport(findings=findings)
