"""Static checks for forged Skill packages."""

from __future__ import annotations

import ast
import re
from pathlib import Path
from typing import Any

from spec import SkillSpec

from .evaluation_report import CheckResult, EvaluationFinding
from .utils import list_package_files, load_json_file, relative_file, safe_read_text


REQUIRED_FILES = (
    "SKILL.md",
    "manifest.json",
    "executor.py",
    "tests/eval_cases.json",
    "tests/test_executor.py",
    "CHANGELOG.md",
)

SECRET_RE = re.compile(
    r"(?i)(api[_-]?key|secret|token|password|authorization)\s*[:=]\s*['\"][A-Za-z0-9_\-./+=]{12,}['\"]"
)
DANGEROUS_RE = re.compile(
    r"\b(os\.system|subprocess\.Popen|subprocess\.run|shutil\.rmtree|eval\(|exec\(|socket\.|requests\.|urllib\.)"
)


def run_static_checks(spec: SkillSpec, skill_dir: Path, forge_result: Any | None = None) -> CheckResult:
    findings: list[EvaluationFinding] = []
    if not skill_dir.exists():
        return CheckResult(
            name="static_check",
            passed=False,
            score=0.0,
            findings=[
                EvaluationFinding(
                    code="missing_skill_dir",
                    severity="critical",
                    message=f"Skill package directory does not exist: {skill_dir}",
                    suggestion="Forge must generate a package before evaluation.",
                )
            ],
        )

    for relative in REQUIRED_FILES:
        path = skill_dir / relative
        if not path.is_file():
            findings.append(
                EvaluationFinding(
                    code="missing_required_file",
                    severity="critical",
                    file=relative,
                    message=f"Missing required Skill package file: {relative}",
                    suggestion="Repair Forge output and regenerate the package.",
                )
            )

    _check_generated_file_paths(skill_dir, forge_result, findings)
    _check_manifest_alignment(spec, skill_dir, findings)
    _check_skill_md(spec, skill_dir, findings)
    _check_python_syntax(skill_dir, findings)
    _check_file_references(skill_dir, findings)
    _scan_text_risks(skill_dir, findings)

    critical = sum(1 for item in findings if item.severity == "critical")
    errors = sum(1 for item in findings if item.severity == "error")
    warnings = sum(1 for item in findings if item.severity == "warning")
    score = max(0.0, 1.0 - critical * 0.45 - errors * 0.2 - warnings * 0.05)
    return CheckResult(
        name="static_check",
        passed=not any(item.severity in {"critical", "error"} for item in findings),
        score=score,
        findings=findings,
        metadata={
            "required_files": list(REQUIRED_FILES),
            "package_files": [relative_file(path, skill_dir) for path in list_package_files(skill_dir)],
        },
    )


def _check_generated_file_paths(
    skill_dir: Path,
    forge_result: Any | None,
    findings: list[EvaluationFinding],
) -> None:
    data = forge_result.as_dict() if hasattr(forge_result, "as_dict") else dict(forge_result or {})
    for relative in data.get("generated_files", []) or []:
        value = str(relative)
        path = Path(value)
        if path.is_absolute() or ".." in path.parts:
            findings.append(
                EvaluationFinding(
                    code="unsafe_generated_path",
                    severity="critical",
                    file=value,
                    message="Generated file path is absolute or contains path traversal.",
                    suggestion="Forge must only emit relative paths inside the isolated workspace.",
                )
            )
        resolved = (skill_dir / value).resolve()
        if skill_dir.resolve() != resolved and skill_dir.resolve() not in resolved.parents:
            findings.append(
                EvaluationFinding(
                    code="generated_path_outside_skill_dir",
                    severity="critical",
                    file=value,
                    message="Generated file resolves outside the Skill directory.",
                    suggestion="Reject this Forge result and regenerate safely.",
                )
            )


