"""Focused tests for production lifecycle contracts and runtime publication."""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

import json
import ast
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from gateway_router import CapabilityDecision, CapabilityDecisionType
from evaluation import ShadowRunResult, aggregate_shadow_results
from context import ContextSnapshot, UsageHabit
from lifecycle.result_store import ResultStore
from lifecycle.lifecycle_orchestrator import _ActivationTransaction, run_lifecycle
from lifecycle.reporting_stage import generate_lifecycle_report
from lifecycle.run_models import (
    LifecycleRunRequest,
    LifecycleRunResult,
    LifecycleTerminalState,
)
from forge import forge_skill
from lifecycle.runtime_publisher import (
    finalize_runtime_publication,
    import_existing_runtime_skills,
    package_digest,
    publish_registry_entry,
    restore_runtime_publication,
)
from registry import SkillRegistry, SkillRegistryEntry, activate_skill, rollback_skill
from spec import SkillSpec


ROOT = Path(__file__).resolve().parents[2]


def _spec() -> SkillSpec:
    raw = json.loads((ROOT / "examples" / "skill_specs" / "project_analysis_to_cursor_plan.json").read_text(encoding="utf-8"))
    raw["name"] = "publisher-test"
    raw["display_name"] = "Publisher Test"
    return SkillSpec.model_validate(raw)


def _package(path: Path, spec: SkillSpec, marker: str) -> Path:
    package = path / spec.name
    (package / "tests").mkdir(parents=True)
    (package / "SKILL.md").write_text(
        f"---\nname: {spec.name}\ndescription: {spec.problem}\nversion: {spec.version}\n---\n\n# {spec.display_name}\n",
        encoding="utf-8",
    )
    (package / "manifest.json").write_text(json.dumps({"name": spec.name, "version": spec.version, "inputs": spec.inputs.model_dump(mode="json"), "outputs": spec.outputs.model_dump(mode="json"), "permissions": [item.model_dump(mode="json") for item in spec.permissions]}), encoding="utf-8")
    (package / "executor.py").write_text(f"MARKER = {marker!r}\n\ndef run(**kwargs):\n    return {{'success': True}}\n", encoding="utf-8")
    (package / "tests" / "eval_cases.json").write_text("[]\n", encoding="utf-8")
    (package / "tests" / "test_executor.py").write_text("def test_placeholder():\n    assert True\n", encoding="utf-8")
    (package / "CHANGELOG.md").write_text("# Changelog\n", encoding="utf-8")
    return package


def test_result_store_replaces_atomically() -> None:
    with tempfile.TemporaryDirectory() as raw:
        path = Path(raw) / "nested" / "result.json"
        result = LifecycleRunResult.create("one")
        ResultStore(path).save(result)
        result.run_id = "two"
        ResultStore(path).save(result)
        assert json.loads(path.read_text(encoding="utf-8"))["run_id"] == "two"
        assert not list(path.parent.glob("*.tmp"))


def test_reporting_stage_generates_explicit_structured_artifacts() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        spec = _spec()
        forged = forge_skill(
            spec,
            workspace=root / "forge",
            adapter_name="native",
            require_llm_implementation=False,
        )
        assert forged.success
        config = SimpleNamespace(
            paths=SimpleNamespace(
                reports_dir=root / "reports",
                package_reports_dir=root / "package-reports",
            ),
            reporting=SimpleNamespace(
                enabled=True,
                generate_compact_report=True,
                generate_full_report=True,
                write_json=True,
                write_markdown=True,
                mirror_to_package_reports=False,
            ),
        )
        entry = SkillRegistryEntry(
            spec.name,
            spec.version,
            "active",
            str(Path(forged.workspace) / spec.name),
            "",
            "",
        )

        report = generate_lifecycle_report(
            config=config,
            report_type="created",
            candidate={"name": spec.name, "problem": spec.problem},
            gateway_decision={"reason": "repeated evidence"},
            spec=spec,
            forge_result=forged,
            evaluation_report={"score": {"final_score": 1.0, "hard_gates": []}},
            registry_entry=entry,
            shadow_result={"success": True},
        )

        assert report.success
        assert Path(report.artifacts["report_json"]).is_file()
        assert Path(report.artifacts["report_markdown"]).is_file()
        assert Path(report.artifacts["report_compact"]).is_file()
        payload = json.loads(Path(report.artifacts["report_json"]).read_text(encoding="utf-8"))
        assert payload["report_type"] == "SKILL_CREATED"
        assert not (root / "package-reports").exists()


