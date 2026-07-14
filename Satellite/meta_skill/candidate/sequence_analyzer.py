"""Tool sequence normalization and pattern extraction."""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Iterable, Mapping

from memory import InteractionEvent, ToolEvent


TOOL_ALIASES = {
    "rg": "search_code",
    "grep": "search_code",
    "search": "search",
    "web_search": "search",
    "search_query": "search",
    "read": "read_file",
    "cat": "read_file",
    "sed": "read_file",
    "open": "read_file",
    "read_file": "read_file",
    "write_file": "edit_file",
    "apply_patch": "edit_file",
    "edit": "edit_file",
    "edit_file": "edit_file",
    "python": "run_test",
    "pytest": "run_test",
    "npm_test": "run_test",
    "run_test": "run_test",
    "exec_command": "shell",
    "read_document": "read_document",
    "extract_sections": "extract_sections",
    "summarize": "summarize",
    "format_output": "format_output",
}


@dataclass(slots=True)
class SequencePattern:
    canonical_sequence: list[str]
    optional_steps: list[str] = field(default_factory=list)
    frequency: int = 0
    success_rate: float = 0.0
    evidence_ids: list[str] = field(default_factory=list)
    retry_steps: list[str] = field(default_factory=list)


def canonical_tool_name(name: str) -> str:
    key = str(name or "unknown_tool").strip().lower().replace("-", "_")
    return TOOL_ALIASES.get(key, key)


def canonical_sequence(tools: Iterable[ToolEvent]) -> list[str]:
    sequence: list[str] = []
    for tool in sorted(tools, key=lambda item: item.sequence_index):
        name = canonical_tool_name(tool.tool_name)
        if sequence and sequence[-1] == name:
            # Keep retry evidence via retry_steps, but collapse consecutive repeats
            # in the canonical sequence.
            continue
        sequence.append(name)
    return sequence


def analyze_tool_sequences(
    interactions: list[InteractionEvent],
    tools_by_interaction: Mapping[str, list[ToolEvent]],
) -> list[SequencePattern]:
    buckets: dict[tuple[str, ...], list[InteractionEvent]] = defaultdict(list)
    retry_steps: dict[tuple[str, ...], Counter[str]] = defaultdict(Counter)

    for event in interactions:
        tools = tools_by_interaction.get(event.event_id, [])
        seq = canonical_sequence(tools)
        if not seq:
            continue
        key = tuple(seq)
        buckets[key].append(event)
        for retry in _retry_steps(tools):
            retry_steps[key][retry] += 1

    patterns: list[SequencePattern] = []
    for key, events in buckets.items():
        successes = sum(1 for event in events if event.result_status == "success")
        partials = sum(1 for event in events if event.result_status == "partial_success")
        success_rate = (successes + partials * 0.5) / max(len(events), 1)
        patterns.append(
            SequencePattern(
                canonical_sequence=list(key),
                optional_steps=[],
                frequency=len(events),
                success_rate=round(success_rate, 3),
                evidence_ids=[event.event_id for event in events],
                retry_steps=[step for step, count in retry_steps[key].items() if count > 0],
            )
        )

    return _merge_optional_steps(patterns)


def sequence_similarity(left: list[str], right: list[str]) -> float:
    if not left or not right:
        return 0.0
    left_set = set(left)
    right_set = set(right)
    jaccard = len(left_set & right_set) / len(left_set | right_set)
    lcs = _lcs_len(left, right) / max(len(left), len(right))
    return round((jaccard * 0.45) + (lcs * 0.55), 3)


def _merge_optional_steps(patterns: list[SequencePattern]) -> list[SequencePattern]:
    merged: list[SequencePattern] = []
    used: set[int] = set()
    for idx, pattern in enumerate(patterns):
        if idx in used:
            continue
        base = pattern
        for other_idx, other in enumerate(patterns[idx + 1 :], start=idx + 1):
            if other_idx in used:
                continue
            if _is_one_optional_apart(base.canonical_sequence, other.canonical_sequence):
                used.add(other_idx)
                common = _common_subsequence(base.canonical_sequence, other.canonical_sequence)
                optional = sorted(
                    (set(base.canonical_sequence) | set(other.canonical_sequence)) - set(common)
                )
                total = base.frequency + other.frequency
                success_rate = (
                    (base.success_rate * base.frequency)
                    + (other.success_rate * other.frequency)
                ) / max(total, 1)
                base = SequencePattern(
                    canonical_sequence=common,
                    optional_steps=sorted(set(base.optional_steps + other.optional_steps + optional)),
                    frequency=total,
                    success_rate=round(success_rate, 3),
                    evidence_ids=[*base.evidence_ids, *other.evidence_ids],
                    retry_steps=sorted(set(base.retry_steps + other.retry_steps)),
                )
        merged.append(base)
    merged.sort(key=lambda item: (item.frequency, len(item.canonical_sequence)), reverse=True)
    return merged


def _is_one_optional_apart(left: list[str], right: list[str]) -> bool:
    if abs(len(left) - len(right)) != 1:
        return False
    return len(_common_subsequence(left, right)) == min(len(left), len(right))


def _common_subsequence(left: list[str], right: list[str]) -> list[str]:
    # Good enough for short tool chains; returns a deterministic LCS.
    m, n = len(left), len(right)
    dp = [[0] * (n + 1) for _ in range(m + 1)]
    for i in range(m - 1, -1, -1):
        for j in range(n - 1, -1, -1):
            if left[i] == right[j]:
                dp[i][j] = 1 + dp[i + 1][j + 1]
            else:
                dp[i][j] = max(dp[i + 1][j], dp[i][j + 1])
    i = j = 0
    result: list[str] = []
    while i < m and j < n:
        if left[i] == right[j]:
            result.append(left[i])
            i += 1
            j += 1
        elif dp[i + 1][j] >= dp[i][j + 1]:
            i += 1
        else:
            j += 1
    return result


def _lcs_len(left: list[str], right: list[str]) -> int:
    return len(_common_subsequence(left, right))


def _retry_steps(tools: list[ToolEvent]) -> list[str]:
    retries: list[str] = []
    prev = ""
    for tool in sorted(tools, key=lambda item: item.sequence_index):
        name = canonical_tool_name(tool.tool_name)
        if prev == name:
            retries.append(name)
        prev = name
    return retries