def _check_manifest_alignment(
    spec: SkillSpec,
    skill_dir: Path,
    findings: list[EvaluationFinding],
) -> None:
    manifest_path = skill_dir / "manifest.json"
    manifest = load_json_file(manifest_path)
    if not isinstance(manifest, dict):
        findings.append(
            EvaluationFinding(
                code="manifest_invalid_json",
                severity="critical",
                file="manifest.json",
                message="manifest.json is missing or invalid JSON.",
                suggestion="Regenerate manifest.json from SkillSpec.",
            )
        )
        return
    expected = {
        "name": spec.name,
        "version": spec.version,
        "entrypoint": "executor.py",
    }
    for key, value in expected.items():
        if manifest.get(key) != value:
            findings.append(
                EvaluationFinding(
                    code=f"manifest_{key}_mismatch",
                    severity="critical",
                    file="manifest.json",
                    message=f"manifest.{key} does not match SkillSpec.",
                    suggestion="Use SkillSpec as the manifest source of truth.",
                )
            )
    required_keys = {
        "description",
        "triggers",
        "permissions",
        "dependencies",
        "inputs",
        "outputs",
        "generated_from_spec",
        "generated_at",
        "forge_adapter",
    }
    for key in sorted(required_keys - set(manifest)):
        findings.append(
            EvaluationFinding(
                code="manifest_missing_field",
                severity="error",
                file="manifest.json",
                message=f"manifest.json missing required field: {key}",
                suggestion="Regenerate manifest.json using the package builder.",
            )
        )
    if manifest.get("triggers") != [trigger.phrase for trigger in spec.triggers]:
        findings.append(
            EvaluationFinding(
                code="manifest_trigger_mismatch",
                severity="error",
                file="manifest.json",
                message="Manifest triggers do not match SkillSpec triggers.",
                suggestion="Do not rewrite triggers outside SkillSpec.",
            )
        )
    entrypoint = manifest.get("entrypoint")
    if isinstance(entrypoint, str) and not (skill_dir / entrypoint).is_file():
        findings.append(
            EvaluationFinding(
                code="entrypoint_missing",
                severity="critical",
                file=entrypoint,
                message="Manifest entrypoint does not exist.",
                suggestion="Forge must generate the declared entrypoint.",
            )
        )


def _check_skill_md(spec: SkillSpec, skill_dir: Path, findings: list[EvaluationFinding]) -> None:
    text = safe_read_text(skill_dir / "SKILL.md")
    if not text:
        return
    for phrase in [trigger.phrase for trigger in spec.triggers]:
        if phrase not in text:
            findings.append(
                EvaluationFinding(
                    code="skill_md_missing_trigger",
                    severity="error",
                    file="SKILL.md",
                    message=f"SKILL.md does not include trigger from SkillSpec: {phrase}",
                    suggestion="Render SKILL.md directly from SkillSpec.",
                )
            )
    for anti in [trigger.phrase for trigger in spec.anti_triggers]:
        if anti not in text:
            findings.append(
                EvaluationFinding(
                    code="skill_md_missing_anti_trigger",
                    severity="warning",
                    file="SKILL.md",
                    message=f"SKILL.md does not include anti-trigger from SkillSpec: {anti}",
                    suggestion="Include anti-triggers to reduce false positives.",
                )
            )


def _check_python_syntax(skill_dir: Path, findings: list[EvaluationFinding]) -> None:
    for relative in ("executor.py", "tests/test_executor.py"):
        path = skill_dir / relative
        if not path.exists():
            continue
        source = safe_read_text(path)
        try:
            compile(source, str(path), "exec")
            ast.parse(source)
        except SyntaxError as exc:
            findings.append(
                EvaluationFinding(
                    code="python_syntax_error",
                    severity="critical",
                    file=relative,
                    message=f"{relative} has syntax error: {exc.msg} line={exc.lineno}",
                    suggestion="Repair Python syntax before any runtime evaluation.",
                )
            )


def _check_file_references(skill_dir: Path, findings: list[EvaluationFinding]) -> None:
    manifest = load_json_file(skill_dir / "manifest.json")
    if not isinstance(manifest, dict):
        return
    for key in ("entrypoint",):
        value = manifest.get(key)
        if not isinstance(value, str):
            continue
        path = Path(value)
        if path.is_absolute() or ".." in path.parts:
            findings.append(
                EvaluationFinding(
                    code="unsafe_manifest_path",
                    severity="critical",
                    file="manifest.json",
                    message=f"manifest.{key} uses unsafe path: {value}",
                    suggestion="Use relative paths inside the Skill package only.",
                )
            )


def _scan_text_risks(skill_dir: Path, findings: list[EvaluationFinding]) -> None:
    for path in list_package_files(skill_dir):
        relative = relative_file(path, skill_dir)
        text = safe_read_text(path)
        if SECRET_RE.search(text):
            findings.append(
                EvaluationFinding(
                    code="hardcoded_secret",
                    severity="critical",
                    file=relative,
                    message="Potential hardcoded secret or credential found.",
                    suggestion="Remove credentials and use explicit runtime configuration.",
                )
            )
        if relative.endswith(".py") and DANGEROUS_RE.search(text):
            findings.append(
                EvaluationFinding(
                    code="dangerous_call_static",
                    severity="warning",
                    file=relative,
                    message="Potential dangerous call found in Python source.",
                    suggestion="Confirm permissions and isolate execution before running tests.",
                )
            )
