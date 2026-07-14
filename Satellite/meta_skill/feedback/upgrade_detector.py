"""Detect when an existing Skill should be upgraded."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Sequence

from memory import EventStore, SkillCandidate, SkillUsageEvent

from .result_analyzer import UsageMetrics
from .skill_health_monitor import SkillHealthReport


@dataclass(slots=True)
class UpgradeCandidate:
    base_skill: str
    base_version: str
    evidence_ids: list[str]
    health_metrics: dict[str, Any]
    failure_patterns: list[dict[str, Any]]
    proposed_changes: list[str]
    urgency: str
    confidence: float
    rollback_risk: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "base_skill": self.base_skill,
            "base_version": self.base_version,
            "evidence_ids": list(self.evidence_ids),
            "health_metrics": dict(self.health_metrics),
            "failure_patterns": list(self.failure_patterns),
            "proposed_changes": list(self.proposed_changes),
            "urgency": self.urgency,
            "confidence": self.confidence,
            "rollback_risk": self.rollback_risk,
        }


@dataclass(slots=True)
class UpgradePolicy:
    fallback_rate_threshold: float = 0.30
    revision_rate_threshold: float = 0.35
    error_rate_threshold: float = 0.30
    trigger_precision_threshold: float = 0.80
    minimum_samples: int = 3


def detect_upgrade_candidate(
    health_report: SkillHealthReport,
    usage_events: Sequence[SkillUsageEvent] | None = None,
    *,
    policy: UpgradePolicy = UpgradePolicy(),
    event_store: EventStore | None = None,
    persist: bool = True,
) -> UpgradeCandidate | None:
    metrics = health_report.metrics
    if metrics.sample_size < policy.minimum_samples:
        return None
    proposed: list[str] = []
    if metrics.error_rate >= policy.error_rate_threshold:
        proposed.append("Repair repeated runtime errors.")
    if metrics.fallback_rate >= policy.fallback_rate_threshold:
        proposed.append("Improve task coverage to reduce fallback.")
    if metrics.user_revision_rate >= policy.revision_rate_threshold:
        proposed.append("Update output contract for repeated user revisions.")
    if metrics.trigger_precision is not None and metrics.trigger_precision < policy.trigger_precision_threshold:
        proposed.append("Narrow trigger and strengthen anti-triggers.")
    if _repeated_supplement(usage_events or []):
        proposed.append("Add repeatedly requested output fields.")
    if not proposed:
        return None
    evidence_ids = [event.usage_id for event in usage_events or []][-10:]
    candidate = UpgradeCandidate(
        base_skill=health_report.skill_name,
        base_version=health_report.skill_version or "",
        evidence_ids=evidence_ids,
        health_metrics=metrics.as_dict(),
        failure_patterns=metrics.failure_patterns,
        proposed_changes=proposed,
        urgency=_urgency(metrics),
        confidence=_confidence(metrics),
        rollback_risk=_rollback_risk(metrics),
    )
    if persist and event_store is not None:
        _persist_upgrade_candidate(candidate, event_store)
    return candidate


def _persist_upgrade_candidate(candidate: UpgradeCandidate, event_store: EventStore) -> str | None:
    record = SkillCandidate(
        name=f"Upgrade {candidate.base_skill}",
        problem="; ".join(candidate.proposed_changes),
        evidence_ids=list(candidate.evidence_ids),
        frequency=len(candidate.evidence_ids),
        estimated_value=0.85,
        existing_skill_match=candidate.base_skill,
        score=candidate.confidence,
        status="candidate",
        metadata={
            "type": "upgrade",
            "upgrade_candidate": candidate.as_dict(),
        },
    )
    return event_store.add_skill_candidate(record)


def _repeated_supplement(events: Sequence[SkillUsageEvent]) -> bool:
    counts: dict[str, int] = {}
    for event in events:
        field = event.metadata.get("requested_missing_field")
        if not field:
            continue
        counts[str(field)] = counts.get(str(field), 0) + 1
    return any(count >= 2 for count in counts.values())


def _urgency(metrics: UsageMetrics) -> str:
    if metrics.error_rate >= 0.5 or metrics.fallback_rate >= 0.5:
        return "high"
    if metrics.user_revision_rate >= 0.4:
        return "medium"
    return "low"


def _confidence(metrics: UsageMetrics) -> float:
    base = 0.45
    base += min(0.25, metrics.sample_size / 100.0)
    base += min(0.20, metrics.error_rate * 0.3 + metrics.fallback_rate * 0.3 + metrics.user_revision_rate * 0.3)
    return round(min(0.95, base), 4)


def _rollback_risk(metrics: UsageMetrics) -> str:
    if metrics.sample_size < 5:
        return "medium"
    if metrics.task_success_rate < 0.4:
        return "low"
    return "medium"
