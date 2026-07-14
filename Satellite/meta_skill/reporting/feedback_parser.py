"""Parse natural-language user feedback into structured events."""

from __future__ import annotations

import re
from typing import Any

from .evidence_summarizer import redact_text
from .report_models import FeedbackEvent, FeedbackParseStatus, FeedbackType


ID_RE = re.compile(r"\b([A-Z]+[-_][0-9]{8}[-_][0-9]{3}|proposal_[a-f0-9]{8,}|report_[a-f0-9]{8,})\b", re.I)


def parse_feedback(
    text: str,
    *,
    report_id: str,
    subject_name: str = "",
    subject_version: str = "",
    source: str = "user",
) -> FeedbackEvent:
    target_id = _target_id(str(text or ""))
    raw = redact_text(text, limit=500)
    lowered = raw.lower()
    feedback_type: FeedbackType | None = None
    parse_status = FeedbackParseStatus.PARSED

    if any(token in lowered for token in ("接受", "同意", "approve", "accept")):
        feedback_type = FeedbackType.ACCEPT
    elif any(token in lowered for token in ("拒绝", "不要", "reject", "decline")):
        feedback_type = FeedbackType.REJECT
    elif any(token in lowered for token in ("回滚", "rollback")):
        feedback_type = FeedbackType.ROLLBACK
    elif any(token in lowered for token in ("禁用", "disable")):
        feedback_type = FeedbackType.DISABLE
    elif any(token in lowered for token in ("误触", "false positive", "不该触发")):
        feedback_type = FeedbackType.FALSE_POSITIVE
    elif any(token in lowered for token in ("没触发", "false negative", "应该触发")):
        feedback_type = FeedbackType.FALSE_NEGATIVE
    elif any(token in lowered for token in ("trigger", "触发", "anti-trigger", "反触发")):
        feedback_type = FeedbackType.TRIGGER_CORRECTION
    elif any(token in lowered for token in ("输出", "格式", "字段", "遗漏", "missing")):
        feedback_type = FeedbackType.OUTPUT_CORRECTION
    elif any(token in lowered for token in ("权限", "permission", "只能", "不要联网", "不要写")):
        feedback_type = FeedbackType.PERMISSION_RESTRICTION
    elif any(token in lowered for token in ("缺少能力", "不能", "missing capability")):
        feedback_type = FeedbackType.MISSING_CAPABILITY
    elif any(token in lowered for token in ("修改", "改成", "限定", "modify", "change")):
        feedback_type = FeedbackType.MODIFY

    if feedback_type is None:
        feedback_type = FeedbackType.MODIFY
        parse_status = FeedbackParseStatus.NEEDS_REVIEW

    if feedback_type in {FeedbackType.ACCEPT, FeedbackType.REJECT} and not target_id:
        parse_status = FeedbackParseStatus.NEEDS_REVIEW

    return FeedbackEvent(
        report_id=report_id,
        subject_name=subject_name,
        subject_version=subject_version,
        feedback_type=feedback_type,
        content=raw,
        target_id=target_id,
        source=source,
        parse_status=parse_status,
        metadata={"parser": "rule_based_v1"},
    )


def _target_id(text: str) -> str:
    match = ID_RE.search(text)
    return match.group(1) if match else ""
