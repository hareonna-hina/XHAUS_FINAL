"""Production Telemetry ingestion tests."""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

import sqlite3
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from memory import RepositoryBundle, open_database
from telemetry import ingest_telemetry


def _events(db_path: Path):
    with open_database(db_path) as conn:
        repos = RepositoryBundle(conn)
        return repos.interactions.list_recent(limit=100)


def test_markdown_ingestion_is_idempotent() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        memory = root / "memory"
        memory.mkdir()
        today = datetime.now(timezone.utc).date().isoformat()
        (memory / f"{today}.md").write_text(
            "# Daily memory\n\n## Analyze project\nUse the `search` tool and produce a plan.\n",
            encoding="utf-8",
        )
        db_path = root / "events.db"

        first = ingest_telemetry(
            hours=48,
            source="markdown",
            memory_dir=memory,
            db_path=db_path,
            table="interaction_logs",
        )
        second = ingest_telemetry(
            hours=48,
            source="markdown",
            memory_dir=memory,
            db_path=db_path,
            table="interaction_logs",
        )

        events = _events(db_path)
        assert first.fetched == first.recorded == 1
        assert second.fetched == 1 and second.recorded == 0 and second.duplicates == 1
        assert len(events) == 1
        assert events[0].event_id.startswith("interaction_ingested_")
        assert events[0].source == "telemetry_ingestion:markdown"
        assert "replay_input" not in events[0].metadata
        assert events[0].metadata["historical_example"]["user_intent"] == "Analyze project"
        assert events[0].metadata["replay_input_source"] == "summary_only_not_replayable"


def test_legacy_sqlite_ingestion_uses_structured_event_store() -> None:
    with tempfile.TemporaryDirectory() as raw:
        db_path = Path(raw) / "legacy.db"
        with sqlite3.connect(db_path) as conn:
            conn.execute(
                "CREATE TABLE interaction_logs (timestamp TEXT, user_input TEXT, "
                "assistant_response TEXT, tool_calls TEXT)"
            )
            conn.execute(
                "INSERT INTO interaction_logs VALUES (?, ?, ?, ?)",
                (
                    datetime.now(timezone.utc).isoformat(),
                    "Summarize this paper",
                    "Summary complete",
                    '[{"name":"read_document","success":true}]',
                ),
            )

        result = ingest_telemetry(
            hours=24,
            source="sqlite",
            memory_dir=Path(raw) / "unused",
            db_path=db_path,
            table="interaction_logs",
        )

        events = _events(db_path)
        assert result.recorded == 1
        assert len(events) == 1
        assert events[0].user_intent == "Summarize this paper"


def main() -> int:
    tests = [
        test_markdown_ingestion_is_idempotent,
        test_legacy_sqlite_ingestion_uses_structured_event_store,
    ]
    for test in tests:
        test()
        print(f"[PASS] {test.__name__}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
