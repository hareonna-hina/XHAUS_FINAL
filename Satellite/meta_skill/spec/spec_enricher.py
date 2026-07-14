"""Deterministic enrichment helpers for SkillSpec construction."""

from __future__ import annotations

import hashlib
import re
from typing import Any, Iterable, Mapping

from .permission_checker import infer_permissions_from_text
from .skill_spec import (
    AntiTriggerSpec,
    FieldSpec,
    InputSpec,
    OutputSpec,
    PermissionSpec,
    ToolRequirement,
    TriggerExample,
    TriggerSpec,
    WorkflowStep,
)


def slugify_skill_name(value: str, *, fallback_prefix: str = "skill") -> str:
    raw = value.strip().lower()
    raw = raw.replace("&", " and ")
    raw = re.sub(r"[^a-z0-9]+", "-", raw).strip("-")
    raw = re.sub(r"-+", "-", raw)
    if raw and re.fullmatch(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)*", raw):
        return raw[:64].strip("-")
    digest = hashlib.sha1(value.encode("utf-8", errors="ignore")).hexdigest()[:8]
    return f"{fallback_prefix}-{digest}"


def display_name_from_slug(slug: str) -> str:
    return " ".join(part.capitalize() for part in slug.split("-"))


def candidate_get(candidate: Any | None, key: str, default: Any = None) -> Any:
    if candidate is None:
        return default
    if isinstance(candidate, Mapping):
        return candidate.get(key, default)
    return getattr(candidate, key, default)


def build_default_triggers(name: str, problem: str, user_request: str = "") -> list[TriggerSpec]:
    phrase = _best_phrase(user_request, problem, name)
    return [
        TriggerSpec(
            phrase=phrase,
            intent=f"Run the {name} workflow when the request matches the specific task boundary.",
            positive_examples=[
                TriggerExample(
                    text=phrase,
                    rationale="Matches the workflow's core automation intent.",
                )
            ],
            boundary_examples=[
                TriggerExample(
                    text=f"{phrase} but only for the current project",
                    rationale="Still valid when the input scope is explicit.",
                )
            ],
        )
    ]


def build_default_anti_triggers(problem: str) -> list[AntiTriggerSpec]:
    return [
        AntiTriggerSpec(
            phrase="one-off creative writing or open-ended brainstorming",
            reason="The workflow should not trigger for unstable one-time creative tasks.",
            negative_examples=[
                TriggerExample(
                    text="随便帮我想几个创意方向",
                    rationale="No stable input/output contract or repeatable workflow.",
                )
            ],
        ),
        AntiTriggerSpec(
            phrase="general question without the workflow's required inputs",
            reason="The skill requires structured inputs and should not answer unrelated questions.",
            negative_examples=[
                TriggerExample(
                    text="这个项目大概应该怎么做？",
                    rationale="Too broad and lacks the concrete input expected by this SkillSpec.",
                )
            ],
        ),
    ]


def build_default_inputs(*, project_like: bool = False, document_like: bool = False) -> InputSpec:
    fields: dict[str, FieldSpec] = {
        "request": FieldSpec(
            type="string",
            required=True,
            validation_rules={"min_length": 3},
            examples=["Analyze this project and produce a Cursor implementation plan."],
            description="The user's concrete task request.",
        )
    }
    example: dict[str, Any] = {"request": "Analyze this project and produce a plan."}
    if project_like:
        fields["project_path"] = FieldSpec(
            type="path",
            required=True,
            validation_rules={"must_exist": True},
            examples=["/path/to/project"],
            description="Root directory of the project to inspect.",
        )
        example["project_path"] = "/path/to/project"
    if document_like:
        fields["document"] = FieldSpec(
            type="string_or_path",
            required=True,
            validation_rules={"min_length": 10},
            examples=["paper.pdf", "full paper text"],
            description="Paper text or path to the source document.",
        )
        example["document"] = "paper.pdf"
    return InputSpec(fields=fields, examples=[example])


def build_default_outputs(*, cursor_plan: bool = False, paper_digest: bool = False) -> OutputSpec:
    if cursor_plan:
        required = ["summary", "file_change_plan", "risks", "validation_steps"]
        example = {
            "summary": "Project analysis summary",
            "file_change_plan": [{"file": "module.py", "change": "Add repository adapter"}],
            "risks": ["Migration must remain backward compatible"],
            "validation_steps": ["Run unit tests"],
        }
    elif paper_digest:
        required = ["bibliographic_summary", "method", "findings", "limitations"]
        example = {
            "bibliographic_summary": "Paper title and venue",
            "method": "Approach summary",
            "findings": ["Finding A"],
            "limitations": ["Limitation A"],
        }
    else:
        required = ["summary", "result", "evidence"]
        example = {"summary": "What was done", "result": {}, "evidence": ["event_id"]}
    return OutputSpec(
        output_type="structured_object",
        required_fields=required,
        optional_fields=["warnings", "next_steps"],
        error_schema={"error_type": "string", "message": "string", "recoverable": "boolean"},
        examples=[example],
    )