def test_running_result_snapshot_is_not_reported_as_failed() -> None:
    result = LifecycleRunResult.create("running")
    assert result.terminal_state == LifecycleTerminalState.RUNNING
    assert result.as_dict()["terminal_state"] == "running"


def _request(root: Path, *, result_file: Path, telemetry_ingestor=None, current_request: str = "") -> LifecycleRunRequest:
    return LifecycleRunRequest(
        run_id="lifecycle-test",
        config=SimpleNamespace(),
        hours=24,
        source="markdown",
        memory_dir=root / "memory",
        db_path=root / "events.db",
        table="interaction_logs",
        staging_dir=root / "staging",
        skills_dir=root / "skills",
        registry_dir=root / "registry",
        result_file=result_file,
        identity_path=root / "IDENTITY.md",
        current_request=current_request,
        telemetry_ingestor=telemetry_ingestor,
    )


def test_result_write_failure_returns_structured_failure() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        result_target = root / "result.json"
        result_target.mkdir()
        result = run_lifecycle(_request(root, result_file=result_target))
        assert result.terminal_state == LifecycleTerminalState.FAILED
        assert any("result" in error.lower() or "directory" in error.lower() for error in result.errors)


def test_publication_snapshot_is_persisted_inside_activation_transaction() -> None:
    source = (ROOT / "meta_skill" / "lifecycle" / "lifecycle_orchestrator.py").read_text(encoding="utf-8")
    tree = ast.parse(source)
    transactions = [
        node for node in ast.walk(tree)
        if isinstance(node, ast.With)
        and any("_ActivationTransaction" in ast.unparse(item.context_expr) for item in node.items)
    ]
    assert transactions
    publication_finishes = [
        node for node in ast.walk(transactions[0])
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "finish"
        and node.args
        and "PUBLICATION" in ast.unparse(node.args[0])
    ]
    assert publication_finishes


def test_non_approval_interrupt_finishes_structured_result() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)

        def interrupt(**_kwargs):
            raise KeyboardInterrupt()

        result_file = root / "result.json"
        result = run_lifecycle(
            _request(root, result_file=result_file, telemetry_ingestor=interrupt)
        )
        assert result.terminal_state == LifecycleTerminalState.FAILED
        persisted = json.loads(result_file.read_text(encoding="utf-8"))
        assert persisted["terminal_state"] == "failed"
        assert persisted["stages"]["telemetry_ingestion"]["status"] == "failed"


def test_existing_runtime_import_is_idempotent() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        runtime = root / "skills"
        (runtime / "existing").mkdir(parents=True)
        (runtime / "existing" / "SKILL.md").write_text("# existing\n", encoding="utf-8")
        registry = SkillRegistry(root / "registry" / "registry.json")
        assert len(import_existing_runtime_skills(runtime, registry=registry)) == 1
        assert import_existing_runtime_skills(runtime, registry=registry) == []
        entry = registry.active_entry("existing")
        assert entry and entry.version == "0.0.0-imported"
        assert entry.metadata["digest"] == package_digest(runtime / "existing")


def test_first_version_rollback_leaves_no_unpublished_active_entry() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        registry = SkillRegistry(root / "registry.json")
        entry = SkillRegistryEntry("first-skill", "1.0.0", "shadow", "/tmp/package", "", "")
        registry.upsert_entry(entry)
        assert activate_skill("first-skill", "1.0.0", registry=registry).success

        rollback = rollback_skill(
            "first-skill",
            registry=registry,
            reason="publication_failed",
        )

        assert rollback.success
        assert rollback.restored_entry is None
        assert registry.active_entry("first-skill") is None
        assert registry.get_entry("first-skill", "1.0.0").status == "rolled_back"


