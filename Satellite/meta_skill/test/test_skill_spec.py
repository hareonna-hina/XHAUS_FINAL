"""Stage 7 checks for the SkillSpec layer."""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from gateway_router import CapabilityDecision, CapabilityDecisionType
from spec import (
    PermissionName,
    PermissionSpec,
    RelationshipType,
    SkillSpec,
    SuccessCriteria,
    build_spec_from_candidate,
    build_spec_from_explicit_request,
    skill_spec_schema,
    validate_skill_spec,
)


@dataclass(slots=True)
class FakeCandidate:
    candidate_id: str = "candidate_project_plan"
    name: str = "Automate Project Analysis To Cursor Plan"
    problem: str = "Analyze a project and produce a Cursor implementation plan."
    source_pattern_id: str = "pattern_project_plan"
    evidence_ids: list[str] = field(
        default_factory=lambda: ["interaction_a", "interaction_b", "interaction_c"]
    )
    frequency: int = 3
    estimated_value: float = 0.8
    input_output_stability: float = 0.8
    verifiability: float = 0.9
    existing_skill_match: str = ""
    permission_risk: float = 0.2
    failure_risk: float = 0.1
    score: float = 0.78
    recommendation: str = "CREATE_NEW"
    status: str = "candidate"
    scoring_breakdown: dict[str, float] = field(default_factory=lambda: {"frequency_score": 0.8})
    duplicate: Any = None
    reasons: list[str] = field(default_factory=lambda: ["Observed three similar project planning tasks."])
    metadata: dict[str, Any] = field(
        default_factory=lambda: {
            "tool_sequence": ["search_code", "read_file", "run_test"]
        }
    )


def _candidate_decision() -> CapabilityDecision:
    return CapabilityDecision(
        decision=CapabilityDecisionType.PROPOSE_NEW_SKILL,
        reason="Stable candidate with enough evidence.",
        confidence=0.78,
        evidence_ids=["gateway_evidence"],
        candidate_id="candidate_project_plan",
    )


def _upgrade_decision() -> CapabilityDecision:
    return CapabilityDecision(
        decision=CapabilityDecisionType.UPGRADE_EXISTING_SKILL,
        reason="Existing Skill needs broader project planning coverage.",
        confidence=0.76,
        evidence_ids=["gateway_upgrade"],
        matched_skills=["project-planner"],
        selected_skills=["project-planner"],
        candidate_id="candidate_project_plan",
    )


def test_candidate_builds_valid_spec() -> None:
    spec = build_spec_from_candidate(
        FakeCandidate(),
        gateway_decision=_candidate_decision(),
        user_request="Analyze this project and produce a Cursor implementation plan.",
    )
    report = validate_skill_spec(spec)
    assert report.valid, report.as_dict()
    assert report.forge_allowed is True
    assert spec.existing_skill_relationship.relationship == RelationshipType.MERGE
    assert spec.triggers and spec.anti_triggers
    assert spec.inputs.fields
    assert spec.outputs.required_fields


def test_explicit_request_builds_valid_spec() -> None:
    spec = build_spec_from_explicit_request(
        "Create a Skill that turns a supplied paper into a structured digest.",
        gateway_decision=CapabilityDecision(
            decision=CapabilityDecisionType.PROPOSE_NEW_SKILL,
            reason="The user explicitly requested Skill creation.",
            confidence=0.7,
            evidence_ids=["explicit_request"],
        ),
        available_tools=["read_file"],
        name_hint="paper-digest-workflow",
    )
    report = validate_skill_spec(spec)
    assert report.valid, report.as_dict()
    assert spec.existing_skill_relationship.relationship == RelationshipType.NEW


def test_missing_trigger_is_rejected() -> None:
    spec = build_spec_from_candidate(FakeCandidate(), gateway_decision=_candidate_decision())
    data = spec.model_dump(mode="json")
    data["triggers"] = []
    report = validate_skill_spec(data)
    assert not report.valid
    assert any("triggers" in issue.field for issue in report.issues)


def test_missing_input_structure_is_rejected() -> None:
    spec = build_spec_from_candidate(FakeCandidate(), gateway_decision=_candidate_decision())
    data = spec.model_dump(mode="json")
    data["inputs"]["fields"] = {}
    report = validate_skill_spec(data)
    assert not report.valid
    assert any("inputs.fields" in issue.field for issue in report.issues)


