"""Trigger conflict checks for SkillSpec."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable, Mapping, Sequence

from .skill_spec import SkillSpec


@dataclass(slots=True)
class TriggerConflict:
    trigger: str
    existing_skill: str
    existing_trigger: str
    score: float
    reason: str


@dataclass(slots=True)
class TriggerConflictReport:
    has_conflicts: bool
    conflicts: list[TriggerConflict] = field(default_factory=list)

    def as_dict(self) -> dict[str, object]:
        return {
            "has_conflicts": self.has_conflicts,
            "conflicts": [
                {
                    "trigger": item.trigger,
                    "existing_skill": item.existing_skill,
                    "existing_trigger": item.existing_trigger,
                    "score": item.score,
                    "reason": item.reason,
                }
                for item in self.conflicts
            ],
        }


def check_trigger_conflicts(
    spec: SkillSpec,
    *,
    skill_roots: Iterable[Any] | None = None,
    existing_triggers: Mapping[str, Sequence[str]] | Sequence[tuple[str, str]] | None = None,
    threshold: float = 0.72,
) -> TriggerConflictReport:
    existing = _collect_existing_triggers(skill_roots=skill_roots, existing_triggers=existing_triggers)
    conflicts: list[TriggerConflict] = []
    for trigger in spec.triggers:
        for skill_name, existing_trigger in existing:
            score = _phrase_similarity(trigger.phrase, existing_trigger)
            if score >= threshold:
                conflicts.append(
                    TriggerConflict(
                        trigger=trigger.phrase,
                        existing_skill=skill_name,
                        existing_trigger=existing_trigger,
                        score=score,
                        reason="trigger phrase overlaps with an existing Skill trigger",
                    )
                )
    conflicts.sort(key=lambda item: item.score, reverse=True)
    return TriggerConflictReport(has_conflicts=bool(conflicts), conflicts=conflicts)


def _collect_existing_triggers(
    *,
    skill_roots: Iterable[Any] | None,
    existing_triggers: Mapping[str, Sequence[str]] | Sequence[tuple[str, str]] | None,
) -> list[tuple[str, str]]:
    collected: list[tuple[str, str]] = []
    if isinstance(existing_triggers, Mapping):
        for skill_name, triggers in existing_triggers.items():
            collected.extend((str(skill_name), str(trigger)) for trigger in triggers)
    elif existing_triggers:
        collected.extend((str(skill), str(trigger)) for skill, trigger in existing_triggers)

    if skill_roots is not None:
        try:
            from skill_gateway import scan_skills

            for skill in scan_skills(skill_roots):
                for trigger in getattr(skill, "triggers", []) or []:
                    collected.append((skill.name, str(trigger)))
                if getattr(skill, "description", ""):
                    collected.append((skill.name, str(skill.description)))
        except Exception:  # noqa: BLE001 - conflict checking is advisory to validator.
            return collected
    return [(name, trigger) for name, trigger in collected if trigger]


def _phrase_similarity(left: str, right: str) -> float:
    left_norm = _normalise(left)
    right_norm = _normalise(right)
    if not left_norm or not right_norm:
        return 0.0
    if left_norm == right_norm:
        return 1.0
    if left_norm in right_norm or right_norm in left_norm:
        return min(len(left_norm), len(right_norm)) / max(len(left_norm), len(right_norm))
    left_tokens = set(left_norm.split())
    right_tokens = set(right_norm.split())
    if not left_tokens or not right_tokens:
        return 0.0
    return len(left_tokens & right_tokens) / len(left_tokens | right_tokens)


def _normalise(value: str) -> str:
    text = value.lower()
    for char in "，。；：、,.!?:;()[]{}<>/\\|_-":
        text = text.replace(char, " ")
    return " ".join(text.split())
