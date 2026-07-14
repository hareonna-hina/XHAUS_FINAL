"""Checks for structured explanation reports and feedback parsing."""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

import json
import os
import tempfile
from pathlib import Path

from memory import EventStore, InteractionEvent
from reporting import (
    CognitionChangeProposal,
    CognitionChangeType,
    DocumentTarget,
    LifecycleStatus,
    ProposalStatus,
    ReportStore,
    ReportType,
    SkillReportContext,
    apply_cognition_proposals,
    generate_cognition_advice_report,
    generate_cognition_applied_report,
    generate_skill_report,
    parse_feedback,
    render_compact_summary,
    render_full_report,
)
from reporting.feedback_schema import FeedbackParseStatus, FeedbackType
from spec import SkillSpec


def _example_path(name: str) -> Path:
    local = Path(__file__).resolve().parents[2] / "examples" / "skill_specs" / name
    if local.exists():
        return local
    configured = os.environ.get("SATELLITE_ROOT")
    if configured:
        return Path(configured) / "examples" / "skill_specs" / name
    return local


def _spec() -> SkillSpec:
    return SkillSpec.model_validate(json.loads(_example_path("paper_digest_workflow.json").read_text(encoding="utf-8")))


def _forge(tmp: Path, spec: SkillSpec, *, success: bool = True) -> dict:
    skill_dir = tmp / "forge" / spec.name
    skill_dir.mkdir(parents=True, exist_ok=True)
    for name in ("SKILL.md", "manifest.json", "executor.py", "tests/eval_cases.json", "test/test_executor.py", "CHANGELOG.md"):
        path = skill_dir / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("placeholder\n", encoding="utf-8")
    return {
        "success": success,
        "skill_name": spec.name,
        "version": spec.version,
        "workspace": str(tmp / "forge"),
        "generated_files": [
            "SKILL.md",
            "manifest.json",
            "executor.py",
            "tests/eval_cases.json",
            "test/test_executor.py",
            "CHANGELOG.md",
        ],
        "adapter": "native",
        "errors": [] if success else ["compile failed"],
    }


def _evaluation(*, allowed: bool = True, failed: bool = False) -> dict:
    return {
        "score": {
            "final_score": 0.88 if allowed else 0.35,
            "allowed_for_shadow": allowed,
            "hard_gates": ["unit_tests_failed"] if failed else [],
            "failure_reasons": ["unit tests failed"] if failed else [],
        },
        "checks": {
            "static_check": {"passed": not failed, "score": 1.0},
            "trigger_evaluation": {"passed": True, "score": 1.0},
            "unit_tests": {"passed": not failed, "score": 1.0 if not failed else 0.0},
            "historical_replay": {"passed": not failed, "score": 0.9 if not failed else 0.0},
        },
        "report_paths": {"json": "/tmp/eval.json"},
    }


def _registry(status: str = "shadow") -> dict:
    return {
        "skill_name": "paper-digest-workflow",
        "version": "0.1.0",
        "status": status,
        "package_path": "/tmp/pkg",
        "spec_path": "/tmp/spec.json",
        "evaluation_report_path": "/tmp/eval.json",
    }


def _event_store(tmp: Path, evidence_id: str) -> EventStore:
    store = EventStore(tmp / "memory.db")
    event = InteractionEvent(
        event_id=evidence_id,
        session_id="reporting",
        user_intent="Create paper digest with api_key='SECRET1234567890'",
        input_summary="User asked digest; email me@example.com; token=SECRET123456",
        output_summary="Digest",
        result_status="success",
        source="test",
    )
    assert store.add_interaction(event) == evidence_id
    return store


def _context(tmp: Path, *, status: str = "", failed: bool = False):
    spec = _spec()
    store = _event_store(tmp, spec.evidence_ids[0])
    return SkillReportContext(
        candidate={
            "candidate_id": "candidate_report",
            "name": "Paper Digest",
            "problem": "Repeated paper digest workflow",
            "score": 0.8,
            "evidence_ids": spec.evidence_ids,
        },
        gateway_decision={
            "decision": "PROPOSE_NEW_SKILL",
            "reason": "Repeated workflow has enough evidence",
            "confidence": 0.78,
            "evidence_ids": spec.evidence_ids,
        },
        skill_spec=spec,
        forge_result=_forge(tmp, spec, success=not failed),
        evaluation_report=_evaluation(allowed=not failed, failed=failed),
        registry_entry=_registry(status) if status else None,
        shadow_result={"success": status == "shadow"},
        event_store=store,
    )


