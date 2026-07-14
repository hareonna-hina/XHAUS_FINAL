"""Configuration validation for Satellite."""

from __future__ import annotations

import os
from dataclasses import dataclass
try:
    from enum import StrEnum
except ImportError:  # Python < 3.11
    from enum import Enum

    class StrEnum(str, Enum):
        pass
from pathlib import Path

from .models import SatelliteConfig
from .resolver import coerce_float, coerce_int, is_within


class Severity(StrEnum):
    ERROR = "ERROR"
    WARNING = "WARNING"
    INFO = "INFO"


@dataclass(slots=True)
class ValidationFinding:
    severity: Severity
    code: str
    message: str

    def as_dict(self) -> dict[str, str]:
        return {
            "severity": self.severity.value,
            "code": self.code,
            "message": self.message,
        }


def _writable_dir(path: Path) -> bool:
    try:
        path.mkdir(parents=True, exist_ok=True)
        probe = path / ".satellite_write_probe"
        probe.write_text("", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return True
    except OSError:
        return False


def _readable(path: Path) -> bool:
    return path.exists() and os.access(path, os.R_OK)


def validate_config(config: SatelliteConfig, *, run_id: str = "dry-run") -> list[ValidationFinding]:
    findings: list[ValidationFinding] = []
    paths = config.paths
    staging = paths.generated_skill_staging_dir(run_id)

    if not paths.openclaw_workspace.exists():
        findings.append(
            ValidationFinding(
                Severity.WARNING,
                "workspace_missing",
                f"OpenClaw workspace does not exist: {paths.openclaw_workspace}",
            )
        )

    skill_md = paths.satellite_skill_dir / "SKILL.md"
    if not skill_md.exists():
        findings.append(
            ValidationFinding(
                Severity.WARNING,
                "satellite_skill_missing",
                f"Satellite SKILL.md not found: {skill_md}",
            )
        )

    create_skill_md = paths.create_skill_dir / "SKILL.md"
    if not paths.create_skill_dir.exists():
        findings.append(
            ValidationFinding(
                Severity.WARNING,
                "create_skill_missing",
                f"create-skill directory not found: {paths.create_skill_dir}",
            )
        )
    elif not create_skill_md.exists():
        findings.append(
            ValidationFinding(
                Severity.WARNING,
                "create_skill_skill_md_missing",
                f"create-skill SKILL.md not found: {create_skill_md}",
            )
        )
    elif not _readable(create_skill_md):
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "create_skill_unreadable",
                f"create-skill directory is not readable: {paths.create_skill_dir}",
            )
        )
    else:
        findings.append(
            ValidationFinding(
                Severity.INFO,
                "create_skill_available",
                f"create-skill found at {paths.create_skill_dir}",
            )
        )

    db_parent = paths.database_path.parent
    if not _writable_dir(db_parent):
        findings.append(
            ValidationFinding(
                Severity.ERROR if not config.database.fail_open else Severity.WARNING,
                "database_parent_not_writable",
                f"Database parent directory is not writable: {db_parent}",
            )
        )

    for label, directory in (
        ("runs", paths.runs_dir),
        ("reports", paths.reports_dir),
        ("package_reports", paths.package_reports_dir),
        ("backups", paths.backups_dir),
    ):
        if not _writable_dir(directory):
            findings.append(
                ValidationFinding(
                    Severity.WARNING,
                    f"{label}_not_writable",
                    f"{label} directory is not writable: {directory}",
                )
            )

    skills_install = paths.skills_install_dir
    if skills_install.exists() and not os.access(skills_install, os.W_OK):
        findings.append(
            ValidationFinding(
                Severity.WARNING,
                "skills_install_not_writable",
                f"Skills install directory is not writable: {skills_install}",
            )
        )

    for name, cognition_path in paths.cognition_files().items():
        if not cognition_path.exists():
            findings.append(
                ValidationFinding(
                    Severity.WARNING,
                    "cognition_file_missing",
                    f"{name} does not exist; cognition suggestions for this file may be skipped",
                )
            )

    if staging.resolve() == skills_install.resolve():
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "staging_equals_install",
                "generated_skill_staging_dir must not equal skills_install_dir",
            )
        )

    if config.cognition.auto_apply and config.cognition.require_user_approval:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "cognition_auto_apply_conflict",
                "cognition.auto_apply=true conflicts with cognition.require_user_approval=true",
            )
        )

    if not config.cognition.require_user_approval:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "cognition_approval_required",
                "cognition.require_user_approval must remain true; lifecycle approval is mandatory",
            )
        )

    if not config.skill_generation.enabled:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "skill_generation_disabled_unsupported",
                "skill_generation.enabled=false is unsupported by the unified lifecycle",
            )
        )
    if not config.skill_generation.auto_select_candidate:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "candidate_selection_disabled_unsupported",
                "skill_generation.auto_select_candidate=false is unsupported by the unified lifecycle",
            )
        )
    if not config.skill_generation.auto_generate_draft:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "skill_draft_generation_disabled_unsupported",
                "skill_generation.auto_generate_draft=false is unsupported by the unified lifecycle",
            )
        )

    if config.skill_generation.auto_install and config.skill_generation.dry_run_by_default:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "skill_auto_install_dry_run_conflict",
                "skill_generation.auto_install=true conflicts with dry_run_by_default=true",
            )
        )

    if config.skill_generation.auto_install and not config.skill_generation.require_user_approval:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "skill_auto_install_approval_conflict",
                "skill_generation.auto_install=true requires require_user_approval=true",
            )
        )

    if not config.evaluation.enabled:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "evaluation_disabled_unsupported",
                "evaluation.enabled=false is unsafe and unsupported by the unified lifecycle",
            )
        )

    if config.evaluation.max_repair_attempts < 0:
        findings.append(ValidationFinding(Severity.ERROR, "invalid_evaluation_repairs", "evaluation.max_repair_attempts must be >= 0"))
    if config.shadow.timeout_seconds <= 0:
        findings.append(ValidationFinding(Severity.ERROR, "invalid_shadow_timeout", "shadow.timeout_seconds must be > 0"))
    if config.publication.strategy != "atomic_copy":
        findings.append(ValidationFinding(Severity.ERROR, "invalid_publication_strategy", "publication.strategy must be atomic_copy"))

    findings.extend(_validate_thresholds(config))
    findings.extend(_validate_database(config))
    return findings


