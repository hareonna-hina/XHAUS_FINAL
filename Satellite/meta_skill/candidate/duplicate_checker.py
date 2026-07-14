"""Existing Skill overlap checks for workflow candidates."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

from skill_gateway import SkillRecord, SkillRoot, scan_skills

from .candidate_policy import CandidatePolicyConfig, Recommendation
from .sequence_analyzer import canonical_tool_name, sequence_similarity
from .workflow_miner import WorkflowPatternDraft


@dataclass(slots=True)
class SkillOverlap:
    skill_name: str
    overlap_score: float
    overlap_reason: str
    tier: str = "user"


@dataclass(slots=True)
class DuplicateCheckResult:
    matched_skills: list[SkillOverlap] = field(default_factory=list)
    overlap_score: float = 0.0
    overlap_reason: str = ""
    recommended_action: Recommendation = Recommendation.CREATE_NEW


def check_existing_skill_overlap(
    pattern: WorkflowPatternDraft,
    *,
    skill_roots: Iterable[SkillRoot] | None = None,
    policy: CandidatePolicyConfig = CandidatePolicyConfig(),
) -> DuplicateCheckResult:
    skills = scan_skills(skill_roots)
    overlaps = [
        _score_skill_overlap(pattern, skill)
        for skill in skills
    ]
    overlaps = [item for item in overlaps if item.overlap_score > 0.0]
    overlaps.sort(key=lambda item: item.overlap_score, reverse=True)
    best = overlaps[0] if overlaps else None

    if best is None:
        return DuplicateCheckResult()
    if best.overlap_score >= policy.max_full_overlap_score:
        action = Recommendation.KEEP_OBSERVING
        reason = f"existing skill appears to cover this workflow: {best.overlap_reason}"
    elif len(overlaps) >= 2 and best.overlap_score >= policy.composition_overlap_score:
        action = Recommendation.COMPOSE_EXISTING
        reason = "multiple existing skills can likely be composed"
    elif best.overlap_score >= policy.partial_overlap_score:
        action = Recommendation.UPGRADE_EXISTING
        reason = f"existing skill partially overlaps: {best.overlap_reason}"
    else:
        action = Recommendation.CREATE_NEW
        reason = best.overlap_reason

    return DuplicateCheckResult(
        matched_skills=overlaps[:5],
        overlap_score=best.overlap_score,
        overlap_reason=reason,
        recommended_action=action,
    )


def _score_skill_overlap(pattern: WorkflowPatternDraft, skill: SkillRecord) -> SkillOverlap:
    pattern_text = " ".join(
        [
            pattern.name,
            pattern.description,
            " ".join(pattern.trigger_intents),
            pattern.task_label,
        ]
    ).lower()
    skill_text = " ".join(
        [skill.name, skill.description, " ".join(skill.triggers)]
    ).lower()

    text_score = _token_overlap(pattern_text, skill_text)
    trigger_score = max(
        [_token_overlap(trigger, skill_text) for trigger in pattern.trigger_intents] or [0.0]
    )
    skill_tools = _skill_tools(skill)
    pattern_tools = [step["tool"] for step in pattern.tool_sequence]
    seq_score = sequence_similarity(pattern_tools, skill_tools) if skill_tools else 0.0

    score = round(max(text_score * 0.55 + trigger_score * 0.25 + seq_score * 0.20, seq_score), 3)
    reason_bits = []
    if text_score:
        reason_bits.append(f"text={text_score:.2f}")
    if trigger_score:
        reason_bits.append(f"trigger={trigger_score:.2f}")
    if seq_score:
        reason_bits.append(f"tools={seq_score:.2f}")
    return SkillOverlap(
        skill_name=skill.name,
        overlap_score=score,
        overlap_reason=", ".join(reason_bits) or "weak lexical overlap",
        tier=skill.tier,
    )


def _skill_tools(skill: SkillRecord) -> list[str]:
    manifest = skill.path / "manifest.json"
    tools: list[str] = []
    if manifest.exists():
        try:
            data = json.loads(manifest.read_text(encoding="utf-8", errors="replace"))
        except (OSError, json.JSONDecodeError):
            data = {}
        for key in ("tools", "tool_sequence", "required_tools"):
            value = data.get(key) if isinstance(data, dict) else None
            if isinstance(value, list):
                for item in value:
                    if isinstance(item, str):
                        tools.append(canonical_tool_name(item))
                    elif isinstance(item, dict) and item.get("tool"):
                        tools.append(canonical_tool_name(str(item["tool"])))
    skill_md = skill.skill_md or skill.path / "SKILL.md"
    if skill_md.exists():
        text = skill_md.read_text(encoding="utf-8", errors="replace").lower()
        for name in ("search", "search_code", "read_file", "edit_file", "run_test", "summarize", "format_output"):
            if name in text:
                tools.append(name)
    seen: list[str] = []
    for tool in tools:
        if tool not in seen:
            seen.append(tool)
    return seen


def _token_overlap(left: str, right: str) -> float:
    left_tokens = _tokens(left)
    right_tokens = _tokens(right)
    if not left_tokens or not right_tokens:
        return 0.0
    return len(left_tokens & right_tokens) / len(left_tokens | right_tokens)


def _tokens(text: str) -> set[str]:
    raw = str(text or "").lower()
    for ch in "，。；：、,.!?:;()[]{}<>/\\|_-":
        raw = raw.replace(ch, " ")
    tokens = {token for token in raw.split() if len(token) >= 2}
    for key in ("cursor", "修改计划", "论文", "summary", "satellite", "search", "read", "edit", "test"):
        if key in str(text).lower():
            tokens.add(key)
    return tokens
