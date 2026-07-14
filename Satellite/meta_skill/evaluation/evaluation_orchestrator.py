"""Evaluation Pipeline for forged Skill packages."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping, Sequence

from spec import SkillSpec

from .dependency_checker import run_dependency_check
from .evaluation_report import (
    CheckResult,
    EvaluationFinding,
    EvaluationReport,
    ReplayReport,
    UnitTestResult,
    forge_result_to_dict,
    utc_now_iso,
)
from .llm_judge import JudgeBackend, judge_skill_outputs
from .permission_auditor import HIGH_RISK, run_permission_audit
from .replay_runner import run_historical_replay
from .score_aggregator import aggregate_score
from .shadow_runner import shadow_eligibility
from .static_checker import run_static_checks
from .trigger_evaluator import evaluate_triggers
from .unit_test_runner import run_unit_tests
from .utils import skill_dir_from_forge_result


@dataclass(slots=True)
class EvaluationConfig:
    report_root: Path | None = None
    unit_test_timeout_seconds: float = 10.0
    replay_timeout_seconds: float = 10.0
    replay_limit: int = 5
    enable_llm_judge: bool = False
    allow_high_risk_runtime: bool = False
    shadow_threshold: float = 0.75
    require_static_check: bool = True
    require_trigger_tests: bool = True
    require_unit_tests: bool = True
    require_history_replay: bool = True


def evaluate_forged_skill(
    spec: SkillSpec | Mapping[str, Any],
    forge_result: Any,
    *,
    skill_dir: Path | str | None = None,
    db_path: str | Path | None = None,
    event_store: Any | None = None,
    existing_skill_triggers: Mapping[str, Sequence[str]] | Sequence[tuple[str, str]] | None = None,
    config: EvaluationConfig | None = None,
    judge_backend: JudgeBackend | None = None,
) -> EvaluationReport:
    parsed = spec if isinstance(spec, SkillSpec) else SkillSpec.model_validate(spec)
    cfg = config or EvaluationConfig()
    package_dir = Path(skill_dir) if skill_dir is not None else skill_dir_from_forge_result(parsed, forge_result)

    static = run_static_checks(parsed, package_dir, forge_result)
    dependency = run_dependency_check(parsed, package_dir)
    permission = run_permission_audit(parsed, package_dir)
    trigger = evaluate_triggers(parsed, existing_skill_triggers=existing_skill_triggers)
    trigger_check = trigger.as_check_result()

    runtime_blockers = _runtime_blockers(static, permission, allow_high_risk=cfg.allow_high_risk_runtime)
    if runtime_blockers:
        unit = _skipped_unit_tests(runtime_blockers)
        replay = ReplayReport(
            passed=False,
            score=0.0,
            cases=[],
            replay_limitations=[f"runtime_skipped:{blocker}" for blocker in runtime_blockers],
        )
    else:
        unit = run_unit_tests(package_dir, timeout_seconds=cfg.unit_test_timeout_seconds)
        replay = run_historical_replay(
            parsed,
            package_dir,
            event_store=event_store,
            db_path=db_path,
            timeout_seconds=cfg.replay_timeout_seconds,
            limit=cfg.replay_limit,
        )

    replay_check = replay.as_check_result()
    unit_check = unit.as_check_result()
    judge = judge_skill_outputs(
        parsed,
        replay,
        enabled=cfg.enable_llm_judge,
        backend=judge_backend,
    )
    judge_check = judge.as_check_result()
    checks = {
        "static_check": static,
        "dependency_check": dependency,
        "permission_audit": permission,
        "trigger_evaluation": trigger_check,
        "unit_tests": unit_check,
        "historical_replay": replay_check,
        "llm_judge": judge_check,
    }
    required_checks = {"dependency_check", "permission_audit"}
    if cfg.require_static_check:
        required_checks.add("static_check")
    if cfg.require_trigger_tests:
        required_checks.add("trigger_evaluation")
    if cfg.require_unit_tests:
        required_checks.add("unit_tests")
    if cfg.require_history_replay:
        required_checks.add("historical_replay")
    if cfg.enable_llm_judge:
        required_checks.add("llm_judge")
    score = aggregate_score(
        checks,
        shadow_threshold=cfg.shadow_threshold,
        required_checks=required_checks,
    )
    shadow = shadow_eligibility(parsed, allowed_for_shadow=score.allowed_for_shadow)
    if not shadow["allowed"] and shadow.get("blocked_permissions"):
        score.allowed_for_shadow = False
        if "shadow_unsafe_permissions" not in score.hard_gates:
            score.hard_gates.append("shadow_unsafe_permissions")

    report = EvaluationReport(
        skill_name=parsed.name,
        skill_version=parsed.version,
        generated_at=utc_now_iso(),
        skill_spec=parsed.model_dump(mode="json"),
        forge_result=forge_result_to_dict(forge_result),
        checks=checks,
        trigger_evaluation=trigger,
        unit_tests=unit,
        replay=replay,
        judge=judge,
        score=score,
        shadow_eligibility=shadow,
        metadata={
            "skill_dir": str(package_dir),
            "runtime_blockers": runtime_blockers,
            "required_checks": sorted(required_checks),
            "stage": 9,
        },
    )
    written = report.write(cfg.report_root)
    _try_generate_explanation_report(parsed, forge_result, written, cfg)
    return written


def _runtime_blockers(
    static: CheckResult,
    permission: CheckResult,
    *,
    allow_high_risk: bool,
) -> list[str]:
    blockers: list[str] = []
    if any(finding.severity == "critical" for finding in static.findings):
        blockers.append("critical_static_failure")
    if any(finding.code == "permission_violation" for finding in permission.findings):
        blockers.append("permission_violation")
    inferred = set(permission.metadata.get("inferred_permissions", []))
    high_risk_inferred = sorted(inferred & HIGH_RISK)
    if high_risk_inferred and not allow_high_risk:
        blockers.append("high_risk_runtime_permission:" + ",".join(high_risk_inferred))
    return blockers


def _skipped_unit_tests(blockers: list[str]) -> UnitTestResult:
    return UnitTestResult(
        passed=False,
        score=0.0,
        test_count=0,
        findings=[
            EvaluationFinding(
                code="runtime_skipped",
                severity="error",
                file="executor.py",
                message="Runtime checks skipped because hard safety checks failed: "
                + ", ".join(blockers),
                suggestion="Repair static or permission failures before executing Skill code.",
            )
        ],
    )


def _try_generate_explanation_report(
    spec: SkillSpec,
    forge_result: Any,
    evaluation_report: EvaluationReport,
    config: EvaluationConfig,
) -> None:
    try:
        from reporting import ReportStore, ReportType, SkillReportContext, generate_skill_report

        report_type = (
            ReportType.SKILL_UPGRADED
            if _existing_skill_relationship(spec) in {"extension", "replacement"}
            else ReportType.SKILL_CREATED
        )
        root = config.report_root.parent / "explanation_reports" if config.report_root else None
        store = ReportStore(root) if root else ReportStore()
        generate_skill_report(
            report_type,
            SkillReportContext(
                skill_spec=spec,
                forge_result=forge_result,
                evaluation_report=evaluation_report,
            ),
            store=store,
            save=True,
        )
    except Exception:  # noqa: BLE001
        return


def _existing_skill_relationship(spec: SkillSpec) -> str:
    relationship = getattr(getattr(spec, "existing_skill_relationship", None), "relationship", None)
    return str(getattr(relationship, "value", relationship or ""))
