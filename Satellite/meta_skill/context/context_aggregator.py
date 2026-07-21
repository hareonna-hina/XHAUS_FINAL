"""Top-level Context Snapshot aggregation."""

from __future__ import annotations

import logging
import os
import sqlite3
from dataclasses import asdict
from typing import Any

from memory import RepositoryBundle, SatelliteMemoryError, open_database

from .confidence_decay import ConfidenceDecayConfig
from .context_snapshot import (
    ActiveProject,
    ContextSnapshot,
    InterestSignal,
    LowConfidenceInference,
    ToolAffinity,
    UsageHabit,
)
from .current_focus_detector import detect_current_focus
from .habit_analyzer import analyze_habits
from .interest_analyzer import analyze_interests
from .preference_extractor import extract_preferences
from .project_tracker import track_projects

logger = logging.getLogger(__name__)


def build_context_snapshot(
    *,
    db_path: str | os.PathLike[str] | None = None,
    current_request: str | None = None,
    repo_path: str | None = None,
    current_files: list[str] | None = None,
    limit: int = 200,
    max_items: int = 5,
    persist_derived: bool = False,
    config: ConfidenceDecayConfig = ConfidenceDecayConfig(),
) -> ContextSnapshot:
    """Build a compact, evidence-backed context snapshot.

    This function is safe to call from future Gateway adapters: database
    failures return an empty degraded snapshot.
    """

    try:
        with open_database(db_path) as conn:
            repos = RepositoryBundle(conn)
            interactions = repos.interactions.list_recent(limit=limit)
            tools_by_interaction = {
                event.event_id: repos.tool_events.list_for_interaction(event.event_id)
                for event in interactions
            }

            project_result = track_projects(interactions, config=config)
            interest_result = analyze_interests(
                interactions,
                tools_by_interaction,
                config=config,
            )
            preference_result = extract_preferences(interactions, config=config)
            habit_result = analyze_habits(
                interactions,
                tools_by_interaction,
                config=config,
            )
            current_focus = detect_current_focus(
                interactions,
                tools_by_interaction,
                active_projects=project_result.active_projects,
                current_request=current_request,
                repo_path=repo_path,
                current_files=current_files,
                config=config,
            )

            if persist_derived:
                for project in project_result.project_contexts:
                    repos.projects.upsert(project)
                for fact in preference_result.facts_to_write:
                    repos.preference_facts.add(fact)

    except (OSError, sqlite3.Error, SatelliteMemoryError) as exc:
        logger.warning("Context snapshot degraded: %s", exc)
        return ContextSnapshot.empty(degraded=True, error=str(exc))

    active_projects = _relevant_items(
        project_result.active_projects,
        current_request,
        label_fn=lambda item: f"{item.project_name} {item.description} {' '.join(item.keywords)}",
        confidence_fn=lambda item: item.confidence,
        max_items=max_items,
    )
    stable_interests = _relevant_items(
        interest_result.stable_interests,
        current_request,
        label_fn=lambda item: item.name,
        confidence_fn=lambda item: item.confidence,
        max_items=max_items,
    )
    usage_habits = _relevant_items(
        [*preference_result.preferences, *habit_result.usage_habits],
        current_request,
        label_fn=lambda item: f"{item.category} {item.habit}",
        confidence_fn=lambda item: item.confidence,
        max_items=max_items,
    )
    direct_preferences = [
        item
        for item in preference_result.preferences
        if str(getattr(item, "category", "")).lower() == "explicit_preference"
    ]
    if direct_preferences:
        direct_keys = {" ".join(str(item.habit).lower().split()) for item in direct_preferences}
        usage_habits = [
            *direct_preferences,
            *[
                item
                for item in usage_habits
                if " ".join(str(item.habit).lower().split()) not in direct_keys
            ],
        ]
    tool_affinities = habit_result.tool_affinities[:max_items]
    recent_failures = _recent_failures(interactions, tools_by_interaction, max_items=max_items)
    low_confidence = [
        *project_result.low_confidence,
        *interest_result.low_confidence,
        *preference_result.low_confidence,
        *habit_result.low_confidence,
    ]
    low_confidence = _relevant_low_confidence(
        low_confidence,
        current_request,
        max_items=max_items,
    )

    return ContextSnapshot(
        current_focus=current_focus,
        active_projects=active_projects,
        stable_interests=stable_interests,
        usage_habits=usage_habits,
        tool_affinities=tool_affinities,
        recent_failures=recent_failures,
        low_confidence_inferences=low_confidence,
    )


def _recent_failures(interactions, tools_by_interaction, *, max_items: int) -> list[dict[str, Any]]:
    failures: list[dict[str, Any]] = []
    for event in interactions:
        tool_failures = [
            {
                "tool_name": tool.tool_name,
                "error_type": tool.error_type,
                "success": tool.success,
            }
            for tool in tools_by_interaction.get(event.event_id, [])
            if not tool.success or tool.error_type
        ]
        if event.result_status in {"failed", "partial_success", "fallback", "cancelled"} or tool_failures:
            failures.append(
                {
                    "interaction_id": event.event_id,
                    "result_status": event.result_status,
                    "user_intent": event.user_intent[:160],
                    "tool_failures": tool_failures,
                    "timestamp": event.timestamp,
                }
            )
        if len(failures) >= max_items:
            break
    return failures


def _relevant_items(
    items,
    current_request: str | None,
    *,
    label_fn,
    confidence_fn,
    max_items: int,
):
    if not current_request:
        return list(items)[:max_items]
    scored = [
        (_overlap_score(current_request, label_fn(item)), item)
        for item in items
    ]
    selected = [
        item for score, item in sorted(scored, key=lambda pair: pair[0], reverse=True)
        if score > 0
    ]
    return selected[:max_items]


def _relevant_low_confidence(
    items: list[LowConfidenceInference],
    current_request: str | None,
    *,
    max_items: int,
) -> list[LowConfidenceInference]:
    if not current_request:
        return sorted(items, key=lambda item: item.confidence, reverse=True)[:max_items]
    scored = [
        (_overlap_score(current_request, f"{item.kind} {item.label} {item.reason}"), item)
        for item in items
    ]
    relevant = [item for score, item in sorted(scored, key=lambda pair: pair[0], reverse=True) if score > 0]
    if not relevant:
        relevant = sorted(items, key=lambda item: item.confidence, reverse=True)[:max_items]
    return relevant[:max_items]


def _overlap_score(left: str, right: str) -> float:
    left_tokens = _tokens(left)
    right_tokens = _tokens(right)
    if not left_tokens or not right_tokens:
        return 0.0
    return len(left_tokens & right_tokens) / max(len(left_tokens), 1)


def _tokens(text: str) -> set[str]:
    raw = str(text or "").lower()
    for char in "，。；：、,.!?:;()[]{}<>/\\|_-":
        raw = raw.replace(char, " ")
    tokens = {token for token in raw.split() if len(token) >= 2}
    for zh in ("satellite", "openclaw", "godot", "数据库", "行为", "画像", "测试", "文档", "工具"):
        if zh in str(text).lower():
            tokens.add(zh)
    return tokens
