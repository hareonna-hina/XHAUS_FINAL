"""Stage 10 end-to-end checks for feedback, registry, upgrade, and rollback."""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

import json
import os
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from candidate import detect_skill_candidates
from evaluation import EvaluationConfig, evaluate_forged_skill, run_offline_shadow
from feedback import (
    compute_skill_health,
    detect_upgrade_candidate,
    detect_user_revision,
    evaluate_retirement,
    propose_memory_sync_for_skill_health,
    record_skill_usage,
    update_registry_health,
)
from forge import forge_skill
from gateway_router import CapabilityDecisionType, decide_capability
from memory import EventStore, InteractionEvent
from registry import (
    SkillRegistry,
    activate_skill,
    bump_version,
    install_skill_package,
    match_registry_skills,
    rollback_skill,
)
from spec import SkillSpec
from telemetry import record_task


def _example_path(name: str) -> Path:
    local = Path(__file__).resolve().parents[2] / "examples" / "skill_specs" / name
    if local.exists():
        return local
    configured_root = os.environ.get("SATELLITE_ROOT")
    if configured_root:
        return Path(configured_root) / "examples" / "skill_specs" / name
    return local


def _iso(days_ago: int = 0) -> str:
    return (
        datetime.now(timezone.utc) - timedelta(days=days_ago)
    ).replace(microsecond=0).isoformat()


def _record_cursor_plan_history(db_path: Path, count: int = 3) -> None:
    for idx in range(count):
        record_task(
            session_id="stage10-cursor-plan",
            user_intent="项目: Satellite 分析项目后生成 Cursor 修改计划",
            input_summary="分析项目并输出 Cursor 修改计划",
            output_summary="逐文件修改计划、风险和验收标准",
            task_type="planning",
            result_status="success",
            project_hint="Satellite",
            timestamp=_iso(count - idx),
            tool_calls=[
                {"name": "search", "success": True},
                {"name": "read_file", "success": True},
                {"name": "summarize", "success": True},
                {"name": "format_output", "success": True},
            ],
            db_path=db_path,
        )


def _safe_cursor_spec(evidence_ids: list[str], *, version: str = "0.1.0") -> SkillSpec:
    raw = json.loads(_example_path("project_analysis_to_cursor_plan.json").read_text(encoding="utf-8"))
    raw["version"] = version
    raw["evidence_ids"] = evidence_ids
    raw["tools_required"] = [
        item for item in raw["tools_required"]
        if item["name"] in {"search_code", "read_file"}
    ]
    raw["permissions"] = [
        item for item in raw["permissions"]
        if item["name"] == "file_read"
    ]
    for step in raw["workflow"]:
        if step["step_id"] == "add_validation_steps":
            step["tool"] = None
            step["action"] = "List manual validation steps from already read project notes."
            step["failure_policy"] = "Return a manual validation checklist."
            step["fallback"] = "List manual validation checks."
    raw["eval_cases"][0]["evidence_ids"] = [evidence_ids[0]]
    return SkillSpec.model_validate(raw)


def _record_replay_event(store: EventStore, spec: SkillSpec) -> None:
    event = InteractionEvent(
        event_id=spec.evidence_ids[0],
        session_id="stage10-replay",
        user_intent=spec.problem,
        task_type="skill_eval_replay",
        input_summary="Replay project planning request",
        output_summary="Cursor plan with required fields",
        result_status="success",
        source="stage10-test",
        metadata={
            "replay_case_id": "stage10_cursor_plan_replay",
            "replay_input": dict(spec.inputs.examples[0]),
            "replay_expected": dict(spec.eval_cases[0].expected_output),
        },
    )
    assert store.add_interaction(event) == event.event_id


def _write_good_cursor_executor(skill_dir: Path) -> None:
    (skill_dir / "executor.py").write_text(
        '''\
from __future__ import annotations

def run(**kwargs):
    if not kwargs.get("request") or not kwargs.get("project_path"):
        return {"success": False, "error": {"error_type": "missing_input", "message": "request and project_path required", "recoverable": True}}
    return {
        "success": True,
        "summary": "Repository inspected and Cursor-ready plan produced.",
        "file_change_plan": [{"file": "meta_skill/demo.py", "change": "Add the requested behavior."}],
        "risks": ["Keep the change behind existing compatibility boundaries."],
        "validation_steps": ["Run the relevant test file."],
    }
''',
        encoding="utf-8",
    )


def _forge_evaluate_shadow_install_activate(
    spec: SkillSpec,
    tmp: Path,
    store: EventStore,
    registry: SkillRegistry,
):
    forge_result = forge_skill(
        spec,
        workspace=tmp / "forge" / f"{spec.name}-{spec.version}",
        require_llm_implementation=False,
    )
    assert forge_result.success, forge_result.as_dict()
    skill_dir = Path(forge_result.workspace) / spec.name
    _write_good_cursor_executor(skill_dir)
    report = evaluate_forged_skill(
        spec,
        forge_result,
        event_store=store,
        config=EvaluationConfig(report_root=tmp / "reports"),
    )
    assert report.allowed_for_shadow, report.as_dict()
    shadow = run_offline_shadow(
        spec,
        skill_dir,
        task_id=f"shadow-{spec.version}",
        task_input=dict(spec.inputs.examples[0]),
        baseline_result={"official": "general agent result"},
    )
    assert shadow.success, shadow.as_dict()
    install = install_skill_package(
        spec,
        forge_result,
        report,
        shadow,
        registry=registry,
        registry_root=tmp / "registry",
    )
    assert install.success, install.as_dict()
    activation = activate_skill(spec.name, spec.version, registry=registry, reason="stage10_test")
    assert activation.success, activation.as_dict()
    return forge_result, report, shadow, activation


