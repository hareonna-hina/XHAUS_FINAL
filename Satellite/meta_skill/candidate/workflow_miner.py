"""Mine repeated workflow patterns from interaction and tool events."""

from __future__ import annotations

import hashlib
import re
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Mapping

from memory import InteractionEvent, ToolEvent, WorkflowPattern

from .candidate_policy import CandidatePolicyConfig
from .sequence_analyzer import SequencePattern, analyze_tool_sequences, canonical_sequence


@dataclass(slots=True)
class WorkflowPatternDraft:
    pattern_id: str
    name: str
    description: str
    trigger_intents: list[str]
    input_pattern: dict
    output_pattern: dict
    tool_sequence: list[dict]
    frequency: int
    success_rate: float
    confidence: float
    evidence_ids: list[str]
    covered_by_skill: bool = False
    project_id: str | None = None
    task_label: str = "general"
    optional_steps: list[str] = field(default_factory=list)

    def to_model(self) -> WorkflowPattern:
        return WorkflowPattern(
            pattern_id=self.pattern_id,
            name=self.name,
            trigger_intents=self.trigger_intents,
            tool_sequence=self.tool_sequence,
            input_pattern=self.input_pattern,
            output_pattern=self.output_pattern,
            frequency=self.frequency,
            success_rate=self.success_rate,
            confidence=self.confidence,
            covered_by_skill=self.covered_by_skill,
            metadata={
                "description": self.description,
                "evidence_ids": self.evidence_ids,
                "project_id": self.project_id,
                "task_label": self.task_label,
                "optional_steps": self.optional_steps,
            },
        )


def mine_workflow_patterns(
    interactions: list[InteractionEvent],
    tools_by_interaction: Mapping[str, list[ToolEvent]],
    *,
    policy: CandidatePolicyConfig = CandidatePolicyConfig(),
) -> list[WorkflowPatternDraft]:
    groups: dict[tuple[str | None, str, tuple[str, ...]], list[InteractionEvent]] = defaultdict(list)
    seq_patterns = {
        tuple(pattern.canonical_sequence): pattern
        for pattern in analyze_tool_sequences(interactions, tools_by_interaction)
    }

    for event in interactions:
        tools = tools_by_interaction.get(event.event_id, [])
        seq = canonical_sequence(tools)
        label = classify_task_label(event)
        if not seq and label == "creative_writing":
            continue
        key = (event.project_id, label, tuple(seq))
        groups[key].append(event)

    drafts: list[WorkflowPatternDraft] = []
    for (project_id, label, seq_key), events in groups.items():
        if len(events) < policy.min_pattern_frequency:
            continue
        if label == "creative_writing":
            continue
        seq_pattern = seq_patterns.get(seq_key)
        sequence = list(seq_key)
        successes = sum(1 for event in events if event.result_status == "success")
        partials = sum(1 for event in events if event.result_status == "partial_success")
        success_rate = (successes + partials * 0.5) / max(len(events), 1)
        evidence_ids = [event.event_id for event in events]
        trigger_intents = [_intent_template(event.user_intent) for event in events[:5]]
        input_shape = _input_pattern(events)
        output_shape = _output_pattern(events)
        confidence = _pattern_confidence(
            frequency=len(events),
            success_rate=success_rate,
            sequence_len=len(sequence),
            same_project=bool(project_id),
        )
        name = _pattern_name(label, sequence)
        pattern_id = stable_pattern_id(project_id, label, sequence)
        optional_steps = seq_pattern.optional_steps if seq_pattern else []
        drafts.append(
            WorkflowPatternDraft(
                pattern_id=pattern_id,
                name=name,
                description=_description(label, sequence, len(events)),
                trigger_intents=trigger_intents,
                input_pattern=input_shape,
                output_pattern=output_shape,
                tool_sequence=[
                    {"tool": tool, "optional": tool in optional_steps}
                    for tool in sequence
                ],
                frequency=len(events),
                success_rate=round(success_rate, 3),
                confidence=confidence,
                evidence_ids=evidence_ids,
                project_id=project_id,
                task_label=label,
                optional_steps=optional_steps,
            )
        )

    drafts.sort(key=lambda item: (item.frequency, item.confidence), reverse=True)
    return drafts


def stable_pattern_id(project_id: str | None, label: str, sequence: list[str]) -> str:
    raw = "|".join([project_id or "global", label, "->".join(sequence)])
    digest = hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]
    return f"pattern_{digest}"


def classify_task_label(event: InteractionEvent) -> str:
    text = " ".join(
        [event.user_intent, event.input_summary, event.output_summary, event.task_type]
    ).lower()
    if any(x in text for x in ("cursor", "修改计划", "实施计划", "改造计划", "代码修改")):
        return "cursor_change_plan"
    if any(x in text for x in ("论文", "paper", "结构化总结", "literature", "摘要")):
        return "paper_structured_summary"
    if any(x in text for x in ("诗", "小说", "故事", "创意写作", "文案", "slogan")):
        return "creative_writing"
    if any(x in text for x in ("测试", "test", "修复", "debug")):
        return "test_and_fix"
    if any(x in text for x in ("文档", "docs", "说明")):
        return "documentation"
    return "general"


def _pattern_name(label: str, sequence: list[str]) -> str:
    label_name = label.replace("_", " ")
    if sequence:
        return f"{label_name}: {' -> '.join(sequence)}"
    return label_name


def _description(label: str, sequence: list[str], frequency: int) -> str:
    return (
        f"Repeated {label.replace('_', ' ')} workflow observed {frequency} times"
        + (f" with tools {' -> '.join(sequence)}." if sequence else ".")
    )


def _intent_template(text: str) -> str:
    clean = " ".join(str(text or "").split())
    clean = re.sub(r"https?://\S+", "<url>", clean)
    clean = re.sub(r"`[^`]+`", "<code>", clean)
    return clean[:160]


def _input_pattern(events: list[InteractionEvent]) -> dict:
    return {
        "task_labels": sorted({classify_task_label(event) for event in events}),
        "has_project": any(event.project_id for event in events),
        "avg_input_chars": round(
            sum(len(event.input_summary or event.user_intent) for event in events)
            / max(len(events), 1),
            1,
        ),
    }


def _output_pattern(events: list[InteractionEvent]) -> dict:
    text = " ".join(event.output_summary.lower() for event in events)
    return {
        "mentions_tests": "test" in text or "测试" in text,
        "mentions_plan": "plan" in text or "计划" in text,
        "avg_output_chars": round(
            sum(len(event.output_summary or "") for event in events) / max(len(events), 1),
            1,
        ),
    }


def _pattern_confidence(
    *,
    frequency: int,
    success_rate: float,
    sequence_len: int,
    same_project: bool,
) -> float:
    freq = min(frequency / 5.0, 1.0)
    seq = min(sequence_len / 4.0, 1.0)
    project = 1.0 if same_project else 0.4
    return round(min(0.42 * freq + 0.28 * success_rate + 0.2 * seq + 0.1 * project, 1.0), 3)
