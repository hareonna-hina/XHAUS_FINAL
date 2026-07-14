"""Historical replay for forged Skills."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from spec import SkillSpec

from .evaluation_report import ReplayCaseResult, ReplayReport
from .utils import run_executor_subprocess


DEFAULT_REPLAY_TIMEOUT_SECONDS = 10.0


@dataclass(slots=True)
class ReplayInputCase:
    case_id: str
    evidence_id: str
    input_payload: dict[str, Any]
    expected_result: dict[str, Any]
    limitations: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)


def run_historical_replay(
    spec: SkillSpec,
    skill_dir: Path,
    *,
    event_store: Any | None = None,
    db_path: str | Path | None = None,
    timeout_seconds: float = DEFAULT_REPLAY_TIMEOUT_SECONDS,
    limit: int = 5,
) -> ReplayReport:
    store = _resolve_event_store(event_store, db_path)
    cases, limitations = collect_replay_cases(spec, store=store, limit=limit)
    if not cases:
        return ReplayReport(
            passed=False,
            score=0.0,
            cases=[],
            replay_limitations=limitations or ["no_historical_replay_cases"],
        )

    executor_path = skill_dir / "executor.py"
    results: list[ReplayCaseResult] = []
    for case in cases:
        ok, actual, stdout, stderr = run_executor_subprocess(
            executor_path,
            case.input_payload,
            timeout_seconds=timeout_seconds,
        )
        if not ok:
            result = ReplayCaseResult(
                case_id=case.case_id,
                evidence_id=case.evidence_id,
                passed=False,
                score=0.0,
                expected_result=case.expected_result,
                actual_result={},
                failure_reason=(stderr or stdout or "executor failed").strip(),
                replay_limitations=list(case.limitations),
                metadata=dict(case.metadata),
            )
        else:
            passed, score, failure_reason = evaluate_success(spec, actual, case.expected_result)
            result = ReplayCaseResult(
                case_id=case.case_id,
                evidence_id=case.evidence_id,
                passed=passed,
                score=score,
                expected_result=case.expected_result,
                actual_result=actual,
                failure_reason=failure_reason,
                replay_limitations=list(case.limitations),
                metadata=dict(case.metadata),
            )
        _record_eval_run(spec, result, store)
        results.append(result)

    score = sum(result.score for result in results) / max(1, len(results))
    return ReplayReport(
        passed=all(result.passed for result in results),
        score=score,
        cases=results,
        replay_limitations=limitations,
    )


def collect_replay_cases(
    spec: SkillSpec,
    *,
    store: Any | None,
    limit: int,
) -> tuple[list[ReplayInputCase], list[str]]:
    limitations: list[str] = []
    cases: list[ReplayInputCase] = []
    if store is None:
        return [], ["memory_event_store_unavailable"]
    evidence_ids = list(dict.fromkeys(spec.evidence_ids))
    for evidence_id in evidence_ids:
        if len(cases) >= limit:
            break
        event = store.get_interaction(evidence_id)
        if event is None:
            limitations.append(f"evidence_not_found:{evidence_id}")
            continue
        metadata = dict(getattr(event, "metadata", {}) or {})
        replay_input = metadata.get("replay_input")
        if not isinstance(replay_input, dict):
            limitations.append(f"replay_input_missing:{evidence_id}")
            continue
        expected = metadata.get("replay_expected")
        if not isinstance(expected, dict):
            expected = _expected_for_evidence(spec, evidence_id)
        case_id = str(metadata.get("replay_case_id") or f"history_{len(cases) + 1}")
        cases.append(
            ReplayInputCase(
                case_id=case_id,
                evidence_id=evidence_id,
                input_payload=dict(replay_input),
                expected_result=dict(expected),
                limitations=[],
                metadata={
                    "source": "interaction_events",
                    "input_summary": getattr(event, "input_summary", ""),
                    "output_summary": getattr(event, "output_summary", ""),
                    "result_status": getattr(event, "result_status", ""),
                },
            )
        )
    return cases, limitations


def evaluate_success(
    spec: SkillSpec,
    actual: dict[str, Any],
    expected: dict[str, Any],
) -> tuple[bool, float, str]:
    checks: list[tuple[str, bool]] = []
    if actual.get("success") is False:
        checks.append(("actual_success_false", False))
    for field in spec.success_criteria.required_outputs:
        checks.append((f"required_output:{field}", field in actual and actual.get(field) is not None))
    for field, expectation in expected.items():
        checks.append((f"expected:{field}", _matches_expectation(actual.get(field), expectation)))
    if not checks:
        return False, 0.0, "no objective replay checks available"
    passed_count = sum(1 for _, passed in checks if passed)
    score = passed_count / len(checks)
    failed = [name for name, passed in checks if not passed]
    return not failed, score, "; ".join(failed)


def _matches_expectation(value: Any, expectation: Any) -> bool:
    if expectation == "present":
        return value is not None
    if expectation == "non_empty_list":
        return isinstance(value, list) and len(value) > 0
    if expectation == "list":
        return isinstance(value, list)
    if expectation == "non_empty_string":
        return isinstance(value, str) and bool(value.strip())
    if expectation == "string":
        return isinstance(value, str)
    if expectation == "dict":
        return isinstance(value, dict)
    if isinstance(expectation, dict):
        return isinstance(value, dict) and all(key in value for key in expectation)
    if isinstance(expectation, list):
        return isinstance(value, list)
    return value == expectation


def _expected_for_evidence(spec: SkillSpec, evidence_id: str) -> dict[str, Any]:
    for case in spec.eval_cases:
        if evidence_id in case.evidence_ids:
            return dict(case.expected_output)
    return dict(spec.eval_cases[0].expected_output) if spec.eval_cases else {}


def _resolve_event_store(event_store: Any | None, db_path: str | Path | None) -> Any | None:
    if event_store is not None:
        return event_store
    try:
        from memory import EventStore
    except Exception:  # noqa: BLE001
        return None
    return EventStore(db_path)


def _record_eval_run(spec: SkillSpec, result: ReplayCaseResult, store: Any | None) -> None:
    if store is None:
        return
    try:
        from memory import SkillEvalRun
    except Exception:  # noqa: BLE001
        return
    run = SkillEvalRun(
        skill_name=spec.name,
        skill_version=spec.version,
        test_case_id=result.case_id,
        expected_result=json.dumps(result.expected_result, ensure_ascii=False, sort_keys=True),
        actual_result=json.dumps(result.actual_result, ensure_ascii=False, sort_keys=True),
        score=float(result.score),
        failure_reason=result.failure_reason,
        metadata={
            "evidence_id": result.evidence_id,
            "replay_limitations": list(result.replay_limitations),
            "source": "historical_replay",
        },
    )
    try:
        store.add_skill_eval_run(run)
    except Exception:  # noqa: BLE001
        return
