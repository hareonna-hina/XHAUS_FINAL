"""Usage habit and tool affinity analysis."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Mapping

from memory import InteractionEvent, ToolEvent

from .confidence_decay import ConfidenceDecayConfig, confidence_from_observations
from .context_snapshot import LowConfidenceInference, ToolAffinity, UsageHabit


@dataclass(slots=True)
class HabitAnalyzerResult:
    usage_habits: list[UsageHabit] = field(default_factory=list)
    tool_affinities: list[ToolAffinity] = field(default_factory=list)
    low_confidence: list[LowConfidenceInference] = field(default_factory=list)


def analyze_habits(
    interactions: list[InteractionEvent],
    tools_by_interaction: Mapping[str, list[ToolEvent]],
    *,
    config: ConfidenceDecayConfig = ConfidenceDecayConfig(),
    now: datetime | None = None,
) -> HabitAnalyzerResult:
    now = now or datetime.now(timezone.utc)
    chain_events: dict[str, list[InteractionEvent]] = defaultdict(list)
    tool_events: dict[str, list[ToolEvent]] = defaultdict(list)
    tool_evidence: dict[str, list[str]] = defaultdict(list)

    for event in interactions:
        tools = tools_by_interaction.get(event.event_id, [])
        if len(tools) >= 2:
            chain = " -> ".join(tool.tool_name for tool in tools)
            chain_events[chain].append(event)
        for tool in tools:
            tool_events[tool.tool_name].append(tool)
            tool_evidence[tool.tool_name].append(event.event_id)

    habits: list[UsageHabit] = []
    low: list[LowConfidenceInference] = []
    for chain, events in chain_events.items():
        events.sort(key=lambda item: item.timestamp or item.created_at)
        frequency = len(events)
        last_seen = events[-1].timestamp or events[-1].created_at
        confidence = confidence_from_observations(
            frequency=frequency,
            last_seen_at=last_seen,
            kind="habit",
            depth=min(len(chain.split(" -> ")) / 5.0, 1.0),
            config=config,
            now=now,
        )
        habit = UsageHabit(
            category="tool_chain",
            habit=chain,
            confidence=confidence,
            frequency=frequency,
            first_seen_at=events[0].timestamp or events[0].created_at,
            last_seen_at=last_seen,
            evidence_ids=[event.event_id for event in events[:10]],
            status="active",
        )
        if frequency >= config.stable_habit_min_frequency and confidence >= config.stable_habit_threshold:
            habits.append(habit)
        else:
            low.append(
                LowConfidenceInference(
                    kind="habit",
                    label=chain,
                    confidence=confidence,
                    evidence_ids=habit.evidence_ids,
                    reason="tool chain has not repeated enough",
                )
            )

    affinities: list[ToolAffinity] = []
    for tool_name, events in tool_events.items():
        events.sort(key=lambda item: item.started_at or item.created_at)
        frequency = len(events)
        success_rate = sum(1 for item in events if item.success) / max(frequency, 1)
        confidence = confidence_from_observations(
            frequency=frequency,
            last_seen_at=events[-1].started_at or events[-1].created_at,
            kind="habit",
            depth=success_rate,
            config=config,
            now=now,
        )
        affinities.append(
            ToolAffinity(
                tool_name=tool_name,
                frequency=frequency,
                success_rate=round(success_rate, 3),
                last_used_at=events[-1].started_at or events[-1].created_at,
                confidence=confidence,
                evidence_ids=tool_evidence[tool_name][:10],
            )
        )

    habits.sort(key=lambda item: (item.confidence, item.frequency), reverse=True)
    affinities.sort(key=lambda item: (item.frequency, item.confidence), reverse=True)
    return HabitAnalyzerResult(
        usage_habits=habits,
        tool_affinities=affinities,
        low_confidence=low,
    )
