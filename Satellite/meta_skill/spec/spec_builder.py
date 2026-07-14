"""Build SkillSpec objects from approved Candidates or explicit user requests."""

from __future__ import annotations

from typing import Any, Iterable, Mapping

from .skill_spec import (
    EvalCase,
    ExistingSkillRelationship,
    RelationshipType,
    RollbackPolicy,
    SkillSpec,
    SuccessCriteria,
)
from .spec_enricher import (
    build_default_anti_triggers,
    build_default_inputs,
    build_default_outputs,
    build_default_triggers,
    build_permissions_from_tools,
    build_tool_requirements,
    build_workflow_steps,
    candidate_get,
    display_name_from_slug,
    extract_tools_from_candidate,
    slugify_skill_name,
)


def build_spec_from_candidate(
    candidate: Any,
    *,
    gateway_decision: Any | None = None,
    user_request: str = "",
    context_snapshot: Any | None = None,
    available_tools: Iterable[str] | None = None,
    existing_skill_match: Mapping[str, Any] | None = None,
    permission_context: Mapping[str, Any] | None = None,
) -> SkillSpec:
    """Create a SkillSpec from an approved Skill Candidate.

    The builder is deterministic and deliberately conservative. It does not
    call LLMs and does not write Skill packages.
    """

    name_source = str(candidate_get(candidate, "name", "") or user_request or "candidate-skill")
    name = slugify_skill_name(name_source.replace("Automate ", ""))
    problem = str(candidate_get(candidate, "problem", "") or user_request or name_source)
    evidence_ids = _collect_evidence(candidate, gateway_decision, fallback="candidate_evidence")
    tools = extract_tools_from_candidate(candidate, available_tools=available_tools)
    relationship = _relationship_for(
        gateway_decision=gateway_decision,
        candidate=candidate,
        tools=tools,
        existing_skill_match=existing_skill_match,
    )
    spec = _build_spec(
        name=name,
        display_name=display_name_from_slug(name),
        problem=problem,
        rationale=_candidate_rationale(candidate, gateway_decision),
        evidence_ids=evidence_ids,
        user_request=user_request,
        tools=tools,
        relationship=relationship,
        context_snapshot=context_snapshot,
        permission_context=permission_context,
        metadata={
            "source": "skill_candidate",
            "candidate_id": candidate_get(candidate, "candidate_id", None),
            "candidate_score": candidate_get(candidate, "score", None),
            "candidate_recommendation": str(candidate_get(candidate, "recommendation", "")),
            "source_pattern_id": candidate_get(candidate, "source_pattern_id", None),
            "scoring_breakdown": candidate_get(candidate, "scoring_breakdown", {}) or {},
        },
    )
    return spec


def build_spec_from_explicit_request(
    user_request: str,
    *,
    gateway_decision: Any | None = None,
    context_snapshot: Any | None = None,
    available_tools: Iterable[str] | None = None,
    existing_skill_match: Mapping[str, Any] | None = None,
    permission_context: Mapping[str, Any] | None = None,
    name_hint: str | None = None,
) -> SkillSpec:
    """Create a SkillSpec from an explicit user request to create a Skill."""

    name = slugify_skill_name(name_hint or user_request or "explicit-skill")
    evidence_ids = _collect_evidence(None, gateway_decision, fallback="explicit_request")
    tools = list(available_tools or [])
    relationship = _relationship_for(
        gateway_decision=gateway_decision,
        candidate=None,
        tools=tools,
        existing_skill_match=existing_skill_match,
        default=RelationshipType.NEW,
    )
    return _build_spec(
        name=name,
        display_name=display_name_from_slug(name),
        problem=user_request,
        rationale=_gateway_reason(gateway_decision) or "User explicitly requested a reusable SkillSpec.",
        evidence_ids=evidence_ids,
        user_request=user_request,
        tools=tools,
        relationship=relationship,
        context_snapshot=context_snapshot,
        permission_context=permission_context,
        metadata={
            "source": "explicit_user_request",
            "explicit_create_skill": True,
        },
    )


