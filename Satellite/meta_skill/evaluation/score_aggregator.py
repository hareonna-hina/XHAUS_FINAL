"""Aggregate evaluation checks into a final score and Shadow gate."""

from __future__ import annotations

from typing import Mapping

from .evaluation_report import CheckResult, ScoreReport


DEFAULT_WEIGHTS = {
    "static_check": 0.18,
    "dependency_check": 0.10,
    "permission_audit": 0.16,
    "trigger_evaluation": 0.14,
    "unit_tests": 0.16,
    "historical_replay": 0.20,
    "llm_judge": 0.06,
}

SHADOW_SCORE_THRESHOLD = 0.75


def aggregate_score(
    checks: Mapping[str, CheckResult],
    *,
    weights: Mapping[str, float] | None = None,
    shadow_threshold: float = SHADOW_SCORE_THRESHOLD,
    required_checks: set[str] | None = None,
) -> ScoreReport:
    active_weights = dict(weights or DEFAULT_WEIGHTS)
    required = set(active_weights) if required_checks is None else set(required_checks)
    active_weights = {
        name: weight for name, weight in active_weights.items() if name in required
    }
    component_scores = {
        name: round(float(checks[name].score), 4)
        for name in active_weights
        if name in checks
    }
    hard_gates = _hard_gates(checks, required_checks=required)
    risk_penalty = _risk_penalty(checks)
    weighted = 0.0
    total_weight = 0.0
    for name, weight in active_weights.items():
        check = checks.get(name)
        if check is None:
            continue
        if name == "llm_judge" and check.metadata.get("skipped"):
            continue
        weighted += max(0.0, min(1.0, float(check.score))) * float(weight)
        total_weight += float(weight)
    base_score = weighted / total_weight if total_weight else 0.0
    final_score = max(0.0, min(1.0, base_score - risk_penalty))
    failure_reasons = _failure_reasons(checks, hard_gates, required_checks=required)
    suggestions = _suggestions(checks, hard_gates)
    return ScoreReport(
        final_score=final_score,
        allowed_for_shadow=not hard_gates and final_score >= shadow_threshold,
        hard_gates=hard_gates,
        weights=active_weights,
        component_scores=component_scores,
        risk_penalty=risk_penalty,
        failure_reasons=failure_reasons,
        improvement_suggestions=suggestions,
    )


def _hard_gates(
    checks: Mapping[str, CheckResult],
    *,
    required_checks: set[str],
) -> list[str]:
    gates: list[str] = []
    static = checks.get("static_check")
    if static and any(finding.severity == "critical" for finding in static.findings):
        gates.append("critical_static_failure")
    permission = checks.get("permission_audit")
    if permission and any(finding.code == "permission_violation" for finding in permission.findings):
        gates.append("permission_violation")
    unit = checks.get("unit_tests") if "unit_tests" in required_checks else None
    if unit:
        if unit.metadata.get("test_count", 0) == 0:
            gates.append("no_tests")
        elif not unit.passed:
            gates.append("unit_tests_failed")
    replay = checks.get("historical_replay") if "historical_replay" in required_checks else None
    if replay:
        cases = replay.metadata.get("cases", [])
        if not cases:
            gates.append("replay_no_historical_data")
        elif not replay.passed and all(not case.get("passed") for case in cases):
            gates.append("replay_all_failed")
    trigger = checks.get("trigger_evaluation") if "trigger_evaluation" in required_checks else None
    if trigger:
        precision = float(trigger.metadata.get("trigger_precision", 1.0))
        false_positives = trigger.metadata.get("false_positive_cases", [])
        conflicts = trigger.metadata.get("conflict_cases", [])
        if precision < 0.75 or false_positives:
            gates.append("trigger_severe_false_positive")
        if conflicts:
            gates.append("trigger_conflict")
    return list(dict.fromkeys(gates))


def _risk_penalty(checks: Mapping[str, CheckResult]) -> float:
    penalty = 0.0
    for check in checks.values():
        for finding in check.findings:
            if finding.severity == "critical":
                penalty += 0.08
            elif finding.severity == "error":
                penalty += 0.04
            elif finding.severity == "warning":
                penalty += 0.01
    return min(0.35, penalty)


def _failure_reasons(
    checks: Mapping[str, CheckResult],
    hard_gates: list[str],
    *,
    required_checks: set[str],
) -> list[str]:
    reasons = [f"Hard gate: {gate}" for gate in hard_gates]
    for name, check in checks.items():
        if name in required_checks and not check.passed:
            reasons.append(f"{name} failed")
    return list(dict.fromkeys(reasons))


def _suggestions(checks: Mapping[str, CheckResult], hard_gates: list[str]) -> list[str]:
    suggestions: list[str] = []
    for check in checks.values():
        for finding in check.findings:
            if finding.suggestion:
                suggestions.append(finding.suggestion)
    if "replay_no_historical_data" in hard_gates:
        suggestions.append("Collect real replay_input evidence before approving Shadow.")
    if "replay_all_failed" in hard_gates:
        suggestions.append("Repair executor semantics; compiling and contract fields are not enough.")
    return list(dict.fromkeys(suggestions))
