"""Dataclasses for context engine output."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

from memory import utc_now_iso


@dataclass(slots=True)
class CurrentFocus:
    active_project: str | None = None
    current_goal: str = ""
    current_stage: str = ""
    recent_blockers: list[str] = field(default_factory=list)
    recent_actions: list[str] = field(default_factory=list)
    confidence: float = 0.0
    evidence_ids: list[str] = field(default_factory=list)
    generated_at: str = field(default_factory=utc_now_iso)


@dataclass(slots=True)
class ActiveProject:
    project_id: str
    project_name: str
    description: str = ""
    status: str = "unknown"
    current_stage: str = ""
    keywords: list[str] = field(default_factory=list)
    first_seen_at: str = ""
    last_active_at: str = ""
    confidence: float = 0.0
    evidence_ids: list[str] = field(default_factory=list)


@dataclass(slots=True)
class InterestSignal:
    name: str
    status: str
    confidence: float
    frequency: int
    first_seen_at: str
    last_seen_at: str
    evidence_ids: list[str] = field(default_factory=list)
    rationale: str = ""


@dataclass(slots=True)
class UsageHabit:
    category: str
    habit: str
    confidence: float
    frequency: int
    first_seen_at: str
    last_seen_at: str
    evidence_ids: list[str] = field(default_factory=list)
    status: str = "active"
    conflicts: list[str] = field(default_factory=list)


@dataclass(slots=True)
class ToolAffinity:
    tool_name: str
    frequency: int
    success_rate: float
    last_used_at: str
    confidence: float
    evidence_ids: list[str] = field(default_factory=list)


@dataclass(slots=True)
class LowConfidenceInference:
    kind: str
    label: str
    confidence: float
    evidence_ids: list[str] = field(default_factory=list)
    reason: str = ""


@dataclass(slots=True)
class ContextSnapshot:
    current_focus: CurrentFocus = field(default_factory=CurrentFocus)
    active_projects: list[ActiveProject] = field(default_factory=list)
    stable_interests: list[InterestSignal] = field(default_factory=list)
    usage_habits: list[UsageHabit] = field(default_factory=list)
    tool_affinities: list[ToolAffinity] = field(default_factory=list)
    recent_failures: list[dict[str, Any]] = field(default_factory=list)
    low_confidence_inferences: list[LowConfidenceInference] = field(default_factory=list)
    generated_at: str = field(default_factory=utc_now_iso)
    degraded: bool = False
    error: str = ""

    @classmethod
    def empty(cls, *, degraded: bool = False, error: str = "") -> "ContextSnapshot":
        return cls(degraded=degraded, error=error)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    def compact(self, *, max_items: int = 5) -> dict[str, Any]:
        data = self.to_dict()
        for key in (
            "active_projects",
            "stable_interests",
            "usage_habits",
            "tool_affinities",
            "recent_failures",
            "low_confidence_inferences",
        ):
            data[key] = data[key][:max_items]
        return data
