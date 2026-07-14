"""SkillSpec layer for Satellite stage 7."""

from .permission_checker import PermissionReport, check_permissions
from .skill_spec import (
    AntiTriggerSpec,
    DependencySpec,
    EvalCase,
    ExistingSkillRelationship,
    FieldSpec,
    InputSpec,
    OutputSpec,
    PermissionName,
    PermissionSpec,
    RelationshipType,
    RollbackPolicy,
    SkillSpec,
    SuccessCriteria,
    ToolRequirement,
    TriggerExample,
    TriggerSpec,
    WorkflowStep,
    skill_spec_schema,
)
from .spec_builder import build_spec_from_candidate, build_spec_from_explicit_request
from .spec_validator import SpecValidationReport, validate_skill_spec
from .trigger_conflict_checker import TriggerConflictReport, check_trigger_conflicts

__all__ = [
    "AntiTriggerSpec",
    "DependencySpec",
    "EvalCase",
    "ExistingSkillRelationship",
    "FieldSpec",
    "InputSpec",
    "OutputSpec",
    "PermissionName",
    "PermissionReport",
    "PermissionSpec",
    "RelationshipType",
    "RollbackPolicy",
    "SkillSpec",
    "SpecValidationReport",
    "SuccessCriteria",
    "ToolRequirement",
    "TriggerConflictReport",
    "TriggerExample",
    "TriggerSpec",
    "WorkflowStep",
    "build_spec_from_candidate",
    "build_spec_from_explicit_request",
    "check_permissions",
    "check_trigger_conflicts",
    "skill_spec_schema",
    "validate_skill_spec",
]
