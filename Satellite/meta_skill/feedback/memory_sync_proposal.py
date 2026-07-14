"""Optional proposals for syncing stable lifecycle facts to Markdown Memory."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .skill_health_monitor import SkillHealthReport


@dataclass(slots=True)
class MemorySyncProposal:
    proposed: bool
    target: str
    content: str
    confidence: float
    reasons: list[str] = field(default_factory=list)
    evidence_ids: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "proposed": self.proposed,
            "target": self.target,
            "content": self.content,
            "confidence": self.confidence,
            "reasons": list(self.reasons),
            "evidence_ids": list(self.evidence_ids),
            "metadata": dict(self.metadata),
        }


def propose_memory_sync_for_skill_health(
    health: SkillHealthReport,
    *,
    user_confirmed: bool = False,
) -> MemorySyncProposal:
    metrics = health.metrics
    if metrics.low_sample or metrics.sample_size < 10:
        return MemorySyncProposal(
            proposed=False,
            target="Markdown Memory",
            content="",
            confidence=0.0,
            reasons=["not_enough_samples"],
        )
    if health.health_status != "healthy":
        return MemorySyncProposal(
            proposed=False,
            target="Markdown Memory",
            content="",
            confidence=0.0,
            reasons=["skill_not_stably_healthy"],
        )
    confidence = 0.85 if user_confirmed else 0.72
    return MemorySyncProposal(
        proposed=True,
        target="Markdown Memory",
        content=(
            f"Skill `{health.skill_name}` is a stable active workflow helper "
            f"with success_rate={metrics.task_success_rate:.2f} over "
            f"{metrics.sample_size} recent uses."
        ),
        confidence=confidence,
        reasons=["stable_high_confidence_skill_fact"] + (["user_confirmed"] if user_confirmed else []),
        evidence_ids=[],
        metadata={"source": "skill_health_monitor", "write_automatically": False},
    )
