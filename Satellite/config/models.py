"""Typed Satellite configuration models."""

from __future__ import annotations

from dataclasses import dataclass, field, fields
try:
    from enum import StrEnum
except ImportError:  # Python < 3.11
    from enum import Enum

    class StrEnum(str, Enum):
        pass
from pathlib import Path
from typing import Any


class ConfigSource(StrEnum):
    CLI = "CLI"
    ENV = "ENV"
    CONFIG_FILE = "CONFIG_FILE"
    AUTO_DISCOVERY = "AUTO_DISCOVERY"
    DEFAULT = "DEFAULT"


@dataclass(slots=True)
class ResolvedValue:
    value: Any
    source: ConfigSource
    key: str = ""

    def as_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"value": self._serialize(self.value), "source": self.source.value}
        if self.key:
            out["key"] = self.key
        return out

    @staticmethod
    def _serialize(value: Any) -> Any:
        if isinstance(value, Path):
            return str(value)
        if isinstance(value, StrEnum):
            return value.value
        return value


@dataclass(slots=True)
class PathConfig:
    openclaw_workspace: Path
    satellite_skill_dir: Path
    create_skill_dir: Path
    state_dir: Path
    database_path: Path
    history_markdown_dir: Path
    long_term_memory_file: Path
    daily_memory_dir: Path
    runs_dir: Path
    reports_dir: Path
    package_reports_dir: Path
    backups_dir: Path
    logs_dir: Path
    cache_dir: Path
    temp_dir: Path
    skills_install_dir: Path
    registry_dir: Path
    result_file: Path
    cognition_agents_file: Path
    cognition_soul_file: Path
    cognition_identity_file: Path
    cognition_user_file: Path

    def generated_skill_staging_dir(self, run_id: str) -> Path:
        return self.runs_dir / run_id / "generated-skill"

    def run_reports_dir(self, run_id: str) -> Path:
        return self.runs_dir / run_id / "reports"

    def cognition_files(self) -> dict[str, Path]:
        return {
            "AGENTS.md": self.cognition_agents_file,
            "SOUL.md": self.cognition_soul_file,
            "IDENTITY.md": self.cognition_identity_file,
            "USER.md": self.cognition_user_file,
        }


@dataclass(slots=True)
class HistoryConfig:
    provider: str = "auto"
    default_days: int = 14
    page_size: int = 200
    max_sessions: int = 200
    max_interactions: int = 10000
    include_tool_events: bool = True
    store_raw_messages: bool = False
    write_markdown_summary: bool = True
    deduplicate: bool = True
    timezone: str = "local"


@dataclass(slots=True)
class DatabaseConfig:
    journal_mode: str = "WAL"
    busy_timeout_ms: int = 5000
    foreign_keys: bool = True
    auto_migrate: bool = True
    backup_before_migration: bool = True
    retention_days: int = 180
    fail_open: bool = True


@dataclass(slots=True)
class ContextConfig:
    current_focus_window_days: int = 3
    stable_interest_min_frequency: int = 3
    stable_interest_min_confidence: float = 0.70
    habit_min_frequency: int = 3
    habit_min_confidence: float = 0.70
    project_merge_threshold: float = 0.82
    low_confidence_threshold: float = 0.50
    max_snapshot_items: int = 20


@dataclass(slots=True)
class CandidateConfig:
    min_frequency: int = 3
    min_confidence: float = 0.70
    min_score: float = 0.65
    top_k: int = 3
    max_skills_per_run: int = 1
    existing_skill_overlap_threshold: float = 0.75
    high_risk_permission_penalty: float = 0.30
    allow_explicit_single_occurrence: bool = True


@dataclass(slots=True)
class CreateSkillConfig:
    enabled: bool = True
    path: Path = field(default_factory=Path)
    execution_mode: str = "skill"
    timeout_seconds: int = 900
    max_repair_attempts: int = 2
    require_valid_spec: bool = True
    require_tests: bool = True
    keep_failed_workspace: bool = True


@dataclass(slots=True)
class SkillGenerationConfig:
    enabled: bool = True
    dry_run_by_default: bool = True
    auto_select_candidate: bool = True
    auto_generate_draft: bool = True
    auto_install: bool = False
    auto_activate: bool = False
    require_user_approval: bool = True
    allow_overwrite: bool = False
    llm_implementation_enabled: bool = True
    require_llm_implementation: bool = True
    llm_timeout_seconds: int = 180
    llm_max_attempts: int = 2
    max_historical_cases: int = 5