def test_end_to_end_lifecycle_activation_upgrade_and_rollback() -> None:
    with tempfile.TemporaryDirectory() as tmp_raw:
        tmp = Path(tmp_raw)
        db_path = tmp / "memory.db"
        store = EventStore(db_path)
        registry = SkillRegistry(tmp / "registry" / "registry.json")

        _record_cursor_plan_history(db_path, count=3)
        candidate_result = detect_skill_candidates(db_path=db_path, skill_roots=[], persist=True)
        assert candidate_result.candidates
        decision = decide_capability(
            "分析项目后生成 Cursor 修改计划",
            candidates=candidate_result.candidates,
        )
        assert decision.decision == CapabilityDecisionType.PROPOSE_NEW_SKILL

        spec = _safe_cursor_spec(["stage10_replay_cursor_plan_001"])
        _record_replay_event(store, spec)
        _forge_evaluate_shadow_install_activate(spec, tmp, store, registry)
        assert registry.active_entry(spec.name).version == "0.1.0"

        matches = match_registry_skills(
            "analyze this project and produce a Cursor implementation plan",
            registry=registry,
        )
        assert matches and matches[0].skill_name == spec.name

        for idx in range(3):
            assert record_skill_usage(
                skill_name=spec.name,
                skill_version=spec.version,
                trigger_reason="registry_match",
                task_id=f"task-ok-{idx}",
                success=True,
                duration=1.0 + idx,
                tool_calls=[{"tool": "search"}, {"tool": "read_file"}],
                metadata={"trigger_correct": True, "shadow_comparison_score": 0.95},
                event_store=store,
            ).success
        for idx in range(3):
            signal = detect_user_revision(user_message="漏了风险字段，请重做")
            assert signal.detected
            assert record_skill_usage(
                skill_name=spec.name,
                skill_version=spec.version,
                trigger_reason="registry_match",
                task_id=f"task-revision-{idx}",
                success=False,
                error_type="missing_field",
                fallback_used=True,
                user_retried=True,
                user_modified_result=True,
                duration=2.0,
                tool_calls=[{"tool": "search"}],
                metadata={
                    "trigger_correct": True,
                    "requested_missing_field": "risks",
                    "revision_signal": signal.as_dict(),
                },
                event_store=store,
            ).success

        health = compute_skill_health(spec.name, skill_version=spec.version, event_store=store)
        assert health.health_status == "unhealthy", health.as_dict()
        update_registry_health(registry, health)
        usage_events = store.list_skill_usage(spec.name)
        upgrade = detect_upgrade_candidate(health, usage_events, event_store=store)
        assert upgrade is not None
        assert upgrade.base_skill == spec.name

        next_version = bump_version(spec.version, "MINOR")
        upgraded_spec = _safe_cursor_spec(["stage10_replay_cursor_plan_002"], version=next_version)
        _record_replay_event(store, upgraded_spec)
        _forge_evaluate_shadow_install_activate(upgraded_spec, tmp, store, registry)
        assert registry.active_entry(spec.name).version == "0.2.0"
        assert registry.get_entry(spec.name, "0.1.0").status == "disabled"

        for idx in range(3):
            record_skill_usage(
                skill_name=spec.name,
                skill_version=next_version,
                trigger_reason="registry_match",
                task_id=f"task-new-fail-{idx}",
                success=False,
                error_type="regression",
                fallback_used=True,
                user_modified_result=True,
                duration=3.0,
                event_store=store,
            )
        new_health = compute_skill_health(spec.name, skill_version=next_version, event_store=store)
        assert new_health.health_status == "unhealthy"
        rollback = rollback_skill(
            spec.name,
            registry=registry,
            reason="new_version_regression",
            event_store=store,
        )
        assert rollback.success, rollback.as_dict()
        assert registry.active_entry(spec.name).version == "0.1.0"
        assert registry.get_entry(spec.name, "0.2.0").status == "rolled_back"
        assert rollback.created_candidate_id is not None


def test_retirement_and_memory_sync_proposal() -> None:
    with tempfile.TemporaryDirectory() as tmp_raw:
        tmp = Path(tmp_raw)
        store = EventStore(tmp / "memory.db")
        registry = SkillRegistry(tmp / "registry" / "registry.json")
        spec = _safe_cursor_spec(["stage10_replay_cursor_plan_sync"])
        _record_replay_event(store, spec)
        _forge_evaluate_shadow_install_activate(spec, tmp, store, registry)
        for idx in range(12):
            record_skill_usage(
                skill_name=spec.name,
                skill_version=spec.version,
                trigger_reason="registry_match",
                task_id=f"sync-ok-{idx}",
                success=True,
                duration=1.0,
                metadata={"trigger_correct": True, "shadow_comparison_score": 0.9},
                event_store=store,
            )
        health = compute_skill_health(spec.name, skill_version=spec.version, event_store=store)
        proposal = propose_memory_sync_for_skill_health(health, user_confirmed=True)
        assert proposal.proposed
        entry = registry.active_entry(spec.name)
        decision = evaluate_retirement(entry, health, user_requested_deprecation=True)
        assert decision.action == "deprecated"


def main() -> int:
    tests = [
        test_end_to_end_lifecycle_activation_upgrade_and_rollback,
        test_retirement_and_memory_sync_proposal,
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
    print("All Feedback/Registry lifecycle checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
