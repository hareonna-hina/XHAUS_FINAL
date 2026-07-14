"""Typed records and serialization helpers for the Satellite memory DB."""

from __future__ import annotations

import json
import logging
import uuid
from copy import deepcopy
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

logger = logging.getLogger(__name__)


JsonDict = dict[str, Any]
JsonList = list[Any]


def utc_now_iso() -> str:
    """Return a clear UTC ISO-8601 timestamp without microseconds."""

    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def new_id(prefix: str) -> str:
    """Generate a stable, low-collision local identifier."""

    clean_prefix = "".join(ch for ch in prefix.lower() if ch.isalnum() or ch == "_")
    return f"{clean_prefix}_{uuid.uuid4().hex}"


def dumps_json(value: Any) -> str:
    """Serialize JSON fields consistently.

    Non-serializable values are converted to a small diagnostic object rather
    than crashing repository writes.
    """

    try:
        return json.dumps(
            value if value is not None else {},
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        )
    except (TypeError, ValueError):
        logger.warning("Non-serializable JSON field encountered; storing repr.")
        return json.dumps(
            {"__unserializable__": repr(value)},
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        )


def loads_json(value: str | bytes | None, fallback: Any) -> Any:
    """Deserialize a JSON field with safe fallback for damaged values."""

    if value in (None, ""):
        return deepcopy(fallback)
    try:
        return json.loads(value)
    except (TypeError, json.JSONDecodeError):
        logger.warning("Damaged JSON field encountered; using fallback.")
        return deepcopy(fallback)


def loads_json_dict(value: str | bytes | None) -> JsonDict:
    parsed = loads_json(value, {})
    return parsed if isinstance(parsed, dict) else {}


def loads_json_list(value: str | bytes | None) -> JsonList:
    parsed = loads_json(value, [])
    return parsed if isinstance(parsed, list) else []


def bool_to_int(value: bool | None) -> int:
    return 1 if bool(value) else 0


def int_to_bool(value: Any) -> bool:
    return bool(value)


@dataclass(slots=True)
class InteractionEvent:
    event_id: str = field(default_factory=lambda: new_id("interaction"))
    session_id: str = ""
    timestamp: str = field(default_factory=utc_now_iso)
    user_intent: str = ""
    task_type: str = ""
    project_id: str | None = None
    input_summary: str = ""
    output_summary: str = ""
    result_status: str = "unknown"
    source: str = "unknown"
    privacy_level: str = "normal"
    metadata: JsonDict = field(default_factory=dict)
    created_at: str = field(default_factory=utc_now_iso)


@dataclass(slots=True)
class ToolEvent:
    event_id: str = field(default_factory=lambda: new_id("tool"))
    interaction_id: str = ""
    sequence_index: int = 0
    tool_name: str = ""
    tool_action: str = ""
    arguments_summary: str = ""
    result_summary: str = ""
    started_at: str = field(default_factory=utc_now_iso)
    finished_at: str | None = None
    success: bool = False
    error_type: str = ""
    metadata: JsonDict = field(default_factory=dict)
    created_at: str = field(default_factory=utc_now_iso)


@dataclass(slots=True)
class ProjectContext:
    project_id: str = field(default_factory=lambda: new_id("project"))
    project_name: str = ""
    description: str = ""
    keywords: list[str] = field(default_factory=list)
    status: str = "observed"
    current_stage: str = ""
    first_seen_at: str = field(default_factory=utc_now_iso)
    last_active_at: str = field(default_factory=utc_now_iso)
    confidence: float = 0.0
    evidence_ids: list[str] = field(default_factory=list)
    metadata: JsonDict = field(default_factory=dict)


@dataclass(slots=True)
class PreferenceFact:
    fact_id: str = field(default_factory=lambda: new_id("fact"))
    category: str = ""
    fact: str = ""
    confidence: float = 0.0
    frequency: int = 1
    first_seen_at: str = field(default_factory=utc_now_iso)
    last_seen_at: str = field(default_factory=utc_now_iso)
    evidence_ids: list[str] = field(default_factory=list)
    source: str = "unknown"
    confirmed_by_user: bool = False
    status: str = "active"
    metadata: JsonDict = field(default_factory=dict)


@dataclass(slots=True)
class WorkflowPattern:
    pattern_id: str = field(default_factory=lambda: new_id("workflow"))
    name: str = ""
    trigger_intents: list[str] = field(default_factory=list)
    tool_sequence: list[dict[str, Any]] = field(default_factory=list)
    input_pattern: JsonDict = field(default_factory=dict)
    output_pattern: JsonDict = field(default_factory=dict)
    frequency: int = 0
    success_rate: float = 0.0
    last_seen_at: str = field(default_factory=utc_now_iso)
    confidence: float = 0.0
    covered_by_skill: bool = False
    metadata: JsonDict = field(default_factory=dict)


@dataclass(slots=True)
class SkillCandidate:
    candidate_id: str = field(default_factory=lambda: new_id("candidate"))
    name: str = ""
    problem: str = ""
    evidence_ids: list[str] = field(default_factory=list)
    frequency: int = 0
    estimated_value: float = 0.0
    existing_skill_match: str = ""
    score: float = 0.0
    status: str = "candidate"
    created_at: str = field(default_factory=utc_now_iso)
    updated_at: str = field(default_factory=utc_now_iso)
    metadata: JsonDict = field(default_factory=dict)


@dataclass(slots=True)
class SkillUsageEvent:
    usage_id: str = field(default_factory=lambda: new_id("usage"))
    skill_name: str = ""
    skill_version: str = ""
    trigger_reason: str = ""
    task_id: str = ""
    success: bool = False
    user_modified_result: bool = False
    user_retried: bool = False
    fallback_used: bool = False
    error_type: str = ""
    duration: float = 0.0
    timestamp: str = field(default_factory=utc_now_iso)
    metadata: JsonDict = field(default_factory=dict)


@dataclass(slots=True)
class SkillEvalRun:
    eval_id: str = field(default_factory=lambda: new_id("eval"))
    skill_name: str = ""
    skill_version: str = ""
    test_case_id: str = ""
    expected_result: str = ""
    actual_result: str = ""
    score: float = 0.0
    failure_reason: str = ""
    timestamp: str = field(default_factory=utc_now_iso)
    metadata: JsonDict = field(default_factory=dict)
