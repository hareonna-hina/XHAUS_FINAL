"""Record real Skill usage outcomes."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Sequence

from memory import EventStore, SkillUsageEvent


@dataclass(slots=True)
class UsageRecordResult:
    success: bool
    usage_id: str | None = None
    error: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "success": self.success,
            "usage_id": self.usage_id,
            "error": self.error,
            "metadata": dict(self.metadata),
        }


def record_skill_usage(
    *,
    skill_name: str,
    skill_version: str,
    trigger_reason: str,
    task_id: str,
    success: bool,
    duration: float,
    error_type: str = "",
    fallback_used: bool = False,
    user_retried: bool = False,
    user_modified_result: bool = False,
    tool_calls: Sequence[dict[str, Any]] | None = None,
    metadata: dict[str, Any] | None = None,
    event_store: EventStore | None = None,
) -> UsageRecordResult:
    store = event_store or EventStore()
    event = SkillUsageEvent(
        skill_name=skill_name,
        skill_version=skill_version,
        trigger_reason=trigger_reason,
        task_id=task_id,
        success=bool(success),
        user_modified_result=bool(user_modified_result),
        user_retried=bool(user_retried),
        fallback_used=bool(fallback_used),
        error_type=error_type,
        duration=float(duration),
        metadata={
            **dict(metadata or {}),
            "tool_calls": list(tool_calls or []),
        },
    )
    try:
        usage_id = store.add_skill_usage(event)
    except Exception as exc:  # noqa: BLE001
        return UsageRecordResult(success=False, error=f"{type(exc).__name__}: {exc}")
    if usage_id is None:
        return UsageRecordResult(success=False, error="memory_write_skipped")
    return UsageRecordResult(success=True, usage_id=usage_id)