def test_publisher_replaces_runtime_and_keeps_backup() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        spec = _spec()
        forged = forge_skill(
            spec,
            workspace=root / "registry-package",
            adapter_name="native",
            require_llm_implementation=False,
        )
        assert forged.success, forged.as_dict()
        source = Path(forged.workspace) / spec.name
        (source / "executor.py").write_text("MARKER = 'new'\n\ndef run(**kwargs):\n    return {'success': True}\n", encoding="utf-8")
        runtime = root / "skills"
        old = _package(runtime, spec, "old")
        entry = SkillRegistryEntry(spec.name, spec.version, "active", str(source), "", "")
        published = publish_registry_entry(entry, spec=spec, skills_dir=runtime, backup_root=root / "backups")
        assert published.success, published.as_dict()
        assert "new" in (runtime / spec.name / "executor.py").read_text(encoding="utf-8")
        assert published.backup_path and Path(published.backup_path).exists()
        assert "old" in (Path(published.backup_path) / "executor.py").read_text(encoding="utf-8")
        assert restore_runtime_publication(published) == []
        assert published.restored
        assert "old" in (runtime / spec.name / "executor.py").read_text(encoding="utf-8")


def test_publisher_validation_failure_preserves_current_runtime() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        spec = _spec()
        runtime = root / "skills"
        _package(runtime, spec, "old")
        invalid = root / "invalid" / spec.name
        invalid.mkdir(parents=True)
        (invalid / "SKILL.md").write_text("not a valid package\n", encoding="utf-8")
        entry = SkillRegistryEntry(spec.name, spec.version, "active", str(invalid), "", "")

        published = publish_registry_entry(entry, spec=spec, skills_dir=runtime)

        assert not published.success
        assert "old" in (runtime / spec.name / "executor.py").read_text(encoding="utf-8")


def test_publisher_digest_mismatch_preserves_current_runtime() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        spec = _spec()
        runtime = root / "skills"
        _package(runtime, spec, "old")
        forged = forge_skill(
            spec,
            workspace=root / "forge",
            adapter_name="native",
            require_llm_implementation=False,
        )
        assert forged.success
        source = Path(forged.workspace) / spec.name
        entry = SkillRegistryEntry(
            spec.name,
            spec.version,
            "active",
            str(source),
            "",
            "",
            metadata={"digest": "tampered"},
        )

        published = publish_registry_entry(entry, spec=spec, skills_dir=runtime)

        assert not published.success
        assert any("digest" in error.lower() for error in published.errors)
        assert "old" in (runtime / spec.name / "executor.py").read_text(encoding="utf-8")


def test_publication_backup_can_be_finalized_by_policy() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        spec = _spec()
        runtime = root / "skills"
        _package(runtime, spec, "old")
        forged = forge_skill(
            spec,
            workspace=root / "forge",
            adapter_name="native",
            require_llm_implementation=False,
        )
        assert forged.success
        source = Path(forged.workspace) / spec.name
        entry = SkillRegistryEntry(spec.name, spec.version, "active", str(source), "", "")
        published = publish_registry_entry(entry, spec=spec, skills_dir=runtime)
        assert published.success and Path(published.backup_path).exists()

        assert finalize_runtime_publication(published, retain_backup=False) == []
        assert not Path(published.backup_path).exists()


def test_publisher_keyboard_interrupt_restores_current_runtime() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        spec = _spec()
        runtime = root / "skills"
        _package(runtime, spec, "old")
        forge = forge_skill(
            spec,
            workspace=root / "forge",
            require_llm_implementation=False,
        )
        assert forge.success
        source = Path(forge.workspace) / spec.name
        entry = SkillRegistryEntry(spec.name, spec.version, "active", str(source), "", "")
        import os

        real_replace = os.replace
        calls = 0

        def interrupt_after_backup(source_path, target_path):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise KeyboardInterrupt()
            return real_replace(source_path, target_path)

        with patch("lifecycle.runtime_publisher.os.replace", side_effect=interrupt_after_backup):
            result = publish_registry_entry(entry, spec=spec, skills_dir=runtime)

        assert not result.success
        assert result.restored
        assert "KeyboardInterrupt" in result.errors[0]
        assert "old" in (runtime / spec.name / "executor.py").read_text(encoding="utf-8")


