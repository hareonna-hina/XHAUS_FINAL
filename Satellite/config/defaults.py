"""Built-in default values for Satellite configuration."""

from __future__ import annotations

from pathlib import Path

# Satellite package root: config/ -> Satellite/
PACKAGE_ROOT = Path(__file__).resolve().parent.parent

DEFAULT_OPENCLAW_WORKSPACE = Path.home() / ".openclaw" / "workspace"

DEFAULT_PATH_TEMPLATES: dict[str, str] = {
    "openclaw_workspace": str(DEFAULT_OPENCLAW_WORKSPACE),
    "satellite_skill_dir": "${paths.openclaw_workspace}/skills/Satellite",
    "create_skill_dir": "${paths.openclaw_workspace}/skills/create-skill",
    "state_dir": "${paths.openclaw_workspace}/.satellite",
    "database_path": "${paths.state_dir}/data/satellite_memory.db",
    "history_markdown_dir": "${paths.state_dir}/history",
    "long_term_memory_file": "${paths.openclaw_workspace}/MEMORY.md",
    "daily_memory_dir": "${paths.openclaw_workspace}/memory",
    "runs_dir": "${paths.state_dir}/runs",
    "reports_dir": "${paths.state_dir}/reports",
    "package_reports_dir": "${paths.satellite_skill_dir}/reports",
    "backups_dir": "${paths.state_dir}/backups",
    "logs_dir": "${paths.state_dir}/logs",
    "cache_dir": "${paths.state_dir}/cache",
    "temp_dir": "${paths.state_dir}/temp",
    "skills_install_dir": "${paths.openclaw_workspace}/skills",
    "registry_dir": "${paths.state_dir}/registry",
    "result_file": "${paths.state_dir}/runs/latest/result.json",
    "cognition_agents_file": "${paths.openclaw_workspace}/AGENTS.md",
    "cognition_soul_file": "${paths.openclaw_workspace}/SOUL.md",
    "cognition_identity_file": "${paths.openclaw_workspace}/IDENTITY.md",
    "cognition_user_file": "${paths.openclaw_workspace}/USER.md",
}

DEFAULT_HISTORY: dict[str, object] = {
    "provider": "auto",
    "default_days": 14,
    "page_size": 200,
    "max_sessions": 200,
    "max_interactions": 10000,
    "include_tool_events": True,
    "store_raw_messages": False,
    "write_markdown_summary": True,
    "deduplicate": True,
    "timezone": "local",
}

DEFAULT_DATABASE: dict[str, object] = {
    "journal_mode": "WAL",
    "busy_timeout_ms": 5000,
    "foreign_keys": True,
    "auto_migrate": True,
    "backup_before_migration": True,
    "retention_days": 180,
    "fail_open": True,
}

DEFAULT_CONTEXT: dict[str, object] = {
    "current_focus_window_days": 3,
    "stable_interest_min_frequency": 3,
    "stable_interest_min_confidence": 0.70,
    "habit_min_frequency": 3,
    "habit_min_confidence": 0.70,
    "project_merge_threshold": 0.82,
    "low_confidence_threshold": 0.50,
    "max_snapshot_items": 20,
}

DEFAULT_CANDIDATE: dict[str, object] = {
    "min_frequency": 3,
    "min_confidence": 0.70,
    "min_score": 0.65,
    "top_k": 3,
    "max_skills_per_run": 1,
    "existing_skill_overlap_threshold": 0.75,
    "high_risk_permission_penalty": 0.30,
    "allow_explicit_single_occurrence": True,
}

DEFAULT_CREATE_SKILL: dict[str, object] = {
    "enabled": True,
    "path": "${paths.create_skill_dir}",
    "execution_mode": "skill",
    "timeout_seconds": 900,
    "max_repair_attempts": 2,
    "require_valid_spec": True,
    "require_tests": True,
    "keep_failed_workspace": True,
}

DEFAULT_SKILL_GENERATION: dict[str, object] = {
    "enabled": True,
    "dry_run_by_default": True,
    "auto_select_candidate": True,
    "auto_generate_draft": True,
    "auto_install": False,
    "auto_activate": False,
    "require_user_approval": True,
    "allow_overwrite": False,
    "llm_implementation_enabled": True,
    "require_llm_implementation": True,
    "llm_timeout_seconds": 180,
    "llm_max_attempts": 2,
    "max_historical_cases": 5,
}

DEFAULT_EVALUATION: dict[str, object] = {
    "enabled": True,
    "minimum_score": 0.80,
    "max_repair_attempts": 1,
    "require_static_check": True,
    "require_trigger_tests": True,
    "require_unit_tests": True,
    "require_history_replay": True,
    "max_replay_cases": 5,
    "test_timeout_seconds": 120,
    "allow_unverified_install": False,
}

DEFAULT_SHADOW: dict[str, object] = {
    "minimum_success_rate": 1.0,
    "timeout_seconds": 10.0,
}

DEFAULT_PUBLICATION: dict[str, object] = {
    "strategy": "atomic_copy",
    "retain_backup": True,
}

DEFAULT_COGNITION: dict[str, object] = {
    "enabled": True,
    "min_confidence": 0.75,
    "min_evidence_count": 3,
    "generate_diff": True,
    "auto_apply": False,
    "require_user_approval": True,
    "backup_before_apply": True,
    "allow_identity_changes": True,
    "allow_soul_changes": True,
    "allow_agents_changes": True,
    "allow_user_changes": True,
}

DEFAULT_REPORTING: dict[str, object] = {
    "enabled": True,
    "generate_compact_report": True,
    "generate_full_report": True,
    "write_json": True,
    "write_markdown": True,
    "include_evidence_summary": True,
    "include_raw_evidence": False,
    "max_evidence_items": 10,
    "mirror_to_package_reports": True,
}

DEFAULT_PRIVACY: dict[str, object] = {
    "redact_secrets": True,
    "store_raw_messages": False,
    "store_raw_tool_arguments": False,
    "hash_source_identifiers": True,
    "allow_network_export": False,
    "redact_email": True,
    "redact_phone": True,
    "redact_absolute_user_paths": True,
}

DEFAULT_RUNTIME: dict[str, object] = {
    "log_level": "INFO",
    "fail_open": True,
    "max_concurrency": 1,
    "run_timeout_seconds": 1800,
    "keep_successful_runs_days": 30,
    "keep_failed_runs_days": 90,
    "cleanup_on_start": True,
}

DEFAULT_CONFIG_FILE = DEFAULT_OPENCLAW_WORKSPACE / ".satellite" / "config.toml"
DEFAULT_TEMPLATE_FILE = PACKAGE_ROOT / "config" / "satellite.default.toml"

# Legacy environment variable names (backward compatibility).
LEGACY_ENV_MAP: dict[str, tuple[str, str]] = {
    "OPENCLAW_WORKSPACE": ("paths", "openclaw_workspace"),
    "SATELLITE_MEMORY_DB_PATH": ("paths", "database_path"),
    "SATELLITE_EXPLANATION_REPORT_DIR": ("paths", "reports_dir"),
    "SATELLITE_EVALUATION_REPORT_DIR": ("paths", "reports_dir"),
    "SATELLITE_FORGE_WORKSPACE": ("paths", "temp_dir"),
    "SATELLITE_ENABLE_CREATE_SKILL_FORGE": ("create_skill", "enabled"),
    "MAX_FORGE_REPAIR_ATTEMPTS": ("create_skill", "max_repair_attempts"),
    "SATELLITE_HISTORY_DAYS": ("history", "default_days"),
    "SATELLITE_CONFIG_PATH": ("_meta", "config_path"),
}
