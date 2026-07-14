"""Repository layer for the Satellite memory database."""

from __future__ import annotations

import sqlite3
from typing import Any

from .db import DatabaseOperationError, transaction
from .models import (
    InteractionEvent,
    PreferenceFact,
    ProjectContext,
    SkillCandidate,
    SkillEvalRun,
    SkillUsageEvent,
    ToolEvent,
    WorkflowPattern,
    bool_to_int,
    dumps_json,
    int_to_bool,
    loads_json_dict,
    loads_json_list,
    utc_now_iso,
)


class BaseRepository:
    def __init__(self, conn: sqlite3.Connection) -> None:
        self.conn = conn

    def _write(self, sql: str, params: tuple[Any, ...]) -> None:
        try:
            if self.conn.in_transaction:
                self.conn.execute(sql, params)
            else:
                with transaction(self.conn):
                    self.conn.execute(sql, params)
        except sqlite3.Error as exc:
            raise DatabaseOperationError(str(exc)) from exc

    def _fetchone(self, sql: str, params: tuple[Any, ...]) -> sqlite3.Row | None:
        try:
            return self.conn.execute(sql, params).fetchone()
        except sqlite3.Error as exc:
            raise DatabaseOperationError(str(exc)) from exc

    def _fetchall(self, sql: str, params: tuple[Any, ...]) -> list[sqlite3.Row]:
        try:
            return list(self.conn.execute(sql, params).fetchall())
        except sqlite3.Error as exc:
            raise DatabaseOperationError(str(exc)) from exc


class InteractionEventRepository(BaseRepository):
    def add(self, event: InteractionEvent) -> str:
        self._write(
            """
            INSERT INTO interaction_events (
                event_id, session_id, timestamp, user_intent, task_type,
                project_id, input_summary, output_summary, result_status,
                source, privacy_level, metadata_json, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                event.event_id,
                event.session_id,
                event.timestamp,
                event.user_intent,
                event.task_type,
                event.project_id,
                event.input_summary,
                event.output_summary,
                event.result_status,
                event.source,
                event.privacy_level,
                dumps_json(event.metadata),
                event.created_at,
            ),
        )
        return event.event_id

    def get(self, event_id: str) -> InteractionEvent | None:
        row = self._fetchone(
            "SELECT * FROM interaction_events WHERE event_id = ?",
            (event_id,),
        )
        return _interaction_from_row(row) if row else None

    def list_by_session(self, session_id: str, *, limit: int = 100) -> list[InteractionEvent]:
        rows = self._fetchall(
            """
            SELECT * FROM interaction_events
            WHERE session_id = ?
            ORDER BY timestamp DESC, created_at DESC
            LIMIT ?
            """,
            (session_id, int(limit)),
        )
        return [_interaction_from_row(row) for row in rows]

    def list_recent(self, *, limit: int = 100) -> list[InteractionEvent]:
        rows = self._fetchall(
            """
            SELECT * FROM interaction_events
            ORDER BY timestamp DESC, created_at DESC
            LIMIT ?
            """,
            (int(limit),),
        )
        return [_interaction_from_row(row) for row in rows]


class ToolEventRepository(BaseRepository):
    def add(self, event: ToolEvent) -> str:
        self._write(
            """
            INSERT INTO tool_events (
                event_id, interaction_id, sequence_index, tool_name, tool_action,
                arguments_summary, result_summary, started_at, finished_at,
                success, error_type, metadata_json, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                event.event_id,
                event.interaction_id,
                int(event.sequence_index),
                event.tool_name,
                event.tool_action,
                event.arguments_summary,
                event.result_summary,
                event.started_at,
                event.finished_at,
                bool_to_int(event.success),
                event.error_type,
                dumps_json(event.metadata),
                event.created_at,
            ),
        )
        return event.event_id

    def get(self, event_id: str) -> ToolEvent | None:
        row = self._fetchone("SELECT * FROM tool_events WHERE event_id = ?", (event_id,))
        return _tool_from_row(row) if row else None

    def list_for_interaction(self, interaction_id: str) -> list[ToolEvent]:
        rows = self._fetchall(
            """
            SELECT * FROM tool_events
            WHERE interaction_id = ?
            ORDER BY sequence_index ASC, started_at ASC, created_at ASC
            """,
            (interaction_id,),
        )
        return [_tool_from_row(row) for row in rows]


