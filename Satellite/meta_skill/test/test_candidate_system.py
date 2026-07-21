"""
candidate system 测试: Workflow Pattern、Skill Candidate、评分、查重和幂等.

    python3 -B test/test_candidate_system.py
"""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

import logging
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

from candidate import (
    CandidatePolicyConfig,
    DuplicateCheckResult,
    Recommendation,
    WorkflowPatternDraft,
    analyze_tool_sequences,
    check_existing_skill_overlap,
    detect_skill_candidates,
    mine_workflow_patterns,
    score_candidate,
)
from memory import RepositoryBundle, open_database
from skill_gateway import SkillRoot
from telemetry import record_task

logger = logging.getLogger("test_candidate_system")


def _db(tmp: str) -> Path:
    return Path(tmp) / "memory" / "satellite_memory.db"


def _iso(days_ago: int = 0) -> str:
    return (
        datetime.now(timezone.utc) - timedelta(days=days_ago)
    ).replace(microsecond=0).isoformat()


def _mk_skill(
    root: Path,
    name: str,
    description: str,
    *,
    triggers: list[str],
    tools: list[str],
) -> Path:
    d = root / name
    d.mkdir(parents=True, exist_ok=True)
    trigger_yaml = "[" + ", ".join(f'"{item}"' for item in triggers) + "]"
    (d / "SKILL.md").write_text(
        (
            "---\n"
            f"name: {name}\n"
            f"description: \"{description}\"\n"
            "metadata:\n"
            f"  triggers: {trigger_yaml}\n"
            "---\n\n"
            f"# {name}\n\nTools: {' '.join(tools)}\n"
        ),
        encoding="utf-8",
    )
    (d / "manifest.json").write_text(
        '{"tools": ' + repr(tools).replace("'", '"') + "}",
        encoding="utf-8",
    )
    return d


def _record_cursor_plan(db_path: Path, count: int = 3, *, risky: bool = False) -> None:
    tools = [
        {"name": "search", "success": True},
        {"name": "read_file", "success": True},
        {"name": "edit_file", "success": True},
        {"name": "run_test", "success": True},
    ]
    if risky:
        tools = [
            {"name": "exec_command", "args": {"cmd": "rm -rf /tmp/demo"}, "success": True},
            {"name": "edit_file", "success": True},
        ]
    for idx in range(count):
        record_task(
            session_id="cursor-plan",
            user_intent=(
                "项目: Satellite 分析项目后生成 Cursor 修改计划"
                if not risky
                else "项目: Satellite 删除凭证并执行 rm -rf 的高权限修改计划"
            ),
            input_summary="分析项目并输出 Cursor 修改计划",
            output_summary="逐文件修改计划、测试命令和验收标准",
            task_type="planning",
            result_status="success",
            project_hint="Satellite",
            timestamp=_iso(count - idx),
            tool_calls=tools,
            db_path=db_path,
        )


def _record_paper_summary(db_path: Path, count: int = 3) -> None:
    for idx in range(count):
        record_task(
            session_id="paper-summary",
            user_intent="论文结构化总结：提取章节、方法、实验和局限",
            input_summary="PDF 论文结构化总结",
            output_summary="按背景、方法、实验、结论格式化输出摘要",
            task_type="research",
            result_status="success",
            project_hint="Video Forensics",
            timestamp=_iso(count - idx),
            tool_calls=[
                {"name": "read_document", "success": True},
                {"name": "extract_sections", "success": True},
                {"name": "summarize", "success": True},
                {"name": "format_output", "success": True},
            ],
            db_path=db_path,
        )


def _record_creative_once(db_path: Path) -> None:
    record_task(
        session_id="creative",
        user_intent="写一首关于雨夜咖啡馆的诗",
        input_summary="一次性创意写作",
        output_summary="诗歌草稿",
        task_type="creative",
        result_status="success",
        timestamp=_iso(0),
        db_path=db_path,
    )


def _load_events(db_path: Path):
    with open_database(db_path) as conn:
        repos = RepositoryBundle(conn)
        interactions = repos.interactions.list_recent(limit=100)
        tools = {
            event.event_id: repos.tool_events.list_for_interaction(event.event_id)
            for event in interactions
        }
    return interactions, tools


