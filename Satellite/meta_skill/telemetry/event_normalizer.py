"""Normalize user tasks into memory.InteractionEvent plus tool events."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable

from memory import InteractionEvent, utc_now_iso

from .project_resolver import ProjectResolution
from .redaction import redact_mapping, redact_text, summarize_value
from .result_classifier import classify_result
from .tool_recorder import NormalizedToolCall, normalize_tool_call


@dataclass(slots=True)
class NormalizedInteraction:
    interaction: InteractionEvent
    tools: list[NormalizedToolCall] = field(default_factory=list)
    result_status: str = "unknown"
    project_resolution: ProjectResolution | None = None


def normalize_interaction(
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
    project_resolution: ProjectResolution | None = None,
    fallback_used: bool = False,
    cancelled: bool = False,
    error: Any = None,
    metadata: dict[str, Any] | None = None,
) -> NormalizedInteraction:
    """Normalize a task without saving full raw content by default."""

    metadata = redact_mapping(metadata or {})
    project_resolution = project_resolution or ProjectResolution()

    event = InteractionEvent(
        session_id=session_id,
        timestamp=timestamp or utc_now_iso(),
        user_intent=redact_text(user_intent),
        task_type=redact_text(task_type, max_chars=120),
        project_id=project_resolution.project_id,
        input_summary=summarize_value(
            input_summary if input_summary is not None else user_intent
        ),
        output_summary=summarize_value(output_summary or ""),
        result_status="unknown",
        source=source,
        privacy_level=privacy_level,
        metadata={
            **metadata,
            "project_resolution": {
                "project_id": project_resolution.project_id,
                "project_name": project_resolution.project_name,
                "confidence": project_resolution.confidence,
                "evidence": project_resolution.evidence,
                "resolution_method": project_resolution.resolution_method,
            },
        },
    )

    normalized_tools = [
        normalize_tool_call(dict(raw), interaction_id=event.event_id, sequence_index=idx)
        for idx, raw in enumerate(tool_calls or [])
    ]

    status = classify_result(
        explicit_status=result_status,
        tool_results=[
            {
                "success": tool.event.success if tool.success_known else None,
                "status": tool.raw_status,
                "error_type": tool.event.error_type,
            }
            for tool in normalized_tools
        ],
        error=error,
        fallback_used=fallback_used,
        cancelled=cancelled,
    )
    event.result_status = status
    return NormalizedInteraction(
        interaction=event,
        tools=normalized_tools,
        result_status=status,
        project_resolution=project_resolution,
    )
