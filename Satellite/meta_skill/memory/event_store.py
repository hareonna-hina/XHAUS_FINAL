"""Safe facade for recording and querying Satellite memory events."""

from __future__ import annotations

import logging
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from .db import (
    SatelliteMemoryError,
    initialize_database,
    open_database,
    resolve_db_path,
)
from .models import (
    InteractionEvent,
    PreferenceFact,
    ProjectContext,
    SkillCandidate,
    SkillEvalRun,
    SkillUsageEvent,
    ToolEvent,
    WorkflowPattern,
)
from .repositories import RepositoryBundle

logger = logging.getLogger(__name__)


class EventStore:
    """High-level, failure-tolerant access to the local memory DB.

    Repository classes raise typed errors when callers need strict failure
    handling. EventStore catches those errors so telemetry writes can be added
    to the legacy Satellite flow without breaking user requests.
    """

    def __init__(self, db_path: str | os.PathLike[str] | None = None) -> None:
        self.db_path: Path = resolve_db_path(db_path)

    def initialize(self) -> bool:
        try:
            initialize_database(self.db_path)
            return True
        except (OSError, sqlite3.Error, SatelliteMemoryError) as exc:
            logger.warning("Satellite memory DB unavailable: %s", exc)
            return False

    @contextmanager
    def repositories(self) -> Iterator[RepositoryBundle]:
        with open_database(self.db_path, initialize=True) as conn:
            yield RepositoryBundle(conn)

    def add_interaction(self, event: InteractionEvent) -> str | None:
        return self._safe_write(lambda repos: repos.interactions.add(event))

    def get_interaction(self, event_id: str) -> InteractionEvent | None:
        return self._safe_read(lambda repos: repos.interactions.get(event_id), None)

    def list_recent_interactions(self, *, limit: int = 100) -> list[InteractionEvent]:
        return self._safe_read(lambda repos: repos.interactions.list_recent(limit=limit), [])

    def add_tool_event(self, event: ToolEvent) -> str | None:
        return self._safe_write(lambda repos: repos.tool_events.add(event))

    def list_tool_events(self, interaction_id: str) -> list[ToolEvent]:
        return self._safe_read(
            lambda repos: repos.tool_events.list_for_interaction(interaction_id),
            [],
        )

    def upsert_project_context(self, context: ProjectContext) -> str | None:
        return self._safe_write(lambda repos: repos.projects.upsert(context))

    def get_project_context(self, project_id: str) -> ProjectContext | None:
        return self._safe_read(lambda repos: repos.projects.get(project_id), None)

    def add_preference_fact(self, fact: PreferenceFact) -> str | None:
        return self._safe_write(lambda repos: repos.preference_facts.add(fact))

    def list_preference_facts(self, category: str) -> list[PreferenceFact]:
        return self._safe_read(
            lambda repos: repos.preference_facts.list_by_category(category),
            [],
        )

    def upsert_workflow_pattern(self, pattern: WorkflowPattern) -> str | None:
        return self._safe_write(lambda repos: repos.workflow_patterns.upsert(pattern))

    def get_workflow_pattern(self, pattern_id: str) -> WorkflowPattern | None:
        return self._safe_read(lambda repos: repos.workflow_patterns.get(pattern_id), None)

    def add_skill_candidate(self, candidate: SkillCandidate) -> str | None:
        return self._safe_write(lambda repos: repos.skill_candidates.add(candidate))

    def list_skill_candidates(self, status: str = "candidate") -> list[SkillCandidate]:
        return self._safe_read(
            lambda repos: repos.skill_candidates.list_by_status(status),
            [],
        )

    def add_skill_usage(self, event: SkillUsageEvent) -> str | None:
        return self._safe_write(lambda repos: repos.skill_usage_events.add(event))

    def list_skill_usage(self, skill_name: str) -> list[SkillUsageEvent]:
        return self._safe_read(
            lambda repos: repos.skill_usage_events.list_by_skill(skill_name),
            [],
        )

    def add_skill_eval_run(self, run: SkillEvalRun) -> str | None:
        return self._safe_write(lambda repos: repos.skill_eval_runs.add(run))

    def list_skill_eval_runs(self, skill_name: str) -> list[SkillEvalRun]:
        return self._safe_read(
            lambda repos: repos.skill_eval_runs.list_by_skill(skill_name),
            [],
        )

    def _safe_write(self, fn):
        try:
            with self.repositories() as repos:
                return fn(repos)
        except (OSError, sqlite3.Error, SatelliteMemoryError) as exc:
            logger.warning("Satellite memory write skipped: %s", exc)
            return None

    def _safe_read(self, fn, fallback):
        try:
            with self.repositories() as repos:
                return fn(repos)
        except (OSError, sqlite3.Error, SatelliteMemoryError) as exc:
            logger.warning("Satellite memory read skipped: %s", exc)
            return fallback
