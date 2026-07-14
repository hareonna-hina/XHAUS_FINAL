"""
context engine 测试: 当前状态、项目、兴趣、偏好、习惯与安全降级.

    python3 -B test/test_context_engine.py
"""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

import logging
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from context import ConfidenceDecayConfig, build_context_snapshot
from context.project_tracker import canonical_project_name
from memory import EventStore
from telemetry import record_task

logger = logging.getLogger("test_context_engine")


def _db(tmp: str) -> Path:
    return Path(tmp) / "memory" / "satellite_memory.db"


def _iso(days_ago: int = 0) -> str:
    return (
        datetime.now(timezone.utc)
        - timedelta(days=days_ago)
    ).replace(microsecond=0).isoformat()


def _record_satellite_sequence(db_path: Path) -> None:
    hints = ["Satellite", "Satellite Skill", "用户感知 Satellite"]
    intents = [
        "项目: Satellite 建立 SQLite 行为数据库和 Repository",
        "项目: Satellite Skill 将历史导入升级为 telemetry 行为事件采集器",
        "项目: 用户感知 Satellite 建立 Context Engine 当前状态感知",
    ]
    for idx, (hint, intent) in enumerate(zip(hints, intents)):
        record_task(
            session_id="satellite-session",
            user_intent=intent,
            task_type="architecture",
            input_summary=intent,
            output_summary="完成实现并通过测试",
            result_status="success",
            source="test",
            project_hint=hint,
            timestamp=_iso(2 - idx),
            tool_calls=[
                {"name": "search", "success": True},
                {"name": "read_file", "success": True},
                {"name": "edit_file", "success": True},
                {"name": "run_test", "success": True},
            ],
            db_path=db_path,
        )


def _record_preference_sequence(db_path: Path) -> None:
    record_task(
        session_id="pref-session",
        user_intent="以后请给我逐文件修改清单，输出简短一点",
        result_status="success",
        timestamp=_iso(3),
        db_path=db_path,
    )
    record_task(
        session_id="pref-session",
        user_intent="请继续给可复制给 Codex 的 prompt 和逐文件修改清单",
        result_status="success",
        timestamp=_iso(1),
        db_path=db_path,
    )
    record_task(
        session_id="pref-session",
        user_intent="不要用表格总结偏好",
        result_status="success",
        timestamp=_iso(0),
        db_path=db_path,
    )


def test_current_task_detection() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_satellite_sequence(db_path)
        snapshot = build_context_snapshot(
            db_path=db_path,
            current_request="继续执行 Satellite 阶段4 Context Engine",
        )
        focus = snapshot.current_focus
        assert focus.current_goal == "继续执行 Satellite 阶段4 Context Engine"
        assert focus.active_project == "Satellite"
        assert focus.current_stage == "context"
        assert focus.evidence_ids
        assert focus.confidence > 0.5


def test_active_project_recognition() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_satellite_sequence(db_path)
        snapshot = build_context_snapshot(db_path=db_path)
        assert snapshot.active_projects
        assert snapshot.active_projects[0].project_name == "Satellite"
        assert snapshot.active_projects[0].status == "active"
        assert snapshot.active_projects[0].confidence >= 0.6


def test_similar_project_merge() -> None:
    assert canonical_project_name("Satellite") == "Satellite"
    assert canonical_project_name("Satellite Skill") == "Satellite"
    assert canonical_project_name("Satellite meta_skill") == "Satellite"
    assert canonical_project_name("用户感知 Satellite") == "Satellite"

    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_satellite_sequence(db_path)
        snapshot = build_context_snapshot(db_path=db_path)
        satellite_projects = [
            project for project in snapshot.active_projects
            if project.project_name == "Satellite"
        ]
        assert len(satellite_projects) == 1
        assert len(satellite_projects[0].evidence_ids) == 3


def test_one_off_topic_not_stable_interest() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_satellite_sequence(db_path)
        record_task(
            session_id="one-off",
            user_intent="帮我看一个 Godot 仿真 shader 问题",
            result_status="success",
            timestamp=_iso(0),
            project_hint="Godot",
            db_path=db_path,
        )
        snapshot = build_context_snapshot(db_path=db_path)
        stable_names = {interest.name for interest in snapshot.stable_interests}
        low_names = {item.label for item in snapshot.low_confidence_inferences}
        assert "Satellite meta-skill system" in stable_names
        assert "Godot simulation" not in stable_names
        assert "Godot simulation" in low_names


