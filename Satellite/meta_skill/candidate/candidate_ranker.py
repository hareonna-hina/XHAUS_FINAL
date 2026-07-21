"""Explainable Skill Candidate scoring."""

from __future__ import annotations

from dataclasses import dataclass, field
from math import exp

from .candidate_policy import CandidatePolicyConfig, CandidateScoringWeights, Recommendation
from .duplicate_checker import DuplicateCheckResult
from .workflow_miner import WorkflowPatternDraft


@dataclass(slots=True)
class CandidateScore:
    score: float
    recommendation: Recommendation
    status: str
    breakdown: dict[str, float] = field(default_factory=dict)
    reasons: list[str] = field(default_factory=list)
    permission_risk: float = 0.0
    failure_risk: float = 0.0
    input_output_stability: float = 0.0
    verifiability: float = 0.0
    estimated_value: float = 0.0


def score_candidate(
    pattern: WorkflowPatternDraft,
    duplicate: DuplicateCheckResult,
    *,
    policy: CandidatePolicyConfig = CandidatePolicyConfig(),
    weights: CandidateScoringWeights = CandidateScoringWeights(),
    explicit_user_request: bool = False,
) -> CandidateScore:
    frequency_score = _saturating(pattern.frequency, 4.0)
    automation_value = min(len(pattern.tool_sequence) / 4.0, 1.0)
    stability = _stability(pattern)
    user_benefit = min((pattern.frequency * max(len(pattern.tool_sequence), 1)) / 12.0, 1.0)
    verifiability = _verifiability(pattern)
    project_repetition = 1.0 if pattern.project_id else 0.45
    success_score = pattern.success_rate
    permission_risk = _permission_risk(pattern)
    failure_risk = max(0.0, 1.0 - pattern.success_rate)
    overlap_penalty = duplicate.overlap_score

    positive = (
        frequency_score * weights.frequency_score
        + automation_value * weights.automation_value
        + stability * weights.input_output_stability
        + user_benefit * weights.user_benefit
        + verifiability * weights.verifiability
        + project_repetition * weights.project_repetition
        + success_score * weights.success_score
    )
    penalties = (
        overlap_penalty * weights.existing_skill_overlap_penalty
        + permission_risk * weights.permission_risk_penalty
        + failure_risk * weights.failure_risk_penalty
    )
    final_score = round(max(positive - penalties, 0.0), 3)
    breakdown = {
        "frequency_score": round(frequency_score, 3),
        "automation_value": round(automation_value, 3),
        "input_output_stability": round(stability, 3),
        "user_benefit": round(user_benefit, 3),
        "verifiability": round(verifiability, 3),
        "project_repetition": round(project_repetition, 3),
        "success_score": round(success_score, 3),
        "existing_skill_overlap_penalty": round(overlap_penalty, 3),
        "permission_risk_penalty": round(permission_risk, 3),
        "failure_risk_penalty": round(failure_risk, 3),
        "positive_total": round(positive, 3),
        "penalty_total": round(penalties, 3),
    }
    recommendation, status, reasons = _recommendation(
        pattern,
        duplicate,
        final_score,
        permission_risk,
        failure_risk,
        stability,
        verifiability,
        policy=policy,
        explicit_user_request=explicit_user_request,
    )
    return CandidateScore(
        score=final_score,
        recommendation=recommendation,
        status=status,
        breakdown=breakdown,
        reasons=reasons,
        permission_risk=round(permission_risk, 3),
        failure_risk=round(failure_risk, 3),
        input_output_stability=round(stability, 3),
        verifiability=round(verifiability, 3),
        estimated_value=round((automation_value + user_benefit + frequency_score) / 3.0, 3),
    )


def _recommendation(
    pattern: WorkflowPatternDraft,
    duplicate: DuplicateCheckResult,
    score: float,
    permission_risk: float,
    failure_risk: float,
    stability: float,
    verifiability: float,
    *,
    policy: CandidatePolicyConfig,
    explicit_user_request: bool,
) -> tuple[Recommendation, str, list[str]]:
    reasons: list[str] = []
    min_frequency = (
        policy.explicit_user_request_min_frequency
        if explicit_user_request
        else policy.min_candidate_frequency
    )
    if pattern.frequency < min_frequency:
        return Recommendation.KEEP_OBSERVING, "observed", ["not enough repeated evidence"]
    if not pattern.tool_sequence and not explicit_user_request:
        return (
            Recommendation.KEEP_OBSERVING,
            "observed",
            ["no executable tool sequence captured; keep observing before proposing a Skill"],
        )
    if stability < 0.35:
        return Recommendation.KEEP_OBSERVING, "observed", ["input/output shape is unstable"]
    if verifiability < 0.35:
        return Recommendation.REJECT, "rejected", ["success criteria are hard to verify"]
    if permission_risk >= policy.high_permission_risk:
        return Recommendation.REJECT, "rejected", ["permission risk is high"]
    if failure_risk >= policy.high_failure_risk:
        return Recommendation.KEEP_OBSERVING, "observed", ["failure rate is too high"]
    if duplicate.recommended_action == Recommendation.COMPOSE_EXISTING:
        return Recommendation.COMPOSE_EXISTING, "covered_by_existing_skill", [duplicate.overlap_reason]
    if duplicate.recommended_action == Recommendation.UPGRADE_EXISTING:
        if score >= policy.min_upgrade_score:
            return Recommendation.UPGRADE_EXISTING, "candidate", [duplicate.overlap_reason]
        return Recommendation.KEEP_OBSERVING, "observed", [duplicate.overlap_reason]
    if duplicate.overlap_score >= policy.max_full_overlap_score:
        return Recommendation.KEEP_OBSERVING, "covered_by_existing_skill", [duplicate.overlap_reason]
    if score >= policy.min_create_score:
        return Recommendation.CREATE_NEW, "candidate", ["repeated, valuable, verifiable workflow"]
    return Recommendation.KEEP_OBSERVING, "observed", ["score below creation threshold"]


def _stability(pattern: WorkflowPatternDraft) -> float:
    input_avg = float(pattern.input_pattern.get("avg_input_chars") or 0.0)
    output_avg = float(pattern.output_pattern.get("avg_output_chars") or 0.0)
    shape_bonus = 0.4 if pattern.input_pattern.get("task_labels") else 0.0
    output_bonus = 0.3 if output_avg > 10 else 0.1
    length_bonus = 0.3 if input_avg > 8 else 0.15
    return min(shape_bonus + output_bonus + length_bonus, 1.0)


def _verifiability(pattern: WorkflowPatternDraft) -> float:
    tools = [step["tool"] for step in pattern.tool_sequence]
    if "run_test" in tools:
        return 1.0
    if pattern.output_pattern.get("mentions_tests"):
        return 0.85
    if any(tool in tools for tool in ("summarize", "format_output", "extract_sections")):
        return 0.68
    if pattern.task_label in {"creative_writing", "general"}:
        return 0.25
    return 0.55


def _permission_risk(pattern: WorkflowPatternDraft) -> float:
    tools = {step["tool"] for step in pattern.tool_sequence}
    risk = 0.0
    if "shell" in tools:
        risk += 0.35
    if "edit_file" in tools:
        risk += 0.18
    text = " ".join(pattern.trigger_intents).lower()
    if any(word in text for word in ("delete", "rm -rf", "credential", "token", "secret", "权限")):
        risk += 0.5
    return min(risk, 1.0)


def _saturating(value: int, saturation: float) -> float:
    if value <= 0:
        return 0.0
    return 1.0 - exp(-float(value) / saturation)
