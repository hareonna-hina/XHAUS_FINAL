"""
memory store 测试: SQLite 初始化、迁移、Repository 和安全降级.

    python3 -B test/test_memory_store.py
"""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

import logging
import os
import tempfile
from pathlib import Path

from memory import (
    EventStore,
    InteractionEvent,
    PreferenceFact,
    ProjectContext,
    RepositoryBundle,
    SkillCandidate,
    SkillEvalRun,
    SkillUsageEvent,
    ToolEvent,
    WorkflowPattern,
    initialize_database,
    open_database,
    resolve_db_path,
    transaction,
)
from memory.db import DatabaseOperationError, ENV_DB_PATH
from memory.migrations import get_schema_version

logger = logging.getLogger("test_memory_store")


def _db(tmp: str, name: str = "satellite_memory.db") -> Path:
    return Path(tmp) / "nested" / name


def test_first_initialize() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        resolved = initialize_database(db_path)
        assert resolved.exists()
        with open_database(db_path) as conn:
            assert get_schema_version(conn) == 1
            tables = {
                row["name"]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                ).fetchall()
            }
        expected = {
            "schema_version",
            "interaction_events",
            "tool_events",
            "project_contexts",
            "preference_facts",
            "workflow_patterns",
            "skill_candidates",
            "skill_usage_events",
            "skill_eval_runs",
        }
        assert expected <= tables


def test_repeated_initialize() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        initialize_database(db_path)
        initialize_database(db_path)
        with open_database(db_path) as conn:
            rows = conn.execute("SELECT version FROM schema_version").fetchall()
            assert [row["version"] for row in rows] == [1]


def test_repositories_insert_and_read_all_tables() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        with open_database(db_path) as conn:
            repos = RepositoryBundle(conn)

            project = ProjectContext(
                project_name="Satellite",
                keywords=["meta_skill", "memory"],
                confidence=0.7,
                evidence_ids=["seed"],
            )
            assert repos.projects.upsert(project) == project.project_id

            interaction = InteractionEvent(
                session_id="session-1",
                user_intent="记录一次结构化事件",
                task_type="architecture",
                project_id=project.project_id,
                input_summary="input",
                output_summary="output",
                result_status="success",
                source="test",
                metadata={"nested": {"ok": True}},
            )
            assert repos.interactions.add(interaction) == interaction.event_id

            tool = ToolEvent(
                interaction_id=interaction.event_id,
                sequence_index=0,
                tool_name="exec_command",
                tool_action="run",
                arguments_summary="python test",
                result_summary="pass",
                success=True,
                metadata={"exit_code": 0},
            )
            assert repos.tool_events.add(tool) == tool.event_id

            fact = PreferenceFact(
                category="response_style",
                fact="prefers concise status reports",
                confidence=0.8,
                evidence_ids=[interaction.event_id],
                source="test",
                confirmed_by_user=True,
            )
            assert repos.preference_facts.add(fact) == fact.fact_id

            workflow = WorkflowPattern(
                name="run tests after docs",
                trigger_intents=["finish stage"],
                tool_sequence=[{"tool": "exec_command"}, {"tool": "rg"}],
                input_pattern={"kind": "phase"},
                output_pattern={"kind": "report"},
                frequency=2,
                success_rate=1.0,
                confidence=0.6,
                metadata={"derived": True},
            )
            assert repos.workflow_patterns.upsert(workflow) == workflow.pattern_id

            candidate = SkillCandidate(
                name="test-runner",
                problem="Repeated test execution",
                evidence_ids=[interaction.event_id],
                frequency=2,
                estimated_value=0.5,
                score=0.4,
                status="candidate",
            )
            assert repos.skill_candidates.add(candidate) == candidate.candidate_id

            usage = SkillUsageEvent(
                skill_name="demo-skill",
                skill_version="0.1.0",
                trigger_reason="test",
                task_id=interaction.event_id,
                success=True,
                duration=0.12,
            )
            assert repos.skill_usage_events.add(usage) == usage.usage_id

            eval_run = SkillEvalRun(
                skill_name="demo-skill",
                skill_version="0.1.0",
                test_case_id="case-1",
                expected_result="ok",
                actual_result="ok",
                score=1.0,
            )
            assert repos.skill_eval_runs.add(eval_run) == eval_run.eval_id

            assert repos.projects.get(project.project_id).keywords == ["meta_skill", "memory"]
            assert repos.interactions.get(interaction.event_id).metadata["nested"]["ok"] is True
            assert repos.tool_events.get(tool.event_id).success is True
            assert repos.preference_facts.list_by_category("response_style")[0].confirmed_by_user is True
            assert repos.workflow_patterns.get(workflow.pattern_id).tool_sequence[0]["tool"] == "exec_command"
            assert repos.skill_candidates.list_by_status("candidate")[0].name == "test-runner"
            assert repos.skill_usage_events.list_by_skill("demo-skill")[0].success is True
            assert repos.skill_eval_runs.list_by_skill("demo-skill")[0].score == 1.0


