"""Install evaluated Skill packages into the Satellite managed Registry."""

from __future__ import annotations

import json
import os
import shutil
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Mapping

from spec import SkillSpec, validate_skill_spec

from .package_integrity import package_digest
from .skill_registry import SkillRegistry, SkillRegistryEntry, utc_now_iso


@dataclass(slots=True)
class InstallResult:
    success: bool
    entry: SkillRegistryEntry | None = None
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "success": self.success,
            "entry": self.entry.as_dict() if self.entry else None,
            "errors": list(self.errors),
            "warnings": list(self.warnings),
            "metadata": dict(self.metadata),
        }


@dataclass(slots=True)
class InstallPolicy:
    require_shadow_success: bool = True
    allow_existing_installed_version: bool = False


def install_skill_package(
    spec: SkillSpec | Mapping[str, Any],
    forge_result: Any,
    evaluation_report: Any,
    shadow_result: Any | None = None,
    *,
    registry: SkillRegistry | None = None,
    registry_root: str | Path | None = None,
    policy: InstallPolicy = InstallPolicy(),
) -> InstallResult:
    parsed = spec if isinstance(spec, SkillSpec) else SkillSpec.model_validate(spec)
    if registry is None and registry_root is None:
        raise ValueError("registry or registry_root must be supplied explicitly")
    reg = registry or SkillRegistry(Path(registry_root) / "registry.json")
    root = reg.root if registry is not None else Path(registry_root)
    errors = _install_blockers(parsed, forge_result, evaluation_report, shadow_result, policy)
    if errors:
        return InstallResult(success=False, errors=errors)

    with reg.locked():
        return _install_locked(
            parsed,
            forge_result,
            evaluation_report,
            shadow_result,
            registry=reg,
            root=root,
            policy=policy,
        )


