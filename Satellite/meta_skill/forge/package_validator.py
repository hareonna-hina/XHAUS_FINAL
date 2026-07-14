"""Package validation for forged Skill packages."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from spec import SkillSpec

from .forge_adapter import ForgeFailure


REQUIRED_FILES = (
    "SKILL.md",
    "manifest.json",
    "executor.py",
    "tests/eval_cases.json",
    "tests/test_executor.py",
    "CHANGELOG.md",
)


@dataclass(slots=True)
class PackageValidationReport:
    valid: bool
    failures: list[ForgeFailure] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "valid": self.valid,
            "failures": [failure.as_dict() for failure in self.failures],
            "metadata": dict(self.metadata),
        }


def validate_package(spec: SkillSpec, skill_dir: Path) -> PackageValidationReport:
    failures: list[ForgeFailure] = []
    for relative in REQUIRED_FILES:
        path = skill_dir / relative
        if not path.exists() or not path.is_file():
            failures.append(
                ForgeFailure(
                    code="missing_file",
                    message=f"Missing required package file: {relative}",
                    file=relative,
                )
            )

    manifest = _load_json(skill_dir / "manifest.json", failures, "manifest.json")
    eval_cases = _load_json(skill_dir / "tests" / "eval_cases.json", failures, "tests/eval_cases.json")

    if isinstance(manifest, dict):
        _validate_manifest(spec, manifest, failures)
    if isinstance(eval_cases, list):
        if len(eval_cases) != len(spec.eval_cases):
            failures.append(
                ForgeFailure(
                    code="eval_case_count_mismatch",
                    message="eval_cases.json count does not match SkillSpec eval_cases.",
                    file="tests/eval_cases.json",
                )
            )

    _compile_file(skill_dir / "executor.py", failures, "executor.py")
    _compile_file(skill_dir / "tests" / "test_executor.py", failures, "tests/test_executor.py")

    return PackageValidationReport(
        valid=not any(failure.severity == "error" for failure in failures),
        failures=failures,
        metadata={
            "required_files": list(REQUIRED_FILES),
            "skill_dir": str(skill_dir),
        },
    )


def _load_json(path: Path, failures: list[ForgeFailure], relative: str) -> Any:
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        failures.append(
            ForgeFailure(
                code="invalid_json",
                message=f"{relative} is not valid JSON: {exc}",
                file=relative,
            )
        )
    except OSError as exc:
        failures.append(
            ForgeFailure(
                code="cannot_read_file",
                message=f"Cannot read {relative}: {exc}",
                file=relative,
            )
        )
    return None


def _validate_manifest(spec: SkillSpec, manifest: dict[str, Any], failures: list[ForgeFailure]) -> None:
    expected = {
        "name": spec.name,
        "version": spec.version,
        "entrypoint": "executor.py",
    }
    for key, value in expected.items():
        if manifest.get(key) != value:
            failures.append(
                ForgeFailure(
                    code=f"manifest_{key}_mismatch",
                    message=f"manifest.{key} does not match SkillSpec.",
                    file="manifest.json",
                )
            )
    for key in (
        "description",
        "triggers",
        "permissions",
        "dependencies",
        "inputs",
        "outputs",
        "generated_from_spec",
        "generated_at",
        "forge_adapter",
    ):
        if key not in manifest:
            failures.append(
                ForgeFailure(
                    code="manifest_missing_field",
                    message=f"manifest missing required field: {key}",
                    file="manifest.json",
                )
            )
    triggers = manifest.get("triggers")
    if triggers != [trigger.phrase for trigger in spec.triggers]:
        failures.append(
            ForgeFailure(
                code="manifest_triggers_mismatch",
                message="manifest triggers do not match SkillSpec triggers.",
                file="manifest.json",
            )
        )
    permissions = [item.get("name") for item in manifest.get("permissions", []) if isinstance(item, dict)]
    if permissions != [permission.name.value for permission in spec.permissions]:
        failures.append(
            ForgeFailure(
                code="manifest_permissions_mismatch",
                message="manifest permissions do not match SkillSpec permissions.",
                file="manifest.json",
            )
        )


def _compile_file(path: Path, failures: list[ForgeFailure], relative: str) -> None:
    if not path.exists():
        return
    try:
        source = path.read_text(encoding="utf-8")
        compile(source, str(path), "exec")
    except SyntaxError as exc:
        failures.append(
            ForgeFailure(
                code="python_syntax_error",
                message=f"{relative} syntax error: {exc.msg} line={exc.lineno}",
                file=relative,
            )
        )
    except (OSError, ValueError) as exc:
        failures.append(
            ForgeFailure(
                code="python_compile_error",
                message=f"{relative} compile failed: {exc}",
                file=relative,
            )
        )