def test_json_fields_safe_round_trip_and_corruption() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        with open_database(db_path) as conn:
            repos = RepositoryBundle(conn)
            event = InteractionEvent(
                session_id="json",
                user_intent="json roundtrip",
                metadata={"items": [1, 2, {"x": "y"}]},
            )
            repos.interactions.add(event)
            assert repos.interactions.get(event.event_id).metadata["items"][2]["x"] == "y"

            conn.execute(
                "UPDATE interaction_events SET metadata_json = ? WHERE event_id = ?",
                ("{broken", event.event_id),
            )
            assert repos.interactions.get(event.event_id).metadata == {}


def test_transaction_rollback() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        with open_database(db_path) as conn:
            repos = RepositoryBundle(conn)
            try:
                with transaction(conn):
                    repos.interactions.add(
                        InteractionEvent(event_id="rollback-me", session_id="tx")
                    )
                    raise RuntimeError("force rollback")
            except RuntimeError:
                pass
            assert repos.interactions.get("rollback-me") is None


def test_foreign_key_behavior() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        with open_database(db_path) as conn:
            repos = RepositoryBundle(conn)
            raised = False
            try:
                repos.tool_events.add(
                    ToolEvent(
                        interaction_id="missing-interaction",
                        sequence_index=0,
                        tool_name="exec_command",
                    )
                )
            except DatabaseOperationError:
                raised = True
            assert raised, "tool_events.interaction_id must enforce foreign key"


def test_database_path_configuration() -> None:
    old_value = os.environ.get(ENV_DB_PATH)
    with tempfile.TemporaryDirectory() as tmp:
        env_path = Path(tmp) / "configured" / "satellite_memory.db"
        os.environ[ENV_DB_PATH] = str(env_path)
        try:
            assert resolve_db_path() == env_path
            assert initialize_database() == env_path
            assert env_path.exists()
        finally:
            if old_value is None:
                os.environ.pop(ENV_DB_PATH, None)
            else:
                os.environ[ENV_DB_PATH] = old_value


def test_multiple_tool_call_order() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        with open_database(db_path) as conn:
            repos = RepositoryBundle(conn)
            event = InteractionEvent(session_id="tools", user_intent="ordered tools")
            repos.interactions.add(event)
            repos.tool_events.add(
                ToolEvent(
                    interaction_id=event.event_id,
                    sequence_index=2,
                    tool_name="second",
                )
            )
            repos.tool_events.add(
                ToolEvent(
                    interaction_id=event.event_id,
                    sequence_index=1,
                    tool_name="first",
                )
            )
            ordered = repos.tool_events.list_for_interaction(event.event_id)
            assert [tool.tool_name for tool in ordered] == ["first", "second"]


def test_missing_record_returns_none() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        with open_database(db_path) as conn:
            repos = RepositoryBundle(conn)
            assert repos.interactions.get("missing") is None
            assert repos.projects.get("missing") is None
            assert repos.workflow_patterns.get("missing") is None


def test_event_store_safe_degrade_on_database_error() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        bad_path = Path(tmp) / "not-a-database"
        bad_path.mkdir()
        store = EventStore(bad_path)
        assert store.initialize() is False
        assert store.add_interaction(InteractionEvent(session_id="safe")) is None
        assert store.get_interaction("anything") is None
        assert store.list_recent_interactions() == []


def main() -> int:
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
    checks = [
        ("first initialize", test_first_initialize),
        ("repeated initialize", test_repeated_initialize),
        ("repositories insert/read all tables", test_repositories_insert_and_read_all_tables),
        ("json fields safe round trip", test_json_fields_safe_round_trip_and_corruption),
        ("transaction rollback", test_transaction_rollback),
        ("foreign key behavior", test_foreign_key_behavior),
        ("database path configuration", test_database_path_configuration),
        ("multiple tool call order", test_multiple_tool_call_order),
        ("missing record returns none", test_missing_record_returns_none),
        ("event store safe degrade", test_event_store_safe_degrade_on_database_error),
    ]
    failures = []
    for name, fn in checks:
        try:
            fn()
            print(f"[PASS] {name}")
        except AssertionError as exc:
            failures.append(f"{name}: {exc}")
            print(f"[FAIL] {name}: {exc}")
        except Exception as exc:  # noqa: BLE001
            failures.append(f"{name}: {type(exc).__name__}: {exc}")
            print(f"[ERR ] {name}: {type(exc).__name__}: {exc}")
    print()
    if failures:
        print(f"{len(failures)} failure(s)")
        return 1
    print("All checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
