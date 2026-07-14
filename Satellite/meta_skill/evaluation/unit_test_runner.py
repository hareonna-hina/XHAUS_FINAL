"""Run generated Skill unit tests in a bounded subprocess."""

from __future__ import annotations

import ast
import json
import subprocess
import sys
from pathlib import Path

from .evaluation_report import EvaluationFinding, UnitTestResult
from .static_checker import DANGEROUS_RE
from .utils import safe_read_text


DEFAULT_TIMEOUT_SECONDS = 10.0


def run_unit_tests(skill_dir: Path, *, timeout_seconds: float = DEFAULT_TIMEOUT_SECONDS) -> UnitTestResult:
    test_file = skill_dir / "tests" / "test_executor.py"
    if not test_file.is_file():
        return UnitTestResult(
            passed=False,
            score=0.0,
            findings=[
                EvaluationFinding(
                    code="unit_tests_missing",
                    severity="error",
                    file="tests/test_executor.py",
                    message="Skill package does not include unit tests.",
                    suggestion="Forge must generate tests before evaluation.",
                )
            ],
        )

    source = safe_read_text(test_file)
    if DANGEROUS_RE.search(source):
        return UnitTestResult(
            passed=False,
            score=0.0,
            findings=[
                EvaluationFinding(
                    code="unit_test_dangerous_call",
                    severity="critical",
                    file="tests/test_executor.py",
                    message="Unit test source contains a potentially dangerous call.",
                    suggestion="Do not run tests that attempt high-risk resource access.",
                )
            ],
        )

    test_names = _discover_test_functions(source)
    if not test_names:
        return UnitTestResult(
            passed=False,
            score=0.0,
            findings=[
                EvaluationFinding(
                    code="unit_tests_empty",
                    severity="error",
                    file="tests/test_executor.py",
                    message="No test_ functions found.",
                    suggestion="Add at least one executable unit test.",
                )
            ],
        )

    script = r'''
from __future__ import annotations
import importlib.util
import json
import sys
from pathlib import Path

test_file = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("_satellite_skill_tests", test_file)
module = importlib.util.module_from_spec(spec)
assert spec is not None and spec.loader is not None
spec.loader.exec_module(module)
passed = []
failed = []
for name in sorted(item for item in dir(module) if item.startswith("test_")):
    obj = getattr(module, name)
    if not callable(obj):
        continue
    try:
        obj()
        passed.append(name)
    except Exception as exc:
        failed.append({"name": name, "error": f"{type(exc).__name__}: {exc}"})
print(json.dumps({"passed": passed, "failed": failed}, ensure_ascii=False))
sys.exit(1 if failed else 0)
'''
    try:
        completed = subprocess.run(
            [sys.executable, "-B", "-c", script, str(test_file)],
            cwd=str(test_file.parent),
            text=True,
            capture_output=True,
            timeout=timeout_seconds,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        return UnitTestResult(
            passed=False,
            score=0.0,
            stdout=exc.stdout or "",
            stderr=(exc.stderr or "") + "\nTIMEOUT",
            timed_out=True,
            test_count=len(test_names),
            findings=[
                EvaluationFinding(
                    code="unit_tests_timeout",
                    severity="error",
                    file="tests/test_executor.py",
                    message=f"Unit tests exceeded timeout of {timeout_seconds} seconds.",
                    suggestion="Keep Skill tests deterministic and bounded.",
                )
            ],
        )

    parsed = _parse_runner_output(completed.stdout)
    passed_tests = parsed.get("passed", [])
    failed_items = parsed.get("failed", [])
    failed_tests = [
        f"{item.get('name')}: {item.get('error')}" if isinstance(item, dict) else str(item)
        for item in failed_items
    ]
    findings = [
        EvaluationFinding(
            code="unit_test_failed",
            severity="error",
            file="tests/test_executor.py",
            message=failure,
            suggestion="Repair executor or test fixture before Shadow.",
        )
        for failure in failed_tests
    ]
    total = max(1, len(passed_tests) + len(failed_tests))
    score = len(passed_tests) / total
    return UnitTestResult(
        passed=completed.returncode == 0 and not failed_tests,
        score=score,
        returncode=completed.returncode,
        test_count=total,
        passed_tests=[str(item) for item in passed_tests],
        failed_tests=failed_tests,
        stdout=completed.stdout,
        stderr=completed.stderr,
        findings=findings,
    )


def _discover_test_functions(source: str) -> list[str]:
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return []
    return [
        node.name
        for node in tree.body
        if isinstance(node, ast.FunctionDef) and node.name.startswith("test_")
    ]


def _parse_runner_output(stdout: str) -> dict[str, list]:
    for line in reversed(stdout.splitlines()):
        try:
            parsed = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict):
            return parsed
    return {"passed": [], "failed": [{"name": "runner", "error": "No JSON test result emitted"}]}
