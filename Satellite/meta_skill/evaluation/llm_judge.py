"""LLM-as-Judge boundary for Skill evaluation.

The default implementation is local and deterministic. A future caller may
inject a real judge backend, but its score must remain advisory and cannot
override hard gates from static, permission, unit-test, or replay checks.
"""

from __future__ import annotations

from typing import Any, Callable

from spec import SkillSpec

from .evaluation_report import EvaluationFinding, JudgeReport, ReplayReport


JudgeBackend = Callable[[dict[str, Any]], dict[str, Any]]


DEFAULT_RUBRIC = {
    "task_completion": "Does the Skill complete the task represented by replay evidence?",
    "output_completeness": "Are required output fields present and meaningful?",
    "spec_alignment": "Does behavior follow SkillSpec workflow and success criteria?",
    "error_handling": "Are failures structured and recoverable where required?",
    "user_preference_alignment": "Does output shape align with relevant user preferences?",
    "clarity": "Is the output understandable and actionable?",
}


def judge_skill_outputs(
    spec: SkillSpec,
    replay: ReplayReport,
    *,
    enabled: bool = False,
    backend: JudgeBackend | None = None,
) -> JudgeReport:
    if not enabled:
        return JudgeReport(
            passed=True,
            score=0.0,
            skipped=True,
            rubric=dict(DEFAULT_RUBRIC),
            metadata={"reason": "llm_judge_disabled"},
        )
    if backend is None:
        return _local_heuristic_judge(spec, replay)
    try:
        payload = {
            "rubric": DEFAULT_RUBRIC,
            "skill_name": spec.name,
            "success_criteria": spec.success_criteria.model_dump(mode="json"),
            "replay": replay.as_dict(),
        }
        raw = backend(payload)
    except Exception as exc:  # noqa: BLE001
        return JudgeReport(
            passed=False,
            score=0.0,
            skipped=False,
            rubric=dict(DEFAULT_RUBRIC),
            findings=[
                EvaluationFinding(
                    code="judge_backend_failed",
                    severity="warning",
                    message=f"Judge backend failed: {type(exc).__name__}: {exc}",
                    suggestion="Treat judge as unavailable; use deterministic checks.",
                )
            ],
        )
    dimensions = {
        key: _clamp_score(raw.get(key, raw.get("dimensions", {}).get(key, 0.0)))
        for key in DEFAULT_RUBRIC
    }
    score = sum(dimensions.values()) / max(1, len(dimensions))
    return JudgeReport(
        passed=score >= 0.7,
        score=score,
        skipped=False,
        rubric=dict(DEFAULT_RUBRIC),
        dimensions=dimensions,
        metadata={"backend": "injected"},
    )


def _local_heuristic_judge(spec: SkillSpec, replay: ReplayReport) -> JudgeReport:
    dimensions: dict[str, float] = {}
    dimensions["task_completion"] = replay.score
    dimensions["output_completeness"] = replay.score
    dimensions["spec_alignment"] = 1.0 if replay.passed else max(0.0, replay.score - 0.2)
    dimensions["error_handling"] = 1.0 if spec.success_criteria.structured_error_required else 0.8
    dimensions["user_preference_alignment"] = 0.5
    dimensions["clarity"] = 0.7 if replay.cases else 0.3
    score = sum(dimensions.values()) / len(dimensions)
    return JudgeReport(
        passed=score >= 0.7,
        score=score,
        skipped=False,
        rubric=dict(DEFAULT_RUBRIC),
        dimensions=dimensions,
        metadata={"backend": "local_heuristic"},
    )


def _clamp_score(value: Any) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0.0
    return max(0.0, min(1.0, number))
