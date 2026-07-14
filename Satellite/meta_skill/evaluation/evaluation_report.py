"""Structured Evaluation reports for forged Satellite Skills."""

from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Mapping


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def default_report_root() -> Path:
    configured = os.environ.get("SATELLITE_EVALUATION_REPORT_DIR")
    if configured:
        return Path(configured)
    try:
        import sys
        from pathlib import Path as _Path

        package_root = _Path(__file__).resolve().parents[2]
        if str(package_root) not in sys.path:
            sys.path.insert(0, str(package_root))
        from config import load_config

        return load_config().paths.reports_dir / "evaluation"
    except Exception:  # noqa: BLE001
        return Path(__file__).resolve().parent.parent / ".evaluation_reports"


@dataclass(slots=True)
class EvaluationFinding:
    code: str
    severity: str
    message: str
    file: str = ""
    suggestion: str = ""

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class CheckResult:
    name: str
    passed: bool
    score: float
    findings: list[EvaluationFinding] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "passed": self.passed,
            "score": round(float(self.score), 4),
            "findings": [finding.as_dict() for finding in self.findings],
            "metadata": dict(self.metadata),
        }


@dataclass(slots=True)
class TriggerEvaluationResult:
    passed: bool
    trigger_precision: float
    trigger_recall: float
    false_positive_cases: list[dict[str, Any]] = field(default_factory=list)
    false_negative_cases: list[dict[str, Any]] = field(default_factory=list)
    conflict_cases: list[dict[str, Any]] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    @property
    def score(self) -> float:
        if self.conflict_cases:
            return max(0.0, (self.trigger_precision + self.trigger_recall) / 2.0 - 0.25)
        return (self.trigger_precision + self.trigger_recall) / 2.0

    def as_check_result(self) -> CheckResult:
        findings: list[EvaluationFinding] = []
        for case in self.false_positive_cases:
            findings.append(
                EvaluationFinding(
                    code="trigger_false_positive",
                    severity="error",
                    file="SKILL.md",
                    message=f"Negative or anti-trigger case matched: {case.get('text', '')}",
                    suggestion="Tighten triggers or add stronger anti-trigger wording.",
                )
            )
        for case in self.false_negative_cases:
            findings.append(
                EvaluationFinding(
                    code="trigger_false_negative",
                    severity="error",
                    file="SKILL.md",
                    message=f"Positive trigger case did not match: {case.get('text', '')}",
                    suggestion="Add clearer trigger examples or revise trigger phrase.",
                )
            )
        for case in self.conflict_cases:
            findings.append(
                EvaluationFinding(
                    code="trigger_conflict",
                    severity="error",
                    file="manifest.json",
                    message=(
                        f"Trigger overlaps existing Skill {case.get('skill_name', '')}: "
                        f"{case.get('trigger', '')}"
                    ),
                    suggestion="Prefer existing Skill, compose Skills, or narrow this Skill trigger.",
                )
            )
        return CheckResult(
            name="trigger_evaluation",
            passed=self.passed,
            score=self.score,
            findings=findings,
            metadata=self.as_dict(),
        )

    def as_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "trigger_precision": round(self.trigger_precision, 4),
            "trigger_recall": round(self.trigger_recall, 4),
            "false_positive_cases": list(self.false_positive_cases),
            "false_negative_cases": list(self.false_negative_cases),
            "conflict_cases": list(self.conflict_cases),
            "metadata": dict(self.metadata),
        }


@dataclass(slots=True)
class UnitTestResult:
    passed: bool
    score: float
    returncode: int | None = None
    test_count: int = 0
    passed_tests: list[str] = field(default_factory=list)
    failed_tests: list[str] = field(default_factory=list)
    stdout: str = ""
    stderr: str = ""
    timed_out: bool = False
    findings: list[EvaluationFinding] = field(default_factory=list)

    def as_check_result(self) -> CheckResult:
        return CheckResult(
            name="unit_tests",
            passed=self.passed,
            score=self.score,
            findings=list(self.findings),
            metadata=self.as_dict(),
        )

    def as_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "score": round(float(self.score), 4),
            "returncode": self.returncode,
            "test_count": self.test_count,
            "passed_tests": list(self.passed_tests),
            "failed_tests": list(self.failed_tests),
            "stdout": self.stdout[-4000:],
            "stderr": self.stderr[-4000:],
            "timed_out": self.timed_out,
            "findings": [finding.as_dict() for finding in self.findings],
        }