def test_repeated_behavior_forms_usage_habit() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_satellite_sequence(db_path)
        snapshot = build_context_snapshot(db_path=db_path)
        habits = [habit.habit for habit in snapshot.usage_habits]
        assert "search -> read_file -> edit_file -> run_test" in habits
        habit = next(
            item for item in snapshot.usage_habits
            if item.habit == "search -> read_file -> edit_file -> run_test"
        )
        assert habit.frequency == 3
        assert habit.confidence >= 0.6


def test_explicit_preference_rejection() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_preference_sequence(db_path)
        snapshot = build_context_snapshot(db_path=db_path)
        rejected = [
            habit for habit in snapshot.usage_habits
            if habit.habit == "prefers tables"
        ]
        assert rejected
        assert rejected[0].status == "rejected"
        assert rejected[0].confidence == 1.0


def test_time_decay_marks_declining() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        for days in (130, 125, 120):
            record_task(
                session_id="old-video",
                user_intent="研究 Deepfake 视频取证 论文",
                result_status="success",
                project_hint="Video Forensics",
                timestamp=_iso(days),
                tool_calls=[{"name": "search", "success": True}],
                db_path=db_path,
            )
        snapshot = build_context_snapshot(db_path=db_path)
        low = [
            item for item in snapshot.low_confidence_inferences
            if item.label == "Video forensics"
        ]
        assert low
        assert "status=declining" in low[0].reason


def test_context_snapshot_relevance_filter() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_satellite_sequence(db_path)
        for idx in range(3):
            record_task(
                session_id="video",
                user_intent="Deepfake 视频取证 数据集分析",
                result_status="success",
                project_hint="Video Forensics",
                timestamp=_iso(idx),
                db_path=db_path,
            )
        snapshot = build_context_snapshot(
            db_path=db_path,
            current_request="继续 Satellite context 阶段",
            max_items=3,
        )
        project_names = [project.project_name for project in snapshot.active_projects]
        interest_names = [interest.name for interest in snapshot.stable_interests]
        assert "Satellite" in project_names
        assert "Video Forensics" not in project_names
        assert "Satellite meta-skill system" in interest_names


def test_low_confidence_annotation() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        record_task(
            session_id="low",
            user_intent="OpenClaw 随口提一下",
            result_status="success",
            timestamp=_iso(0),
            db_path=db_path,
        )
        snapshot = build_context_snapshot(db_path=db_path)
        assert snapshot.low_confidence_inferences
        assert any(item.label == "OpenClaw" for item in snapshot.low_confidence_inferences)


def test_database_failure_safe_degrade() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        bad_path = Path(tmp) / "not-a-db"
        bad_path.mkdir()
        snapshot = build_context_snapshot(db_path=bad_path)
        assert snapshot.degraded is True
        assert snapshot.current_focus.current_goal == ""
        assert snapshot.active_projects == []


def test_preference_facts_persist_when_enabled() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_preference_sequence(db_path)
        snapshot = build_context_snapshot(db_path=db_path, persist_derived=True)
        facts = EventStore(db_path).list_preference_facts("code_delivery")
        assert snapshot.usage_habits
        assert any(fact.fact == "prefers file-by-file change lists" for fact in facts)


def main() -> int:
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
    checks = [
        ("current task detection", test_current_task_detection),
        ("active project recognition", test_active_project_recognition),
        ("similar project merge", test_similar_project_merge),
        ("one-off topic not stable", test_one_off_topic_not_stable_interest),
        ("repeated behavior habit", test_repeated_behavior_forms_usage_habit),
        ("explicit preference rejection", test_explicit_preference_rejection),
        ("time decay", test_time_decay_marks_declining),
        ("snapshot relevance filter", test_context_snapshot_relevance_filter),
        ("low confidence annotation", test_low_confidence_annotation),
        ("database failure safe degrade", test_database_failure_safe_degrade),
        ("preference facts persist", test_preference_facts_persist_when_enabled),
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
