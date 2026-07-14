"""Structured behavior telemetry for Satellite.

The telemetry package records factual interaction and tool events into the
phase-2 memory database. It does not infer preferences, mine workflows, create
Skill candidates, or affect Gateway decisions.
"""

from .event_normalizer import NormalizedInteraction, normalize_interaction
from .interaction_recorder import RecordedInteraction, record_task
from .ingestion import (
    IngestedInteraction,
    IngestionResult,
    ingest_telemetry,
    read_legacy_sqlite_history,
    read_markdown_history,
    stable_ingested_event_id,
)
from .project_resolver import ProjectResolution, resolve_project
from .redaction import redact_mapping, redact_text, summarize_value
from .result_classifier import RESULT_STATUSES, classify_result
from .tool_recorder import NormalizedToolCall, normalize_tool_call

__all__ = [
    "NormalizedInteraction",
    "NormalizedToolCall",
    "ProjectResolution",
    "RESULT_STATUSES",
    "RecordedInteraction",
    "IngestedInteraction",
    "IngestionResult",
    "classify_result",
    "ingest_telemetry",
    "normalize_interaction",
    "normalize_tool_call",
    "record_task",
    "read_legacy_sqlite_history",
    "read_markdown_history",
    "redact_mapping",
    "redact_text",
    "resolve_project",
    "summarize_value",
    "stable_ingested_event_id",
]
