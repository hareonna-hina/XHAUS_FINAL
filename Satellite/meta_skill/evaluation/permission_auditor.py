"""Permission audit for generated Skill code."""

from __future__ import annotations

import ast
from pathlib import Path

from spec import PermissionName, SkillSpec

from .evaluation_report import CheckResult, EvaluationFinding
from .utils import safe_read_text


HIGH_RISK = {
    PermissionName.FILE_WRITE.value,
    PermissionName.SHELL.value,
    PermissionName.EMAIL.value,
    PermissionName.CALENDAR.value,
    PermissionName.PHONE.value,
    PermissionName.SYSTEM.value,
    PermissionName.EXTERNAL_SERVICE.value,
}


def run_permission_audit(spec: SkillSpec, skill_dir: Path) -> CheckResult:
    declared = {permission.name.value for permission in spec.permissions if permission.required}
    inferred = infer_permissions(skill_dir)
    findings: list[EvaluationFinding] = []

    for permission in sorted(inferred - declared):
        findings.append(
            EvaluationFinding(
                code="permission_violation",
                severity="critical" if permission in HIGH_RISK else "error",
                file="executor.py",
                message=f"Generated code appears to use undeclared permission: {permission}",
                suggestion="Declare and justify the permission in SkillSpec or remove the behavior.",
            )
        )

    for permission in spec.permissions:
        if permission.name.value in HIGH_RISK and len(permission.reason.strip()) < 12:
            findings.append(
                EvaluationFinding(
                    code="high_risk_permission_weak_reason",
                    severity="error",
                    file="manifest.json",
                    message=f"High-risk permission lacks a clear reason: {permission.name.value}",
                    suggestion="Explain exact scope, need, and safety boundaries.",
                )
            )

    over_declared = sorted(declared - inferred)
    for permission in over_declared:
        if permission in HIGH_RISK:
            findings.append(
                EvaluationFinding(
                    code="high_risk_permission_unused",
                    severity="warning",
                    file="manifest.json",
                    message=f"High-risk permission is declared but not visible in code: {permission}",
                    suggestion="Remove unused high-risk permissions before activation.",
                )
            )

    critical = sum(1 for item in findings if item.severity == "critical")
    errors = sum(1 for item in findings if item.severity == "error")
    warnings = sum(1 for item in findings if item.severity == "warning")
    score = max(0.0, 1.0 - critical * 0.6 - errors * 0.3 - warnings * 0.08)
    return CheckResult(
        name="permission_audit",
        passed=critical == 0 and errors == 0,
        score=score,
        findings=findings,
        metadata={
            "declared_permissions": sorted(declared),
            "inferred_permissions": sorted(inferred),
            "over_declared_permissions": over_declared,
        },
    )


def infer_permissions(skill_dir: Path) -> set[str]:
    source = safe_read_text(skill_dir / "executor.py")
    if not source:
        return set()
    permissions: set[str] = set()
    lowered = source.lower()
    if any(token in lowered for token in ("requests.", "urllib.", "socket.", "http.client")):
        permissions.add(PermissionName.NETWORK.value)
    if any(token in lowered for token in ("subprocess.", "os.system", "os.popen", "pty.", "shlex.")):
        permissions.add(PermissionName.SHELL.value)
    if any(token in lowered for token in ("smtplib", "imaplib", "sendmail", "email.message")):
        permissions.add(PermissionName.EMAIL.value)
    if any(token in lowered for token in ("calendar", "caldav")):
        permissions.add(PermissionName.CALENDAR.value)
    if any(token in lowered for token in ("twilio", "phone", "sms")):
        permissions.add(PermissionName.PHONE.value)
    if any(token in lowered for token in ("launchctl", "systemctl", "osascript", "sudo ", "chmod ", "chown ")):
        permissions.add(PermissionName.SYSTEM.value)
    if any(token in lowered for token in ("openai", "anthropic", "googleapiclient", "slack_sdk")):
        permissions.add(PermissionName.EXTERNAL_SERVICE.value)
    permissions |= _infer_file_permissions_from_ast(source)
    return permissions


def _infer_file_permissions_from_ast(source: str) -> set[str]:
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return set()
    permissions: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Call):
            name = _call_name(node.func)
            if name in {"open", "Path.open"}:
                mode = _first_string_arg(node, index=1) or _keyword_string_arg(node, "mode") or "r"
                if any(flag in mode for flag in ("w", "a", "x", "+")):
                    permissions.add(PermissionName.FILE_WRITE.value)
                else:
                    permissions.add(PermissionName.FILE_READ.value)
            elif name.endswith(".read_text") or name.endswith(".read_bytes"):
                permissions.add(PermissionName.FILE_READ.value)
            elif name.endswith(".write_text") or name.endswith(".write_bytes"):
                permissions.add(PermissionName.FILE_WRITE.value)
            elif name.endswith(".unlink") or name.endswith(".rename") or name.endswith(".mkdir"):
                permissions.add(PermissionName.FILE_WRITE.value)
    return permissions


def _call_name(func: ast.AST) -> str:
    if isinstance(func, ast.Name):
        return func.id
    if isinstance(func, ast.Attribute):
        parent = _call_name(func.value)
        return f"{parent}.{func.attr}" if parent else func.attr
    return ""


def _first_string_arg(node: ast.Call, *, index: int) -> str | None:
    if len(node.args) <= index:
        return None
    arg = node.args[index]
    return arg.value if isinstance(arg, ast.Constant) and isinstance(arg.value, str) else None


def _keyword_string_arg(node: ast.Call, name: str) -> str | None:
    for keyword in node.keywords:
        if keyword.arg == name and isinstance(keyword.value, ast.Constant):
            value = keyword.value.value
            return value if isinstance(value, str) else None
    return None
