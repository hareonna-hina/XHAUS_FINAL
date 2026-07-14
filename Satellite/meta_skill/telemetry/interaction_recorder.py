"""Safe interaction recording facade for telemetry producers."""

from __future__ import annotations

import logging
import os
import sqlite3
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

from memory import (
    EventStore,
    RepositoryBundle,
    SatelliteMemoryError,
    open_database,
    transaction,
)

from .event_normalizer import NormalizedInteraction, normalize_interaction
from .project_resolver import ProjectResolution, resolve_project

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class RecordedInteraction:
    interaction_id: str
    tool_event_ids: list[str] = field(default_factory=list)
    result_status: str = "unknown"
    project_resolution: ProjectResolution | None = None
    persisted: bool = False
    error: str = ""
    normalized: NormalizedInteraction | None = None


def record_task(
    *,
    session_id: str,
    user_intent: str,
    task_type: str = "",
    input_summary: str | None = None,
    output_summary: str | None = None,
    tool_calls: Iterable[dict[str, Any]] | None = None,
    result_status: str | None = None,
    source: str = "telemetry",
    privacy_level: str = "normal",
    timestamp: str | None = None,
    project_hint: str | None = None,
    repo_path: str | Path | None = None,
    file_paths: Iterable[str | Path] | None = None,
    session_project_id: str | None = None,
    fallback_used: bool = False,
    cancelled: bool = False,
    error: Any = None,
    metadata: dict[str, Any] | None = None,
    db_path: str | os.PathLike[str] | None = None,
    event_store: EventStore | None = None,
) -> RecordedInteraction:
    """Normalize and persist one user task plus its ordered tool calls."""

    store = event_store or EventStore(db_path)
    project_resolution = resolve_project(
        user_intent=user_intent,
        project_hint=project_hint,
        repo_path=repo_path,
        file_paths=file_paths,
        session_project_id=session_project_id,
        event_store=store,
    )
    normalized = normalize_interaction(
        session_id=session_id,
        user_intent=user_intent,
        task_type=task_type,
        input_summary=input_summary,
        output_summary=output_summary,
        tool_calls=tool_calls,
        result_status=result_status,
        source=source,
        privacy_level=privacy_level,
        timestamp=timestamp,
        project_resolution=project_resolution,
        fallback_used=fallback_used,
        cancelled=cancelled,
        error=error,
        metadata=metadata,
    )

    try:
        with open_database(store.db_path) as conn:
            repos = RepositoryBundle(conn)
            with transaction(conn):
                interaction_id = repos.interactions.add(normalized.interaction)
                tool_ids = [
                    repos.tool_events.add(tool.event)
                    for tool in normalized.tools
                ]
        return RecordedInteraction(
            interaction_id=interaction_id,
            tool_event_ids=tool_ids,
            result_status=normalized.result_status,
            project_resolution=project_resolution,
            persisted=True,
            normalized=normalized,
        )
    except (OSError, sqlite3.Error, SatelliteMemoryError) as exc:
        logger.warning("Telemetry write skipped: %s", exc)
        return RecordedInteraction(
            interaction_id=normalized.interaction.event_id,
            tool_event_ids=[tool.event.event_id for tool in normalized.tools],
            result_status=normalized.result_status,
            project_resolution=project_resolution,
            persisted=False,
            error=str(exc),
            normalized=normalized,
        )
