"""Repair step for forged packages."""

from __future__ import annotations

from pathlib import Path
from typing import Sequence

from spec import SkillSpec

from .forge_adapter import ForgeFailure, ForgeResult
from .package_builder import write_package
from .planner import build_file_plan


REPAIRABLE_FILES = {
    "SKILL.md",
    "manifest.json",
    "executor.py",
    "tests/eval_cases.json",
    "tests/test_executor.py",
    "CHANGELOG.md",
}


def repair_package(
    spec: SkillSpec,
    previous_result: ForgeResult,
    failures: Sequence[ForgeFailure],
    *,
    adapter_name: str,
) -> ForgeResult:
    workspace = Path(previous_result.workspace)
    files_to_repair = _files_from_failures(failures)
    if not files_to_repair:
        previous_result.errors.append("No repairable failures were provided.")
        return previous_result
    plan = build_file_plan(spec, adapter=adapter_name)
    written = write_package(
        spec,
        workspace,
        adapter_name=adapter_name,
        plan=plan,
        allow_existing=True,
        only_files=files_to_repair,
    )
    previous_result.repair_count += 1
    previous_result.generated_files = sorted(set(previous_result.generated_files + written))
    previous_result.metadata.setdefault("repair_history", []).append(
        {
            "attempt": previous_result.repair_count,
            "files": written,
            "failure_codes": [failure.code for failure in failures],
        }
    )
    return previous_result


def _files_from_failures(failures: Sequence[ForgeFailure]) -> list[str]:
    files: list[str] = []
    for failure in failures:
        if failure.severity != "error":
            continue
        if failure.file in REPAIRABLE_FILES:
            files.append(failure.file)
        elif failure.file == "tests/eval_cases.json":
            files.append("tests/eval_cases.json")
        elif failure.code.startswith("manifest_"):
            files.append("manifest.json")
        elif failure.code in {"invalid_json", "missing_file"} and failure.file:
            files.append(failure.file)
        elif failure.code in {"python_syntax_error", "python_compile_error"} and failure.file:
            files.append(failure.file)
    seen: set[str] = set()
    out: list[str] = []
    for file in files:
        if file in REPAIRABLE_FILES and file not in seen:
            seen.add(file)
            out.append(file)
    return out
