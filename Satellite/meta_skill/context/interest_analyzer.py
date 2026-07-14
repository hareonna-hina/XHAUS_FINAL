"""Longer-term interest inference from repeated user-initiated behavior."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Mapping

from memory import InteractionEvent, ToolEvent

from .confidence_decay import ConfidenceDecayConfig, confidence_from_observations
from .confidence_decay import days_since
from .context_snapshot import InterestSignal, LowConfidenceInference


@dataclass(slots=True)
class InterestAnalyzerResult:
    stable_interests: list[InterestSignal] = field(default_factory=list)
    low_confidence: list[LowConfidenceInference] = field(default_factory=list)


TOPIC_RULES: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("Satellite meta-skill system", ("satellite", "meta_skill", "skill 系统", "元技能")),
    ("Agent system design", ("agent", "gateway", "context engine", "workflow", "skill forge")),
    ("OpenClaw", ("openclaw", "gateway websocket")),
    ("Structured memory", ("sqlite", "database", "repository", "行为数据库", "结构化存储")),
    ("Telemetry", ("telemetry", "ingestion", "行为事件", "事件采集")),
    ("Video forensics", ("deepfake", "视频取证", "视频伪造", "forensics")),
    ("Godot simulation", ("godot", "仿真")),
)


def analyze_interests(
    interactions: list[InteractionEvent],
    tools_by_interaction: Mapping[str, list[ToolEvent]],
    *,
    config: ConfidenceDecayConfig = ConfidenceDecayConfig(),
    now: datetime | None = None,
) -> InterestAnalyzerResult:
    now = now or datetime.now(timezone.utc)
    buckets: dict[str, list[InteractionEvent]] = defaultdict(list)
    for event in interactions:
        text = _event_text(event)
        for topic, needles in TOPIC_RULES:
            if any(needle.lower() in text for needle in needles):
                buckets[topic].append(event)

    stable: list[InterestSignal] = []
    low: list[LowConfidenceInference] = []
    for topic, events in buckets.items():
        events.sort(key=lambda item: item.timestamp or item.created_at)
        frequency = len(events)
        first_seen = events[0].timestamp or events[0].created_at
        last_seen = events[-1].timestamp or events[-1].created_at
        depth = _depth(events, tools_by_interaction)
        project_assoc = sum(1 for event in events if event.project_id) / max(frequency, 1)
        confidence = confidence_from_observations(
            frequency=frequency,
            last_seen_at=last_seen,
            kind="interest",
            depth=depth,
            user_initiated_ratio=1.0,
            project_association=project_assoc,
            config=config,
            now=now,
        )
        status = _interest_status(frequency, confidence, last_seen, config, now)
        signal = InterestSignal(
            name=topic,
            status=status,
            confidence=confidence,
            frequency=frequency,
            first_seen_at=first_seen,
            last_seen_at=last_seen,
            evidence_ids=[event.event_id for event in events[:12]],
            rationale=(
                f"frequency={frequency}, depth={depth:.2f}, "
                f"project_association={project_assoc:.2f}"
            ),
        )
        if status == "stable":
            stable.append(signal)
        else:
            low.append(
                LowConfidenceInference(
                    kind="interest",
                    label=topic,
                    confidence=confidence,
                    evidence_ids=signal.evidence_ids[:6],
                    reason=f"status={status}; insufficient repeated evidence for stable interest",
                )
            )

    stable.sort(key=lambda item: (item.confidence, item.frequency), reverse=True)
    low.sort(key=lambda item: item.confidence, reverse=True)
    return InterestAnalyzerResult(stable_interests=stable, low_confidence=low)


def _interest_status(
    frequency: int,
    confidence: float,
    last_seen_at: str,
    config: ConfidenceDecayConfig,
    now: datetime,
) -> str:
    if days_since(last_seen_at, now=now) > config.interest_half_life_days * 2:
        return "declining"
    if frequency >= config.stable_interest_min_frequency and confidence >= config.stable_interest_threshold:
        return "stable"
    if frequency >= 2 and confidence >= config.emerging_interest_threshold:
        return "emerging"
    return "emerging"


def _event_text(event: InteractionEvent) -> str:
    return " ".join(
        [
            event.user_intent or "",
            event.input_summary or "",
            event.output_summary or "",
            event.task_type or "",
        ]
    ).lower()


def _depth(
    events: list[InteractionEvent],
    tools_by_interaction: Mapping[str, list[ToolEvent]],
) -> float:
    if not events:
        return 0.0
    scores = []
    for event in events:
        tool_count = len(tools_by_interaction.get(event.event_id, []))
        text_size = len(event.input_summary or "") + len(event.output_summary or "")
        scores.append(min((tool_count / 4.0) + (text_size / 600.0), 1.0))
    return sum(scores) / len(scores)
