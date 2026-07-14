"""Runnable fixture for recording one structured telemetry task.

Usage:
    python3 -B examples/telemetry_fixture.py /tmp/satellite_memory.db
"""

from __future__ import annotations

import sys
from pathlib import Path

META_SKILL_DIR = Path(__file__).resolve().parents[1]
if str(META_SKILL_DIR) not in sys.path:
    sys.path.insert(0, str(META_SKILL_DIR))

from memory import EventStore
from telemetry import record_task


def main(argv: list[str] | None = None) -> int:
    argv = argv or sys.argv[1:]
    db_path = Path(argv[0]) if argv else None
    result = record_task(
        session_id="fixture-session",
        user_intent="项目: Satellite 请搜索资料、读取文件并更新说明",
        task_type="documentation",
        input_summary="搜索并更新 Satellite 文档",
        output_summary="已完成文档更新并通过测试",
        result_status="success",
        source="fixture",
        project_hint="Satellite",
        tool_calls=[
            {
                "name": "search",
                "tool_action": "query",
                "args": {"q": "Satellite telemetry", "api_key": "sk-live-secret"},
                "result": "found 3 docs",
                "success": True,
            },
            {
                "name": "read_file",
                "tool_action": "read",
                "args": {"path": "/Users/example/private/Satellite/telemetry/ingestion.py"},
                "result": "read 200 lines",
                "success": True,
            },
            {
                "name": "run_test",
                "tool_action": "python3 -B test_telemetry_event_collector.py",
                "args": {},
                "result": "All checks passed",
                "success": True,
            },
        ],
        db_path=db_path,
    )
    if not result.persisted:
        print(f"telemetry write skipped: {result.error}")
        return 1

    store = EventStore(db_path)
    interaction = store.get_interaction(result.interaction_id)
    tools = store.list_tool_events(result.interaction_id)
    print(
        {
            "interaction_id": result.interaction_id,
            "result_status": interaction.result_status if interaction else None,
            "tool_chain": [tool.tool_name for tool in tools],
        }
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
