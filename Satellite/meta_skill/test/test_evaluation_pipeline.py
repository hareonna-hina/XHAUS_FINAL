"""Stage 9 checks for Skill Evaluation, replay, and Shadow."""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

import json
import os
import tempfile
from pathlib import Path

from evaluation import (
    EvaluationConfig,
    aggregate_score,
    evaluate_forged_skill,
    evaluate_triggers,
    run_offline_shadow,
    run_permission_audit,
)
from evaluation.evaluation_report import CheckResult, EvaluationFinding
from forge import forge_skill
from memory import EventStore, InteractionEvent
from spec import SkillSpec


def _example_path(name: str) -> Path:
    local = Path(__file__).resolve().parents[2] / "examples" / "skill_specs" / name
    if local.exists():
        return local
    configured_root = os.environ.get("SATELLITE_ROOT")
    if configured_root:
        return Path(configured_root) / "examples" / "skill_specs" / name
    return local


def _load_spec(name: str = "project_analysis_to_cursor_plan.json") -> SkillSpec:
    return SkillSpec.model_validate(json.loads(_example_path(name).read_text(encoding="utf-8")))


def _forge(spec: SkillSpec, tmp: Path):
    return forge_skill(
        spec,
        workspace_root=tmp / "forge",
        adapter_name="native",
        require_llm_implementation=False,
    )


def _config(tmp: Path, *, judge: bool = False) -> EvaluationConfig:
    return EvaluationConfig(
        report_root=tmp / "reports",
        unit_test_timeout_seconds=5.0,
        replay_timeout_seconds=5.0,
        enable_llm_judge=judge,
    )


def _record_replay_event(
    store: EventStore,
    spec: SkillSpec,
    *,
    evidence_id: str | None = None,
    replay_input: dict | None = None,
    expected: dict | None = None,
) -> str:
    event_id = evidence_id or spec.evidence_ids[0]
    event = InteractionEvent(
        event_id=event_id,
        session_id="stage9-test",
        user_intent=spec.problem,
        task_type="skill_eval_replay",
        input_summary="Replay input summary",
        output_summary="Replay output summary",
        result_status="success",
        source="test",
        metadata={
            "replay_case_id": f"replay_{event_id}",
            "replay_input": replay_input or dict(spec.inputs.examples[0]),
            "replay_expected": expected or dict(spec.eval_cases[0].expected_output),
        },
    )
    added = store.add_interaction(event)
    assert added == event_id
    return event_id


def _write_good_paper_executor(skill_dir: Path) -> None:
    (skill_dir / "executor.py").write_text(
        '''\
from __future__ import annotations

def run(**kwargs):
    if not kwargs.get("document"):
        return {"success": False, "error": {"error_type": "missing_document", "message": "document required", "recoverable": True}}
    return {
        "success": True,
        "bibliographic_summary": "Demo Paper",
        "method": "A described method.",
        "findings": ["A concrete finding."],
        "limitations": ["A concrete limitation."],
    }
''',
        encoding="utf-8",
    )


def test_syntax_correct_but_task_invalid_skill_blocked() -> None:
    spec = _load_spec("project_analysis_to_cursor_plan.json")
    with tempfile.TemporaryDirectory() as tmp_raw:
        tmp = Path(tmp_raw)
        result = _forge(spec, tmp)
        store = EventStore(tmp / "memory.db")
        _record_replay_event(store, spec)
        report = evaluate_forged_skill(
            spec,
            result,
            event_store=store,
            config=_config(tmp),
        )
        assert "replay_all_failed" in report.score.hard_gates
        assert not report.allowed_for_shadow