@dataclass(slots=True)
class ReplayCaseResult:
    case_id: str
    evidence_id: str
    passed: bool
    score: float
    expected_result: dict[str, Any] = field(default_factory=dict)
    actual_result: dict[str, Any] = field(default_factory=dict)
    failure_reason: str = ""
    replay_limitations: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "case_id": self.case_id,
            "evidence_id": self.evidence_id,
            "passed": self.passed,
            "score": round(float(self.score), 4),
            "expected_result": dict(self.expected_result),
            "actual_result": dict(self.actual_result),
            "failure_reason": self.failure_reason,
            "replay_limitations": list(self.replay_limitations),
            "metadata": dict(self.metadata),
        }


@dataclass(slots=True)
class ReplayReport:
    passed: bool
    score: float
    cases: list[ReplayCaseResult] = field(default_factory=list)
    replay_limitations: list[str] = field(default_factory=list)

    def as_check_result(self) -> CheckResult:
        findings: list[EvaluationFinding] = []
        if not self.cases:
            findings.append(
                EvaluationFinding(
                    code="replay_no_cases",
                    severity="error",
                    message="No historical replay cases were available.",
                    suggestion="Record replay_input metadata for Candidate evidence before evaluation.",
                )
            )
        for case in self.cases:
            if not case.passed:
                findings.append(
                    EvaluationFinding(
                        code="replay_case_failed",
                        severity="error",
                        message=f"Replay case {case.case_id} failed: {case.failure_reason}",
                        suggestion="Repair the Skill implementation or refine the SkillSpec success criteria.",
                    )
                )
        return CheckResult(
            name="historical_replay",
            passed=self.passed,
            score=self.score,
            findings=findings,
            metadata=self.as_dict(),
        )

    def as_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "score": round(float(self.score), 4),
            "cases": [case.as_dict() for case in self.cases],
            "replay_limitations": list(self.replay_limitations),
        }


@dataclass(slots=True)
class JudgeReport:
    passed: bool
    score: float
    skipped: bool = True
    rubric: dict[str, Any] = field(default_factory=dict)
    dimensions: dict[str, float] = field(default_factory=dict)
    findings: list[EvaluationFinding] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_check_result(self) -> CheckResult:
        return CheckResult(
            name="llm_judge",
            passed=self.passed,
            score=self.score,
            findings=list(self.findings),
            metadata=self.as_dict(),
        )

    def as_dict(self) -> dict[str, Any]:
        return {
            "passed": self.passed,
            "score": round(float(self.score), 4),
            "skipped": self.skipped,
            "rubric": dict(self.rubric),
            "dimensions": dict(self.dimensions),
            "findings": [finding.as_dict() for finding in self.findings],
            "metadata": dict(self.metadata),
        }


@dataclass(slots=True)
class ScoreReport:
    final_score: float
    allowed_for_shadow: bool
    hard_gates: list[str] = field(default_factory=list)
    weights: dict[str, float] = field(default_factory=dict)
    component_scores: dict[str, float] = field(default_factory=dict)
    risk_penalty: float = 0.0
    failure_reasons: list[str] = field(default_factory=list)
    improvement_suggestions: list[str] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return {
            "final_score": round(float(self.final_score), 4),
            "allowed_for_shadow": self.allowed_for_shadow,
            "hard_gates": list(self.hard_gates),
            "weights": dict(self.weights),
            "component_scores": dict(self.component_scores),
            "risk_penalty": round(float(self.risk_penalty), 4),
            "failure_reasons": list(self.failure_reasons),
            "improvement_suggestions": list(self.improvement_suggestions),
        }


