"""Detect explicit user revision signals after Skill output."""

from __future__ import annotations

from dataclasses import dataclass, field
from difflib import SequenceMatcher
from typing import Any


REVISION_PHRASES = {
    "redo": "user_asked_redo",
    "try again": "user_asked_retry",
    "missing": "user_pointed_omission",
    "you forgot": "user_pointed_omission",
    "not what i asked": "user_rejected_result",
    "use the general agent": "user_abandoned_skill",
    "重新": "user_asked_redo",
    "重做": "user_asked_redo",
    "漏了": "user_pointed_omission",
    "你忘了": "user_pointed_omission",
    "不是我要的": "user_rejected_result",
    "改用普通": "user_abandoned_skill",
}


@dataclass(slots=True)
class UserRevisionSignal:
    detected: bool
    reasons: list[str] = field(default_factory=list)
    confidence: float = 0.0
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "detected": self.detected,
            "reasons": list(self.reasons),
            "confidence": self.confidence,
            "metadata": dict(self.metadata),
        }


def detect_user_revision(
    *,
    user_message: str = "",
    original_result: str | None = None,
    final_result: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> UserRevisionSignal:
    reasons: list[str] = []
    text = user_message.lower()
    for phrase, reason in REVISION_PHRASES.items():
        if phrase in text:
            reasons.append(reason)
    meta = dict(metadata or {})
    if meta.get("fallback_used"):
        reasons.append("fallback_used")
    if meta.get("user_retried"):
        reasons.append("user_retried")
    if original_result is not None and final_result is not None:
        ratio = SequenceMatcher(None, original_result, final_result).ratio()
        if ratio < 0.55:
            reasons.append("large_user_rewrite")
        meta["result_similarity"] = round(ratio, 4)
    reasons = list(dict.fromkeys(reasons))
    confidence = min(1.0, 0.35 + 0.2 * len(reasons)) if reasons else 0.0
    return UserRevisionSignal(
        detected=bool(reasons),
        reasons=reasons,
        confidence=confidence,
        metadata=meta,
    )