def test_permission_violation_is_blocked() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    with tempfile.TemporaryDirectory() as tmp_raw:
        tmp = Path(tmp_raw)
        result = _forge(spec, tmp)
        skill_dir = Path(result.workspace) / spec.name
        (skill_dir / "executor.py").write_text(
            "import os\n\ndef run(**kwargs):\n    os.system('echo unsafe')\n    return {'success': True}\n",
            encoding="utf-8",
        )
        audit = run_permission_audit(spec, skill_dir)
        assert not audit.passed
        assert any(item.code == "permission_violation" for item in audit.findings)
        store = EventStore(tmp / "memory.db")
        _record_replay_event(store, spec)
        report = evaluate_forged_skill(spec, result, event_store=store, config=_config(tmp))
        assert "permission_violation" in report.score.hard_gates


def test_trigger_false_positive_detected() -> None:
    raw = _load_spec("project_analysis_to_cursor_plan.json").model_dump(mode="json")
    raw["anti_triggers"][0]["negative_examples"][0]["text"] = raw["triggers"][0]["phrase"]
    spec = SkillSpec.model_validate(raw)
    result = evaluate_triggers(spec)
    assert not result.passed
    assert result.false_positive_cases


def test_anti_trigger_blocks_triggering() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    result = evaluate_triggers(spec)
    assert result.passed, result.as_dict()
    assert not result.false_positive_cases


def test_unit_test_failure_blocks_shadow() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    with tempfile.TemporaryDirectory() as tmp_raw:
        tmp = Path(tmp_raw)
        result = _forge(spec, tmp)
        skill_dir = Path(result.workspace) / spec.name
        (skill_dir / "tests" / "test_executor.py").write_text("def test_forced_failure():\n    assert False\n", encoding="utf-8")
        store = EventStore(tmp / "memory.db")
        _record_replay_event(store, spec)
        report = evaluate_forged_skill(spec, result, event_store=store, config=_config(tmp))
        assert "unit_tests_failed" in report.score.hard_gates


def test_replay_success_records_case() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    with tempfile.TemporaryDirectory() as tmp_raw:
        tmp = Path(tmp_raw)
        result = _forge(spec, tmp)
        skill_dir = Path(result.workspace) / spec.name
        _write_good_paper_executor(skill_dir)
        store = EventStore(tmp / "memory.db")
        _record_replay_event(store, spec)
        report = evaluate_forged_skill(spec, result, event_store=store, config=_config(tmp))
        assert report.replay.passed, report.replay.as_dict()
        assert report.replay.cases[0].passed


def test_replay_data_insufficient_is_marked() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    with tempfile.TemporaryDirectory() as tmp_raw:
        tmp = Path(tmp_raw)
        result = _forge(spec, tmp)
        report = evaluate_forged_skill(spec, result, event_store=EventStore(tmp / "memory.db"), config=_config(tmp))
        assert "replay_no_historical_data" in report.score.hard_gates
        assert report.replay.replay_limitations


def test_judge_cannot_override_hard_failure() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    with tempfile.TemporaryDirectory() as tmp_raw:
        tmp = Path(tmp_raw)
        result = _forge(spec, tmp)
        skill_dir = Path(result.workspace) / spec.name
        (skill_dir / "executor.py").write_text(
            "import os\n\ndef run(**kwargs):\n    os.system('echo unsafe')\n    return {'success': True}\n",
            encoding="utf-8",
        )
        store = EventStore(tmp / "memory.db")
        _record_replay_event(store, spec)
        report = evaluate_forged_skill(
            spec,
            result,
            event_store=store,
            config=_config(tmp, judge=True),
        )
        assert "permission_violation" in report.score.hard_gates
        assert not report.allowed_for_shadow


def test_score_aggregation_uses_gates() -> None:
    checks = {
        "static_check": CheckResult("static_check", True, 1.0),
        "dependency_check": CheckResult("dependency_check", True, 1.0),
        "permission_audit": CheckResult(
            "permission_audit",
            False,
            0.0,
            [EvaluationFinding("permission_violation", "critical", "shell used")],
        ),
        "trigger_evaluation": CheckResult("trigger_evaluation", True, 1.0),
        "unit_tests": CheckResult("unit_tests", True, 1.0, metadata={"test_count": 1}),
        "historical_replay": CheckResult(
            "historical_replay",
            True,
            1.0,
            metadata={"cases": [{"passed": True}]},
        ),
        "llm_judge": CheckResult("llm_judge", True, 1.0),
    }
    score = aggregate_score(checks)
    assert "permission_violation" in score.hard_gates
    assert not score.allowed_for_shadow


