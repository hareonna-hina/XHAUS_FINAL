"""Preference extraction from explicit statements and repeated behavior."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Iterable

from memory import InteractionEvent, PreferenceFact

from .confidence_decay import ConfidenceDecayConfig, confidence_from_observations
from .context_snapshot import LowConfidenceInference, UsageHabit


@dataclass(slots=True)
class PreferenceExtractorResult:
    preferences: list[UsageHabit] = field(default_factory=list)
    low_confidence: list[LowConfidenceInference] = field(default_factory=list)
    facts_to_write: list[PreferenceFact] = field(default_factory=list)


PREFERENCE_PATTERNS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("output_format", "prefers concise answers", ("简短", "简洁", "短一点", "concise")),
    ("output_format", "prefers structured bullet reports", ("清单", "列表", "bullet", "条目")),
    ("output_format", "prefers tables", ("表格", "table")),
    ("code_delivery", "prefers complete replaceable code", ("完整代码", "可替换", "完整可替换")),
    ("code_delivery", "prefers file-by-file change lists", ("逐文件", "文件清单", "修改清单")),
    ("prompt_delivery", "prefers copyable prompts", ("可复制", "prompt", "cursor", "codex")),
    ("documentation", "prefers architecture docs before implementation", ("先文档", "架构文档", "开始前请先阅读")),
)

NEGATION_MARKERS = ("不要", "不再", "别", "禁止", "不喜欢", "不要再", "否认")
CONFIRM_MARKERS = ("以后", "请", "偏好", "喜欢", "希望", "必须", "确认")


def extract_preferences(
    interactions: list[InteractionEvent],
    *,
    config: ConfidenceDecayConfig = ConfidenceDecayConfig(),
    now: datetime | None = None,
) -> PreferenceExtractorResult:
    now = now or datetime.now(timezone.utc)
    grouped: dict[tuple[str, str], list[InteractionEvent]] = defaultdict(list)
    rejected: dict[tuple[str, str], list[InteractionEvent]] = defaultdict(list)

    for event in interactions:
        text = _event_text(event)
        for category, fact, needles in PREFERENCE_PATTERNS:
            if any(needle.lower() in text for needle in needles):
                key = (category, fact)
                if _is_rejection(text):
                    rejected[key].append(event)
                else:
                    grouped[key].append(event)

    habits: list[UsageHabit] = []
    low: list[LowConfidenceInference] = []
    facts: list[PreferenceFact] = []
    for key, events in grouped.items():
        category, fact = key
        events.sort(key=lambda item: item.timestamp or item.created_at)
        rejection_events = rejected.get(key, [])
        explicit_confirmed = any(_is_explicit(_event_text(event)) for event in events)
        frequency = len(events)
        last_seen = events[-1].timestamp or events[-1].created_at
        confidence = confidence_from_observations(
            frequency=frequency,
            last_seen_at=last_seen,
            kind="preference",
            explicit_confirmed=explicit_confirmed,
            config=config,
            now=now,
        )
        status = "active"
        conflicts: list[str] = []
        if rejection_events:
            latest_reject = max(rejection_events, key=lambda item: item.timestamp or item.created_at)
            if (latest_reject.timestamp or latest_reject.created_at) >= last_seen:
                status = "rejected"
                confidence = config.explicit_rejection_confidence
                conflicts.append(f"explicit rejection: {latest_reject.event_id}")
            else:
                status = "superseded"
                conflicts.append("older explicit rejection exists")

        habit = UsageHabit(
            category=category,
            habit=fact,
            confidence=confidence,
            frequency=frequency,
            first_seen_at=events[0].timestamp or events[0].created_at,
            last_seen_at=last_seen,
            evidence_ids=[event.event_id for event in events[:10]],
            status=status,
            conflicts=conflicts,
        )
        if status == "active" and confidence >= config.low_confidence_threshold:
            habits.append(habit)
        elif status in {"rejected", "superseded"}:
            habits.append(habit)
        else:
            low.append(
                LowConfidenceInference(
                    kind="preference",
                    label=fact,
                    confidence=confidence,
                    evidence_ids=habit.evidence_ids,
                    reason="preference evidence below threshold",
                )
            )

        if (
            status == "active"
            and confidence >= config.preference_write_threshold
            and frequency >= 2
            and habit.evidence_ids
        ):
            facts.append(
                PreferenceFact(
                    category=category,
                    fact=fact,
                    confidence=confidence,
                    frequency=frequency,
                    first_seen_at=habit.first_seen_at,
                    last_seen_at=habit.last_seen_at,
                    evidence_ids=habit.evidence_ids,
                    source="context.preference_extractor",
                    confirmed_by_user=explicit_confirmed,
                    status=status,
                    metadata={"conflicts": conflicts},
                )
            )

    for key, events in rejected.items():
        if key in grouped:
            continue
        category, fact = key
        events.sort(key=lambda item: item.timestamp or item.created_at)
        habits.append(
            UsageHabit(
                category=category,
                habit=fact,
                confidence=config.explicit_rejection_confidence,
                frequency=len(events),
                first_seen_at=events[0].timestamp or events[0].created_at,
                last_seen_at=events[-1].timestamp or events[-1].created_at,
                evidence_ids=[event.event_id for event in events[:10]],
                status="rejected",
                conflicts=["explicit user rejection"],
            )
        )

    habits.sort(key=lambda item: (item.status != "active", item.confidence), reverse=True)
    return PreferenceExtractorResult(
        preferences=habits,
        low_confidence=low,
        facts_to_write=facts,
    )


def _event_text(event: InteractionEvent) -> str:
    return " ".join(
        [
            event.user_intent or "",
            event.input_summary or "",
            event.output_summary or "",
        ]
    ).lower()


def _is_rejection(text: str) -> bool:
    return any(marker in text for marker in NEGATION_MARKERS)


def _is_explicit(text: str) -> bool:
    return any(marker in text for marker in CONFIRM_MARKERS)