def test_unverifiable_success_criteria_is_rejected() -> None:
    spec = build_spec_from_candidate(FakeCandidate(), gateway_decision=_candidate_decision())
    data = spec.model_dump(mode="json")
    data["success_criteria"] = {
        "required_outputs": [],
        "required_checks": [],
        "forbidden_actions": [],
        "tool_success_required": False,
        "structured_error_required": True,
        "judge_notes": "Make it good.",
    }
    report = validate_skill_spec(data)
    assert not report.valid
    assert any("success_criteria" in issue.field for issue in report.issues)


def test_missing_permission_is_rejected() -> None:
    spec = build_spec_from_candidate(FakeCandidate(), gateway_decision=_candidate_decision())
    data = spec.model_dump(mode="json")
    data["permissions"] = [
        permission for permission in data["permissions"] if permission["name"] != PermissionName.FILE_READ.value
    ]
    report = validate_skill_spec(data)
    assert not report.valid
    assert report.permission_report is not None
    assert "file_read" in report.permission_report.missing_permissions


def test_excessive_permission_is_rejected() -> None:
    spec = build_spec_from_candidate(FakeCandidate(), gateway_decision=_candidate_decision())
    data = spec.model_dump(mode="json")
    data["permissions"].append(
        PermissionSpec(
            name=PermissionName.NETWORK,
            reason="Not actually needed for this local project planning workflow.",
            scope="Only the declared workflow.",
            risk_level="medium",
        ).model_dump(mode="json")
    )
    report = validate_skill_spec(data)
    assert not report.valid
    assert report.permission_report is not None
    assert "network" in report.permission_report.excessive_permissions


def test_trigger_conflict_is_rejected() -> None:
    spec = build_spec_from_candidate(
        FakeCandidate(),
        gateway_decision=_candidate_decision(),
        user_request="Analyze this project and produce a Cursor implementation plan.",
    )
    report = validate_skill_spec(
        spec,
        existing_triggers={
            "existing-project-planner": [
                "Analyze this project and produce a Cursor implementation plan."
            ]
        },
    )
    assert not report.valid
    assert any(issue.code == "trigger_conflict" for issue in report.issues)


def test_upgrade_spec_relationship() -> None:
    candidate = FakeCandidate(
        recommendation="UPGRADE_EXISTING",
        existing_skill_match="project-planner",
    )
    spec = build_spec_from_candidate(candidate, gateway_decision=_upgrade_decision())
    report = validate_skill_spec(
        spec,
        existing_triggers={"project-planner": ["Analyze project and create implementation plan"]},
    )
    assert report.valid, report.as_dict()
    relationship = spec.existing_skill_relationship
    assert relationship.relationship == RelationshipType.EXTENSION
    assert relationship.base_skill == "project-planner"
    assert relationship.backward_compatibility
    assert relationship.migration_notes


def test_json_schema_and_examples() -> None:
    schema_path = Path(__file__).resolve().parents[1] / "spec" / "skill_spec.schema.json"
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    generated = skill_spec_schema()
    assert schema["required"] == generated["required"]
    assert schema["properties"].keys() == generated["properties"].keys()

    examples_dir = Path(__file__).resolve().parents[2] / "examples" / "skill_specs"
    for example in (
        examples_dir / "project_analysis_to_cursor_plan.json",
        examples_dir / "paper_digest_workflow.json",
    ):
        payload = json.loads(example.read_text(encoding="utf-8"))
        spec = SkillSpec.model_validate(payload)
        report = validate_skill_spec(spec)
        assert report.valid, f"{example.name}: {report.as_dict()}"


def main() -> int:
    tests = [
        test_candidate_builds_valid_spec,
        test_explicit_request_builds_valid_spec,
        test_missing_trigger_is_rejected,
        test_missing_input_structure_is_rejected,
        test_unverifiable_success_criteria_is_rejected,
        test_missing_permission_is_rejected,
        test_excessive_permission_is_rejected,
        test_trigger_conflict_is_rejected,
        test_upgrade_spec_relationship,
        test_json_schema_and_examples,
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
    print("All SkillSpec checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