def _validate_thresholds(config: SatelliteConfig) -> list[ValidationFinding]:
    findings: list[ValidationFinding] = []
    checks: list[tuple[str, float, float, float]] = [
        ("context.stable_interest_min_confidence", config.context.stable_interest_min_confidence, 0.0, 1.0),
        ("context.habit_min_confidence", config.context.habit_min_confidence, 0.0, 1.0),
        ("context.project_merge_threshold", config.context.project_merge_threshold, 0.0, 1.0),
        ("context.low_confidence_threshold", config.context.low_confidence_threshold, 0.0, 1.0),
        ("candidate.min_confidence", config.candidate.min_confidence, 0.0, 1.0),
        ("candidate.min_score", config.candidate.min_score, 0.0, 1.0),
        ("evaluation.minimum_score", config.evaluation.minimum_score, 0.0, 1.0),
        ("shadow.minimum_success_rate", config.shadow.minimum_success_rate, 0.0, 1.0),
        ("cognition.min_confidence", config.cognition.min_confidence, 0.0, 1.0),
    ]
    for key, value, low, high in checks:
        if value < low or value > high:
            findings.append(
                ValidationFinding(
                    Severity.ERROR,
                    "invalid_confidence",
                    f"{key} must be between {low} and {high}, got {value}",
                )
            )

    if config.history.default_days < 1:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "invalid_history_days",
                "history.default_days must be >= 1",
            )
        )

    if config.database.retention_days < 0:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "invalid_retention_days",
                "database.retention_days must be >= 0",
            )
        )

    if config.skill_generation.llm_timeout_seconds <= 0:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "invalid_llm_timeout",
                "skill_generation.llm_timeout_seconds must be > 0",
            )
        )
    if config.skill_generation.llm_max_attempts < 1:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "invalid_llm_attempts",
                "skill_generation.llm_max_attempts must be >= 1",
            )
        )
    if config.skill_generation.max_historical_cases < 0:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "invalid_llm_history_limit",
                "skill_generation.max_historical_cases must be >= 0",
            )
        )

    return findings


def _validate_database(config: SatelliteConfig) -> list[ValidationFinding]:
    findings: list[ValidationFinding] = []
    if config.database.journal_mode.upper() not in {"WAL", "DELETE", "TRUNCATE", "PERSIST", "MEMORY"}:
        findings.append(
            ValidationFinding(
                Severity.WARNING,
                "unknown_journal_mode",
                f"Unrecognized database.journal_mode: {config.database.journal_mode}",
            )
        )
    if config.database.busy_timeout_ms < 0:
        findings.append(
            ValidationFinding(
                Severity.ERROR,
                "invalid_busy_timeout",
                "database.busy_timeout_ms must be >= 0",
            )
        )
    return findings


def has_errors(findings: list[ValidationFinding]) -> bool:
    return any(item.severity == Severity.ERROR for item in findings)
