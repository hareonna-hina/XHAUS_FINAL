"""Permission analysis for SkillSpec."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Iterable

from .skill_spec import PermissionName, SkillSpec


HIGH_RISK_PERMISSIONS: set[PermissionName] = {
    PermissionName.SHELL,
    PermissionName.EMAIL,
    PermissionName.PHONE,
    PermissionName.SYSTEM,
    PermissionName.EXTERNAL_SERVICE,
}


@dataclass(slots=True)
class PermissionIssue:
    code: str
    message: str
    permission: str | None = None
    blocking: bool = False


@dataclass(slots=True)
class PermissionReport:
    allowed: bool
    required_permissions: list[str] = field(default_factory=list)
    declared_permissions: list[str] = field(default_factory=list)
    missing_permissions: list[str] = field(default_factory=list)
    excessive_permissions: list[str] = field(default_factory=list)
    high_risk_permissions: list[str] = field(default_factory=list)
    issues: list[PermissionIssue] = field(default_factory=list)

    @property
    def blocking_issues(self) -> list[PermissionIssue]:
        return [issue for issue in self.issues if issue.blocking]

    def as_dict(self) -> dict[str, object]:
        return {
            "allowed": self.allowed,
            "required_permissions": self.required_permissions,
            "declared_permissions": self.declared_permissions,
            "missing_permissions": self.missing_permissions,
            "excessive_permissions": self.excessive_permissions,
            "high_risk_permissions": self.high_risk_permissions,
            "issues": [
                {
                    "code": issue.code,
                    "message": issue.message,
                    "permission": issue.permission,
                    "blocking": issue.blocking,
                }
                for issue in self.issues
            ],
        }


def check_permissions(spec: SkillSpec) -> PermissionReport:
    required = infer_required_permissions(spec)
    declared = {permission.name for permission in spec.permissions if permission.required}
    declared_all = {permission.name for permission in spec.permissions}

    missing = sorted(permission.value for permission in required - declared_all)
    excessive = sorted(permission.value for permission in declared - required)
    high_risk = sorted(
        permission.name.value
        for permission in spec.permissions
        if permission.name in HIGH_RISK_PERMISSIONS or permission.risk_level == "high"
    )

    issues: list[PermissionIssue] = []
    for permission in missing:
        issues.append(
            PermissionIssue(
                code="missing_permission",
                message=f"Workflow requires permission '{permission}' but spec does not declare it.",
                permission=permission,
                blocking=True,
            )
        )
    for permission in excessive:
        issues.append(
            PermissionIssue(
                code="excessive_permission",
                message=f"Spec declares permission '{permission}' but workflow does not require it.",
                permission=permission,
                blocking=True,
            )
        )
    for permission in spec.permissions:
        if permission.name in HIGH_RISK_PERMISSIONS or permission.risk_level == "high":
            if len(permission.reason.strip()) < 12 or permission.scope.lower() in {"all", "any", "global"}:
                issues.append(
                    PermissionIssue(
                        code="high_risk_permission_unclear",
                        message=(
                            f"High risk permission '{permission.name.value}' needs a narrow "
                            "scope and explicit reason."
                        ),
                        permission=permission.name.value,
                        blocking=True,
                    )
                )

    return PermissionReport(
        allowed=not any(issue.blocking for issue in issues),
        required_permissions=sorted(permission.value for permission in required),
        declared_permissions=sorted(permission.value for permission in declared_all),
        missing_permissions=missing,
        excessive_permissions=excessive,
        high_risk_permissions=high_risk,
        issues=issues,
    )


def infer_required_permissions(spec: SkillSpec) -> set[PermissionName]:
    permissions: set[PermissionName] = set()
    for tool in spec.tools_required:
        if tool.permission:
            permissions.add(tool.permission)
        permissions.update(infer_permissions_from_text(tool.name, tool.purpose))
    for step in spec.workflow:
        text = " ".join(
            item
            for item in (step.tool or "", step.action, step.failure_policy, step.fallback or "")
            if item
        )
        permissions.update(infer_permissions_from_text(text))
    return permissions


def infer_permissions_from_tools(tools: Iterable[str]) -> set[PermissionName]:
    permissions: set[PermissionName] = set()
    for tool in tools:
        permissions.update(infer_permissions_from_text(tool))
    return permissions


def infer_permissions_from_text(*parts: str) -> set[PermissionName]:
    text = " ".join(parts).lower()
    permissions: set[PermissionName] = set()
    if any(token in text for token in ("read_file", "read file", "open_file", "cat ", "scan repo", "search_code")):
        permissions.add(PermissionName.FILE_READ)
    if any(token in text for token in ("edit_file", "write_file", "apply_patch", "save file", "modify file", "patch")):
        permissions.add(PermissionName.FILE_WRITE)
    if any(token in text for token in ("web", "http", "url", "fetch", "browser", "network", "search_papers", "search web")):
        permissions.add(PermissionName.NETWORK)
    if any(token in text for token in ("shell", "exec", "run_test", "pytest", "npm ", "cargo ", "python -m", "command")):
        permissions.add(PermissionName.SHELL)
    if any(token in text for token in ("email", "mail", "gmail")):
        permissions.add(PermissionName.EMAIL)
    if any(token in text for token in ("calendar", "event", "schedule meeting")):
        permissions.add(PermissionName.CALENDAR)
    if any(token in text for token in ("phone", "sms", "call")):
        permissions.add(PermissionName.PHONE)
    if any(token in text for token in ("system", "launchctl", "osascript", "settings")):
        permissions.add(PermissionName.SYSTEM)
    if any(token in text for token in ("api", "github", "slack", "notion", "drive", "openai")):
        permissions.add(PermissionName.EXTERNAL_SERVICE)
    return permissions