@dataclass(slots=True)
class EvaluationReport:
    skill_name: str
    skill_version: str
    generated_at: str
    skill_spec: dict[str, Any]
    forge_result: dict[str, Any]
    checks: dict[str, CheckResult]
    trigger_evaluation: TriggerEvaluationResult
    unit_tests: UnitTestResult
    replay: ReplayReport
    judge: JudgeReport
    score: ScoreReport
    shadow_eligibility: dict[str, Any]
    report_paths: dict[str, str] = field(default_factory=dict)
    metadata: dict[str, Any] = field(default_factory=dict)

    @property
    def allowed_for_shadow(self) -> bool:
        return bool(self.score.allowed_for_shadow)

    def as_dict(self) -> dict[str, Any]:
        return {
            "skill_name": self.skill_name,
            "skill_version": self.skill_version,
            "generated_at": self.generated_at,
            "skill_spec": dict(self.skill_spec),
            "forge_result": dict(self.forge_result),
            "checks": {name: result.as_dict() for name, result in self.checks.items()},
            "trigger_evaluation": self.trigger_evaluation.as_dict(),
            "unit_tests": self.unit_tests.as_dict(),
            "replay": self.replay.as_dict(),
            "judge": self.judge.as_dict(),
            "score": self.score.as_dict(),
            "shadow_eligibility": dict(self.shadow_eligibility),
            "report_paths": dict(self.report_paths),
            "metadata": dict(self.metadata),
        }

    def write(self, report_root: Path | str | None = None) -> "EvaluationReport":
        root = Path(report_root) if report_root is not None else default_report_root()
        safe_name = self.skill_name.replace("/", "-")
        target = root / safe_name / self.generated_at.replace(":", "").replace("+", "Z")
        target.mkdir(parents=True, exist_ok=True)
        json_path = target / "evaluation_report.json"
        md_path = target / "evaluation_report.md"
        json_path.write_text(json.dumps(self.as_dict(), ensure_ascii=False, indent=2), encoding="utf-8")
        md_path.write_text(render_markdown_report(self), encoding="utf-8")
        self.report_paths = {
            "json": str(json_path),
            "markdown": str(md_path),
        }
        json_path.write_text(json.dumps(self.as_dict(), ensure_ascii=False, indent=2), encoding="utf-8")
        return self


def render_markdown_report(report: EvaluationReport) -> str:
    score = report.score
    lines = [
        f"# Evaluation Report: {report.skill_name}",
        "",
        f"- Version: `{report.skill_version}`",
        f"- Generated at: `{report.generated_at}`",
        f"- Final score: `{score.final_score:.2f}`",
        f"- Allowed for Shadow: `{score.allowed_for_shadow}`",
        "",
        "## Hard Gates",
    ]
    if score.hard_gates:
        lines.extend(f"- `{gate}`" for gate in score.hard_gates)
    else:
        lines.append("- none")
    lines.extend(["", "## Checks"])
    for name, check in report.checks.items():
        lines.append(f"- `{name}`: passed={check.passed}, score={check.score:.2f}")
        for finding in check.findings:
            lines.append(f"  - [{finding.severity}] {finding.code}: {finding.message}")
    lines.extend(["", "## Replay"])
    if report.replay.cases:
        for case in report.replay.cases:
            lines.append(
                f"- `{case.case_id}` evidence=`{case.evidence_id}` "
                f"passed={case.passed} score={case.score:.2f}"
            )
            if case.failure_reason:
                lines.append(f"  - failure: {case.failure_reason}")
    else:
        lines.append("- no replay cases")
    lines.extend(["", "## Suggestions"])
    if score.improvement_suggestions:
        lines.extend(f"- {item}" for item in score.improvement_suggestions)
    else:
        lines.append("- none")
    return "\n".join(lines) + "\n"


def forge_result_to_dict(forge_result: Any) -> dict[str, Any]:
    if hasattr(forge_result, "as_dict"):
        return dict(forge_result.as_dict())
    if isinstance(forge_result, Mapping):
        return dict(forge_result)
    return {"repr": repr(forge_result)}
