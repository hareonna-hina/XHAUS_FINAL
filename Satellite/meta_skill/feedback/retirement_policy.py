"""Retirement policy for long-term Skill lifecycle management."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from registry import SkillRegistry, SkillRegistryEntry

from .skill_health_monitor import SkillHealthReport


@dataclass(slots=True)
class RetirementDecision:
    action: str
    reasons: list[str] = field(default_factory=list)
    confidence: float = 0.0
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "action": self.action,
            "reasons": list(self.reasons),
            "confidence": self.confidence,
            "metadata": dict(self.metadata),
        }


def evaluate_retirement(
    entry: SkillRegistryEntry,
    health: SkillHealthReport,
    *,
    replaced_by: str | None = None,
    user_requested_deprecation: bool = False,
) -> RetirementDecision:
    reasons: list[str] = []
    metrics = health.metrics
    if user_requested_deprecation:
        reasons.append("user_requested_deprecation")
    if replaced_by:
        reasons.append("covered_by_replacement")
    if metrics.sample_size >= 10 and metrics.task_success_rate < 0.35:
        reasons.append("long_term_low_success_rate")
    if metrics.sample_size >= 10 and metrics.fallback_rate > 0.50:
        reasons.append("long_term_high_fallback_rate")
    if entry.metadata.get("permission_risk") == "unacceptable":
        reasons.append("permission_risk_unacceptable")
    if not reasons:
        return RetirementDecision(action="keep", confidence=0.5)
    if user_requested_deprecation or "permission_risk_unacceptable" in reasons:
        return RetirementDecision(action="deprecated", reasons=reasons, confidence=0.9)
    return RetirementDecision(action="disabled", reasons=reasons, confidence=0.75)


def apply_retirement_decision(
    registry: SkillRegistry,
    entry: SkillRegistryEntry,
    decision: RetirementDecision,
) -> SkillRegistryEntry | None:
    if decision.action not in {"disabled", "deprecated"}:
        return entry
    return registry.update_status(
        entry.skill_name,
        entry.version,
        decision.action,
        metadata={"retirement": decision.as_dict()},
        event=f"retirement_{decision.action}",
    )
