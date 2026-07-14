"""Satellite Skill Evaluation Pipeline.

Stage 9 verifies forged Skill packages before any Registry activation. The
pipeline consumes a validated SkillSpec plus a ForgeResult and emits both
machine-readable and human-readable evaluation reports.
"""

from .dependency_checker import run_dependency_check
from .evaluation_orchestrator import EvaluationConfig, evaluate_forged_skill
from .evaluation_report import (
    CheckResult,
    EvaluationFinding,
    EvaluationReport,
    JudgeReport,
    ReplayCaseResult,
    ReplayReport,
    ScoreReport,
    TriggerEvaluationResult,
    UnitTestResult,
)
from .llm_judge import judge_skill_outputs
from .permission_auditor import infer_permissions, run_permission_audit
from .replay_runner import evaluate_success, run_historical_replay
from .score_aggregator import aggregate_score
from .shadow_runner import (
    ShadowAggregateResult,
    ShadowRunResult,
    aggregate_shadow_results,
    run_offline_shadow,
    shadow_eligibility,
)
from .static_checker import run_static_checks
from .trigger_evaluator import evaluate_triggers, should_trigger
from .unit_test_runner import run_unit_tests

__all__ = [
    "CheckResult",
    "EvaluationConfig",
    "EvaluationFinding",
    "EvaluationReport",
    "JudgeReport",
    "ReplayCaseResult",
    "ReplayReport",
    "ScoreReport",
    "ShadowRunResult",
    "ShadowAggregateResult",
    "TriggerEvaluationResult",
    "UnitTestResult",
    "aggregate_score",
    "aggregate_shadow_results",
    "evaluate_forged_skill",
    "evaluate_success",
    "evaluate_triggers",
    "infer_permissions",
    "judge_skill_outputs",
    "run_dependency_check",
    "run_historical_replay",
    "run_offline_shadow",
    "run_permission_audit",
    "run_static_checks",
    "run_unit_tests",
    "shadow_eligibility",
    "should_trigger",
]