def _build_spec(
    *,
    name: str,
    display_name: str,
    problem: str,
    rationale: str,
    evidence_ids: list[str],
    user_request: str,
    tools: list[str],
    relationship: ExistingSkillRelationship,
    context_snapshot: Any | None,
    permission_context: Mapping[str, Any] | None,
    metadata: dict[str, Any],
) -> SkillSpec:
    project_like = _contains_any(problem, user_request, words=("project", "repo", "repository", "cursor", "代码", "项目"))
    paper_like = _contains_any(problem, user_request, words=("paper", "论文", "digest", "文献"))
    cursor_plan = _contains_any(problem, user_request, words=("cursor", "修改计划", "implementation plan"))
    paper_digest = _contains_any(problem, user_request, words=("paper", "论文", "digest", "文献"))
    inputs = build_default_inputs(project_like=project_like, document_like=paper_like)
    outputs = build_default_outputs(cursor_plan=cursor_plan, paper_digest=paper_digest)
    workflow = build_workflow_steps(tools)
    tool_requirements = build_tool_requirements(tools)
    permissions = build_permissions_from_tools(tools, evidence_ids)
    metadata = {
        **metadata,
        "context_preferences": _context_preferences(context_snapshot),
        "permission_context": dict(permission_context or {}),
    }

    return SkillSpec(
        name=name,
        display_name=display_name,
        version="0.1.0",
        problem=problem,
        rationale=rationale,
        evidence_ids=evidence_ids,
        triggers=build_default_triggers(name, problem, user_request),
        anti_triggers=build_default_anti_triggers(problem),
        inputs=inputs,
        outputs=outputs,
        workflow=workflow,
        tools_required=tool_requirements,
        permissions=permissions,
        dependencies=[],
        failure_handling=[
            "Return a structured error with error_type, message, and recoverable.",
            "Do not perform undeclared permissions or tools during fallback.",
        ],
        eval_cases=[
            EvalCase(
                case_id="eval_basic_contract",
                description="Validates that the SkillSpec produces all required fields for a representative input.",
                input=inputs.examples[0],
                expected_output={field: "present" for field in outputs.required_fields},
                expected_behavior=[
                    "All required output fields are present.",
                    "Errors use the declared error_schema.",
                    "No undeclared permission is used.",
                ],
                evidence_ids=evidence_ids[:3],
            )
        ],
        success_criteria=SuccessCriteria(
            required_outputs=outputs.required_fields,
            required_checks=[
                "All required output fields are present.",
                "Input validation rejects missing required fields.",
                "No undeclared permission is used.",
            ],
            forbidden_actions=["Do not install, upgrade, or delete Skills from this Spec alone."],
            tool_success_required=bool(tools),
            structured_error_required=True,
        ),
        rollback_policy=RollbackPolicy(
            triggers=[
                "Evaluation score falls below acceptance threshold.",
                "Shadow run produces repeated errors or trigger misfires.",
                "User rejects generated behavior.",
            ],
            rollback_to_version="previous",
            preserve_evidence=True,
            manual_review_required=True,
            notes="Rollback is executed by the future registry/version layer, not by Spec Builder.",
        ),
        existing_skill_relationship=relationship,
        metadata=metadata,
    )


