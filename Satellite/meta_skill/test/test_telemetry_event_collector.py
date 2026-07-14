"""
telemetry 测试: 结构化 interaction/tool 采集、脱敏和结果分类.

    python3 -B test/test_telemetry_event_collector.py
"""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

import logging
import tempfile
from pathlib import Path

from memory import EventStore
from telemetry import record_task, resolve_project

logger = logging.getLogger("test_telemetry_event_collector")


def _db(tmp: str) -> Path:
    return Path(tmp) / "memory" / "satellite_memory.db"


def test_single_interaction_record() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        result = record_task(
            session_id="s1",
            user_intent="记录一次任务",
            task_type="test",
            output_summary="完成",
            result_status="success",
            source="unit",
            db_path=db_path,
        )
        assert result.persisted
        event = EventStore(db_path).get_interaction(result.interaction_id)
        assert event is not None
        assert event.session_id == "s1"
        assert event.result_status == "success"


def test_multiple_tool_order() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        result = record_task(
            session_id="s-tools",
            user_intent="搜索、读文件、编辑、测试",
            tool_calls=[
                {"name": "search", "success": True},
                {"name": "read_file", "success": True},
                {"name": "edit_file", "success": True},
                {"name": "run_test", "success": True},
            ],
            db_path=db_path,
        )
        tools = EventStore(db_path).list_tool_events(result.interaction_id)
        assert [tool.sequence_index for tool in tools] == [0, 1, 2, 3]
        assert [tool.tool_name for tool in tools] == [
            "search",
            "read_file",
            "edit_file",
            "run_test",
        ]


def test_tool_success_and_failure() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        result = record_task(
            session_id="s-tool-status",
            user_intent="运行两个工具",
            tool_calls=[
                {"name": "first", "success": True, "result": "ok"},
                {
                    "name": "second",
                    "success": False,
                    "error_type": "TimeoutError",
                    "result": "timeout",
                },
            ],
            db_path=db_path,
        )
        tools = EventStore(db_path).list_tool_events(result.interaction_id)
        assert tools[0].success is True
        assert tools[1].success is False
        assert tools[1].error_type == "TimeoutError"


def test_partial_success_classification() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        result = record_task(
            session_id="s-partial",
            user_intent="部分完成",
            tool_calls=[
                {"name": "fetch", "success": True},
                {"name": "parse", "success": False, "error_type": "ParseError"},
            ],
            db_path=_db(tmp),
        )
        assert result.result_status == "partial_success"


def test_fallback_classification() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        result = record_task(
            session_id="s-fallback",
            user_intent="工具失败后回退通用 Agent",
            tool_calls=[{"name": "custom_skill", "success": False}],
            fallback_used=True,
            db_path=_db(tmp),
        )
        assert result.result_status == "fallback"


def test_project_resolution_success() -> None:
    resolution = resolve_project(
        user_intent="项目: Satellite 请整理 telemetry",
    )
    assert resolution.project_id is not None
    assert resolution.project_name == "Satellite"
    assert resolution.confidence >= 0.8
    assert resolution.resolution_method == "explicit_hint"


def test_project_resolution_low_confidence() -> None:
    resolution = resolve_project(user_intent="帮我看看这个")
    assert resolution.project_id is None
    assert resolution.confidence == 0.0
    assert resolution.resolution_method == "unresolved"


def test_secret_redaction() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        result = record_task(
            session_id="s-redact",
            user_intent=(
                "email me at franziska@example.com, phone 555-123-4567, "
                "Authorization: Bearer live-token"
            ),
            output_summary="password=super-secret should be hidden",
            tool_calls=[
                {
                    "name": "http_request",
                    "args": {
                        "api_key": "sk-live-secret",
                        "Authorization": "Bearer live-token",
                        "cookie": "sessionid=abc",
                        "path": "/Users/sorcerer/private/token.txt",
                        "address": "123 Main Street",
                    },
                    "result": "sent to franziska@example.com",
                    "success": True,
                }
            ],
            db_path=db_path,
        )
        store = EventStore(db_path)
        event = store.get_interaction(result.interaction_id)
        tools = store.list_tool_events(result.interaction_id)
        text = " ".join(
            [
                event.user_intent,
                event.output_summary,
                tools[0].arguments_summary,
                tools[0].result_summary,
            ]
        )
        assert "sk-live-secret" not in text
        assert "live-token" not in text
        assert "super-secret" not in text
        assert "franziska@example.com" not in text
        assert "555-123-4567" not in text
        assert "/Users/sorcerer/" not in text
        assert "[REDACTED]" in text
        assert "[EMAIL_REDACTED]" in text
        assert "[PHONE_REDACTED]" in text
        assert "/Users/[USER]/" in text


def test_database_failure_safe_degrade() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        bad_path = Path(tmp) / "not-a-db"
        bad_path.mkdir()
        result = record_task(
            session_id="s-fail",
            user_intent="数据库不可写也不能影响主流程",
            db_path=bad_path,
        )
        assert result.persisted is False
        assert result.interaction_id
        assert result.error


def main() -> int:
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
    checks = [
        ("single interaction record", test_single_interaction_record),
        ("multiple tool order", test_multiple_tool_order),
        ("tool success and failure", test_tool_success_and_failure),
        ("partial success classification", test_partial_success_classification),
        ("fallback classification", test_fallback_classification),
        ("project resolution success", test_project_resolution_success),
        ("project resolution low confidence", test_project_resolution_low_confidence),
        ("secret redaction", test_secret_redaction),
        ("database failure safe degrade", test_database_failure_safe_degrade),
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