def test_activation_transaction_rolls_back_after_interrupt() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        spec = _spec()
        registry = SkillRegistry(root / "registry" / "registry.json")
        runtime = root / "skills"
        _package(runtime, spec, "old")
        forged = forge_skill(
            spec,
            workspace=root / "forge",
            require_llm_implementation=False,
        )
        assert forged.success
        source = Path(forged.workspace) / spec.name
        old_entry = SkillRegistryEntry(spec.name, "0.0.1", "active", str(runtime / spec.name), "", "")
        new_entry = SkillRegistryEntry(spec.name, spec.version, "shadow", str(source), "", "")
        registry.upsert_entry(old_entry)
        registry.upsert_entry(new_entry)

        try:
            with _ActivationTransaction(
                registry,
                spec.name,
                spec.version,
                root / "identity",
            ) as transaction:
                activation = activate_skill(spec.name, spec.version, registry=registry)
                assert activation.success
                transaction.publication = publish_registry_entry(
                    activation.active_entry,
                    spec=spec,
                    skills_dir=runtime,
                )
                assert transaction.publication.success
                raise KeyboardInterrupt()
        except KeyboardInterrupt:
            pass

        assert registry.active_entry(spec.name).version == "0.0.1"
        assert "old" in (runtime / spec.name / "executor.py").read_text(encoding="utf-8")


def test_stale_publication_restore_does_not_overwrite_newer_runtime() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        spec = _spec()
        runtime = root / "skills"
        _package(runtime, spec, "old")
        first_forge = forge_skill(
            spec,
            workspace=root / "first",
            require_llm_implementation=False,
        )
        second_forge = forge_skill(
            spec,
            workspace=root / "second",
            require_llm_implementation=False,
        )
        assert first_forge.success and second_forge.success
        first_source = Path(first_forge.workspace) / spec.name
        second_source = Path(second_forge.workspace) / spec.name
        (first_source / "executor.py").write_text(
            "MARKER = 'first'\n\ndef run(**kwargs):\n    return {'success': True}\n",
            encoding="utf-8",
        )
        (second_source / "executor.py").write_text(
            "MARKER = 'second'\n\ndef run(**kwargs):\n    return {'success': True}\n",
            encoding="utf-8",
        )

        first = publish_registry_entry(
            SkillRegistryEntry(spec.name, "1.0.0", "active", str(first_source), "", ""),
            spec=spec,
            skills_dir=runtime,
        )
        second = publish_registry_entry(
            SkillRegistryEntry(spec.name, "2.0.0", "active", str(second_source), "", ""),
            spec=spec,
            skills_dir=runtime,
        )
        assert first.success and second.success

        errors = restore_runtime_publication(first)

        assert errors
        assert "second" in (runtime / spec.name / "executor.py").read_text(encoding="utf-8")