def _proposal(pid: str = "USER-20260701-001", *, confidence: float = 0.82) -> CognitionChangeProposal:
    return CognitionChangeProposal(
        proposal_id=pid,
        target_document=DocumentTarget.USER,
        change_type=CognitionChangeType.ADD,
        current_text_summary="No stable paper digest preference recorded.",
        proposed_text="- User often asks for structured paper digests.",
        reason="Repeated paper digest requests.",
        expected_effect="Future paper summaries can use the preferred structure.",
        risk="May overfit if this was temporary.",
        confidence=confidence,
        evidence_ids=["interaction_report_001"],
    )


def test_new_skill_created_report() -> None:
    with tempfile.TemporaryDirectory() as raw:
        tmp = Path(raw)
        report, result = generate_skill_report(
            ReportType.SKILL_CREATED,
            _context(tmp),
            store=ReportStore(tmp / "reports"),
        )
        assert report.report_type == ReportType.SKILL_CREATED
        assert report.lifecycle_status == LifecycleStatus.SHADOW_ELIGIBLE
        assert result and result.success
        assert "Trigger" in report.usage.summary


def test_skill_upgraded_report() -> None:
    with tempfile.TemporaryDirectory() as raw:
        tmp = Path(raw)
        report, _ = generate_skill_report(
            ReportType.SKILL_UPGRADED,
            _context(tmp, status="active"),
            store=ReportStore(tmp / "reports"),
        )
        assert report.report_type == ReportType.SKILL_UPGRADED
        assert report.lifecycle_status == LifecycleStatus.ACTIVE


def test_skill_generation_failure_report() -> None:
    with tempfile.TemporaryDirectory() as raw:
        tmp = Path(raw)
        report, _ = generate_skill_report(
            ReportType.SKILL_CREATED,
            _context(tmp, failed=True),
            store=ReportStore(tmp / "reports"),
        )
        assert report.lifecycle_status == LifecycleStatus.TEST_FAILED
        assert "unit_tests_failed" in str(report.validation.metadata)


def test_skill_not_enabled_status() -> None:
    with tempfile.TemporaryDirectory() as raw:
        tmp = Path(raw)
        report, _ = generate_skill_report(
            ReportType.SKILL_CREATED,
            _context(tmp),
            store=ReportStore(tmp / "reports"),
        )
        assert report.lifecycle_status != LifecycleStatus.ACTIVE
        assert "尚未启用" in report.limitations.summary


def test_skill_shadow_status() -> None:
    with tempfile.TemporaryDirectory() as raw:
        tmp = Path(raw)
        report, _ = generate_skill_report(
            ReportType.SKILL_CREATED,
            _context(tmp, status="shadow"),
            store=ReportStore(tmp / "reports"),
        )
        assert report.lifecycle_status == LifecycleStatus.SHADOW


def test_cognition_advice_report() -> None:
    with tempfile.TemporaryDirectory() as raw:
        tmp = Path(raw)
        report, _ = generate_cognition_advice_report(
            [_proposal()],
            documents_without_advice=[DocumentTarget.IDENTITY, DocumentTarget.SOUL, DocumentTarget.AGENTS],
            store=ReportStore(tmp / "reports"),
        )
        assert report.report_type == ReportType.COGNITION_ADVICE
        assert report.lifecycle_status == LifecycleStatus.WAITING_USER_CONFIRMATION
        assert report.metadata["applied"] is False


def test_cognition_applied_report() -> None:
    with tempfile.TemporaryDirectory() as raw:
        tmp = Path(raw)
        docs = tmp / "docs"
        docs.mkdir()
        (docs / "USER.md").write_text("# USER\n", encoding="utf-8")
        result = apply_cognition_proposals([_proposal()], document_dir=docs, accepted_ids=["USER-20260701-001"])
        report, _ = generate_cognition_applied_report(result, store=ReportStore(tmp / "reports"))
        assert report.report_type == ReportType.COGNITION_APPLIED
        assert result.success
        assert result.backups["USER.md"]


def test_unconfirmed_advice_does_not_modify_files() -> None:
    with tempfile.TemporaryDirectory() as raw:
        tmp = Path(raw)
        docs = tmp / "docs"
        docs.mkdir()
        user = docs / "USER.md"
        user.write_text("# USER\n", encoding="utf-8")
        generate_cognition_advice_report([_proposal()], store=ReportStore(tmp / "reports"))
        assert user.read_text(encoding="utf-8") == "# USER\n"