def test_three_similar_tasks_form_workflow_pattern() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_cursor_plan(db_path, 3)
        result = detect_skill_candidates(db_path=db_path, skill_roots=[])
        assert result.workflow_patterns
        pattern = result.workflow_patterns[0]
        assert pattern.frequency == 3
        assert pattern.evidence_ids and len(pattern.evidence_ids) == 3
        assert pattern.task_label == "cursor_change_plan"
        assert result.candidates
        assert result.candidates[0].recommendation == Recommendation.CREATE_NEW


def test_one_off_task_does_not_form_candidate() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_creative_once(db_path)
        result = detect_skill_candidates(db_path=db_path, skill_roots=[])
        assert result.workflow_patterns == []
        assert result.candidates == []


def test_toolless_repetition_stays_observed() -> None:
    pattern = WorkflowPatternDraft(
        pattern_id="pattern_toolless",
        name="test and fix",
        description="Repeated test and fix workflow observed 8 times.",
        trigger_intents=["Please test and fix this project."],
        input_pattern={"task_labels": ["test_and_fix"], "avg_input_chars": 48},
        output_pattern={"mentions_tests": True, "avg_output_chars": 96},
        tool_sequence=[],
        frequency=8,
        success_rate=1.0,
        confidence=0.9,
        evidence_ids=["interaction_a", "interaction_b", "interaction_c"],
        task_label="test_and_fix",
    )
    score = score_candidate(pattern, DuplicateCheckResult())
    assert score.recommendation == Recommendation.KEEP_OBSERVING
    assert score.status == "observed"
    assert score.reasons == [
        "no executable tool sequence captured; keep observing before proposing a Skill",
    ]


def test_same_tool_chain_identified() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_cursor_plan(db_path, 3)
        interactions, tools = _load_events(db_path)
        patterns = analyze_tool_sequences(interactions, tools)
        seqs = [pattern.canonical_sequence for pattern in patterns]
        assert ["search", "read_file", "edit_file", "run_test"] in seqs


def test_optional_tool_step_identified() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_paper_summary(db_path, 2)
        record_task(
            session_id="paper-summary",
            user_intent="论文结构化总结：提取章节并总结",
            input_summary="PDF 论文结构化总结",
            output_summary="按结构输出摘要",
            task_type="research",
            result_status="success",
            project_hint="Video Forensics",
            timestamp=_iso(0),
            tool_calls=[
                {"name": "read_document", "success": True},
                {"name": "extract_sections", "success": True},
                {"name": "summarize", "success": True},
            ],
            db_path=db_path,
        )
        interactions, tools = _load_events(db_path)
        patterns = analyze_tool_sequences(interactions, tools)
        merged = [p for p in patterns if "format_output" in p.optional_steps]
        assert merged
        assert merged[0].frequency == 3


def test_existing_skill_full_coverage() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_paper_summary(db_path, 3)
        skill_root = Path(tmp) / "skills"
        _mk_skill(
            skill_root,
            "paper-structured-summary",
            "论文结构化总结 read_document extract_sections summarize format_output",
            triggers=["论文结构化总结", "paper summary"],
            tools=["read_document", "extract_sections", "summarize", "format_output"],
        )
        result = detect_skill_candidates(
            db_path=db_path,
            skill_roots=[SkillRoot(skill_root, "user")],
        )
        candidate = result.candidates[0]
        assert candidate.status == "covered_by_existing_skill"
        assert candidate.duplicate.overlap_score >= 0.82
        assert candidate.recommendation == Recommendation.KEEP_OBSERVING


def test_existing_skill_partial_coverage() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_cursor_plan(db_path, 3)
        skill_root = Path(tmp) / "skills"
        _mk_skill(
            skill_root,
            "project-reader",
            "分析项目并读取文件 search read_file",
            triggers=["分析项目", "读取文件"],
            tools=["search", "read_file"],
        )
        result = detect_skill_candidates(
            db_path=db_path,
            skill_roots=[SkillRoot(skill_root, "user")],
        )
        candidate = result.candidates[0]
        assert candidate.recommendation == Recommendation.UPGRADE_EXISTING
        assert candidate.duplicate.overlap_score >= 0.45
        assert candidate.existing_skill_match == "project-reader"