@dataclass(slots=True)
class EvaluationConfig:
    enabled: bool = True
    minimum_score: float = 0.80
    max_repair_attempts: int = 1
    require_static_check: bool = True
    require_trigger_tests: bool = True
    require_unit_tests: bool = True
    require_history_replay: bool = True
    max_replay_cases: int = 5
    test_timeout_seconds: int = 120
    allow_unverified_install: bool = False


@dataclass(slots=True)
class ShadowConfig:
    minimum_success_rate: float = 1.0
    timeout_seconds: float = 10.0


@dataclass(slots=True)
class PublicationConfig:
    strategy: str = "atomic_copy"
    retain_backup: bool = True


@dataclass(slots=True)
class CognitionConfig:
    enabled: bool = True
    min_confidence: float = 0.75
    min_evidence_count: int = 3
    generate_diff: bool = True
    auto_apply: bool = False
    require_user_approval: bool = True
    backup_before_apply: bool = True
    allow_identity_changes: bool = True
    allow_soul_changes: bool = True
    allow_agents_changes: bool = True
    allow_user_changes: bool = True


@dataclass(slots=True)
class ReportingConfig:
    enabled: bool = True
    generate_compact_report: bool = True
    generate_full_report: bool = True
    write_json: bool = True
    write_markdown: bool = True
    include_evidence_summary: bool = True
    include_raw_evidence: bool = False
    max_evidence_items: int = 10
    mirror_to_package_reports: bool = True


@dataclass(slots=True)
class PrivacyConfig:
    redact_secrets: bool = True
    store_raw_messages: bool = False
    store_raw_tool_arguments: bool = False
    hash_source_identifiers: bool = True
    allow_network_export: bool = False
    redact_email: bool = True
    redact_phone: bool = True
    redact_absolute_user_paths: bool = True


@dataclass(slots=True)
class RuntimeConfig:
    log_level: str = "INFO"
    fail_open: bool = True
    max_concurrency: int = 1
    run_timeout_seconds: int = 1800
    keep_successful_runs_days: int = 30
    keep_failed_runs_days: int = 90
    cleanup_on_start: bool = True


@dataclass(slots=True)
class SatelliteConfig:
    paths: PathConfig
    history: HistoryConfig = field(default_factory=HistoryConfig)
    database: DatabaseConfig = field(default_factory=DatabaseConfig)
    context: ContextConfig = field(default_factory=ContextConfig)
    candidate: CandidateConfig = field(default_factory=CandidateConfig)
    create_skill: CreateSkillConfig = field(default_factory=CreateSkillConfig)
    skill_generation: SkillGenerationConfig = field(default_factory=SkillGenerationConfig)
    evaluation: EvaluationConfig = field(default_factory=EvaluationConfig)
    shadow: ShadowConfig = field(default_factory=ShadowConfig)
    publication: PublicationConfig = field(default_factory=PublicationConfig)
    cognition: CognitionConfig = field(default_factory=CognitionConfig)
    reporting: ReportingConfig = field(default_factory=ReportingConfig)
    privacy: PrivacyConfig = field(default_factory=PrivacyConfig)
    runtime: RuntimeConfig = field(default_factory=RuntimeConfig)
    config_file_path: Path | None = None
    provenance: dict[str, ResolvedValue] = field(default_factory=dict)

    def provenance_dict(self) -> dict[str, dict[str, Any]]:
        return {key: rv.as_dict() for key, rv in self.provenance.items()}

    def as_flat_dict(self) -> dict[str, Any]:
        def _section(obj: Any) -> dict[str, Any]:
            return {f.name: getattr(obj, f.name) for f in fields(obj)}

        path_items = _section(self.paths)
        create_skill_items = _section(self.create_skill)
        create_skill_items["path"] = str(self.create_skill.path)
        return {
            "config_file_path": str(self.config_file_path) if self.config_file_path else None,
            "paths": {k: str(v) for k, v in path_items.items()},
            "history": _section(self.history),
            "database": _section(self.database),
            "context": _section(self.context),
            "candidate": _section(self.candidate),
            "create_skill": create_skill_items,
            "skill_generation": _section(self.skill_generation),
            "evaluation": _section(self.evaluation),
            "shadow": _section(self.shadow),
            "publication": _section(self.publication),
            "cognition": _section(self.cognition),
            "reporting": _section(self.reporting),
            "privacy": _section(self.privacy),
            "runtime": _section(self.runtime),
        }