def _install_locked(
    parsed: SkillSpec,
    forge_result: Any,
    evaluation_report: Any,
    shadow_result: Any | None,
    *,
    registry: SkillRegistry,
    root: Path,
    policy: InstallPolicy,
) -> InstallResult:
    """Stage immutable artifacts, then commit files and Registry under one lock."""

    source_package = Path(_forge_dict(forge_result).get("workspace", "")) / parsed.name
    if not source_package.is_dir():
        return InstallResult(success=False, errors=[f"forged package not found: {source_package}"])

    package_dir = root / "packages" / parsed.name / parsed.version
    if package_dir.exists() and not policy.allow_existing_installed_version:
        return InstallResult(success=False, errors=[f"installed version already exists: {package_dir}"])

    transaction_id = uuid.uuid4().hex
    spec_path = root / "specs" / parsed.name / f"{parsed.version}.json"
    evaluation_path = root / "evaluation_reports" / parsed.name / f"{parsed.version}.json"
    staged_package = package_dir.with_name(f".{parsed.version}.install-{transaction_id}")
    staged_spec = spec_path.with_name(f".{spec_path.name}.install-{transaction_id}")
    staged_evaluation = evaluation_path.with_name(
        f".{evaluation_path.name}.install-{transaction_id}"
    )
    staged = [staged_package, staged_spec, staged_evaluation]
    backups: list[tuple[Path, Path]] = []
    committed: list[Path] = []
    try:
        for target in (package_dir, spec_path, evaluation_path):
            target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(source_package, staged_package)
        staged_spec.write_text(
            json.dumps(parsed.model_dump(mode="json"), ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        report_path = Path(_evaluation_report_path(evaluation_report))
        if str(report_path) and report_path.is_file():
            shutil.copy2(report_path, staged_evaluation)
        else:
            staged_evaluation.write_text(
                json.dumps(_report_dict(evaluation_report), ensure_ascii=False, indent=2),
                encoding="utf-8",
            )

        previous = registry.active_entry(parsed.name)
        entry = SkillRegistryEntry(
            skill_name=parsed.name,
            version=parsed.version,
            status="shadow",
            package_path=str(package_dir),
            spec_path=str(spec_path),
            evaluation_report_path=str(evaluation_path),
            installed_at=utc_now_iso(),
            activated_at="",
            previous_version=previous.version if previous else None,
            health={"status": "not_enough_samples", "sample_size": 0},
            metadata={
                "digest": package_digest(staged_package),
                "forge_result": _forge_dict(forge_result),
                "evaluation_summary": _evaluation_summary(evaluation_report),
                "shadow_result": _shadow_dict(shadow_result),
                "install_conditions": {
                    "spec_valid": True,
                    "forge_success": True,
                    "evaluation_allowed_for_shadow": True,
                    "shadow_success": bool(_shadow_dict(shadow_result).get("success", True)),
                },
            },
        )
        for source, target in (
            (staged_package, package_dir),
            (staged_spec, spec_path),
            (staged_evaluation, evaluation_path),
        ):
            if target.exists():
                backup = target.with_name(f".{target.name}.backup-{transaction_id}")
                os.replace(target, backup)
                backups.append((target, backup))
            os.replace(source, target)
            committed.append(target)
        registry.upsert_entry(entry, event="install")
    except BaseException as exc:  # Files, Registry, and interrupts share one transaction boundary.
        for target in reversed(committed):
            if target.is_dir():
                shutil.rmtree(target, ignore_errors=True)
            else:
                target.unlink(missing_ok=True)
        for target, backup in reversed(backups):
            if backup.exists():
                os.replace(backup, target)
        return InstallResult(
            success=False,
            errors=[f"install_transaction_failed:{type(exc).__name__}: {exc}"],
        )
    finally:
        for item in staged:
            if item.is_dir():
                shutil.rmtree(item, ignore_errors=True)
            else:
                item.unlink(missing_ok=True)

    for _, backup in backups:
        if backup.is_dir():
            shutil.rmtree(backup, ignore_errors=True)
        else:
            backup.unlink(missing_ok=True)
    return InstallResult(success=True, entry=entry)


def _install_blockers(
    spec: SkillSpec,
    forge_result: Any,
    evaluation_report: Any,
    shadow_result: Any | None,
    policy: InstallPolicy,
) -> list[str]:
    errors: list[str] = []
    validation = validate_skill_spec(spec)
    if not validation.forge_allowed:
        errors.append("SkillSpec validation failed")
    forge = _forge_dict(forge_result)
    if forge.get("success") is not True:
        errors.append("ForgeResult was not successful")
    report = _report_dict(evaluation_report)
    score = report.get("score", {})
    if score.get("hard_gates"):
        errors.append("Evaluation has hard gates: " + ", ".join(score.get("hard_gates", [])))
    if not score.get("allowed_for_shadow", False):
        errors.append("Evaluation did not allow Shadow")
    shadow = _shadow_dict(shadow_result)
    if policy.require_shadow_success and shadow_result is not None and shadow.get("success") is not True:
        errors.append("Shadow run did not succeed")
    if policy.require_shadow_success and shadow_result is None:
        errors.append("Shadow result is required before installation")
    return errors


def _forge_dict(forge_result: Any) -> dict[str, Any]:
    if hasattr(forge_result, "as_dict"):
        return dict(forge_result.as_dict())
    return dict(forge_result or {})


def _report_dict(report: Any) -> dict[str, Any]:
    if hasattr(report, "as_dict"):
        return dict(report.as_dict())
    return dict(report or {})


def _shadow_dict(shadow_result: Any | None) -> dict[str, Any]:
    if shadow_result is None:
        return {}
    if hasattr(shadow_result, "as_dict"):
        return dict(shadow_result.as_dict())
    return dict(shadow_result or {})


def _evaluation_report_path(report: Any) -> str:
    data = _report_dict(report)
    paths = data.get("report_paths")
    if isinstance(paths, dict):
        return str(paths.get("json", ""))
    return ""


def _evaluation_summary(report: Any) -> dict[str, Any]:
    data = _report_dict(report)
    score = data.get("score", {})
    return {
        "final_score": score.get("final_score"),
        "allowed_for_shadow": score.get("allowed_for_shadow"),
        "hard_gates": score.get("hard_gates", []),
    }