class ProjectContextRepository(BaseRepository):
    def upsert(self, context: ProjectContext) -> str:
        self._write(
            """
            INSERT INTO project_contexts (
                project_id, project_name, description, keywords_json, status,
                current_stage, first_seen_at, last_active_at, confidence,
                evidence_ids_json, metadata_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(project_id) DO UPDATE SET
                project_name = excluded.project_name,
                description = excluded.description,
                keywords_json = excluded.keywords_json,
                status = excluded.status,
                current_stage = excluded.current_stage,
                last_active_at = excluded.last_active_at,
                confidence = excluded.confidence,
                evidence_ids_json = excluded.evidence_ids_json,
                metadata_json = excluded.metadata_json
            """,
            (
                context.project_id,
                context.project_name,
                context.description,
                dumps_json(context.keywords),
                context.status,
                context.current_stage,
                context.first_seen_at,
                context.last_active_at,
                float(context.confidence),
                dumps_json(context.evidence_ids),
                dumps_json(context.metadata),
            ),
        )
        return context.project_id

    def get(self, project_id: str) -> ProjectContext | None:
        row = self._fetchone(
            "SELECT * FROM project_contexts WHERE project_id = ?",
            (project_id,),
        )
        return _project_from_row(row) if row else None

    def list_recent(self, *, limit: int = 100) -> list[ProjectContext]:
        rows = self._fetchall(
            """
            SELECT * FROM project_contexts
            ORDER BY last_active_at DESC
            LIMIT ?
            """,
            (int(limit),),
        )
        return [_project_from_row(row) for row in rows]


