"""Stage 6 checks for gateway_router.decide_capability.

These tests are intentionally offline and rule-based. They verify that Gateway
can choose a capability path without generating SkillSpec or executor.py.
"""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

from dataclasses import dataclass, field
from typing import Any

from gateway_router import CapabilityDecisionType, decide_capability


@dataclass(slots=True)
class FakeSkill:
    name: str
    description: str = ""
    tier: str = "user"


class FakeRegistry:
    def __init__(self, hits: list[tuple[str, float]] | None = None) -> None:
        self.hits = hits or []

    def match(self, request: str) -> list[tuple[FakeSkill, float]]:
        return [(FakeSkill(name=name), score) for name, score in self.hits]


class BrokenRegistry:
    def match(self, request: str) -> list[Any]:
        raise RuntimeError("database locked")


class BrokenContext:
    @property
    def degraded(self) -> bool:
        raise RuntimeError("context unavailable")


@dataclass(slots=True)
class FakeOverlap:
    skill_name: str
    overlap_score: float = 0.0
    overlap_reason: str = ""


@dataclass(slots=True)
class FakeDuplicate:
    matched_skills: list[FakeOverlap] = field(default_factory=list)
    overlap_score: float = 0.0
    overlap_reason: str = ""


@dataclass(slots=True)
class FakeCandidate:
    candidate_id: str = "candidate_demo"
    name: str = "Automate Demo"
    recommendation: str = "KEEP_OBSERVING"
    status: str = "observed"
    score: float = 0.30
    frequency: int = 1
    evidence_ids: list[str] = field(default_factory=lambda: ["interaction_1"])
    existing_skill_match: str = ""
    permission_risk: float = 0.0
    failure_risk: float = 0.0
    duplicate: FakeDuplicate = field(default_factory=FakeDuplicate)
    scoring_breakdown: dict[str, float] = field(default_factory=dict)
    reasons: list[str] = field(default_factory=list)


def _assert_decision(payload, expected: CapabilityDecisionType) -> None:
    assert payload.decision == expected, payload.as_dict()
    assert payload.reason.strip(), payload.as_dict()
    assert 0.0 <= payload.confidence <= 1.0, payload.as_dict()
    assert payload.evidence_ids, payload.as_dict()
    as_dict = payload.as_dict()
    assert as_dict["decision"] == expected.value


def test_direct_response() -> None:
    decision = decide_capability("法国首都是哪里？")
    _assert_decision(decision, CapabilityDecisionType.DIRECT_RESPONSE)


def test_use_existing_single_skill() -> None:
    decision = decide_capability(
        "帮我总结这篇论文",
        skill_registry=FakeRegistry([("paper-summarizer", 18.0)]),
    )
    _assert_decision(decision, CapabilityDecisionType.USE_EXISTING_SKILL)
    assert decision.selected_skills == ["paper-summarizer"]


def test_compose_existing_skills() -> None:
    decision = decide_capability(
        "先总结论文，然后格式化输出成 Markdown",
        skill_registry=FakeRegistry(
            [("paper-summarizer", 18.0), ("markdown-formatter", 16.0)]
        ),
    )
    _assert_decision(decision, CapabilityDecisionType.COMPOSE_EXISTING_SKILLS)
    assert decision.metadata["execution_order"] == [
        "paper-summarizer",
        "markdown-formatter",
    ]


def test_insufficient_repetition_records_only() -> None:
    candidate = FakeCandidate(
        candidate_id="candidate_once",
        recommendation="KEEP_OBSERVING",
        status="observed",
        frequency=1,
        score=0.35,
    )
    decision = decide_capability("把这次分析整理成 Cursor 修改计划", candidates=[candidate])
    _assert_decision(decision, CapabilityDecisionType.RECORD_WORKFLOW_ONLY)
    assert decision.candidate_id == "candidate_once"


def test_stable_candidate_proposes_new_skill() -> None:
    candidate = FakeCandidate(
        candidate_id="candidate_cursor_plan",
        recommendation="CREATE_NEW",
        status="candidate",
        frequency=4,
        score=0.78,
        evidence_ids=["interaction_a", "interaction_b", "interaction_c"],
    )
    decision = decide_capability("分析项目后生成 Cursor 修改计划", candidates=[candidate])
    _assert_decision(decision, CapabilityDecisionType.PROPOSE_NEW_SKILL)
    assert decision.candidate_id == "candidate_cursor_plan"


def test_existing_skill_failure_triggers_upgrade() -> None:
    usage = [
        {"skill_name": "paper-summarizer", "success": False},
        {"skill_name": "paper-summarizer", "success": False},
        {"skill_name": "paper-summarizer", "success": True},
    ]
    decision = decide_capability(
        "帮我总结这篇论文",
        skill_registry=FakeRegistry([("paper-summarizer", 18.0)]),
        skill_usage_records=usage,
    )
    _assert_decision(decision, CapabilityDecisionType.UPGRADE_EXISTING_SKILL)
    assert decision.selected_skills == ["paper-summarizer"]


def test_database_exception_falls_back() -> None:
    decision = decide_capability(
        "帮我总结这篇论文",
        skill_registry=BrokenRegistry(),
    )
    _assert_decision(decision, CapabilityDecisionType.FALLBACK_TO_GENERAL_AGENT)
    assert decision.fallback_reason == "RuntimeError"


def test_context_exception_falls_back() -> None:
    decision = decide_capability(
        "帮我总结这篇论文",
        context_snapshot=BrokenContext(),
    )
    _assert_decision(decision, CapabilityDecisionType.FALLBACK_TO_GENERAL_AGENT)
    assert decision.metadata["error_type"] == "RuntimeError"


def test_explicit_skill_request_can_propose_low_frequency_candidate() -> None:
    candidate = FakeCandidate(
        candidate_id="candidate_explicit",
        recommendation="CREATE_NEW",
        status="observed",
        frequency=1,
        score=0.42,
    )
    decision = decide_capability(
        "请创建一个 Skill，以后自动做这种结构化总结",
        candidates=[candidate],
        explicit_create_skill=True,
    )
    _assert_decision(decision, CapabilityDecisionType.PROPOSE_NEW_SKILL)
    assert decision.metadata["explicit_create_skill"] is True


def test_candidate_overlap_uses_existing_skill() -> None:
    candidate = FakeCandidate(
        candidate_id="candidate_duplicate",
        recommendation="KEEP_OBSERVING",
        status="covered_by_existing_skill",
        frequency=5,
        score=0.66,
        existing_skill_match="cursor-plan-generator",
        duplicate=FakeDuplicate(
            matched_skills=[FakeOverlap("cursor-plan-generator", 0.91)],
            overlap_score=0.91,
        ),
    )
    decision = decide_capability("生成 Cursor 修改计划", candidates=[candidate])
    _assert_decision(decision, CapabilityDecisionType.USE_EXISTING_SKILL)
    assert decision.selected_skills == ["cursor-plan-generator"]


def main() -> int:
    tests = [
        test_direct_response,
        test_use_existing_single_skill,
        test_compose_existing_skills,
        test_insufficient_repetition_records_only,
        test_stable_candidate_proposes_new_skill,
        test_existing_skill_failure_triggers_upgrade,
        test_database_exception_falls_back,
        test_context_exception_falls_back,
        test_explicit_skill_request_can_propose_low_frequency_candidate,
        test_candidate_overlap_uses_existing_skill,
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
    print("All capability decision checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
