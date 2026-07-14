"""Versioned request/result contract for production lifecycle runs."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path
from typing import Any, Callable


RESULT_SCHEMA_VERSION = 1


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


class LifecycleStage(str, Enum):
    TELEMETRY = "telemetry_ingestion"
    CONTEXT = "context_snapshot"
    COGNITION = "cognition_proposal"
    CANDIDATE = "candidate_selection"
    CAPABILITY = "capability_decision"
    SPEC = "skill_spec"
    FORGE = "forge"
    EVALUATION = "evaluation"
    SHADOW = "shadow"
    REGISTRY_INSTALL = "registry_install"
    APPROVAL = "approval"
    ACTIVATION = "activation"
    PUBLICATION = "runtime_publication"
    REPORTING = "reporting_feedback"


class StageStatus(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    SKIPPED = "skipped"
    FAILED = "failed"


class LifecycleTerminalState(str, Enum):
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    NO_ACTION = "no_action"
    USER_REJECTED = "user_rejected"
    PROPOSAL_READY = "proposal_ready"
    FAILED = "failed"
    CONFIGURATION_ERROR = "configuration_error"


@dataclass(slots=True)
class StageRecord:
    name: str
    status: StageStatus = StageStatus.PENDING
    started_at: str = ""
    completed_at: str = ""
    summary: dict[str, Any] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["status"] = self.status.value
        return data


@dataclass(slots=True)
class LifecycleRunRequest:
    run_id: str
    config: Any
    hours: int
    source: str
    memory_dir: Path
    db_path: Path
    table: str
    staging_dir: Path
    skills_dir: Path
    registry_dir: Path
    result_file: Path
    identity_path: Path
    provider: str | None = None
    model: str | None = None
    proposal_only: bool = False
    current_request: str = ""
    input_fn: Callable[[str], str] = input
    telemetry_ingestor: Callable[..., Any] | None = None


@dataclass(slots=True)
class LifecycleRunResult:
    run_id: str
    terminal_state: LifecycleTerminalState = LifecycleTerminalState.RUNNING
    current_stage: str = ""
    schema_version: int = RESULT_SCHEMA_VERSION
    started_at: str = field(default_factory=utc_now_iso)
    completed_at: str = ""
    stages: dict[str, StageRecord] = field(default_factory=dict)
    candidates: list[dict[str, Any]] = field(default_factory=list)
    capability_decision: dict[str, Any] | None = None
    skill_spec: dict[str, Any] | None = None
    forge_summary: dict[str, Any] | None = None
    evaluation_summary: dict[str, Any] | None = None
    evaluation_attempts: list[dict[str, Any]] = field(default_factory=list)
    shadow_summary: dict[str, Any] | None = None
    shadow_attempts: list[dict[str, Any]] = field(default_factory=list)
    repair_rounds: int = 0
    registry_version: str | None = None
    publication: dict[str, Any] | None = None
    cognition_proposal: dict[str, Any] | None = None
    execution_options: dict[str, Any] = field(default_factory=dict)
    artifacts: dict[str, str] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)

    @classmethod
    def create(cls, run_id: str) -> "LifecycleRunResult":
        return cls(
            run_id=run_id,
            stages={stage.value: StageRecord(stage.value) for stage in LifecycleStage},
        )

    def as_dict(self) -> dict[str, Any]:
        return {
            "schema_version": self.schema_version,
            "run_id": self.run_id,
            "terminal_state": self.terminal_state.value,
            "current_stage": self.current_stage,
            "started_at": self.started_at,
            "completed_at": self.completed_at,
            "stages": {name: stage.as_dict() for name, stage in self.stages.items()},
            "candidates": self.candidates,
            "capability_decision": self.capability_decision,
            "skill_spec": self.skill_spec,
            "forge_summary": self.forge_summary,
            "evaluation_summary": self.evaluation_summary,
            "evaluation_attempts": list(self.evaluation_attempts),
            "shadow_summary": self.shadow_summary,
            "shadow_attempts": list(self.shadow_attempts),
            "repair_rounds": self.repair_rounds,
            "registry_version": self.registry_version,
            "publication": self.publication,
            "cognition_proposal": self.cognition_proposal,
            "execution_options": dict(self.execution_options),
            "artifacts": dict(self.artifacts),
            "warnings": list(self.warnings),
            "errors": list(self.errors),
        }