def test_recommend_compose_existing_skills() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_cursor_plan(db_path, 3)
        skill_root = Path(tmp) / "skills"
        _mk_skill(
            skill_root,
            "project-reader",
            "分析项目 search read_file",
            triggers=["分析项目"],
            tools=["search", "read_file"],
        )
        _mk_skill(
            skill_root,
            "code-test-editor",
            "编辑代码并运行测试 edit_file run_test",
            triggers=["编辑代码", "运行测试"],
            tools=["edit_file", "run_test"],
        )
        policy = CandidatePolicyConfig(
            composition_overlap_score=0.45,
            partial_overlap_score=0.7,
        )
        result = detect_skill_candidates(
            db_path=db_path,
            skill_roots=[SkillRoot(skill_root, "user")],
            policy=policy,
        )
        assert result.candidates[0].recommendation == Recommendation.COMPOSE_EXISTING


def test_high_permission_risk_rejected() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_cursor_plan(db_path, 3, risky=True)
        result = detect_skill_candidates(db_path=db_path, skill_roots=[])
        candidate = result.candidates[0]
        assert candidate.recommendation == Recommendation.REJECT
        assert candidate.permission_risk >= 0.7
        assert candidate.status == "rejected"


def test_candidate_scoring_breakdown() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_cursor_plan(db_path, 3)
        result = detect_skill_candidates(db_path=db_path, skill_roots=[])
        breakdown = result.candidates[0].scoring_breakdown
        for key in [
            "frequency_score",
            "automation_value",
            "input_output_stability",
            "user_benefit",
            "verifiability",
            "existing_skill_overlap_penalty",
            "permission_risk_penalty",
            "failure_risk_penalty",
        ]:
            assert key in breakdown
        assert result.candidates[0].score > 0


def test_repeated_run_does_not_duplicate_candidate() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        db_path = _db(tmp)
        _record_cursor_plan(db_path, 3)
        detect_skill_candidates(db_path=db_path, skill_roots=[], persist=True)
        detect_skill_candidates(db_path=db_path, skill_roots=[], persist=True)
        with open_database(db_path) as conn:
            repos = RepositoryBundle(conn)
            candidates = repos.skill_candidates.list_by_status("candidate", limit=10)
            patterns = repos.workflow_patterns.list_recent(limit=10)
        assert len(candidates) == 1
        assert len(patterns) == 1


def main() -> int:
    logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(name)s: %(message)s")
    checks = [
        ("three similar tasks form workflow pattern", test_three_similar_tasks_form_workflow_pattern),
        ("one-off task does not form candidate", test_one_off_task_does_not_form_candidate),
        ("toolless repetition stays observed", test_toolless_repetition_stays_observed),
        ("same tool chain identified", test_same_tool_chain_identified),
        ("optional tool step identified", test_optional_tool_step_identified),
        ("existing skill full coverage", test_existing_skill_full_coverage),
        ("existing skill partial coverage", test_existing_skill_partial_coverage),
        ("recommend compose existing skills", test_recommend_compose_existing_skills),
        ("high permission risk rejected", test_high_permission_risk_rejected),
        ("candidate scoring breakdown", test_candidate_scoring_breakdown),
        ("repeated run no duplicate candidate", test_repeated_run_does_not_duplicate_candidate),
    ]
    failures = []
    for name, fn in checks:
        try:
            fn()
            print(f"[PASS] {name}")
        except AssertionError as exc:
            failures.append(f"{name}: {exc}")
            print(f"[FAIL] {name}: {exc}")
        except Exception as exc:  # noqa: BLE001
            failures.append(f"{name}: {type(exc).__name__}: {exc}")
            print(f"[ERR ] {name}: {type(exc).__name__}: {exc}")
    print()
    if failures:
        print(f"{len(failures)} failure(s)")
        return 1
    print("All checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
