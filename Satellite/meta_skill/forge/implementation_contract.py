"""Shared validation contract for LLM-authored Skill implementation files."""

from __future__ import annotations

import ast
import re
import sys

from spec import PermissionName, SkillSpec


class ImplementationContractError(ValueError):
    """Raised when generated semantic files violate the SkillSpec contract."""


REQUIRED_SKILL_MD_SECTIONS = (
    "## Purpose",
    "## Version",
    "## Triggers",
    "## Anti-Triggers",
    "## Inputs",
    "## Outputs",
    "## Workflow",
    "## Permissions",
    "## Failure Handling",
    "## Limitations",
)

_PLACEHOLDER_MARKERS = (
    "todo",
    "notimplementederror",
    "contract-shaped result",
    "placeholder",
)
_DYNAMIC_EXECUTION_CALLS = {"eval", "exec", "compile", "__import__", "importlib.import_module"}


def parse_executor(source: str) -> ast.Module:
    try:
        return ast.parse(source, filename="executor.py")
    except SyntaxError as exc:
        raise ImplementationContractError(
            f"executor.py syntax error: {exc.msg} line={exc.lineno}"
        ) from exc


def validate_run_entrypoint(source: str) -> ast.Module:
    tree = parse_executor(source)
    if not any(isinstance(node, ast.FunctionDef) and node.name == "run" for node in tree.body):
        raise ImplementationContractError(
            "executor.py must define a top-level run(...) function"
        )
    return tree


def validate_generated_executor(spec: SkillSpec, source: str) -> None:
    """Reject unsafe or undeclared behavior before generated code is written."""

    tree = validate_run_entrypoint(source)
    lowered = source.lower()
    if any(marker in lowered for marker in _PLACEHOLDER_MARKERS):
        raise ImplementationContractError(
            "executor.py contains placeholder implementation markers"
        )

    calls = {_call_name(node.func) for node in ast.walk(tree) if isinstance(node, ast.Call)}
    dynamic = sorted(calls & _DYNAMIC_EXECUTION_CALLS)
    if dynamic:
        raise ImplementationContractError(
            "executor.py uses forbidden dynamic execution: " + ", ".join(dynamic)
        )
    if any(
        isinstance(node, ast.Attribute)
        and _call_name(node) in {"os.environ", "os.getenv"}
        for node in ast.walk(tree)
    ):
        raise ImplementationContractError(
            "executor.py must not read process credentials or environment variables"
        )

    declared = {
        permission.name.value for permission in spec.permissions if permission.required
    }
    inferred = infer_source_permissions(tree)
    undeclared = sorted(inferred - declared)
    if undeclared:
        raise ImplementationContractError(
            "executor.py uses undeclared permission(s): " + ", ".join(undeclared)
        )

    declared_dependencies = {
        dependency.name.split("[", 1)[0].replace("-", "_")
        for dependency in spec.dependencies
    }
    external_imports = {
        name for name in _imports(tree) if not _is_stdlib(name)
    }
    undeclared_imports = sorted(external_imports - declared_dependencies)
    if undeclared_imports:
        raise ImplementationContractError(
            "executor.py imports undeclared dependencies: " + ", ".join(undeclared_imports)
        )