def test_lifecycle_sends_only_selected_candidates_to_gateway() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        selected = SimpleNamespace(
            candidate_id="selected",
            frequency=5,
            confidence=0.95,
            score=0.9,
        )
        rejected = SimpleNamespace(
            candidate_id="rejected",
            frequency=5,
            confidence=0.2,
            score=0.9,
        )
        detected = SimpleNamespace(
            degraded=False,
            error="",
            candidates=[rejected, selected],
            workflow_patterns=["pattern"],
        )
        config = SimpleNamespace(
            context=SimpleNamespace(max_snapshot_items=20),
            cognition=SimpleNamespace(
                enabled=False,
                min_confidence=0.75,
                min_evidence_count=3,
                allow_identity_changes=True,
                allow_soul_changes=True,
                allow_agents_changes=True,
                allow_user_changes=True,
                backup_before_apply=True,
            ),
            candidate=SimpleNamespace(
                min_frequency=3,
                min_confidence=0.7,
                min_score=0.65,
                top_k=3,
                max_skills_per_run=1,
                existing_skill_overlap_threshold=0.75,
                allow_explicit_single_occurrence=True,
                high_risk_permission_penalty=0.3,
            ),
        )
        captured: dict[str, object] = {}

        def detect(**kwargs):
            captured["detector_explicit"] = kwargs["explicit_user_request"]
            return detected

        def decide(*_args, **kwargs):
            captured["gateway"] = kwargs
            return CapabilityDecision(
                decision=CapabilityDecisionType.DIRECT_RESPONSE,
                reason="done",
                confidence=1.0,
            )

        request = _request(
            root,
            result_file=root / "result.json",
            current_request="请创建一个 skill 来自动完成这个流程",
        )
        request.config = config
        with (
            patch("lifecycle.lifecycle_orchestrator.build_context_snapshot", return_value={}),
            patch("lifecycle.lifecycle_orchestrator.detect_skill_candidates", side_effect=detect),
            patch("lifecycle.lifecycle_orchestrator.decide_capability", side_effect=decide),
        ):
            result = run_lifecycle(request)

        assert result.terminal_state == LifecycleTerminalState.NO_ACTION
        assert captured["detector_explicit"] is True
        gateway = captured["gateway"]
        assert gateway["candidates"] == [selected]
        assert "candidate_result" not in gateway
        assert gateway["explicit_create_skill"] is True


def test_shadow_aggregation_is_order_independent_and_preserves_all_cases() -> None:
    passing = ShadowRunResult(
        task_id="pass",
        baseline_result={"result": "expected"},
        shadow_result={"result": "actual"},
        comparison={"required_outputs_present": True},
        success=True,
        duration=0.2,
    )
    failing = ShadowRunResult(
        task_id="fail",
        baseline_result={"result": "expected"},
        shadow_result={},
        comparison={"required_outputs_present": False},
        success=False,
        errors=["missing result"],
        duration=0.4,
    )

    first = aggregate_shadow_results([passing, failing], minimum_success_rate=0.5).as_dict()
    second = aggregate_shadow_results([failing, passing], minimum_success_rate=0.5).as_dict()

    assert first["success"] and second["success"]
    assert first["case_count"] == second["case_count"] == 2
    assert first["success_rate"] == second["success_rate"] == 0.5
    assert {case["task_id"] for case in first["cases"]} == {"pass", "fail"}
    assert first["errors"] == ["fail: missing result"]


def test_cognition_only_proposal_reaches_proposal_ready_without_active_writes() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        evidence = ["one", "two", "three"]
        snapshot = ContextSnapshot(
            usage_habits=[
                UsageHabit(
                    category="preference",
                    habit="Prefers concise reports",
                    confidence=0.9,
                    frequency=3,
                    first_seen_at="2026-07-01T00:00:00+00:00",
                    last_seen_at="2026-07-10T00:00:00+00:00",
                    evidence_ids=evidence,
                )
            ]
        )
        config = SimpleNamespace(
            context=SimpleNamespace(max_snapshot_items=20),
            cognition=SimpleNamespace(
                enabled=True,
                min_confidence=0.75,
                min_evidence_count=3,
                allow_identity_changes=True,
                allow_soul_changes=True,
                allow_agents_changes=True,
                allow_user_changes=True,
                backup_before_apply=True,
            ),
            candidate=SimpleNamespace(
                min_frequency=3,
                min_score=0.65,
                top_k=3,
                max_skills_per_run=1,
                existing_skill_overlap_threshold=0.75,
                allow_explicit_single_occurrence=True,
                high_risk_permission_penalty=0.3,
            ),
        )
        request = _request(root, result_file=root / "result.json")
        request.config = config
        request.proposal_only = True
        detected = SimpleNamespace(
            degraded=False,
            error="",
            candidates=[],
            workflow_patterns=[],
        )
        with (
            patch("lifecycle.lifecycle_orchestrator.build_context_snapshot", return_value=snapshot),
            patch("lifecycle.lifecycle_orchestrator.detect_skill_candidates", return_value=detected),
            patch(
                "lifecycle.lifecycle_orchestrator.decide_capability",
                return_value=CapabilityDecision(
                    decision=CapabilityDecisionType.DIRECT_RESPONSE,
                    reason="no skill needed",
                    confidence=1.0,
                ),
            ),
        ):
            result = run_lifecycle(request)

        assert result.terminal_state == LifecycleTerminalState.PROPOSAL_READY
        assert result.cognition_proposal["proposals"]
        assert not (root / "USER.md").exists()
        persisted = json.loads((root / "result.json").read_text(encoding="utf-8"))
        assert persisted["stages"]["activation"]["status"] == "skipped"
        assert persisted["stages"]["runtime_publication"]["status"] == "skipped"


