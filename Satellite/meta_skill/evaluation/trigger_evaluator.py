"""Evaluate Skill triggers and anti-triggers."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from spec import SkillSpec

from .evaluation_report import TriggerEvaluationResult
from .utils import normalize_text, text_tokens


def evaluate_triggers(
    spec: SkillSpec,
    *,
    existing_skill_triggers: Mapping[str, Sequence[str]] | Sequence[tuple[str, str]] | None = None,
) -> TriggerEvaluationResult:
    positives = _positive_cases(spec)
    negatives = _negative_cases(spec)
    false_negatives: list[dict[str, Any]] = []
    false_positives: list[dict[str, Any]] = []

    for case in positives:
        if not should_trigger(spec, case["text"]):
            false_negatives.append(case)
    for case in negatives:
        if should_trigger(spec, case["text"]):
            false_positives.append(case)

    positive_total = max(1, len(positives))
    negative_total = max(1, len(negatives))
    recall = (len(positives) - len(false_negatives)) / positive_total
    precision = (len(negatives) - len(false_positives)) / negative_total
    conflicts = _find_existing_conflicts(spec, existing_skill_triggers)
    passed = recall >= 0.8 and precision >= 0.8 and not false_positives and not conflicts
    return TriggerEvaluationResult(
        passed=passed,
        trigger_precision=precision,
        trigger_recall=recall,
        false_positive_cases=false_positives,
        false_negative_cases=false_negatives,
        conflict_cases=conflicts,
        metadata={
            "positive_case_count": len(positives),
            "negative_case_count": len(negatives),
        },
    )


def should_trigger(spec: SkillSpec, text: str) -> bool:
    normalized = normalize_text(text)
    if not normalized:
        return False
    if _matches_any_anti_trigger(spec, normalized):
        return False
    for trigger in spec.triggers:
        phrase = normalize_text(trigger.phrase)
        if phrase and phrase in normalized:
            return True
        if _similarity(phrase, normalized) >= 0.4:
            return True
    return False


def _matches_any_anti_trigger(spec: SkillSpec, normalized_text: str) -> bool:
    for anti in spec.anti_triggers:
        phrase = normalize_text(anti.phrase)
        if phrase and phrase in normalized_text:
            return True
        if _similarity(phrase, normalized_text) >= 0.7:
            return True
    return False


def _positive_cases(spec: SkillSpec) -> list[dict[str, Any]]:
    cases: list[dict[str, Any]] = []
    for trigger in spec.triggers:
        cases.append({"text": trigger.phrase, "source": "trigger_phrase"})
        for example in trigger.positive_examples:
            cases.append({"text": example.text, "source": "positive_example", "rationale": example.rationale})
        for example in trigger.boundary_examples:
            cases.append({"text": example.text, "source": "boundary_example", "rationale": example.rationale})
    return cases


def _negative_cases(spec: SkillSpec) -> list[dict[str, Any]]:
    cases: list[dict[str, Any]] = []
    for anti in spec.anti_triggers:
        cases.append({"text": anti.phrase, "source": "anti_trigger_phrase", "reason": anti.reason})
        for example in anti.negative_examples:
            cases.append({"text": example.text, "source": "negative_example", "rationale": example.rationale})
    cases.extend(
        [
            {"text": "help me process this", "source": "wide_request"},
            {"text": "run this task", "source": "wide_request"},
            {"text": "帮我处理一下", "source": "wide_request"},
        ]
    )
    return cases


def _find_existing_conflicts(
    spec: SkillSpec,
    existing_skill_triggers: Mapping[str, Sequence[str]] | Sequence[tuple[str, str]] | None,
) -> list[dict[str, Any]]:
    if not existing_skill_triggers:
        return []
    pairs: list[tuple[str, str]]
    if isinstance(existing_skill_triggers, Mapping):
        pairs = [
            (skill_name, trigger)
            for skill_name, triggers in existing_skill_triggers.items()
            for trigger in triggers
        ]
    else:
        pairs = [(skill_name, trigger) for skill_name, trigger in existing_skill_triggers]
    conflicts: list[dict[str, Any]] = []
    current = [trigger.phrase for trigger in spec.triggers]
    allowed = set(spec.existing_skill_relationship.matched_skills)
    if spec.existing_skill_relationship.base_skill:
        allowed.add(spec.existing_skill_relationship.base_skill)
    for skill_name, existing in pairs:
        if skill_name in allowed:
            continue
        for trigger in current:
            score = _similarity(trigger, existing)
            if score >= 0.78:
                conflicts.append(
                    {
                        "skill_name": skill_name,
                        "trigger": trigger,
                        "existing_trigger": existing,
                        "score": round(score, 4),
                    }
                )
    return conflicts


def _similarity(left: str, right: str) -> float:
    left_tokens = text_tokens(left)
    right_tokens = text_tokens(right)
    if not left_tokens or not right_tokens:
        return 0.0
    intersection = len(left_tokens & right_tokens)
    union = len(left_tokens | right_tokens)
    return intersection / union if union else 0.0
