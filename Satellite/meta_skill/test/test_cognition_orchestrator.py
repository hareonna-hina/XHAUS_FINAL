"""Cognition proposal and application tests."""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import cognition.cognition_orchestrator as cognition_module
from cognition import apply_cognition_changes, generate_cognition_proposal
from context import ActiveProject, ContextSnapshot, InterestSignal, UsageHabit


def _config(**overrides):
    values = {
        "enabled": True,
        "min_confidence": 0.75,
        "min_evidence_count": 3,
        "allow_identity_changes": True,
        "allow_soul_changes": True,
        "allow_agents_changes": True,
        "allow_user_changes": True,
        "backup_before_apply": True,
    }
    values.update(overrides)
    return SimpleNamespace(**values)


def _snapshot() -> ContextSnapshot:
    evidence = ["one", "two", "three"]
    return ContextSnapshot(
        usage_habits=[
            UsageHabit(
                category="preference",
                habit="Prefers concise implementation plans",
                confidence=0.9,
                frequency=4,
                first_seen_at="2026-07-01T00:00:00+00:00",
                last_seen_at="2026-07-10T00:00:00+00:00",
                evidence_ids=evidence,
            ),
            UsageHabit(
                category="workflow",
                habit="Run tests before reporting completion",
                confidence=0.85,
                frequency=3,
                first_seen_at="2026-07-01T00:00:00+00:00",
                last_seen_at="2026-07-10T00:00:00+00:00",
                evidence_ids=evidence,
            ),
        ],
        stable_interests=[
            InterestSignal(
                name="Satellite lifecycle architecture",
                status="stable",
                confidence=0.8,
                frequency=3,
                first_seen_at="2026-07-01T00:00:00+00:00",
                last_seen_at="2026-07-10T00:00:00+00:00",
                evidence_ids=evidence,
            )
        ],
        active_projects=[
            ActiveProject(
                project_id="satellite",
                project_name="Satellite",
                description="Modular Skill lifecycle",
                confidence=0.9,
                evidence_ids=evidence,
            )
        ],
    )


def test_cognition_proposal_routes_stable_signals_and_is_deterministic() -> None:
    first = generate_cognition_proposal(_snapshot(), config=_config())
    second = generate_cognition_proposal(_snapshot(), config=_config())

    assert first.as_dict() == second.as_dict()
    assert len(first.proposals) == 4
    targets = [proposal.target_document.value for proposal in first.proposals]
    assert targets.count("USER") == 3
    assert targets.count("AGENTS") == 1
    assert all(len(proposal.evidence_ids) >= 3 for proposal in first.proposals)


def test_cognition_proposal_respects_thresholds_and_target_switches() -> None:
    result = generate_cognition_proposal(
        _snapshot(),
        config=_config(min_confidence=0.95, allow_agents_changes=False),
    )
    assert result.proposals == []
    assert result.skipped


def test_cognition_proposal_ignores_rejected_and_superseded_habits() -> None:
    snapshot = _snapshot()
    snapshot.usage_habits[0].status = "rejected"
    snapshot.usage_habits[1].status = "superseded"

    result = generate_cognition_proposal(snapshot, config=_config())

    proposed_text = "\n".join(item.proposed_text for item in result.proposals)
    assert "Prefers concise implementation plans" not in proposed_text
    assert "Run tests before reporting completion" not in proposed_text


def test_cognition_application_is_deduplicated_and_backed_up() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        (root / "USER.md").write_text("# USER\n", encoding="utf-8")
        proposal = generate_cognition_proposal(_snapshot(), config=_config())

        first = apply_cognition_changes(proposal.proposals, document_dir=root)
        second = apply_cognition_changes(proposal.proposals, document_dir=root)

        assert first.success and second.success
        assert first.applied_files == ["AGENTS.md", "USER.md"]
        assert second.applied_files == []
        assert first.backups["USER.md"]
        user_text = (root / "USER.md").read_text(encoding="utf-8")
        assert user_text.count("Prefers concise implementation plans") == 1


def test_cognition_application_restores_all_documents_on_keyboard_interrupt() -> None:
    with tempfile.TemporaryDirectory() as raw:
        root = Path(raw)
        (root / "USER.md").write_text("# USER\n\n- Original.\n", encoding="utf-8")
        proposal = generate_cognition_proposal(_snapshot(), config=_config())
        original_write = cognition_module._atomic_write_text
        calls = 0

        def interrupt_second_write(path: Path, content: str) -> None:
            nonlocal calls
            calls += 1
            if calls == 2:
                raise KeyboardInterrupt()
            original_write(path, content)

        with patch.object(cognition_module, "_atomic_write_text", side_effect=interrupt_second_write):
            result = apply_cognition_changes(proposal.proposals, document_dir=root)

        assert not result.success
        assert "KeyboardInterrupt" in result.errors[0]
        assert (root / "USER.md").read_text(encoding="utf-8") == "# USER\n\n- Original.\n"
        assert not (root / "AGENTS.md").exists()



def test_cognition_proposal_accepts_one_explicit_preference() -> None:
    snapshot = ContextSnapshot(
        usage_habits=[
            UsageHabit(
                category="explicit_preference",
                habit="I prefer cool weather in summer.",
                confidence=1.0,
                frequency=1,
                first_seen_at="2026-07-16T00:00:00+00:00",
                last_seen_at="2026-07-16T00:00:00+00:00",
                evidence_ids=["direct-preference"],
            )
        ]
    )
    result = generate_cognition_proposal(snapshot, config=_config(min_confidence=0.99, min_evidence_count=9))
    assert len(result.proposals) == 1
    proposal = result.proposals[0]
    assert proposal.target_document.value == "USER"
    assert proposal.proposed_text == "- I prefer cool weather in summer."
    assert proposal.metadata["signal_kind"] == "explicit_preference"


def main() -> int:
    tests = [
        test_cognition_proposal_routes_stable_signals_and_is_deterministic,
        test_cognition_proposal_respects_thresholds_and_target_switches,
        test_cognition_proposal_ignores_rejected_and_superseded_habits,
        test_cognition_proposal_accepts_one_explicit_preference,
        test_cognition_application_is_deduplicated_and_backed_up,
        test_cognition_application_restores_all_documents_on_keyboard_interrupt,
    ]
    for test in tests:
        test()
        print(f"[PASS] {test.__name__}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
