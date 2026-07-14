"""Structured local memory store for Satellite.

This package is intentionally not wired into the legacy Satellite runtime yet.
Phase 2 only provides the SQLite schema, migrations, repositories, and a safe
EventStore facade for later telemetry integration.
"""

from .db import (
    DEFAULT_DB_FILENAME,
    ENV_DB_PATH,
    DatabaseInitializationError,
    DatabaseOperationError,
    SatelliteMemoryError,
    initialize_database,
    open_database,
    resolve_db_path,
    transaction,
)
from .event_store import EventStore
from .models import (
    InteractionEvent,
    PreferenceFact,
    ProjectContext,
    SkillCandidate,
    SkillEvalRun,
    SkillUsageEvent,
    ToolEvent,
    WorkflowPattern,
    utc_now_iso,
)
from .repositories import RepositoryBundle

__all__ = [
    "DEFAULT_DB_FILENAME",
    "ENV_DB_PATH",
    "DatabaseInitializationError",
    "DatabaseOperationError",
    "EventStore",
    "InteractionEvent",
    "PreferenceFact",
    "ProjectContext",
    "RepositoryBundle",
    "SatelliteMemoryError",
    "SkillCandidate",
    "SkillEvalRun",
    "SkillUsageEvent",
    "ToolEvent",
    "WorkflowPattern",
    "initialize_database",
    "open_database",
    "resolve_db_path",
    "transaction",
    "utc_now_iso",
]
