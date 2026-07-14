"""Analyze usage and evaluation records into lifecycle metrics."""

from __future__ import annotations

from dataclasses import dataclass, field
from statistics import mean
from typing import Any, Sequence

from memory import SkillEvalRun, SkillUsageEvent


@dataclass(slots=True)
class UsageMetrics:
    trigger_precision: float | None
    task_success_rate: float
    fallback_rate: float
    user_revision_rate: float
    repeat_usage_rate: float
    average_tool_calls: float
    average_duration: float
    error_rate: float
    shadow_comparison_score: float | None
    sample_size: int
    low_sample: bool
    failure_patterns: list[dict[str, Any]] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return {
            "trigger_precision": self.trigger_precision,
            "task_success_rate": self.task_success_rate,
            "fallback_rate": self.fallback_rate,
            "user_revision_rate": self.user_revision_rate,
            "repeat_usage_rate": self.repeat_usage_rate,
            "average_tool_calls": self.average_tool_calls,
            "average_duration": self.average_duration,
            "error_rate": self.error_rate,
            "shadow_comparison_score": self.shadow_comparison_score,
            "sample_size": self.sample_size,
            "low_sample": self.low_sample,
            "failure_patterns": list(self.failure_patterns),
        }


def analyze_usage_records(
    usage_events: Sequence[SkillUsageEvent],
    eval_runs: Sequence[SkillEvalRun] | None = None,
    *,
    low_sample_threshold: int = 5,
) -> UsageMetrics:
    events = list(usage_events)
    sample = len(events)
    if not events:
        return UsageMetrics(
            trigger_precision=None,
            task_success_rate=0.0,
            fallback_rate=0.0,
            user_revision_rate=0.0,
            repeat_usage_rate=0.0,
            average_tool_calls=0.0,
            average_duration=0.0,
            error_rate=0.0,
            shadow_comparison_score=None,
            sample_size=0,
            low_sample=True,
        )
    successes = sum(1 for event in events if event.success)
    fallback = sum(1 for event in events if event.fallback_used)
    revisions = sum(1 for event in events if event.user_modified_result or event.user_retried)
    errors = sum(1 for event in events if event.error_type or not event.success)
    tool_counts = [
        len(event.metadata.get("tool_calls", []))
        for event in events
        if isinstance(event.metadata.get("tool_calls", []), list)
    ]
    shadow_scores = [
        float(event.metadata["shadow_comparison_score"])
        for event in events
        if _is_number(event.metadata.get("shadow_comparison_score"))
    ]
    trigger_values = [
        bool(event.metadata["trigger_correct"])
        for event in events
        if "trigger_correct" in event.metadata
    ]
    return UsageMetrics(
        trigger_precision=(
            sum(1 for value in trigger_values if value) / len(trigger_values)
            if trigger_values else None
        ),
        task_success_rate=successes / sample,
        fallback_rate=fallback / sample,
        user_revision_rate=revisions / sample,
        repeat_usage_rate=min(1.0, sample / 30.0),
        average_tool_calls=mean(tool_counts) if tool_counts else 0.0,
        average_duration=mean(float(event.duration) for event in events),
        error_rate=errors / sample,
        shadow_comparison_score=mean(shadow_scores) if shadow_scores else _eval_average(eval_runs or []),
        sample_size=sample,
        low_sample=sample < low_sample_threshold,
        failure_patterns=_failure_patterns(events),
    )


def _failure_patterns(events: Sequence[SkillUsageEvent]) -> list[dict[str, Any]]:
    counts: dict[str, int] = {}
    evidence: dict[str, list[str]] = {}
    for event in events:
        key = event.error_type or ("failure" if not event.success else "")
        if not key:
            continue
        counts[key] = counts.get(key, 0) + 1
        evidence.setdefault(key, []).append(event.usage_id)
    return [
        {"error_type": key, "count": count, "evidence_ids": evidence.get(key, [])}
        for key, count in sorted(counts.items(), key=lambda item: item[1], reverse=True)
    ]


def _eval_average(eval_runs: Sequence[SkillEvalRun]) -> float | None:
    values = [float(run.score) for run in eval_runs]
    return mean(values) if values else None


def _is_number(value: Any) -> bool:
    try:
        float(value)
    except (TypeError, ValueError):
        return False
    return True
