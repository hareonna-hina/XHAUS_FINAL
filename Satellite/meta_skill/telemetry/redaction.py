"""Redaction helpers for telemetry summaries.

Telemetry stores summaries for statistics and replay planning. It should not
persist cleartext secrets or full raw user/model payloads by default.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

MAX_SUMMARY_CHARS = 500
REDACTED = "[REDACTED]"

SECRET_KEY_RE = re.compile(
    r"(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|pwd|authorization|cookie|session)",
    re.IGNORECASE,
)

TEXT_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (
        re.compile(
            r"(?i)\b(authorization)\s*:\s*(bearer|basic)\s+[A-Za-z0-9._~+/=-]+"
        ),
        r"\1: [REDACTED]",
    ),
    (
        re.compile(r"(?i)\b(cookie)\s*:\s*[^;\n]+(?:;[^;\n]+)*"),
        r"\1: [REDACTED]",
    ),
    (
        re.compile(
            r"(?i)\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|pwd)\b\s*[:=]\s*['\"]?[^'\"\s,;]+"
        ),
        r"\1=[REDACTED]",
    ),
    (
        re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b"),
        "[EMAIL_REDACTED]",
    ),
    (
        re.compile(r"(?<!\d)(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}(?!\d)"),
        "[PHONE_REDACTED]",
    ),
    (
        re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)"),
        "[PHONE_REDACTED]",
    ),
    (
        re.compile(
            r"\b\d{1,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,5}\s+(?:Street|St|Road|Rd|Avenue|Ave|Boulevard|Blvd|Lane|Ln|Drive|Dr|Way)\b",
            re.IGNORECASE,
        ),
        "[ADDRESS_REDACTED]",
    ),
    (
        re.compile(r"[\u4e00-\u9fff]{2,}(?:省|市|区|县)[\u4e00-\u9fffA-Za-z0-9]{2,}(?:路|街|巷|号)"),
        "[ADDRESS_REDACTED]",
    ),
    (
        re.compile(r"/Users/([^/\s]+)/"),
        "/Users/[USER]/",
    ),
    (
        re.compile(r"/home/([^/\s]+)/"),
        "/home/[USER]/",
    ),
)


def truncate_text(text: str, *, max_chars: int = MAX_SUMMARY_CHARS) -> str:
    clean = " ".join(str(text).split())
    if len(clean) <= max_chars:
        return clean
    return clean[: max_chars - 1].rstrip() + "…"


def redact_text(value: Any, *, max_chars: int = MAX_SUMMARY_CHARS) -> str:
    """Redact secrets and sensitive personal data from text."""

    text = "" if value is None else str(value)
    for pattern, repl in TEXT_PATTERNS:
        text = pattern.sub(repl, text)
    return truncate_text(text, max_chars=max_chars)


def redact_mapping(value: Any) -> Any:
    """Recursively redact mappings and sequences.

    Keys that look credential-bearing are replaced completely; other strings
    are passed through text redaction.
    """

    if isinstance(value, Mapping):
        redacted: dict[str, Any] = {}
        for key, item in value.items():
            key_text = str(key)
            if SECRET_KEY_RE.search(key_text):
                redacted[key_text] = REDACTED
            else:
                redacted[key_text] = redact_mapping(item)
        return redacted
    if isinstance(value, (list, tuple)):
        return [redact_mapping(item) for item in value]
    if isinstance(value, Path):
        return redact_text(str(value))
    if isinstance(value, str):
        return redact_text(value)
    return value


def summarize_value(value: Any, *, max_chars: int = MAX_SUMMARY_CHARS) -> str:
    """Return a compact, redacted, JSON-ish summary for storage."""

    redacted = redact_mapping(value)
    if isinstance(redacted, str):
        return redact_text(redacted, max_chars=max_chars)
    try:
        text = json.dumps(redacted, ensure_ascii=False, sort_keys=True)
    except (TypeError, ValueError):
        text = repr(redacted)
    return redact_text(text, max_chars=max_chars)
