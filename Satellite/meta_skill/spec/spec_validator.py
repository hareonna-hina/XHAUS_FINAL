"""Validation entry point for SkillSpec."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable, Mapping, Sequence

from pydantic import ValidationError

from .permission_checker import PermissionReport, check_permissions
from .skill_spec import RelationshipType, SkillSpec
from .trigger_conflict_checker import TriggerConflictReport, check_trigger_conflicts


@dataclass(slots=True)
class SpecValidationIssue:
    code: str
    message: str
    field: str = ""
    severity: str = "error"


@dataclass(slots=True)
class SpecValidationReport:
    valid: bool
    forge_allowed: bool
    issues: list[SpecValidationIssue] = field(default_factory=list)
    permission_report: PermissionReport | None = None
    trigger_conflict_report: TriggerConflictReport | None = None
    spec: SkillSpec | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "valid": self.valid,
            "forge_allowed": self.forge_allowed,
            "issues": [
                {
                    "code": issue.code,
                    "message": issue.message,
                    "field": issue.field,
                    "severity": issue.severity,
                }
                for issue in self.issues
            ],
            "permission_report": self.permission_report.as_dict() if self.permission_report else None,
            "trigger_conflict_report": (
                self.trigger_conflict_report.as_dict()
                if self.trigger_conflict_report
                else None
            ),
        }


def validate_skill_spec(
    spec: SkillSpec | Mapping[str, Any],
    *,
    skill_roots: Iterable[Any] | None = None,
    existing_triggers: Mapping[str, Sequence[str]] | Sequence[tuple[str, str]] | None = None,
    allow_trigger_conflicts: bool = False,
) -> SpecValidationReport:
    issues: list[SpecValidationIssue] = []
    try:
        parsed = spec if isinstance(spec, SkillSpec) else SkillSpec.model_validate(spec)
    except ValidationError as exc:
        for error in exc.errors():
            issues.append(
                SpecValidationIssue(
                    code="model_validation_error",
                    message=str(error.get("msg", "validation error")),
                    field=".".join(str(part) for part in error.get("loc", ())),
                )
            )
        return SpecValidationReport(valid=False, forge_allowed=False, issues=issues)

    permission_report = check_permissions(parsed)
    for issue in permission_report.issues:
        issues.append(
            SpecValidationIssue(
                code=issue.code,
                message=issue.message,
                field=f"permissions.{issue.permission or ''}".rstrip("."),
                severity="error" if issue.blocking else "warning",
            )
        )

    conflict_report = check_trigger_conflicts(
        parsed,
        skill_roots=skill_roots,
        existing_triggers=existing_triggers,
    )
    relationship = parsed.existing_skill_relationship
    allowed_conflict_skills = set(relationship.matched_skills)
    if relationship.base_skill:
        allowed_conflict_skills.add(relationship.base_skill)
    for conflict in conflict_report.conflicts:
        if allow_trigger_conflicts or conflict.existing_skill in allowed_conflict_skills:
            severity = "warning"
        else:
            severity = "error"
        issues.append(
            SpecValidationIssue(
                code="trigger_conflict",
                message=(
                    f"Trigger '{conflict.trigger}' conflicts with existing Skill "
                    f"'{conflict.existing_skill}' ({conflict.score:.2f})."
                ),
                field="triggers",
                severity=severity,
            )
        )

    issues.extend(_semantic_checks(parsed))

    has_errors = any(issue.severity == "error" for issue in issues)
    return SpecValidationReport(
        valid=not has_errors,
        forge_allowed=not has_errors,
        issues=issues,
        permission_report=permission_report,
        trigger_conflict_report=conflict_report,
        spec=parsed,
    )


def _semantic_checks(spec: SkillSpec) -> list[SpecValidationIssue]:
    issues: list[SpecValidationIssue] = []
    if not spec.evidence_ids:
        issues.append(
            SpecValidationIssue(
                code="missing_evidence",
                message="SkillSpec must include evidence_ids.",
                field="evidence_ids",
            )
        )
    if not spec.eval_cases:
        issues.append(
            SpecValidationIssue(
                code="missing_eval_cases",
                message="SkillSpec must include at least one eval case.",
                field="eval_cases",
            )
        )
    if not spec.success_criteria.required_outputs:
        issues.append(
            SpecValidationIssue(
                code="missing_required_outputs",
                message="success_criteria must declare required outputs.",
                field="success_criteria.required_outputs",
            )
        )
    if not spec.outputs.error_schema:
        issues.append(
            SpecValidationIssue(
                code="missing_error_schema",
                message="outputs.error_schema must be explicit.",
                field="outputs.error_schema",
            )
        )
    if spec.existing_skill_relationship.relationship in {
        RelationshipType.EXTENSION,
        RelationshipType.REPLACEMENT,
    }:
        if not spec.existing_skill_relationship.migration_notes:
            issues.append(
                SpecValidationIssue(
                    code="missing_migration_notes",
                    message="Upgrade specs must include migration notes.",
                    field="existing_skill_relationship.migration_notes",
                )
            )
    return issues
