"""Existing Skill relationship helpers for SkillSpec."""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Mapping, Sequence

from .skill_spec import ExistingSkillRelationship, RelationshipType, SkillSpec


@dataclass(slots=True)
class ExistingSkillMatch:
    name: str
    score: float
    reason: str
    relationship: RelationshipType
    version: str | None = None


def find_existing_skill_matches(
    spec: SkillSpec,
    *,
    skill_roots: Iterable[Any] | None = None,
    existing_skills: Sequence[Any] | Mapping[str, Any] | None = None,
) -> list[ExistingSkillMatch]:
    skills = _collect_skills(skill_roots=skill_roots, existing_skills=existing_skills)
    matches = [_score_skill(spec, skill) for skill in skills]
    matches = [match for match in matches if match.score > 0.0]
    matches.sort(key=lambda item: item.score, reverse=True)
    return matches


def relationship_from_matches(
    matches: Sequence[ExistingSkillMatch],
    *,
    default: RelationshipType = RelationshipType.NEW,
) -> ExistingSkillRelationship:
    if not matches:
        return ExistingSkillRelationship(relationship=default)
    best = matches[0]
    if best.score >= 0.86:
        relationship = RelationshipType.REPLACEMENT
    elif best.score >= 0.50:
        relationship = RelationshipType.EXTENSION
    else:
        relationship = default
    if relationship in {RelationshipType.EXTENSION, RelationshipType.REPLACEMENT}:
        return ExistingSkillRelationship(
            relationship=relationship,
            base_skill=best.name,
            base_version=best.version or "unknown",
            upgrade_reason=best.reason,
            backward_compatibility="Preserve existing triggers and output fields unless validation explicitly changes them.",
            migration_notes="Forge must keep the previous Skill available until evaluation passes.",
            matched_skills=[match.name for match in matches[:3]],
            overlap_score=best.score,
        )
    return ExistingSkillRelationship(
        relationship=relationship,
        matched_skills=[match.name for match in matches[:3]],
        overlap_score=best.score,
    )


def _collect_skills(
    *,
    skill_roots: Iterable[Any] | None,
    existing_skills: Sequence[Any] | Mapping[str, Any] | None,
) -> list[dict[str, Any]]:
    skills: list[dict[str, Any]] = []
    if isinstance(existing_skills, Mapping):
        for name, data in existing_skills.items():
            if isinstance(data, Mapping):
                item = dict(data)
                item.setdefault("name", name)
            else:
                item = {"name": name, "description": str(data)}
            skills.append(item)
    elif existing_skills:
        for item in existing_skills:
            if isinstance(item, Mapping):
                skills.append(dict(item))
            else:
                skills.append(
                    {
                        "name": str(getattr(item, "name", "")),
                        "description": str(getattr(item, "description", "")),
                        "triggers": list(getattr(item, "triggers", []) or []),
                        "path": getattr(item, "path", None),
                        "version": getattr(item, "version", None),
                    }
                )
    if skill_roots is not None:
        try:
            from skill_gateway import scan_skills

            for skill in scan_skills(skill_roots):
                skills.append(
                    {
                        "name": skill.name,
                        "description": skill.description,
                        "triggers": skill.triggers,
                        "path": skill.path,
                    }
                )
        except Exception:  # noqa: BLE001
            return skills
    return [skill for skill in skills if skill.get("name")]


def _score_skill(spec: SkillSpec, skill: Mapping[str, Any]) -> ExistingSkillMatch:
    spec_text = " ".join(
        [
            spec.name,
            spec.display_name,
            spec.problem,
            " ".join(trigger.phrase for trigger in spec.triggers),
            " ".join(tool.name for tool in spec.tools_required),
        ]
    )
    skill_text = " ".join(
        [
            str(skill.get("name", "")),
            str(skill.get("description", "")),
            " ".join(str(trigger) for trigger in skill.get("triggers", []) or []),
            " ".join(_skill_tools(skill)),
        ]
    )
    text_score = _token_overlap(spec_text, skill_text)
    trigger_score = max(
        [
            _token_overlap(trigger.phrase, skill_text)
            for trigger in spec.triggers
        ]
        or [0.0]
    )
    tool_score = _token_overlap(
        " ".join(tool.name for tool in spec.tools_required),
        " ".join(_skill_tools(skill)),
    )
    score = round(max(text_score * 0.50 + trigger_score * 0.30 + tool_score * 0.20, tool_score), 3)
    relationship = RelationshipType.NEW
    if score >= 0.86:
        relationship = RelationshipType.REPLACEMENT
    elif score >= 0.50:
        relationship = RelationshipType.EXTENSION
    reason_bits = []
    if text_score:
        reason_bits.append(f"text={text_score:.2f}")
    if trigger_score:
        reason_bits.append(f"trigger={trigger_score:.2f}")
    if tool_score:
        reason_bits.append(f"tools={tool_score:.2f}")
    return ExistingSkillMatch(
        name=str(skill.get("name", "")),
        score=score,
        reason=", ".join(reason_bits) or "weak overlap",
        relationship=relationship,
        version=str(skill.get("version")) if skill.get("version") else None,
    )


def _skill_tools(skill: Mapping[str, Any]) -> list[str]:
    tools = list(skill.get("tools", []) or [])
    path = skill.get("path")
    if path:
        manifest = Path(path) / "manifest.json"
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
                            tools.append(item)
                        elif isinstance(item, Mapping) and item.get("tool"):
                            tools.append(str(item["tool"]))
    return [str(tool) for tool in tools if str(tool)]


def _token_overlap(left: str, right: str) -> float:
    left_tokens = _tokens(left)
    right_tokens = _tokens(right)
    if not left_tokens or not right_tokens:
        return 0.0
    return len(left_tokens & right_tokens) / len(left_tokens | right_tokens)


def _tokens(text: str) -> set[str]:
    raw = str(text or "").lower()
    for char in "，。；：、,.!?:;()[]{}<>/\\|_-":
        raw = raw.replace(char, " ")
    tokens = {token for token in raw.split() if len(token) >= 2}
    for key in ("cursor", "修改计划", "论文", "summary", "satellite", "search", "read", "edit", "test"):
        if key in raw:
            tokens.add(key)
    return tokens
