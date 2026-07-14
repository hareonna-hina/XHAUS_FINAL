"""Human-readable and JSON diagnostics for Satellite configuration."""

from __future__ import annotations

import json
import re
from typing import Any

from .loader import load_config
from .models import SatelliteConfig
from .validator import Severity, ValidationFinding, has_errors, validate_config

SECRET_PATTERN = re.compile(
    r"(api[_-]?key|token|password|secret|authorization|bearer)\s*[:=]\s*\S+",
    re.IGNORECASE,
)


def _redact_secrets(text: str) -> str:
    return SECRET_PATTERN.sub(r"\1=[REDACTED]", text)


def check_create_skill_status(config: SatelliteConfig) -> str:
    skill_dir = config.paths.create_skill_dir
    skill_md = skill_dir / "SKILL.md"
    if not config.create_skill.enabled:
        return "DISABLED"
    if not skill_dir.exists() or not skill_md.exists():
        return "CREATE_SKILL_UNAVAILABLE"
    return "AVAILABLE"


def format_doctor_report(config: SatelliteConfig, findings: list[ValidationFinding]) -> str:
    lines = [
        "Satellite Config Doctor",
        "=======================",
        f"Config file: {config.config_file_path} "
        f"({'exists' if config.config_file_path and config.config_file_path.exists() else 'missing, using defaults'})",
        "",
        "Resolved paths",
        f"  OpenClaw workspace:     {config.paths.openclaw_workspace}",
        f"  Satellite skill dir:    {config.paths.satellite_skill_dir}",
        f"  create-skill dir:       {config.paths.create_skill_dir} [{check_create_skill_status(config)}]",
        f"  State dir:              {config.paths.state_dir}",
        f"  Database:               {config.paths.database_path}",
        f"  History markdown:       {config.paths.history_markdown_dir}",
        f"  Runs dir:               {config.paths.runs_dir}",
        f"  Reports dir:            {config.paths.reports_dir}",
        f"  Package reports dir:    {config.paths.package_reports_dir}",
        f"  Skills install dir:     {config.paths.skills_install_dir}",
        f"  Backups dir:            {config.paths.backups_dir}",
        "",
        "Cognition documents",
    ]
    for name, path in config.paths.cognition_files().items():
        status = "found" if path.exists() else "missing"
        lines.append(f"  {name}: {path} ({status})")

    lines.extend(
        [
            "",
            "Key settings",
            f"  history.default_days:              {config.history.default_days}",
            f"  history.provider:                  {config.history.provider}",
            f"  candidate.min_frequency:           {config.candidate.min_frequency}",
            f"  candidate.min_confidence:          {config.candidate.min_confidence}",
            f"  skill_generation.auto_install:     {config.skill_generation.auto_install}",
            f"  skill_generation.dry_run_by_default: {config.skill_generation.dry_run_by_default}",
            f"  cognition.auto_apply:              {config.cognition.auto_apply}",
            f"  database.fail_open:                {config.database.fail_open}",
            f"  privacy.redact_secrets:            {config.privacy.redact_secrets}",
            "",
            "Findings",
        ]
    )

    if not findings:
        lines.append("  (none)")
    else:
        for item in findings:
            lines.append(f"  [{item.severity.value}] {item.code}: {item.message}")

    report = "\n".join(lines)
    return _redact_secrets(report)


def doctor_payload(config: SatelliteConfig, findings: list[ValidationFinding]) -> dict[str, Any]:
    payload = {
        "config_file_path": str(config.config_file_path) if config.config_file_path else None,
        "create_skill_status": check_create_skill_status(config),
        "config": config.as_flat_dict(),
        "provenance": config.provenance_dict(),
        "findings": [item.as_dict() for item in findings],
        "has_errors": has_errors(findings),
    }
    text = json.dumps(payload, ensure_ascii=False, indent=2)
    if SECRET_PATTERN.search(text):
        payload["config"] = json.loads(_redact_secrets(text))["config"]
    return payload


def run_doctor(
    *,
    config_path: str | None = None,
    cli_overrides: dict[str, Any] | None = None,
    as_json: bool = False,
) -> tuple[str | dict[str, Any], int]:
    config = load_config(config_path=config_path, cli_overrides=cli_overrides)
    findings = validate_config(config)
    if as_json:
        return doctor_payload(config, findings), 1 if has_errors(findings) else 0
    return format_doctor_report(config, findings), 1 if has_errors(findings) else 0