def build_workflow_steps(tools: Iterable[str], *, fallback_action: str = "return structured error") -> list[WorkflowStep]:
    tool_list = [str(tool) for tool in tools if str(tool)]
    if not tool_list:
        return [
            WorkflowStep(
                step_id="parse_request",
                action="Parse and validate required inputs.",
                input={"request": "$inputs.request"},
                output={"validated_inputs": "object"},
                failure_policy="Return structured validation error.",
            ),
            WorkflowStep(
                step_id="produce_result",
                action="Produce the structured output according to success criteria.",
                input={"validated_inputs": "$steps.parse_request.output"},
                output={"result": "structured_object"},
                failure_policy=fallback_action,
            ),
        ]
    steps: list[WorkflowStep] = [
        WorkflowStep(
            step_id="parse_request",
            action="Parse and validate required inputs.",
            input={"request": "$inputs.request"},
            output={"validated_inputs": "object"},
            failure_policy="Return structured validation error.",
        )
    ]
    for index, tool in enumerate(tool_list, start=1):
        steps.append(
            WorkflowStep(
                step_id=f"step_{index}_{slugify_skill_name(tool, fallback_prefix='tool').replace('-', '_')}",
                action=f"Run {tool} with validated inputs.",
                input={"validated_inputs": "$steps.parse_request.output"},
                output={tool: "result"},
                tool=tool,
                failure_policy=f"Retry if transient; otherwise {fallback_action}.",
                retry_policy={"max_attempts": 2, "backoff_seconds": 0.5},
            )
        )
    steps.append(
        WorkflowStep(
            step_id="format_output",
            action="Format tool results into the declared structured output.",
            input={"tool_results": "$previous_steps"},
            output={"result": "structured_object"},
            failure_policy=fallback_action,
        )
    )
    return steps


def build_tool_requirements(tools: Iterable[str]) -> list[ToolRequirement]:
    requirements: list[ToolRequirement] = []
    seen: set[str] = set()
    for tool in tools:
        name = str(tool).strip()
        if not name or name in seen:
            continue
        seen.add(name)
        permissions = infer_permissions_from_text(name)
        requirements.append(
            ToolRequirement(
                name=name,
                purpose=f"Required by the observed workflow step '{name}'.",
                permission=next(iter(permissions), None),
            )
        )
    return requirements


def build_permissions_from_tools(tools: Iterable[str], evidence_ids: Iterable[str]) -> list[PermissionSpec]:
    evidence = list(evidence_ids)
    permissions = set()
    for tool in tools:
        permissions.update(infer_permissions_from_text(str(tool)))
    risk_by_name = {
        "file_read": "low",
        "file_write": "medium",
        "network": "medium",
        "shell": "high",
        "email": "high",
        "calendar": "medium",
        "phone": "high",
        "system": "high",
        "external_service": "high",
    }
    return [
        PermissionSpec(
            name=permission,
            reason=f"Required for workflow tools that perform {permission.value}.",
            scope="Only within the user-approved task inputs and declared workflow steps.",
            risk_level=risk_by_name.get(permission.value, "medium"),
            evidence_ids=evidence,
        )
        for permission in sorted(permissions, key=lambda item: item.value)
    ]


def extract_tools_from_candidate(candidate: Any | None, available_tools: Iterable[str] | None = None) -> list[str]:
    tools: list[str] = []
    metadata = candidate_get(candidate, "metadata", {}) or {}
    for key in ("tool_sequence", "tools", "canonical_sequence"):
        value = metadata.get(key) if isinstance(metadata, Mapping) else None
        if isinstance(value, list):
            for item in value:
                if isinstance(item, Mapping):
                    tool = item.get("tool") or item.get("name")
                else:
                    tool = item
                if tool:
                    tools.append(str(tool))
    if available_tools:
        tools.extend(str(tool) for tool in available_tools)
    return _dedupe(tools)


def _best_phrase(user_request: str, problem: str, name: str) -> str:
    for value in (user_request, problem, name):
        text = " ".join(str(value).strip().split())
        if len(text) >= 8:
            return text[:120]
    return f"run {name}"


def _dedupe(values: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for value in values:
        text = str(value).strip()
        if text and text not in seen:
            seen.add(text)
            out.append(text)
    return out
