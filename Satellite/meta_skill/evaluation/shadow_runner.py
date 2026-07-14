"""Safe offline Shadow runner for generated Skills."""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from spec import PermissionName, SkillSpec

from .utils import run_executor_subprocess


UNSAFE_SHADOW_PERMISSIONS = {
    PermissionName.FILE_WRITE.value,
    PermissionName.SHELL.value,
    PermissionName.EMAIL.value,
    PermissionName.CALENDAR.value,
    PermissionName.PHONE.value,
    PermissionName.SYSTEM.value,
    PermissionName.EXTERNAL_SERVICE.value,
}


@dataclass(slots=True)
class ShadowRunResult:
    task_id: str
    baseline_result: dict[str, Any]
    shadow_result: dict[str, Any]
    comparison: dict[str, Any]
    success: bool
    errors: list[str] = field(default_factory=list)
    duration: float = 0.0
    tool_calls: list[dict[str, Any]] = field(default_factory=list)
    timestamp: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "task_id": self.task_id,
            "baseline_result": dict(self.baseline_result),
            "shadow_result": dict(self.shadow_result),
            "comparison": dict(self.comparison),
            "success": self.success,
            "errors": list(self.errors),
            "duration": self.duration,
            "tool_calls": list(self.tool_calls),
            "timestamp": self.timestamp,
            "metadata": dict(self.metadata),
        }


@dataclass(slots=True)
class ShadowAggregateResult:
    success: bool
    success_rate: float
    minimum_success_rate: float
    cases: list[ShadowRunResult] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    total_duration: float = 0.0
    average_duration: float = 0.0
    required_outputs_present: bool = False

    @property
    def case_count(self) -> int:
        return len(self.cases)

    def as_dict(self) -> dict[str, Any]:
        return {
            "success": self.success,
            "success_rate": self.success_rate,
            "minimum_success_rate": self.minimum_success_rate,
            "case_count": self.case_count,
            "cases": [case.as_dict() for case in self.cases],
            "errors": list(self.errors),
            "total_duration": self.total_duration,
            "average_duration": self.average_duration,
            "required_outputs_present": self.required_outputs_present,
            "baseline_comparisons": [dict(case.comparison) for case in self.cases],
        }


def aggregate_shadow_results(
    cases: list[ShadowRunResult],
    *,
    minimum_success_rate: float,
) -> ShadowAggregateResult:
    """Aggregate all Shadow cases without making installation depend on case order."""

    case_count = len(cases)
    passed = sum(1 for case in cases if case.success)
    success_rate = passed / case_count if case_count else 0.0
    total_duration = round(sum(case.duration for case in cases), 4)
    errors = [
        f"{case.task_id}: {error}"
        for case in cases
        for error in case.errors
    ]
    required_outputs_present = bool(cases) and all(
        case.comparison.get("required_outputs_present", False)
        for case in cases
    )
    return ShadowAggregateResult(
        success=bool(cases) and success_rate >= minimum_success_rate,
        success_rate=success_rate,
        minimum_success_rate=minimum_success_rate,
        cases=list(cases),
        errors=errors,
        total_duration=total_duration,
        average_duration=round(total_duration / case_count, 4) if case_count else 0.0,
        required_outputs_present=required_outputs_present,
    )


def shadow_eligibility(spec: SkillSpec, *, allowed_for_shadow: bool) -> dict[str, Any]:
    declared = {permission.name.value for permission in spec.permissions if permission.required}
    unsafe = sorted(declared & UNSAFE_SHADOW_PERMISSIONS)
    return {
        "allowed": bool(allowed_for_shadow and not unsafe),
        "blocked_permissions": unsafe,
        "mode": "offline_replay_shadow",
        "notes": [
            "Shadow result is recorded for comparison only.",
            "Shadow output is not returned to the user as the official answer.",
        ],
    }


def run_offline_shadow(
    spec: SkillSpec,
    skill_dir: Path,
    *,
    task_id: str,
    task_input: dict[str, Any],
    baseline_result: dict[str, Any] | None = None,
    timeout_seconds: float = 10.0,
) -> ShadowRunResult:
    import datetime as _dt

    baseline = dict(baseline_result or {})
    eligibility = shadow_eligibility(spec, allowed_for_shadow=True)
    if not eligibility["allowed"]:
        return ShadowRunResult(
            task_id=task_id,
            baseline_result=baseline,
            shadow_result={},
            comparison={"eligible": False},
            success=False,
            errors=[
                "Shadow blocked by unsafe permissions: "
                + ", ".join(eligibility["blocked_permissions"])
            ],
            timestamp=_dt.datetime.now(_dt.timezone.utc).replace(microsecond=0).isoformat(),
            metadata={"eligibility": eligibility},
        )

    started = time.monotonic()
    ok, shadow, stdout, stderr = run_executor_subprocess(
        skill_dir / "executor.py",
        task_input,
        timeout_seconds=timeout_seconds,
    )
    duration = time.monotonic() - started
    comparison = _compare_results(spec, baseline, shadow)
    errors = [] if ok else [(stderr or stdout or "shadow executor failed").strip()]
    return ShadowRunResult(
        task_id=task_id,
        baseline_result=baseline,
        shadow_result=shadow,
        comparison=comparison,
        success=ok and comparison.get("required_outputs_present", False),
        errors=errors,
        duration=round(duration, 4),
        tool_calls=[],
        timestamp=_dt.datetime.now(_dt.timezone.utc).replace(microsecond=0).isoformat(),
        metadata={"eligibility": eligibility, "official_result_unchanged": True},
    )


def _compare_results(
    spec: SkillSpec,
    baseline: dict[str, Any],
    shadow: dict[str, Any],
) -> dict[str, Any]:
    required = list(spec.success_criteria.required_outputs)
    missing = [field for field in required if field not in shadow]
    return {
        "required_outputs_present": not missing,
        "missing_required_outputs": missing,
        "baseline_keys": sorted(baseline),
        "shadow_keys": sorted(shadow),
        "baseline_unchanged": True,
    }
