"""Compute and persist Skill health metrics."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from memory import EventStore, SkillUsageEvent
from registry import SkillRegistry

from .result_analyzer import UsageMetrics, analyze_usage_records


@dataclass(slots=True)
class SkillHealthReport:
    skill_name: str
    skill_version: str | None
    window: str
    metrics: UsageMetrics
    health_status: str
    reasons: list[str] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return {
            "skill_name": self.skill_name,
            "skill_version": self.skill_version,
            "window": self.window,
            "metrics": self.metrics.as_dict(),
            "health_status": self.health_status,
            "reasons": list(self.reasons),
        }


def compute_skill_health(
    skill_name: str,
    *,
    skill_version: str | None = None,
    event_store: EventStore | None = None,
    last_n: int = 30,
    window: str = "last_30",
) -> SkillHealthReport:
    store = event_store or EventStore()
    usage = store.list_skill_usage(skill_name)
    if skill_version:
        usage = [event for event in usage if event.skill_version == skill_version]
    usage = _recent(usage, last_n)
    eval_runs = store.list_skill_eval_runs(skill_name)
    if skill_version:
        eval_runs = [run for run in eval_runs if run.skill_version == skill_version]
    metrics = analyze_usage_records(usage, eval_runs)
    status, reasons = classify_health(metrics)
    return SkillHealthReport(
        skill_name=skill_name,
        skill_version=skill_version,
        window=window,
        metrics=metrics,
        health_status=status,
        reasons=reasons,
    )


def classify_health(metrics: UsageMetrics) -> tuple[str, list[str]]:
    reasons: list[str] = []
    if metrics.low_sample:
        reasons.append("low_sample")
    if metrics.error_rate >= 0.35:
        reasons.append("high_error_rate")
    if metrics.fallback_rate >= 0.35:
        reasons.append("high_fallback_rate")
    if metrics.user_revision_rate >= 0.40:
        reasons.append("high_user_revision_rate")
    if metrics.trigger_precision is not None and metrics.trigger_precision < 0.80:
        reasons.append("low_trigger_precision")
    if metrics.task_success_rate < 0.60 and metrics.sample_size >= 3:
        reasons.append("low_task_success_rate")
    if any(reason != "low_sample" for reason in reasons):
        return "unhealthy", reasons
    if metrics.low_sample:
        return "not_enough_samples", reasons
    return "healthy", reasons


def update_registry_health(
    registry: SkillRegistry,
    report: SkillHealthReport,
) -> None:
    if not report.skill_version:
        active = registry.active_entry(report.skill_name)
        if active is None:
            return
        version = active.version
    else:
        version = report.skill_version
    registry.update_health(report.skill_name, version, report.as_dict())


def _recent(events: list[SkillUsageEvent], last_n: int) -> list[SkillUsageEvent]:
    events.sort(key=lambda event: event.timestamp, reverse=True)
    return events[:last_n]
