"""Deterministic task result classification."""

from __future__ import annotations

from typing import Any, Iterable

RESULT_STATUSES = {
    "success",
    "partial_success",
    "failed",
    "cancelled",
    "fallback",
    "unknown",
}

SUCCESS_VALUES = {"success", "succeeded", "passed", "ok", "complete", "completed"}
FAILED_VALUES = {"failed", "failure", "error", "errored", "timeout", "exception"}
CANCELLED_VALUES = {"cancelled", "canceled", "aborted", "user_cancelled"}
FALLBACK_VALUES = {"fallback", "fell_back", "fallback_used"}


def normalize_status(value: Any) -> str:
    status = str(value or "").strip().lower()
    if status in RESULT_STATUSES:
        return status
    if status in SUCCESS_VALUES:
        return "success"
    if status in FAILED_VALUES:
        return "failed"
    if status in CANCELLED_VALUES:
        return "cancelled"
    if status in FALLBACK_VALUES:
        return "fallback"
    return "unknown"


def classify_result(
    *,
    explicit_status: Any = None,
    tool_results: Iterable[dict[str, Any]] | None = None,
    error: Any = None,
    fallback_used: bool = False,
    cancelled: bool = False,
) -> str:
    """Classify a task without inventing success.

    Priority order is explicit cancellation/fallback/error, then explicit
    normalized status, then tool status. Unknown signals remain unknown.
    """

    if cancelled:
        return "cancelled"
    if fallback_used:
        return "fallback"
    if error:
        return "failed"

    explicit = normalize_status(explicit_status)
    if explicit != "unknown":
        return explicit

    known: list[bool] = []
    saw_fallback = False
    saw_cancelled = False
    for tool in tool_results or []:
        status = normalize_status(tool.get("status"))
        if status == "fallback" or tool.get("fallback_used") is True:
            saw_fallback = True
        if status == "cancelled" or tool.get("cancelled") is True:
            saw_cancelled = True
        if "success" in tool and tool.get("success") is not None:
            known.append(bool(tool.get("success")))
        elif status == "success":
            known.append(True)
        elif status == "failed":
            known.append(False)
        elif tool.get("error") or tool.get("error_type"):
            known.append(False)

    if saw_cancelled:
        return "cancelled"
    if saw_fallback:
        return "fallback"
    if not known:
        return "unknown"
    if all(known):
        return "success"
    if any(known):
        return "partial_success"
    return "failed"
