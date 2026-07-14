"""Detect the user's current short-term focus."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Mapping

from memory import InteractionEvent, ToolEvent, utc_now_iso

from .confidence_decay import ConfidenceDecayConfig, confidence_from_observations
from .context_snapshot import ActiveProject, CurrentFocus
from .project_tracker import infer_project_stage


def detect_current_focus(
    interactions: list[InteractionEvent],
    tools_by_interaction: Mapping[str, list[ToolEvent]],
    *,
    active_projects: list[ActiveProject],
    current_request: str | None = None,
    repo_path: str | None = None,
    current_files: list[str] | None = None,
    config: ConfidenceDecayConfig = ConfidenceDecayConfig(),
    now: datetime | None = None,
) -> CurrentFocus:
    now = now or datetime.now(timezone.utc)
    recent = sorted(
        interactions,
        key=lambda item: item.timestamp or item.created_at,
        reverse=True,
    )[:8]
    if config.current_focus_window_days >= 0:
        recent = [
            event for event in recent
            if _age_days(event.timestamp or event.created_at, now) <= config.current_focus_window_days
        ]
    if not recent and not current_request:
        return CurrentFocus(generated_at=utc_now_iso())

    evidence_ids = [event.event_id for event in recent[:5]]
    latest = recent[0] if recent else None
    goal = current_request or (latest.user_intent if latest else "")
    active_project = active_projects[0].project_name if active_projects else None
    stage = _stage_from_request(current_request) or (
        infer_project_stage(latest) if latest else ""
    ) or (active_projects[0].current_stage if active_projects else "")
    blockers = _recent_blockers(recent, tools_by_interaction)
    actions = _recent_actions(recent, tools_by_interaction)
    if repo_path:
        actions.append(f"repo:{repo_path}")
    for path in current_files or []:
        actions.append(f"file:{path}")

    confidence = confidence_from_observations(
        frequency=len(recent) + (1 if current_request else 0),
        last_seen_at=(latest.timestamp if latest else utc_now_iso()),
        kind="current",
        explicit_confirmed=bool(current_request),
        depth=min(len(actions) / 6.0, 1.0),
        project_association=1.0 if active_project else 0.0,
        config=config,
        now=now,
    )

    return CurrentFocus(
        active_project=active_project,
        current_goal=goal[:260],
        current_stage=stage or "unknown",
        recent_blockers=blockers[:5],
        recent_actions=actions[:8],
        confidence=confidence,
        evidence_ids=evidence_ids,
        generated_at=utc_now_iso(),
    )


def _recent_blockers(
    recent: list[InteractionEvent],
    tools_by_interaction: Mapping[str, list[ToolEvent]],
) -> list[str]:
    blockers: list[str] = []
    for event in recent:
        if event.result_status in {"failed", "partial_success", "fallback", "cancelled"}:
            blockers.append(f"{event.result_status}: {event.user_intent[:90]}")
        for tool in tools_by_interaction.get(event.event_id, []):
            if not tool.success or tool.error_type:
                label = tool.error_type or "tool_failed"
                blockers.append(f"{tool.tool_name}:{label}")
    return _dedupe(blockers)


def _recent_actions(
    recent: list[InteractionEvent],
    tools_by_interaction: Mapping[str, list[ToolEvent]],
) -> list[str]:
    actions: list[str] = []
    for event in recent[:4]:
        tools = tools_by_interaction.get(event.event_id, [])
        if tools:
            chain = " -> ".join(tool.tool_name for tool in tools)
            actions.append(chain)
        elif event.task_type:
            actions.append(event.task_type)
        elif event.user_intent:
            actions.append(event.user_intent[:80])
    return _dedupe(actions)


def _stage_from_request(current_request: str | None) -> str:
    text = str(current_request or "").lower()
    if "context" in text or "画像" in text or "当前状态" in text:
        return "context"
    if "telemetry" in text or "采集" in text:
        return "telemetry"
    if "database" in text or "sqlite" in text or "数据库" in text:
        return "storage"
    if "test" in text or "测试" in text:
        return "testing"
    return ""


def _dedupe(values: list[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        clean = " ".join(value.split())
        if clean and clean not in seen:
            seen.add(clean)
            result.append(clean)
    return result


def _age_days(value: str | None, now: datetime) -> float:
    if not value:
        return float("inf")
    text = str(value).replace("Z", "+00:00")
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return float("inf")
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return max((now - parsed.astimezone(timezone.utc)).total_seconds() / 86400.0, 0.0)
