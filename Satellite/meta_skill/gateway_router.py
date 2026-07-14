"""Deterministic capability routing for the Satellite lifecycle.

The Gateway is deliberately provider-neutral: it selects an execution path from
structured Context, Candidate, and existing-Skill signals.  Skill generation,
Cognition changes, and LLM calls belong to later, independently testable stages.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Iterable, Mapping, Sequence

logger = logging.getLogger(__name__)


class CapabilityDecisionType(str, Enum):
    DIRECT_RESPONSE = "DIRECT_RESPONSE"
    USE_EXISTING_SKILL = "USE_EXISTING_SKILL"
    COMPOSE_EXISTING_SKILLS = "COMPOSE_EXISTING_SKILLS"
    RECORD_WORKFLOW_ONLY = "RECORD_WORKFLOW_ONLY"
    PROPOSE_NEW_SKILL = "PROPOSE_NEW_SKILL"
    UPGRADE_EXISTING_SKILL = "UPGRADE_EXISTING_SKILL"
    FALLBACK_TO_GENERAL_AGENT = "FALLBACK_TO_GENERAL_AGENT"


@dataclass(slots=True)
class CapabilityDecision:
    decision: CapabilityDecisionType
    reason: str
    confidence: float
    evidence_ids: list[str] = field(default_factory=list)
    matched_skills: list[str] = field(default_factory=list)
    candidate_id: str | None = None
    selected_skills: list[str] = field(default_factory=list)
    fallback_reason: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)
    timestamp: str = field(
        default_factory=lambda: datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    )

    def as_dict(self) -> dict[str, Any]:
        return {
            "decision": self.decision.value,
            "reason": self.reason,
            "confidence": self.confidence,
            "evidence_ids": list(self.evidence_ids),
            "matched_skills": list(self.matched_skills),
            "candidate_id": self.candidate_id,
            "selected_skills": list(self.selected_skills),
            "fallback_reason": self.fallback_reason,
            "metadata": dict(self.metadata),
            "timestamp": self.timestamp,
        }

    def to_dict(self) -> dict[str, Any]:
        return self.as_dict()


@dataclass(slots=True)
class _SkillHit:
    name: str
    score: float
    description: str = ""
    tier: str = "user"


@dataclass(slots=True)
class _CandidateView:
    candidate_id: str | None
    recommendation: str
    status: str
    score: float
    frequency: int
    evidence_ids: list[str]
    permission_risk: float
    failure_risk: float
    matched_skills: list[str]
    overlap_score: float
    metadata: dict[str, Any]


def decide_capability(
    user_request: str,
    *,
    context_snapshot: Any | None = None,
    workflow_patterns: Sequence[Any] | None = None,
    candidates: Sequence[Any] | Any | None = None,
    skill_registry: Any | None = None,
    skill_roots: Iterable[Any] | None = None,
    skill_usage_records: Sequence[Any] | None = None,
    skill_failure_records: Sequence[Any] | None = None,
    explicit_create_skill: bool | None = None,
    min_existing_skill_score: float = 1.0,
) -> CapabilityDecision:
    """Select a capability path without generating or mutating any Skill."""

    try:
        decision = _decide_capability(
            user_request=user_request,
            context_snapshot=context_snapshot,
            workflow_patterns=workflow_patterns or (),
            candidates=_as_sequence(candidates),
            skill_registry=skill_registry,
            skill_roots=skill_roots,
            skill_usage_records=skill_usage_records or (),
            skill_failure_records=skill_failure_records or (),
            explicit_create_skill=explicit_create_skill,
            min_existing_skill_score=min_existing_skill_score,
        )
    except Exception as exc:  # Gateway degradation must not block the user path.
        logger.warning("gateway capability decision degraded: %s", type(exc).__name__)
        decision = CapabilityDecision(
            decision=CapabilityDecisionType.FALLBACK_TO_GENERAL_AGENT,
            reason="Gateway dependency failed; continue with the general agent.",
            confidence=0.0,
            evidence_ids=["gateway_fallback"],
            fallback_reason=type(exc).__name__,
            metadata={"error_type": type(exc).__name__},
        )
    logger.info("gateway_capability_decision=%s", json.dumps(decision.as_dict(), ensure_ascii=False))
    return decision


def _decide_capability(
    *,
    user_request: str,
    context_snapshot: Any | None,
    workflow_patterns: Sequence[Any],
    candidates: list[Any],
    skill_registry: Any | None,
    skill_roots: Iterable[Any] | None,
    skill_usage_records: Sequence[Any],
    skill_failure_records: Sequence[Any],
    explicit_create_skill: bool | None,
    min_existing_skill_score: float,
) -> CapabilityDecision:
    request = str(user_request or "").strip()
    if _is_degraded(context_snapshot):
        return CapabilityDecision(
            decision=CapabilityDecisionType.FALLBACK_TO_GENERAL_AGENT,
            reason="Context is degraded; continue with the general agent.",
            confidence=0.0,
            evidence_ids=["context_degraded"],
            fallback_reason="Context Engine degraded",
            metadata={"component": "context"},
        )

    evidence = _snapshot_evidence_ids(context_snapshot) or ["current_request"]
    explicit = (
        bool(explicit_create_skill)
        if explicit_create_skill is not None
        else is_explicit_skill_request(request)
    )
    hits = _match_existing_skills(
        request,
        skill_registry=skill_registry,
        skill_roots=skill_roots,
        min_score=min_existing_skill_score,
    )
    hit_names = [hit.name for hit in hits]
    views = sorted(
        (_candidate_view(item) for item in candidates),
        key=lambda item: (item.score, item.frequency),
        reverse=True,
    )
    best = views[0] if views else None
    if best:
        evidence = _dedupe([*evidence, *best.evidence_ids])
    candidate_matches = best.matched_skills if best else []
    matched = _dedupe([*hit_names, *candidate_matches])

    if best and _candidate_is_covered(best) and matched:
        return CapabilityDecision(
            decision=CapabilityDecisionType.USE_EXISTING_SKILL,
            reason="Existing Skill coverage is high; avoid a duplicate Skill.",
            confidence=max(0.72, min(0.95, best.overlap_score or best.score)),
            evidence_ids=evidence,
            matched_skills=matched,
            candidate_id=best.candidate_id,
            selected_skills=matched[:1],
            metadata=_candidate_metadata(best, explicit),
        )

    failing = _failing_skill(
        matched,
        skill_usage_records=skill_usage_records,
        skill_failure_records=skill_failure_records,
    )
    if failing or (best and best.recommendation == "UPGRADE_EXISTING"):
        target = failing or (candidate_matches or hit_names or [""])[0]
        return CapabilityDecision(
            decision=CapabilityDecisionType.UPGRADE_EXISTING_SKILL,
            reason="An overlapping Skill has failure or extension signals.",
            confidence=0.76 if failing else max(0.60, best.score if best else 0.60),
            evidence_ids=evidence,
            matched_skills=matched,
            candidate_id=best.candidate_id if best else None,
            selected_skills=[target] if target else [],
            metadata=_candidate_metadata(best, explicit),
        )

    compose_names = candidate_matches[:2] if len(candidate_matches) >= 2 else hit_names[:2]
    if len(compose_names) >= 2 and (
        (best and best.recommendation == "COMPOSE_EXISTING") or _looks_like_composition(request)
    ):
        return CapabilityDecision(
            decision=CapabilityDecisionType.COMPOSE_EXISTING_SKILLS,
            reason="Multiple existing Skills can be composed for this request.",
            confidence=max(0.58, min(0.86, best.score if best else 0.70)),
            evidence_ids=_dedupe([*evidence, *(f"skill:{name}" for name in compose_names)]),
            matched_skills=matched,
            candidate_id=best.candidate_id if best else None,
            selected_skills=compose_names,
            metadata={
                "execution_order": compose_names,
                "request_summary": request[:180],
            },
        )

    if hits and not explicit:
        return CapabilityDecision(
            decision=CapabilityDecisionType.USE_EXISTING_SKILL,
            reason="A registered Skill clearly matches the request.",
            confidence=min(0.92, 0.62 + hits[0].score / 40.0),
            evidence_ids=_dedupe([*evidence, f"skill:{hits[0].name}"]),
            matched_skills=hit_names,
            selected_skills=[hits[0].name],
            metadata={"skill_score": hits[0].score, "tier": hits[0].tier},
        )

    high_risk = bool(best and (best.permission_risk >= 0.70 or best.failure_risk >= 0.55))
    if explicit:
        if hits:
            return CapabilityDecision(
                decision=CapabilityDecisionType.USE_EXISTING_SKILL,
                reason="An existing Skill already covers the explicit request.",
                confidence=min(0.90, 0.62 + hits[0].score / 40.0),
                evidence_ids=_dedupe([*evidence, f"skill:{hits[0].name}"]),
                matched_skills=hit_names,
                selected_skills=[hits[0].name],
                metadata={"explicit_create_skill": True},
            )
        if high_risk:
            return _record_only(best, evidence, matched, "Risk is too high for a Skill proposal.")
        return CapabilityDecision(
            decision=CapabilityDecisionType.PROPOSE_NEW_SKILL,
            reason="The user explicitly requested a reusable Skill.",
            confidence=max(0.62, min(0.88, best.score if best else 0.64)),
            evidence_ids=evidence,
            candidate_id=best.candidate_id if best else None,
            metadata=_candidate_metadata(best, True),
        )

    if best:
        if high_risk:
            return _record_only(best, evidence, matched, "Risk signals require more observation.")
        if best.recommendation == "CREATE_NEW" and best.status in {"candidate", "approved_for_spec"}:
            return CapabilityDecision(
                decision=CapabilityDecisionType.PROPOSE_NEW_SKILL,
                reason="A stable Candidate has enough evidence and no full existing coverage.",
                confidence=max(0.66, min(0.90, best.score)),
                evidence_ids=evidence,
                matched_skills=matched,
                candidate_id=best.candidate_id,
                metadata=_candidate_metadata(best, False),
            )
        return _record_only(best, evidence, matched, "Evidence is not strong enough for a Skill.")

    if workflow_patterns:
        pattern_evidence = [
            evidence_id
            for pattern in workflow_patterns
            for evidence_id in _strings(_read(pattern, "evidence_ids", []))
        ]
        return CapabilityDecision(
            decision=CapabilityDecisionType.RECORD_WORKFLOW_ONLY,
            reason="Workflow evidence exists, but no actionable Candidate is ready.",
            confidence=0.50,
            evidence_ids=_dedupe([*evidence, *pattern_evidence]),
            metadata={"workflow_pattern_count": len(workflow_patterns)},
        )

    return CapabilityDecision(
        decision=CapabilityDecisionType.DIRECT_RESPONSE,
        reason="No existing Skill or mature Candidate is needed.",
        confidence=0.60,
        evidence_ids=evidence,
        metadata={"explicit_create_skill": False},
    )


def is_explicit_skill_request(request: str) -> bool:
    text = str(request or "").lower()
    return any(
        marker in text
        for marker in (
            "创建一个 skill",
            "创建 skill",
            "新建 skill",
            "生成 skill",
            "做成 skill",
            "封装成 skill",
            "create a skill",
            "make a skill",
            "build a skill",
        )
    )


def _record_only(
    candidate: _CandidateView,
    evidence: list[str],
    matched: list[str],
    reason: str,
) -> CapabilityDecision:
    return CapabilityDecision(
        decision=CapabilityDecisionType.RECORD_WORKFLOW_ONLY,
        reason=reason,
        confidence=0.55,
        evidence_ids=evidence,
        matched_skills=matched,
        candidate_id=candidate.candidate_id,
        metadata=_candidate_metadata(candidate, False),
    )


def _match_existing_skills(
    request: str,
    *,
    skill_registry: Any | None,
    skill_roots: Iterable[Any] | None,
    min_score: float,
) -> list[_SkillHit]:
    registry = skill_registry
    if registry is None and skill_roots is not None:
        from skill_gateway import SkillGateway

        registry = SkillGateway(roots=skill_roots, min_score=min_score)
        registry.discover()
    if registry is None:
        return []
    raw_hits = registry.match(request)
    hits: list[_SkillHit] = []
    for raw in raw_hits:
        record, score = (raw[0], raw[1]) if isinstance(raw, tuple) else (raw, _read(raw, "score", 0.0))
        value = float(score or 0.0)
        if value < min_score:
            continue
        hits.append(
            _SkillHit(
                name=str(_read(record, "name", "")).strip(),
                score=value,
                description=str(_read(record, "description", "")),
                tier=str(_read(record, "tier", "user")),
            )
        )
    return sorted((hit for hit in hits if hit.name), key=lambda hit: hit.score, reverse=True)


def _candidate_view(item: Any) -> _CandidateView:
    duplicate = _read(item, "duplicate", None)
    matched = []
    for overlap in _read(duplicate, "matched_skills", []) or []:
        name = str(_read(overlap, "skill_name", _read(overlap, "name", ""))).strip()
        if name:
            matched.append(name)
    matched.extend(part.strip() for part in str(_read(item, "existing_skill_match", "")).split(",") if part.strip())
    return _CandidateView(
        candidate_id=_optional_text(_read(item, "candidate_id", None)),
        recommendation=_enum_text(_read(item, "recommendation", "")),
        status=_enum_text(_read(item, "status", "")),
        score=_float(_read(item, "score", 0.0)),
        frequency=int(_float(_read(item, "frequency", 0))),
        evidence_ids=_strings(_read(item, "evidence_ids", [])),
        permission_risk=_float(_read(item, "permission_risk", 0.0)),
        failure_risk=_float(_read(item, "failure_risk", 0.0)),
        matched_skills=_dedupe(matched),
        overlap_score=_float(_read(duplicate, "overlap_score", 0.0)),
        metadata={
            "candidate_name": str(_read(item, "name", "")),
            "reasons": list(_read(item, "reasons", []) or []),
            "scoring_breakdown": dict(_read(item, "scoring_breakdown", {}) or {}),
        },
    )


def _candidate_is_covered(candidate: _CandidateView) -> bool:
    return candidate.status == "covered_by_existing_skill" or candidate.overlap_score >= 0.82


def _failing_skill(
    names: Sequence[str],
    *,
    skill_usage_records: Sequence[Any],
    skill_failure_records: Sequence[Any],
) -> str | None:
    for name in names:
        total = failures = 0
        for record in skill_usage_records:
            if str(_read(record, "skill_name", "")) != name:
                continue
            total += 1
            if _read(record, "success", None) is False:
                failures += 1
        explicit_failures = sum(
            1 for record in skill_failure_records if str(_read(record, "skill_name", "")) == name
        )
        total += explicit_failures
        failures += explicit_failures
        if total and failures / total >= 0.50:
            return name
    return None


def _candidate_metadata(candidate: _CandidateView | None, explicit: bool) -> dict[str, Any]:
    if candidate is None:
        return {"explicit_create_skill": explicit, "next_step": "create_or_select_skill_candidate"}
    return {
        **candidate.metadata,
        "recommendation": candidate.recommendation,
        "status": candidate.status,
        "frequency": candidate.frequency,
        "score": candidate.score,
        "permission_risk": candidate.permission_risk,
        "failure_risk": candidate.failure_risk,
        "overlap_score": candidate.overlap_score,
        "explicit_create_skill": explicit,
    }


def _snapshot_evidence_ids(snapshot: Any | None) -> list[str]:
    if snapshot is None:
        return []
    evidence = _strings(_read(_read(snapshot, "current_focus", None), "evidence_ids", []))
    for key in ("active_projects", "stable_interests", "usage_habits", "tool_affinities"):
        for item in _read(snapshot, key, []) or []:
            evidence.extend(_strings(_read(item, "evidence_ids", [])))
    return _dedupe(evidence)


def _is_degraded(value: Any | None) -> bool:
    return bool(_read(value, "degraded", False)) if value is not None else False


def _looks_like_composition(request: str) -> bool:
    text = request.lower()
    return any(marker in text for marker in ("组合", "串起来", "先", "然后", "再", "compose", "combine", "pipeline", "workflow", "then"))


def _as_sequence(value: Sequence[Any] | Any | None) -> list[Any]:
    if value is None:
        return []
    if isinstance(value, Sequence) and not isinstance(value, (str, bytes)):
        return list(value)
    return [value]


def _read(value: Any, key: str, default: Any = None) -> Any:
    if value is None:
        return default
    if isinstance(value, Mapping):
        return value.get(key, default)
    return getattr(value, key, default)


def _float(value: Any) -> float:
    try:
        return float(value or 0.0)
    except (TypeError, ValueError):
        return 0.0


def _enum_text(value: Any) -> str:
    return str(getattr(value, "value", value) or "").rsplit(".", 1)[-1]


def _optional_text(value: Any) -> str | None:
    text = str(value or "").strip()
    return text or None


def _strings(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [value] if value else []
    return [str(item) for item in value if str(item)]


def _dedupe(items: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    result: list[str] = []
    for item in items:
        text = str(item).strip()
        if text and text not in seen:
            seen.add(text)
            result.append(text)
    return result
