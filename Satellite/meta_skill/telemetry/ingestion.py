"""Production ingestion for legacy Markdown and SQLite interaction history."""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterable

from memory import RepositoryBundle, open_database, transaction

from .event_normalizer import normalize_interaction


MAX_FIELD_CHARS = 800
_DATE_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})")
_CANDIDATE_RE = re.compile(r"^\s*-\s*Candidate:\s*(User|Assistant)\s*:\s*(.*)$")
_TOOL_RE = re.compile(r"(?:use\s+the\s+)?`([A-Za-z][\w\-]{1,40})`\s+tool\b", re.IGNORECASE)
_IDENTIFIER_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


@dataclass(slots=True)
class IngestionResult:
    source: str
    fetched: int = 0
    recorded: int = 0
    duplicates: int = 0
    skipped: int = 0
    recorded_event_ids: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class IngestedInteraction:
    timestamp: str
    user_intent: str
    assistant_response: str
    tool_calls: list[dict[str, Any]] = field(default_factory=list)


def ingest_telemetry(
    *,
    hours: int,
    source: str,
    memory_dir: str | Path,
    db_path: str | Path,
    table: str = "interaction_logs",
) -> IngestionResult:
    """Ingest recent history into the structured Event Store idempotently."""

    if hours <= 0:
        raise ValueError("hours must be positive")
    if source == "markdown":
        interactions = read_markdown_history(memory_dir, hours=hours)
    elif source == "sqlite":
        interactions = read_legacy_sqlite_history(db_path, table=table, hours=hours)
    else:
        raise ValueError(f"Unsupported telemetry source: {source}")

    result = IngestionResult(source=source, fetched=len(interactions))
    with open_database(db_path) as conn:
        repos = RepositoryBundle(conn)
        for index, item in enumerate(interactions):
            event_id = stable_ingested_event_id(source, item)
            if repos.interactions.get(event_id) is not None:
                result.duplicates += 1
                continue
            try:
                normalized = normalize_interaction(
                    session_id=f"telemetry-ingestion-{source}",
                    user_intent=item.user_intent,
                    input_summary=item.user_intent,
                    output_summary=item.assistant_response,
                    tool_calls=item.tool_calls,
                    result_status="success" if item.assistant_response else "unknown",
                    source=f"telemetry_ingestion:{source}",
                    timestamp=item.timestamp,
                    metadata={"ingested_index": index, "stable_event_id": event_id},
                )
                normalized.interaction.metadata.update(
                    {
                        "replay_case_id": f"ingested_{index + 1}",
                        "historical_example": {
                            "user_intent": normalized.interaction.user_intent,
                            "input_summary": normalized.interaction.input_summary,
                            "output_summary": normalized.interaction.output_summary,
                        },
                        "replay_input_source": "summary_only_not_replayable",
                        "replay_limitations": [
                            "Historical source did not preserve the original structured inputs."
                        ],
                    }
                )
                normalized.interaction.event_id = event_id
                for tool_index, tool in enumerate(normalized.tools):
                    tool.event.interaction_id = event_id
                    tool.event.event_id = _stable_id(
                        "tool_ingested",
                        event_id,
                        str(tool_index),
                        tool.event.tool_name,
                    )
                with transaction(conn):
                    repos.interactions.add(normalized.interaction)
                    for tool in normalized.tools:
                        repos.tool_events.add(tool.event)
                result.recorded += 1
                result.recorded_event_ids.append(event_id)
            except Exception as exc:  # noqa: BLE001 - one damaged record must not poison the batch.
                result.skipped += 1
                result.errors.append(f"record_{index}:{type(exc).__name__}: {exc}")
    return result


def stable_ingested_event_id(source: str, item: IngestedInteraction) -> str:
    tools = json.dumps(item.tool_calls, ensure_ascii=False, sort_keys=True, default=str)
    return _stable_id(
        "interaction_ingested",
        source,
        item.timestamp,
        item.user_intent,
        item.assistant_response,
        tools,
    )


def read_markdown_history(memory_dir: str | Path, *, hours: int) -> list[IngestedInteraction]:
    root = Path(memory_dir)
    if not root.is_dir():
        return []
    cutoff = datetime.now(timezone.utc) - timedelta(hours=hours)
    paths = sorted(root.glob("*.md"))
    dreaming = root / "dreaming"
    if dreaming.is_dir():
        paths.extend(sorted(dreaming.rglob("*.md")))
    interactions: list[IngestedInteraction] = []
    for path in paths:
        timestamp = _file_timestamp(path)
        if timestamp < cutoff:
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        if "- Candidate:" in text:
            interactions.extend(_parse_candidate_history(text, timestamp.isoformat()))
        else:
            interactions.extend(_parse_notes_history(text, timestamp.isoformat()))
    interactions.sort(key=lambda item: item.timestamp, reverse=True)
    return interactions