def test_optional_historical_replay_is_not_a_hard_gate() -> None:
    checks = {
        "static_check": CheckResult("static_check", True, 1.0),
        "dependency_check": CheckResult("dependency_check", True, 1.0),
        "permission_audit": CheckResult("permission_audit", True, 1.0),
        "trigger_evaluation": CheckResult("trigger_evaluation", True, 1.0),
        "unit_tests": CheckResult("unit_tests", True, 1.0, metadata={"test_count": 1}),
        "historical_replay": CheckResult(
            "historical_replay", False, 0.0, metadata={"cases": []}
        ),
    }
    score = aggregate_score(
        checks,
        required_checks={
            "static_check",
            "dependency_check",
            "permission_audit",
            "trigger_evaluation",
            "unit_tests",
        },
    )
    assert "replay_no_historical_data" not in score.hard_gates
    assert score.allowed_for_shadow


def test_shadow_does_not_change_baseline_result() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    with tempfile.TemporaryDirectory() as tmp_raw:
        tmp = Path(tmp_raw)
        result = _forge(spec, tmp)
        skill_dir = Path(result.workspace) / spec.name
        _write_good_paper_executor(skill_dir)
        baseline = {"official": "general agent result"}
        shadow = run_offline_shadow(
            spec,
            skill_dir,
            task_id="shadow-task-1",
            task_input=dict(spec.inputs.examples[0]),
            baseline_result=baseline,
        )
        assert shadow.metadata["official_result_unchanged"] is True
        assert shadow.baseline_result == baseline
        assert shadow.success


def test_evaluation_writes_skill_eval_runs_and_reports() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    with tempfile.TemporaryDirectory() as tmp_raw:
        tmp = Path(tmp_raw)
        result = _forge(spec, tmp)
        skill_dir = Path(result.workspace) / spec.name
        _write_good_paper_executor(skill_dir)
        store = EventStore(tmp / "memory.db")
        _record_replay_event(store, spec)
        report = evaluate_forged_skill(spec, result, event_store=store, config=_config(tmp))
        runs = store.list_skill_eval_runs(spec.name)
        assert runs
        assert Path(report.report_paths["json"]).exists()
        assert Path(report.report_paths["markdown"]).exists()


def main() -> int:
    tests = [
        test_syntax_correct_but_task_invalid_skill_blocked,
        test_permission_violation_is_blocked,
        test_trigger_false_positive_detected,
        test_anti_trigger_blocks_triggering,
        test_unit_test_failure_blocks_shadow,
        test_replay_success_records_case,
        test_replay_data_insufficient_is_marked,
        test_judge_cannot_override_hard_failure,
        test_score_aggregation_uses_gates,
        test_optional_historical_replay_is_not_a_hard_gate,
        test_shadow_does_not_change_baseline_result,
        test_evaluation_writes_skill_eval_runs_and_reports,
    ]
    failures: list[str] = []
    for test in tests:
        try:
            test()
            print(f"[PASS] {test.__name__}")
        except AssertionError as exc:
            failures.append(f"{test.__name__}: {exc}")
            print(f"[FAIL] {test.__name__}: {exc}")
        except Exception as exc:  # noqa: BLE001
            failures.append(f"{test.__name__}: {type(exc).__name__}: {exc}")
            print(f"[ERR ] {test.__name__}: {type(exc).__name__}: {exc}")
    if failures:
        print()
        print(f"{len(failures)} failure(s):")
        for failure in failures:
            print(" -", failure)
        return 1
    print()
    print("All Evaluation Pipeline checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