class PreferenceFactRepository(BaseRepository):
    def add(self, fact: PreferenceFact) -> str:
        self._write(
            """
            INSERT INTO preference_facts (
                fact_id, category, fact, confidence, frequency, first_seen_at,
                last_seen_at, evidence_ids_json, source, confirmed_by_user,
                status, metadata_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                fact.fact_id,
                fact.category,
                fact.fact,
                float(fact.confidence),
                int(fact.frequency),
                fact.first_seen_at,
                fact.last_seen_at,
                dumps_json(fact.evidence_ids),
                fact.source,
                bool_to_int(fact.confirmed_by_user),
                fact.status,
                dumps_json(fact.metadata),
            ),
        )
        return fact.fact_id

    def get(self, fact_id: str) -> PreferenceFact | None:
        row = self._fetchone("SELECT * FROM preference_facts WHERE fact_id = ?", (fact_id,))
        return _preference_from_row(row) if row else None

    def list_by_category(self, category: str, *, limit: int = 100) -> list[PreferenceFact]:
        rows = self._fetchall(
            """
            SELECT * FROM preference_facts
            WHERE category = ?
            ORDER BY last_seen_at DESC
            LIMIT ?
            """,
            (category, int(limit)),
        )
        return [_preference_from_row(row) for row in rows]


class WorkflowPatternRepository(BaseRepository):
    def upsert(self, pattern: WorkflowPattern) -> str:
        self._write(
            """
            INSERT INTO workflow_patterns (
                pattern_id, name, trigger_intents_json, tool_sequence_json,
                input_pattern_json, output_pattern_json, frequency,
                success_rate, last_seen_at, confidence, covered_by_skill,
                metadata_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(pattern_id) DO UPDATE SET
                name = excluded.name,
                trigger_intents_json = excluded.trigger_intents_json,
                tool_sequence_json = excluded.tool_sequence_json,
                input_pattern_json = excluded.input_pattern_json,
                output_pattern_json = excluded.output_pattern_json,
                frequency = excluded.frequency,
                success_rate = excluded.success_rate,
                last_seen_at = excluded.last_seen_at,
                confidence = excluded.confidence,
                covered_by_skill = excluded.covered_by_skill,
                metadata_json = excluded.metadata_json
            """,
            (
                pattern.pattern_id,
                pattern.name,
                dumps_json(pattern.trigger_intents),
                dumps_json(pattern.tool_sequence),
                dumps_json(pattern.input_pattern),
                dumps_json(pattern.output_pattern),
                int(pattern.frequency),
                float(pattern.success_rate),
                pattern.last_seen_at,
                float(pattern.confidence),
                bool_to_int(pattern.covered_by_skill),
                dumps_json(pattern.metadata),
            ),
        )
        return pattern.pattern_id

    def get(self, pattern_id: str) -> WorkflowPattern | None:
        row = self._fetchone(
            "SELECT * FROM workflow_patterns WHERE pattern_id = ?",
            (pattern_id,),
        )
        return _workflow_from_row(row) if row else None

    def list_recent(self, *, limit: int = 100) -> list[WorkflowPattern]:
        rows = self._fetchall(
            """
            SELECT * FROM workflow_patterns
            ORDER BY last_seen_at DESC
            LIMIT ?
            """,
            (int(limit),),
        )
        return [_workflow_from_row(row) for row in rows]


class SkillCandidateRepository(BaseRepository):
    def add(self, candidate: SkillCandidate) -> str:
        self._write(
            """
            INSERT INTO skill_candidates (
                candidate_id, name, problem, evidence_ids_json, frequency,
                estimated_value, existing_skill_match, score, status,
                created_at, updated_at, metadata_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                candidate.candidate_id,
                candidate.name,
                candidate.problem,
                dumps_json(candidate.evidence_ids),
                int(candidate.frequency),
                float(candidate.estimated_value),
                candidate.existing_skill_match,
                float(candidate.score),
                candidate.status,
                candidate.created_at,
                candidate.updated_at,
                dumps_json(candidate.metadata),
            ),
        )
        return candidate.candidate_id

    def get(self, candidate_id: str) -> SkillCandidate | None:
        row = self._fetchone(
            "SELECT * FROM skill_candidates WHERE candidate_id = ?",
            (candidate_id,),
        )
        return _candidate_from_row(row) if row else None

    def list_by_status(self, status: str, *, limit: int = 100) -> list[SkillCandidate]:
        rows = self._fetchall(
            """
            SELECT * FROM skill_candidates
            WHERE status = ?
            ORDER BY score DESC, updated_at DESC
            LIMIT ?
            """,
            (status, int(limit)),
        )
        return [_candidate_from_row(row) for row in rows]

    def update_status(
        self,
        candidate_id: str,
        status: str,
        *,
        score: float | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> bool:
        existing = self.get(candidate_id)
        if existing is None:
            return False
        self._write(
            """
            UPDATE skill_candidates
            SET status = ?,
                score = COALESCE(?, score),
                metadata_json = COALESCE(?, metadata_json),
                updated_at = ?
            WHERE candidate_id = ?
            """,
            (
                status,
                score,
                dumps_json(metadata) if metadata is not None else None,
                utc_now_iso(),
                candidate_id,
            ),
        )
        return True


class SkillUsageEventRepository(BaseRepository):
    def add(self, event: SkillUsageEvent) -> str:
        self._write(
            """
            INSERT INTO skill_usage_events (
                usage_id, skill_name, skill_version, trigger_reason, task_id,
                success, user_modified_result, user_retried, fallback_used,
                error_type, duration, timestamp, metadata_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                event.usage_id,
                event.skill_name,
                event.skill_version,
                event.trigger_reason,
                event.task_id,
                bool_to_int(event.success),
                bool_to_int(event.user_modified_result),
                bool_to_int(event.user_retried),
                bool_to_int(event.fallback_used),
                event.error_type,
                float(event.duration),
                event.timestamp,
                dumps_json(event.metadata),
            ),
        )
        return event.usage_id

    def get(self, usage_id: str) -> SkillUsageEvent | None:
        row = self._fetchone(
            "SELECT * FROM skill_usage_events WHERE usage_id = ?",
            (usage_id,),
        )
        return _usage_from_row(row) if row else None

    def list_by_skill(self, skill_name: str, *, limit: int = 100) -> list[SkillUsageEvent]:
        rows = self._fetchall(
            """
            SELECT * FROM skill_usage_events
            WHERE skill_name = ?
            ORDER BY timestamp DESC
            LIMIT ?
            """,
            (skill_name, int(limit)),
        )
        return [_usage_from_row(row) for row in rows]


class SkillEvalRunRepository(BaseRepository):
    def add(self, run: SkillEvalRun) -> str:
        self._write(
            """
            INSERT INTO skill_eval_runs (
                eval_id, skill_name, skill_version, test_case_id,
                expected_result, actual_result, score, failure_reason,
                timestamp, metadata_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                run.eval_id,
                run.skill_name,
                run.skill_version,
                run.test_case_id,
                run.expected_result,
                run.actual_result,
                float(run.score),
                run.failure_reason,
                run.timestamp,
                dumps_json(run.metadata),
            ),
        )
        return run.eval_id

    def get(self, eval_id: str) -> SkillEvalRun | None:
        row = self._fetchone("SELECT * FROM skill_eval_runs WHERE eval_id = ?", (eval_id,))
        return _eval_from_row(row) if row else None

    def list_by_skill(self, skill_name: str, *, limit: int = 100) -> list[SkillEvalRun]:
        rows = self._fetchall(
            """
            SELECT * FROM skill_eval_runs
            WHERE skill_name = ?
            ORDER BY timestamp DESC
            LIMIT ?
            """,
            (skill_name, int(limit)),
        )
        return [_eval_from_row(row) for row in rows]


class RepositoryBundle:
    """Convenience holder for all repositories sharing one connection."""

    def __init__(self, conn: sqlite3.Connection) -> None:
        self.interactions = InteractionEventRepository(conn)
        self.tool_events = ToolEventRepository(conn)
        self.projects = ProjectContextRepository(conn)
        self.preference_facts = PreferenceFactRepository(conn)
        self.workflow_patterns = WorkflowPatternRepository(conn)
        self.skill_candidates = SkillCandidateRepository(conn)
        self.skill_usage_events = SkillUsageEventRepository(conn)
        self.skill_eval_runs = SkillEvalRunRepository(conn)


def _interaction_from_row(row: sqlite3.Row) -> InteractionEvent:
    return InteractionEvent(
        event_id=row["event_id"],
        session_id=row["session_id"],
        timestamp=row["timestamp"],
        user_intent=row["user_intent"],
        task_type=row["task_type"],
        project_id=row["project_id"],
        input_summary=row["input_summary"],
        output_summary=row["output_summary"],
        result_status=row["result_status"],
        source=row["source"],
        privacy_level=row["privacy_level"],
        metadata=loads_json_dict(row["metadata_json"]),
        created_at=row["created_at"],
    )


def _tool_from_row(row: sqlite3.Row) -> ToolEvent:
    return ToolEvent(
        event_id=row["event_id"],
        interaction_id=row["interaction_id"],
        sequence_index=int(row["sequence_index"]),
        tool_name=row["tool_name"],
        tool_action=row["tool_action"],
        arguments_summary=row["arguments_summary"],
        result_summary=row["result_summary"],
        started_at=row["started_at"],
        finished_at=row["finished_at"],
        success=int_to_bool(row["success"]),
        error_type=row["error_type"],
        metadata=loads_json_dict(row["metadata_json"]),
        created_at=row["created_at"],
    )


def _project_from_row(row: sqlite3.Row) -> ProjectContext:
    return ProjectContext(
        project_id=row["project_id"],
        project_name=row["project_name"],
        description=row["description"],
        keywords=[str(item) for item in loads_json_list(row["keywords_json"])],
        status=row["status"],
        current_stage=row["current_stage"],
        first_seen_at=row["first_seen_at"],
        last_active_at=row["last_active_at"],
        confidence=float(row["confidence"]),
        evidence_ids=[str(item) for item in loads_json_list(row["evidence_ids_json"])],
        metadata=loads_json_dict(row["metadata_json"]),
    )


def _preference_from_row(row: sqlite3.Row) -> PreferenceFact:
    return PreferenceFact(
        fact_id=row["fact_id"],
        category=row["category"],
        fact=row["fact"],
        confidence=float(row["confidence"]),
        frequency=int(row["frequency"]),
        first_seen_at=row["first_seen_at"],
        last_seen_at=row["last_seen_at"],
        evidence_ids=[str(item) for item in loads_json_list(row["evidence_ids_json"])],
        source=row["source"],
        confirmed_by_user=int_to_bool(row["confirmed_by_user"]),
        status=row["status"],
        metadata=loads_json_dict(row["metadata_json"]),
    )


def _workflow_from_row(row: sqlite3.Row) -> WorkflowPattern:
    return WorkflowPattern(
        pattern_id=row["pattern_id"],
        name=row["name"],
        trigger_intents=[str(item) for item in loads_json_list(row["trigger_intents_json"])],
        tool_sequence=[
            item for item in loads_json_list(row["tool_sequence_json"])
            if isinstance(item, dict)
        ],
        input_pattern=loads_json_dict(row["input_pattern_json"]),
        output_pattern=loads_json_dict(row["output_pattern_json"]),
        frequency=int(row["frequency"]),
        success_rate=float(row["success_rate"]),
        last_seen_at=row["last_seen_at"],
        confidence=float(row["confidence"]),
        covered_by_skill=int_to_bool(row["covered_by_skill"]),
        metadata=loads_json_dict(row["metadata_json"]),
    )


def _candidate_from_row(row: sqlite3.Row) -> SkillCandidate:
    return SkillCandidate(
        candidate_id=row["candidate_id"],
        name=row["name"],
        problem=row["problem"],
        evidence_ids=[str(item) for item in loads_json_list(row["evidence_ids_json"])],
        frequency=int(row["frequency"]),
        estimated_value=float(row["estimated_value"]),
        existing_skill_match=row["existing_skill_match"],
        score=float(row["score"]),
        status=row["status"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        metadata=loads_json_dict(row["metadata_json"]),
    )


def _usage_from_row(row: sqlite3.Row) -> SkillUsageEvent:
    return SkillUsageEvent(
        usage_id=row["usage_id"],
        skill_name=row["skill_name"],
        skill_version=row["skill_version"],
        trigger_reason=row["trigger_reason"],
        task_id=row["task_id"],
        success=int_to_bool(row["success"]),
        user_modified_result=int_to_bool(row["user_modified_result"]),
        user_retried=int_to_bool(row["user_retried"]),
        fallback_used=int_to_bool(row["fallback_used"]),
        error_type=row["error_type"],
        duration=float(row["duration"]),
        timestamp=row["timestamp"],
        metadata=loads_json_dict(row["metadata_json"]),
    )


def _eval_from_row(row: sqlite3.Row) -> SkillEvalRun:
    return SkillEvalRun(
        eval_id=row["eval_id"],
        skill_name=row["skill_name"],
        skill_version=row["skill_version"],
        test_case_id=row["test_case_id"],
        expected_result=row["expected_result"],
        actual_result=row["actual_result"],
        score=float(row["score"]),
        failure_reason=row["failure_reason"],
        timestamp=row["timestamp"],
        metadata=loads_json_dict(row["metadata_json"]),
    )