def read_legacy_sqlite_history(
    db_path: str | Path,
    *,
    table: str,
    hours: int,
) -> list[IngestedInteraction]:
    if not _IDENTIFIER_RE.fullmatch(table):
        raise ValueError(f"Invalid SQLite table name: {table}")
    source_path = Path(db_path)
    if not source_path.is_file():
        raise FileNotFoundError(f"SQLite telemetry source does not exist: {source_path}")
    cutoff = datetime.now(timezone.utc) - timedelta(hours=hours)
    uri = f"file:{source_path}?mode=ro"
    with sqlite3.connect(uri, uri=True, timeout=5.0) as conn:
        conn.row_factory = sqlite3.Row
        columns = {row[1] for row in conn.execute(f"PRAGMA table_info({table})")}
        required = {"timestamp", "user_input", "assistant_response", "tool_calls"}
        missing = required - columns
        if missing:
            raise ValueError(f"SQLite telemetry table {table} is missing columns: {sorted(missing)}")
        rows = conn.execute(
            f"SELECT timestamp, user_input, assistant_response, tool_calls FROM {table}"
        ).fetchall()
    interactions: list[IngestedInteraction] = []
    for row in rows:
        timestamp = _parse_timestamp(row["timestamp"])
        if timestamp is None or timestamp < cutoff:
            continue
        interactions.append(
            IngestedInteraction(
                timestamp=timestamp.isoformat(),
                user_intent=_truncate(row["user_input"] or ""),
                assistant_response=_truncate(row["assistant_response"] or ""),
                tool_calls=_parse_tool_calls(row["tool_calls"]),
            )
        )
    interactions.sort(key=lambda item: item.timestamp, reverse=True)
    return interactions


def _parse_candidate_history(text: str, timestamp: str) -> list[IngestedInteraction]:
    turns: list[tuple[str, str]] = []
    for line in text.splitlines():
        match = _CANDIDATE_RE.match(line)
        if match:
            turns.append((match.group(1).lower(), match.group(2).strip()))
    out: list[IngestedInteraction] = []
    pending = ""
    for role, content in turns:
        if role == "user":
            if pending:
                out.append(_interaction(timestamp, pending, ""))
            pending = content
        else:
            out.append(_interaction(timestamp, pending, content))
            pending = ""
    if pending:
        out.append(_interaction(timestamp, pending, ""))
    return out


def _parse_notes_history(text: str, timestamp: str) -> list[IngestedInteraction]:
    title = ""
    section: str | None = None
    lines: list[str] = []
    out: list[IngestedInteraction] = []

    def flush() -> None:
        if section is not None:
            out.append(_interaction(timestamp, section, "\n".join(lines).strip()))

    for line in text.splitlines():
        if line.startswith("# ") and not line.startswith("## "):
            title = line[2:].strip()
        elif line.startswith("## "):
            flush()
            section = line[3:].strip()
            lines = []
        else:
            lines.append(line)
    flush()
    if not out and text.strip():
        out.append(_interaction(timestamp, title or "note", text.strip()))
    return out


def _interaction(timestamp: str, user: str, assistant: str) -> IngestedInteraction:
    user_text = _truncate(user)
    assistant_text = _truncate(assistant)
    return IngestedInteraction(
        timestamp=timestamp,
        user_intent=user_text,
        assistant_response=assistant_text,
        tool_calls=[{"name": name} for name in _detect_tools(f"{user_text}\n{assistant_text}")],
    )


def _detect_tools(text: str) -> list[str]:
    seen: list[str] = []
    for match in _TOOL_RE.finditer(text):
        name = match.group(1)
        if name.lower() not in {item.lower() for item in seen}:
            seen.append(name)
    return seen


def _parse_tool_calls(raw: Any) -> list[dict[str, Any]]:
    if raw in (None, ""):
        return []
    parsed = raw
    if isinstance(raw, (str, bytes, bytearray)):
        parsed = json.loads(raw)
    if isinstance(parsed, dict):
        parsed = [parsed]
    if not isinstance(parsed, list):
        raise ValueError("tool_calls must be a JSON array or object")
    return [dict(item) for item in parsed if isinstance(item, dict)]


def _file_timestamp(path: Path) -> datetime:
    match = _DATE_RE.search(path.stem)
    if match:
        try:
            return datetime(int(match[1]), int(match[2]), int(match[3]), tzinfo=timezone.utc)
        except ValueError:
            pass
    return datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc)


def _parse_timestamp(raw: Any) -> datetime | None:
    if isinstance(raw, (int, float)):
        try:
            return datetime.fromtimestamp(float(raw), tz=timezone.utc)
        except (OSError, OverflowError, ValueError):
            return None
    text = str(raw or "").strip()
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _truncate(value: Any) -> str:
    text = str(value or "").strip()
    return text if len(text) <= MAX_FIELD_CHARS else text[: MAX_FIELD_CHARS - 1].rstrip() + "…"


def _stable_id(prefix: str, *parts: str) -> str:
    payload = "\0".join(parts).encode("utf-8")
    return f"{prefix}_{hashlib.sha256(payload).hexdigest()[:24]}"
