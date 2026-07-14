"""Match requests against Registry-managed active Skills."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .skill_registry import SkillRegistry, SkillRegistryEntry


@dataclass(slots=True)
class RegistrySkillMatch:
    skill_name: str
    version: str
    score: float
    status: str
    trigger: str = ""
    reason: str = ""
    entry: SkillRegistryEntry | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "skill_name": self.skill_name,
            "version": self.version,
            "score": self.score,
            "status": self.status,
            "trigger": self.trigger,
            "reason": self.reason,
        }


def match_registry_skills(
    user_request: str,
    *,
    registry: SkillRegistry | None = None,
    status: str = "active",
    min_score: float = 0.5,
) -> list[RegistrySkillMatch]:
    reg = registry or SkillRegistry()
    request = _normalize(user_request)
    matches: list[RegistrySkillMatch] = []
    for entry in reg.list_entries(status=status):
        triggers = _entry_triggers(entry)
        for trigger in triggers:
            score = _similarity(request, _normalize(trigger))
            if _normalize(trigger) and _normalize(trigger) in request:
                score = max(score, 1.0)
            if score >= min_score:
                matches.append(
                    RegistrySkillMatch(
                        skill_name=entry.skill_name,
                        version=entry.version,
                        score=round(score, 4),
                        status=entry.status,
                        trigger=trigger,
                        reason="registry trigger similarity",
                        entry=entry,
                    )
                )
    matches.sort(key=lambda item: item.score, reverse=True)
    return matches


def _entry_triggers(entry: SkillRegistryEntry) -> list[str]:
    spec_path = Path(entry.spec_path)
    if spec_path.exists():
        try:
            data = json.loads(spec_path.read_text(encoding="utf-8"))
            return [str(item.get("phrase", "")) for item in data.get("triggers", []) if isinstance(item, dict)]
        except (OSError, json.JSONDecodeError):
            pass
    metadata_triggers = entry.metadata.get("triggers", [])
    return [str(item) for item in metadata_triggers if str(item).strip()]


def _normalize(text: str) -> str:
    return " ".join(str(text).lower().replace("-", " ").replace("_", " ").split())


def _similarity(left: str, right: str) -> float:
    left_tokens = {token for token in left.split() if len(token) >= 3}
    right_tokens = {token for token in right.split() if len(token) >= 3}
    if not left_tokens or not right_tokens:
        return 0.0
    return len(left_tokens & right_tokens) / len(left_tokens | right_tokens)