def _relationship_for(
    *,
    gateway_decision: Any | None,
    candidate: Any | None,
    tools: list[str],
    existing_skill_match: Mapping[str, Any] | None,
    default: RelationshipType = RelationshipType.MERGE,
) -> ExistingSkillRelationship:
    selected = _coerce_str_list(_read(gateway_decision, "selected_skills", []))
    matched = _coerce_str_list(_read(gateway_decision, "matched_skills", []))
    if existing_skill_match:
        matched.extend(_coerce_str_list(existing_skill_match.get("matched_skills", [])))
        base_skill = existing_skill_match.get("base_skill") or (matched[0] if matched else None)
        relationship = RelationshipType(str(existing_skill_match.get("relationship", "extension")))
        if relationship in {RelationshipType.EXTENSION, RelationshipType.REPLACEMENT}:
            return ExistingSkillRelationship(
                relationship=relationship,
                base_skill=str(base_skill),
                base_version=str(existing_skill_match.get("base_version", "unknown")),
                upgrade_reason=str(existing_skill_match.get("upgrade_reason", "Existing Skill overlaps with this request.")),
                backward_compatibility=str(
                    existing_skill_match.get(
                        "backward_compatibility",
                        "Existing triggers and output fields must remain compatible.",
                    )
                ),
                migration_notes=str(existing_skill_match.get("migration_notes", "Evaluate before enabling upgrade.")),
                matched_skills=_dedupe(matched),
                overlap_score=float(existing_skill_match.get("overlap_score", 0.0)),
            )
    decision = str(_read(gateway_decision, "decision", "") or "")
    if decision.endswith("UPGRADE_EXISTING_SKILL") or str(candidate_get(candidate, "recommendation", "")) == "UPGRADE_EXISTING":
        base_skill = (selected or matched or [candidate_get(candidate, "existing_skill_match", "")])[0]
        return ExistingSkillRelationship(
            relationship=RelationshipType.EXTENSION,
            base_skill=str(base_skill),
            base_version="unknown",
            upgrade_reason=_gateway_reason(gateway_decision) or "Candidate recommends upgrading an existing Skill.",
            backward_compatibility="Keep existing public triggers and output contract unless evaluation proves a migration is safe.",
            migration_notes="Forge must generate an upgrade package that can be rolled back.",
            matched_skills=_dedupe(selected + matched),
            overlap_score=float(_read(gateway_decision, "metadata", {}).get("overlap_score", 0.0) or 0.0)
            if isinstance(_read(gateway_decision, "metadata", {}), Mapping)
            else 0.0,
        )
    if decision.endswith("COMPOSE_EXISTING_SKILLS"):
        skills = _dedupe(selected + matched)
        return ExistingSkillRelationship(
            relationship=RelationshipType.COMPOSITION,
            matched_skills=skills,
            overlap_score=0.0,
        )
    if len(tools) <= 1 and default == RelationshipType.MERGE:
        default = RelationshipType.NEW
    return ExistingSkillRelationship(relationship=default)


def _candidate_rationale(candidate: Any, gateway_decision: Any | None) -> str:
    reason = _gateway_reason(gateway_decision)
    candidate_reasons = candidate_get(candidate, "reasons", []) or []
    score = candidate_get(candidate, "score", None)
    parts = []
    if reason:
        parts.append(reason)
    if score is not None:
        parts.append(f"Candidate score={score}.")
    if candidate_reasons:
        parts.append(" ".join(str(item) for item in candidate_reasons[:3]))
    return " ".join(parts) or "Candidate has enough evidence to form a verifiable SkillSpec."


def _gateway_reason(gateway_decision: Any | None) -> str:
    return str(_read(gateway_decision, "reason", "") or "").strip()


def _collect_evidence(candidate: Any | None, gateway_decision: Any | None, *, fallback: str) -> list[str]:
    evidence: list[str] = []
    evidence.extend(_coerce_str_list(candidate_get(candidate, "evidence_ids", []) or []))
    evidence.extend(_coerce_str_list(_read(gateway_decision, "evidence_ids", []) or []))
    return _dedupe(evidence) or [fallback]


def _context_preferences(context_snapshot: Any | None) -> list[str]:
    if context_snapshot is None:
        return []
    habits = _read(context_snapshot, "usage_habits", []) or []
    values: list[str] = []
    for habit in habits[:3]:
        label = _read(habit, "habit", None) or _read(habit, "fact", None)
        if label:
            values.append(str(label))
    return values


def _contains_any(*values: str, words: tuple[str, ...]) -> bool:
    text = " ".join(values).lower()
    return any(word.lower() in text for word in words)


def _read(obj: Any | None, key: str, default: Any = None) -> Any:
    if obj is None:
        return default
    if isinstance(obj, Mapping):
        return obj.get(key, default)
    return getattr(obj, key, default)


def _coerce_str_list(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        return [value] if value else []
    if isinstance(value, list | tuple | set):
        return [str(item) for item in value if str(item)]
    return [str(value)]


def _dedupe(values: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for value in values:
        text = str(value).strip()
        if text and text not in seen:
            seen.add(text)
            out.append(text)
    return out