def test_cli_does_not_reference_legacy_cycle() -> None:
    source = (ROOT / "scripts" / "run_satellite.py").read_text(encoding="utf-8")
    assert "import cycle_runner" not in source
    assert "run_cycle_entry" not in source
    assert "log_sniffer" not in source
    assert "provider = args.provider\n" in source
    assert "Optional LLM Forge provider override" in source
    assert "Optional LLM Forge model override" in source


def test_cli_requires_per_run_registry_and_result_paths() -> None:
    from scripts.run_satellite import build_parser

    parser = build_parser()
    try:
        parser.parse_args(["run"])
    except SystemExit as exc:
        assert exc.code == 2
    else:
        raise AssertionError("run accepted shared default Registry/result paths")

    parsed = parser.parse_args(
        [
            "run",
            "--registry-dir",
            "/tmp/satellite-registry",
            "--result-file",
            "/tmp/satellite-result.json",
        ]
    )
    assert parsed.registry_dir == "/tmp/satellite-registry"
    assert parsed.result_file == "/tmp/satellite-result.json"


def test_publication_backup_is_scoped_to_explicit_registry() -> None:
    source = (ROOT / "meta_skill" / "lifecycle" / "lifecycle_orchestrator.py").read_text(
        encoding="utf-8"
    )
    assert 'backup_root=request.registry_dir / "publication_backups"' in source
    assert "backup_root=request.config.paths.backups_dir" not in source


def test_legacy_execution_modules_are_removed() -> None:
    root = Path(__file__).resolve().parents[1]
    for name in ("cycle_runner.py", "executor_bridge.py", "log_sniffer.py", "main_satellite.py"):
        assert not (root / name).exists(), name
    gateway_source = (root / "gateway_router.py").read_text(encoding="utf-8")
    assert "class GatewayDecision" not in gateway_source
    assert "def evaluate_habits" not in gateway_source


def main() -> int:
    tests = [
        test_result_store_replaces_atomically,
        test_reporting_stage_generates_explicit_structured_artifacts,
        test_running_result_snapshot_is_not_reported_as_failed,
        test_result_write_failure_returns_structured_failure,
        test_publication_snapshot_is_persisted_inside_activation_transaction,
        test_non_approval_interrupt_finishes_structured_result,
        test_existing_runtime_import_is_idempotent,
        test_first_version_rollback_leaves_no_unpublished_active_entry,
        test_publisher_replaces_runtime_and_keeps_backup,
        test_publisher_validation_failure_preserves_current_runtime,
        test_publisher_digest_mismatch_preserves_current_runtime,
        test_publication_backup_can_be_finalized_by_policy,
        test_publisher_keyboard_interrupt_restores_current_runtime,
        test_activation_transaction_rolls_back_after_interrupt,
        test_stale_publication_restore_does_not_overwrite_newer_runtime,
        test_lifecycle_sends_only_selected_candidates_to_gateway,
        test_shadow_aggregation_is_order_independent_and_preserves_all_cases,
        test_cognition_only_proposal_reaches_proposal_ready_without_active_writes,
        test_cli_does_not_reference_legacy_cycle,
        test_cli_requires_per_run_registry_and_result_paths,
        test_publication_backup_is_scoped_to_explicit_registry,
        test_legacy_execution_modules_are_removed,
    ]
    for test in tests:
        test()
        print(f"[PASS] {test.__name__}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
