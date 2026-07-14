"""Normalize tool calls into memory.ToolEvent records."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from memory import ToolEvent, utc_now_iso

from .redaction import redact_mapping, summarize_value
from .result_classifier import normalize_status


@dataclass(slots=True)
class NormalizedToolCall:
    event: ToolEvent
    success_known: bool = False
    raw_status: str = "unknown"
    metadata: dict[str, Any] = field(default_factory=dict)


def normalize_tool_call(
    raw: dict[str, Any],
    *,
    interaction_id: str,
    sequence_index: int,
) -> NormalizedToolCall:
    name = str(
        raw.get("tool_name")
        or raw.get("name")
        or raw.get("function")
        or raw.get("tool")
        or "unknown_tool"
    )
    action = str(raw.get("tool_action") or raw.get("action") or raw.get("method") or "")
    started_at = str(raw.get("started_at") or raw.get("timestamp") or utc_now_iso())
    finished_at = raw.get("finished_at")
    finished_at_text = str(finished_at) if finished_at else None

    args = raw.get("arguments", raw.get("args", raw.get("input", {})))
    result = raw.get("result", raw.get("output", raw.get("response", "")))
    error_type = str(raw.get("error_type") or "")
    if not error_type and raw.get("error"):
        error_type = type(raw.get("error")).__name__

    status = normalize_status(raw.get("status"))
    success_known = False
    success = False
    if "success" in raw and raw.get("success") is not None:
        success_known = True
        success = bool(raw.get("success"))
    elif status == "success":
        success_known = True
        success = True
    elif status == "failed" or error_type:
        success_known = True
        success = False

    metadata = {
        "success_known": success_known,
        "raw_status": status,
    }
    if raw.get("metadata") and isinstance(raw["metadata"], dict):
        metadata.update(redact_mapping(raw["metadata"]))

    return NormalizedToolCall(
        event=ToolEvent(
            interaction_id=interaction_id,
            sequence_index=int(raw.get("sequence_index", sequence_index)),
            tool_name=name,
            tool_action=action,
            arguments_summary=summarize_value(args),
            result_summary=summarize_value(result),
            started_at=started_at,
            finished_at=finished_at_text,
            success=success,
            error_type=error_type,
            metadata=metadata,
        ),
        success_known=success_known,
        raw_status=status,
        metadata=metadata,
    )
