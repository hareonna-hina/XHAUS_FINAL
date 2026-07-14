"""Structured SkillSpec models for Satellite stage 7.

SkillSpec is the contract between Gateway/Candidate decisions and the future
Forge pipeline. It is deliberately stricter than a natural-language compiler
instruction: Forge should only consume validated SkillSpec instances.
"""

from __future__ import annotations

import re
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class PermissionName(str, Enum):
    FILE_READ = "file_read"
    FILE_WRITE = "file_write"
    NETWORK = "network"
    SHELL = "shell"
    EMAIL = "email"
    CALENDAR = "calendar"
    PHONE = "phone"
    SYSTEM = "system"
    EXTERNAL_SERVICE = "external_service"


class RelationshipType(str, Enum):
    NEW = "new"
    EXTENSION = "extension"
    REPLACEMENT = "replacement"
    COMPOSITION = "composition"
    MERGE = "merge"


RiskLevel = Literal["low", "medium", "high"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TriggerExample(StrictModel):
    text: str = Field(..., min_length=3)
    rationale: str = Field(..., min_length=3)


class TriggerSpec(StrictModel):
    phrase: str = Field(..., min_length=3)
    intent: str = Field(..., min_length=3)
    positive_examples: list[TriggerExample] = Field(default_factory=list, min_length=1)
    boundary_examples: list[TriggerExample] = Field(default_factory=list, min_length=1)


class AntiTriggerSpec(StrictModel):
    phrase: str = Field(..., min_length=3)
    reason: str = Field(..., min_length=3)
    negative_examples: list[TriggerExample] = Field(default_factory=list, min_length=1)


class FieldSpec(StrictModel):
    type: str = Field(..., min_length=2)
    required: bool = True
    default: Any | None = None
    validation_rules: dict[str, Any] = Field(default_factory=dict)
    examples: list[Any] = Field(default_factory=list, min_length=1)
    description: str = Field(..., min_length=3)

    @field_validator("type")
    @classmethod
    def _type_must_be_specific(cls, value: str) -> str:
        raw = value.strip().lower()
        if raw in {"any", "anything", "whatever", "useful result"}:
            raise ValueError("field type must be specific")
        return value.strip()


class InputSpec(StrictModel):
    fields: dict[str, FieldSpec] = Field(default_factory=dict, min_length=1)
    examples: list[dict[str, Any]] = Field(default_factory=list, min_length=1)

    @field_validator("fields")
    @classmethod
    def _field_names_must_be_specific(cls, fields: dict[str, FieldSpec]) -> dict[str, FieldSpec]:
        banned = {"anything", "input", "stuff", "data"}
        if len(fields) == 1 and next(iter(fields)).lower() in banned:
            raise ValueError("input fields must name concrete values")
        return fields


class OutputSpec(StrictModel):
    output_type: str = Field(..., min_length=3)
    required_fields: list[str] = Field(default_factory=list, min_length=1)
    optional_fields: list[str] = Field(default_factory=list)
    error_schema: dict[str, Any] = Field(default_factory=dict)
    examples: list[dict[str, Any]] = Field(default_factory=list, min_length=1)

    @field_validator("output_type")
    @classmethod
    def _output_type_must_be_specific(cls, value: str) -> str:
        raw = value.strip().lower()
        if raw in {"useful result", "anything", "any"}:
            raise ValueError("output_type must be specific")
        return value.strip()


class ToolRequirement(StrictModel):
    name: str = Field(..., min_length=2)
    purpose: str = Field(..., min_length=3)
    permission: PermissionName | None = None
    optional: bool = False


class RetryPolicy(StrictModel):
    max_attempts: int = Field(default=1, ge=1, le=5)
    backoff_seconds: float = Field(default=0.0, ge=0.0)


class WorkflowStep(StrictModel):
    step_id: str = Field(..., min_length=2)
    action: str = Field(..., min_length=3)
    input: dict[str, Any] = Field(default_factory=dict)
    output: dict[str, Any] = Field(default_factory=dict)
    tool: str | None = None
    failure_policy: str = Field(..., min_length=3)
    optional: bool = False
    condition: str | None = None
    retry_policy: RetryPolicy = Field(default_factory=RetryPolicy)
    fallback: str | None = None

    @field_validator("step_id")
    @classmethod
    def _step_id_slug(cls, value: str) -> str:
        if not re.fullmatch(r"[a-z][a-z0-9_-]*", value):
            raise ValueError("step_id must be lowercase slug-like text")
        return value


class PermissionSpec(StrictModel):
    name: PermissionName
    required: bool = True
    reason: str = Field(..., min_length=3)
    scope: str = Field(..., min_length=3)
    risk_level: RiskLevel = "low"
    evidence_ids: list[str] = Field(default_factory=list)


class DependencySpec(StrictModel):
    name: str = Field(..., min_length=2)
    version_constraint: str = ""
    optional: bool = False
    reason: str = Field(..., min_length=3)


class EvalCase(StrictModel):
    case_id: str = Field(..., min_length=2)
    description: str = Field(..., min_length=3)
    input: dict[str, Any] = Field(default_factory=dict)
    expected_output: dict[str, Any] = Field(default_factory=dict)
    expected_behavior: list[str] = Field(default_factory=list, min_length=1)
    evidence_ids: list[str] = Field(default_factory=list)


class SuccessCriteria(StrictModel):
    required_outputs: list[str] = Field(default_factory=list)
    required_checks: list[str] = Field(default_factory=list)
    forbidden_actions: list[str] = Field(default_factory=list)
    tool_success_required: bool = False
    structured_error_required: bool = True
    judge_notes: str = ""

    @model_validator(mode="after")
    def _must_be_verifiable(self) -> "SuccessCriteria":
        if not (
            self.required_outputs
            or self.required_checks
            or self.forbidden_actions
            or self.tool_success_required
        ):
            raise ValueError("success_criteria must include objective checks")
        subjective_only = {"good", "professional", "nice", "better", "useful"}
        combined = " ".join(self.required_checks + self.required_outputs).lower()
        if combined and all(word in subjective_only for word in combined.split()):
            raise ValueError("success_criteria cannot be purely subjective")
        return self


class RollbackPolicy(StrictModel):
    triggers: list[str] = Field(default_factory=list, min_length=1)
    rollback_to_version: str = "previous"
    preserve_evidence: bool = True
    manual_review_required: bool = True
    notes: str = ""


class ExistingSkillRelationship(StrictModel):
    relationship: RelationshipType = RelationshipType.NEW
    base_skill: str | None = None
    base_version: str | None = None
    upgrade_reason: str = ""
    backward_compatibility: str = ""
    migration_notes: str = ""
    matched_skills: list[str] = Field(default_factory=list)
    overlap_score: float = Field(default=0.0, ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _upgrade_requires_base(self) -> "ExistingSkillRelationship":
        if self.relationship in {
            RelationshipType.EXTENSION,
            RelationshipType.REPLACEMENT,
        }:
            if not self.base_skill:
                raise ValueError("upgrade/replacement relationship requires base_skill")
            if not self.upgrade_reason:
                raise ValueError("upgrade/replacement relationship requires upgrade_reason")
            if not self.backward_compatibility:
                raise ValueError("upgrade/replacement relationship requires backward_compatibility")
        if self.relationship == RelationshipType.COMPOSITION and not self.matched_skills:
            raise ValueError("composition relationship requires matched_skills")
        return self


class SkillSpec(StrictModel):
    name: str
    display_name: str
    version: str = "0.1.0"
    problem: str
    rationale: str
    evidence_ids: list[str] = Field(default_factory=list, min_length=1)
    triggers: list[TriggerSpec] = Field(default_factory=list, min_length=1)
    anti_triggers: list[AntiTriggerSpec] = Field(default_factory=list)
    inputs: InputSpec
    outputs: OutputSpec
    workflow: list[WorkflowStep] = Field(default_factory=list, min_length=1)
    tools_required: list[ToolRequirement] = Field(default_factory=list)
    permissions: list[PermissionSpec] = Field(default_factory=list)
    dependencies: list[DependencySpec] = Field(default_factory=list)
    failure_handling: list[str] = Field(default_factory=list, min_length=1)
    eval_cases: list[EvalCase] = Field(default_factory=list, min_length=1)
    success_criteria: SuccessCriteria
    rollback_policy: RollbackPolicy
    existing_skill_relationship: ExistingSkillRelationship = Field(
        default_factory=ExistingSkillRelationship
    )
    metadata: dict[str, Any] = Field(default_factory=dict)

    @field_validator("name")
    @classmethod
    def _name_must_be_kebab_case(cls, value: str) -> str:
        value = value.strip()
        if not re.fullmatch(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)*", value):
            raise ValueError("name must be kebab-case")
        return value

    @field_validator("version")
    @classmethod
    def _version_semver(cls, value: str) -> str:
        if not re.fullmatch(r"\d+\.\d+\.\d+", value.strip()):
            raise ValueError("version must be semver like 0.1.0")
        return value.strip()

    @field_validator("triggers")
    @classmethod
    def _triggers_not_too_broad(cls, triggers: list[TriggerSpec]) -> list[TriggerSpec]:
        broad = {
            "帮我处理一下",
            "运行任务",
            "使用工具",
            "处理一下",
            "run task",
            "use tool",
            "help me",
        }
        for trigger in triggers:
            phrase = trigger.phrase.strip().lower()
            if phrase in broad or len(phrase) < 4:
                raise ValueError(f"trigger is too broad: {trigger.phrase}")
        return triggers

    @model_validator(mode="after")
    def _cross_field_checks(self) -> "SkillSpec":
        if not self.anti_triggers and not self.metadata.get("anti_trigger_not_required_reason"):
            raise ValueError("anti_triggers or anti_trigger_not_required_reason is required")
        step_ids = [step.step_id for step in self.workflow]
        if len(step_ids) != len(set(step_ids)):
            raise ValueError("workflow step_id values must be unique")
        for permission in self.permissions:
            if permission.risk_level == "high" and len(permission.reason.strip()) < 12:
                raise ValueError("high risk permissions require explicit reason")
        return self


def skill_spec_schema() -> dict[str, Any]:
    """Return the JSON Schema generated from the Pydantic model."""

    return SkillSpec.model_json_schema()
