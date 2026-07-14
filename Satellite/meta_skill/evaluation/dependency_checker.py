"""Dependency checks for generated Skill packages."""

from __future__ import annotations

import ast
import sys
from pathlib import Path

from spec import SkillSpec

from .evaluation_report import CheckResult, EvaluationFinding
from .utils import module_available, safe_read_text


LOCAL_MODULES = {"executor", "test_executor"}


def run_dependency_check(spec: SkillSpec, skill_dir: Path) -> CheckResult:
    findings: list[EvaluationFinding] = []
    declared = {dependency.name.split("[", 1)[0].replace("-", "_") for dependency in spec.dependencies}
    imports = _collect_imports(skill_dir / "executor.py")
    imports |= _collect_imports(skill_dir / "tests" / "test_executor.py")
    external_imports = {
        name for name in imports
        if name not in LOCAL_MODULES and not _is_stdlib(name)
    }

    for name in sorted(external_imports - declared):
        findings.append(
            EvaluationFinding(
                code="undeclared_import",
                severity="error",
                file="executor.py",
                message=f"Python import is not declared in SkillSpec dependencies: {name}",
                suggestion="Add the dependency to SkillSpec or remove the import.",
            )
        )
    for name in sorted(declared):
        if name and not module_available(name):
            findings.append(
                EvaluationFinding(
                    code="declared_dependency_missing",
                    severity="warning",
                    file="manifest.json",
                    message=f"Declared dependency is not importable in the current environment: {name}",
                    suggestion="Do not auto-install here; resolve dependency before activation.",
                )
            )

    errors = sum(1 for item in findings if item.severity == "error")
    warnings = sum(1 for item in findings if item.severity == "warning")
    score = max(0.0, 1.0 - errors * 0.35 - warnings * 0.1)
    return CheckResult(
        name="dependency_check",
        passed=errors == 0,
        score=score,
        findings=findings,
        metadata={
            "declared_dependencies": sorted(declared),
            "imports": sorted(imports),
            "external_imports": sorted(external_imports),
        },
    )


def _collect_imports(path: Path) -> set[str]:
    source = safe_read_text(path)
    if not source:
        return set()
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return set()
    imports: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.add(alias.name.split(".", 1)[0])
        elif isinstance(node, ast.ImportFrom) and node.module:
            if node.level == 0:
                imports.add(node.module.split(".", 1)[0])
    return imports


def _is_stdlib(name: str) -> bool:
    if name in sys.builtin_module_names:
        return True
    stdlib = getattr(sys, "stdlib_module_names", set())
    if name in stdlib:
        return True
    return name in {
        "dataclasses",
        "pathlib",
        "typing",
        "json",
        "re",
        "os",
        "sys",
        "time",
        "datetime",
        "subprocess",
        "importlib",
        "unittest",
        "tempfile",
    }
