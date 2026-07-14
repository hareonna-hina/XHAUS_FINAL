"""Evidence summarization and redaction for explanation reports."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Iterable


SECRET_RE = re.compile(
    r"(?i)(api[_-]?key|secret|token|password|authorization|cookie)\s*[:=]\s*[^\s,;]+"
)
EMAIL_RE = re.compile(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}")
PHONE_RE = re.compile(r"(?<!\d)(?:\+?\d[\d\s().-]{7,}\d)(?!\d)")
USER_PATH_RE = re.compile(r"/Users/[^/\s]+/|/home/[^/\s]+/")


@dataclass(slots=True)
class EvidenceSummary:
    evidence_ids: list[str] = field(default_factory=list)
    count: int = 0
    time_range: str = "证据不足"
    summaries: list[str] = field(default_factory=list)
    confidence_note: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "evidence_ids": list(self.evidence_ids),
            "count": self.count,
            "time_range": self.time_range,
            "summaries": list(self.summaries),
            "confidence_note": self.confidence_note,
            "metadata": dict(self.metadata),
        }


def redact_text(value: Any, *, limit: int = 240) -> str:
    text = " ".join(str(value or "").split())
    text = SECRET_RE.sub("[REDACTED_SECRET]", text)
    text = EMAIL_RE.sub("[REDACTED_EMAIL]", text)
    text = PHONE_RE.sub("[REDACTED_PHONE]", text)
    text = USER_PATH_RE.sub("/Users/[USER]/", text)
    if len(text) > limit:
        text = text[: limit - 3].rstrip() + "..."
    return text


def summarize_evidence(
    evidence_ids: Iterable[str],
    *,
    event_store: Any | None = None,
    fallback_summaries: Iterable[str] | None = None,
    confidence: float = 0.0,
) -> EvidenceSummary:
    ids = [str(item) for item in evidence_ids if str(item)]
    summaries: list[str] = []
    timestamps: list[str] = []
    if event_store is not None:
        for evidence_id in ids:
            try:
                event = event_store.get_interaction(evidence_id)
            except Exception:  # noqa: BLE001
                event = None
            if event is None:
                continue
            timestamps.append(str(getattr(event, "timestamp", "")))
            summary = getattr(event, "input_summary", "") or getattr(event, "user_intent", "")
            if summary:
                summaries.append(redact_text(summary))
    for item in fallback_summaries or []:
        if item:
            summaries.append(redact_text(item))
    summaries = list(dict.fromkeys(summaries))[:8]
    time_range = _time_range(timestamps)
    return EvidenceSummary(
        evidence_ids=ids,
        count=len(ids),
        time_range=time_range,
        summaries=summaries,
        confidence_note=_confidence_note(confidence, len(ids)),
        metadata={"redacted": True},
    )


def _time_range(timestamps: list[str]) -> str:
    clean = sorted(item for item in timestamps if item)
    if not clean:
        return "证据时间范围不可用"
    if len(clean) == 1:
        return clean[0]
    return f"{clean[0]} 至 {clean[-1]}"


def _confidence_note(confidence: float, count: int) -> str:
    if count == 0:
        return "证据不足"
    if confidence < 0.5:
        return "低置信度：需要用户确认或继续观察"
    if confidence < 0.75:
        return "中等置信度：建议用户确认"
    return "高置信度：有较稳定证据支持"