def test_agents_target_writes_agents_file() -> None:
    proposal = CognitionChangeProposal(
        proposal_id="AGENTS-20260701-001",
        target_document=DocumentTarget.AGENTS,
        change_type=CognitionChangeType.ADD,
        current_text_summary="No operating rule recorded.",
        proposed_text="- Draft a plan before multi-file edits.",
        reason="Repeated user request.",
        expected_effect="Keep multi-file edits more predictable.",
        risk="May be too broad if applied to tiny fixes.",
        confidence=0.8,
        evidence_ids=["interaction_report_002"],
    )
    with tempfile.TemporaryDirectory() as raw:
        docs = Path(raw) / "docs"
        result = apply_cognition_proposals([proposal], document_dir=docs, accepted_ids=["AGENTS-20260701-001"])
        assert "AGENTS.md" in result.applied_files
        assert (docs / "AGENTS.md").exists()
        assert {path.name for path in docs.iterdir()} == {"AGENTS.md"}


def test_evidence_redaction() -> None:
    with tempfile.TemporaryDirectory() as raw:
        tmp = Path(raw)
        report, _ = generate_skill_report(ReportType.SKILL_CREATED, _context(tmp), store=ReportStore(tmp / "reports"))
        text = render_full_report(report)
        assert "SECRET123456" not in text
        assert "[REDACTED_SECRET]" in text
        assert "[REDACTED_EMAIL]" in text


def test_low_confidence_displayed() -> None:
    with tempfile.TemporaryDirectory() as raw:
        tmp = Path(raw)
        report, _ = generate_cognition_advice_report([_proposal(confidence=0.3)], store=ReportStore(tmp / "reports"))
        assert report.confidence < 0.5
        assert "0.30" in render_full_report(report)


def test_accept_feedback_parse() -> None:
    event = parse_feedback("接受 USER-20260701-001。", report_id="report_1")
    assert event.feedback_type == FeedbackType.ACCEPT
    assert event.target_id == "USER-20260701-001"
    assert event.parse_status == FeedbackParseStatus.PARSED


def test_reject_feedback_parse() -> None:
    event = parse_feedback("拒绝 SOUL-20260701-002。", report_id="report_1")
    assert event.feedback_type == FeedbackType.REJECT
    assert event.target_id == "SOUL-20260701-002"


def test_trigger_correction_parse() -> None:
    event = parse_feedback("这个 trigger 太宽泛，请限定为论文总结。", report_id="report_1")
    assert event.feedback_type == FeedbackType.TRIGGER_CORRECTION


def test_ambiguous_feedback_needs_review() -> None:
    event = parse_feedback("嗯再看看吧", report_id="report_1")
    assert event.parse_status == FeedbackParseStatus.NEEDS_REVIEW


def test_markdown_and_json_reports_consistent() -> None:
    with tempfile.TemporaryDirectory() as raw:
        tmp = Path(raw)
        report, result = generate_skill_report(
            ReportType.SKILL_CREATED,
            _context(tmp),
            store=ReportStore(tmp / "reports"),
        )
        data = json.loads(Path(result.json_path).read_text(encoding="utf-8"))
        markdown = Path(result.markdown_path).read_text(encoding="utf-8")
        assert data["report_id"] == report.report_id
        assert report.report_id in markdown
        assert render_compact_summary(report).splitlines()[0] in markdown


def test_report_write_failure_does_not_block() -> None:
    with tempfile.TemporaryDirectory() as raw:
        tmp = Path(raw)
        bad_root = tmp / "not_a_dir"
        bad_root.write_text("file blocks directory creation", encoding="utf-8")
        report, result = generate_skill_report(
            ReportType.SKILL_CREATED,
            _context(tmp),
            store=ReportStore(bad_root),
        )
        assert report.report_id
        assert result is not None
        assert not result.success
        assert result.warnings


def main() -> int:
    tests = [
        test_new_skill_created_report,
        test_skill_upgraded_report,
        test_skill_generation_failure_report,
        test_skill_not_enabled_status,
        test_skill_shadow_status,
        test_cognition_advice_report,
        test_cognition_applied_report,
        test_unconfirmed_advice_does_not_modify_files,
        test_agents_target_writes_agents_file,
        test_evidence_redaction,
        test_low_confidence_displayed,
        test_accept_feedback_parse,
        test_reject_feedback_parse,
        test_trigger_correction_parse,
        test_ambiguous_feedback_needs_review,
        test_markdown_and_json_reports_consistent,
        test_report_write_failure_does_not_block,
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
    print("All reporting system checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