def validate_skill_md(spec: SkillSpec, text: str) -> None:
    frontmatter = re.match(
        r"\A---\s*\n(?P<body>.*?)\n---(?:\s*\n|\Z)",
        text,
        flags=re.DOTALL,
    )
    if frontmatter is None:
        raise ImplementationContractError("SKILL.md must start with YAML frontmatter")
    name_match = re.search(
        r"^name:\s*['\"]?(?P<name>[^'\"\n]+)['\"]?\s*$",
        frontmatter.group("body"),
        flags=re.MULTILINE,
    )
    if name_match is None or name_match.group("name").strip() != spec.name:
        actual = name_match.group("name").strip() if name_match else "missing"
        raise ImplementationContractError(
            f"SKILL.md name must match SkillSpec name {spec.name!r}; got {actual!r}"
        )
    if not re.search(
        r"^description:\s*.+$",
        frontmatter.group("body"),
        flags=re.MULTILINE,
    ):
        raise ImplementationContractError(
            "SKILL.md frontmatter must contain description"
        )
    missing = [section for section in REQUIRED_SKILL_MD_SECTIONS if section not in text]
    if missing:
        raise ImplementationContractError(
            "SKILL.md missing required sections: " + ", ".join(missing)
        )
    missing_triggers = [
        trigger.phrase for trigger in spec.triggers if trigger.phrase not in text
    ]
    if missing_triggers:
        raise ImplementationContractError(
            "SKILL.md missing triggers: " + ", ".join(missing_triggers)
        )
    missing_anti = [
        trigger.phrase for trigger in spec.anti_triggers if trigger.phrase not in text
    ]
    if missing_anti:
        raise ImplementationContractError(
            "SKILL.md missing anti-triggers: " + ", ".join(missing_anti)
        )


def infer_source_permissions(tree: ast.Module) -> set[str]:
    imports = _imports(tree)
    permissions: set[str] = set()
    if imports & {"aiohttp", "http", "requests", "socket", "urllib"}:
        permissions.add(PermissionName.NETWORK.value)
    if imports & {"pty", "shlex", "subprocess"}:
        permissions.add(PermissionName.SHELL.value)
    if imports & {"imaplib", "smtplib"}:
        permissions.add(PermissionName.EMAIL.value)
    if imports & {"caldav"}:
        permissions.add(PermissionName.CALENDAR.value)
    if imports & {"twilio"}:
        permissions.add(PermissionName.PHONE.value)
    if imports & {"anthropic", "googleapiclient", "openai", "slack_sdk"}:
        permissions.add(PermissionName.EXTERNAL_SERVICE.value)

    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        name = _call_name(node.func)
        if name in {"os.system", "os.popen"} or name.startswith("subprocess."):
            permissions.add(PermissionName.SHELL.value)
        if name in {"open", "Path.open"}:
            mode = _string_arg(node, 1) or _keyword_string_arg(node, "mode") or "r"
            permission = (
                PermissionName.FILE_WRITE.value
                if any(flag in mode for flag in ("w", "a", "x", "+"))
                else PermissionName.FILE_READ.value
            )
            permissions.add(permission)
        elif name.endswith(
            (
                ".read_text",
                ".read_bytes",
                ".exists",
                ".is_file",
                ".is_dir",
                ".iterdir",
                ".glob",
                ".rglob",
                ".stat",
            )
        ):
            permissions.add(PermissionName.FILE_READ.value)
        elif name.endswith(
            (
                ".write_text",
                ".write_bytes",
                ".unlink",
                ".rename",
                ".replace",
                ".mkdir",
                ".rmdir",
            )
        ) or name in {"os.remove", "os.rename", "os.replace", "shutil.rmtree"}:
            permissions.add(PermissionName.FILE_WRITE.value)
        elif name in {"os.chmod", "os.chown", "os.kill"}:
            permissions.add(PermissionName.SYSTEM.value)
    return permissions


def _imports(tree: ast.Module) -> set[str]:
    names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.update(alias.name.split(".", 1)[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            names.add(node.module.split(".", 1)[0])
    return names


def _is_stdlib(name: str) -> bool:
    return name in sys.builtin_module_names or name in getattr(sys, "stdlib_module_names", set())


def _call_name(node: ast.AST) -> str:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        parent = _call_name(node.value)
        return f"{parent}.{node.attr}" if parent else node.attr
    return ""


def _string_arg(node: ast.Call, index: int) -> str | None:
    if len(node.args) <= index:
        return None
    value = node.args[index]
    return value.value if isinstance(value, ast.Constant) and isinstance(value.value, str) else None


def _keyword_string_arg(node: ast.Call, name: str) -> str | None:
    for keyword in node.keywords:
        if keyword.arg == name and isinstance(keyword.value, ast.Constant):
            value = keyword.value.value
            return value if isinstance(value, str) else None
    return None
