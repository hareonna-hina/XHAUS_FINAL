"""Render and write Skill packages from validated SkillSpec objects."""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from spec import SkillSpec

from .planner import ForgePlan


class PackageBuildError(Exception):
    pass


def safe_skill_dir(workspace: Path, skill_name: str, *, allow_existing: bool = False) -> Path:
    if not re.fullmatch(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)*", skill_name):
        raise PackageBuildError(f"unsafe skill name: {skill_name!r}")
    root = workspace.resolve()
    skill_dir = (root / skill_name).resolve()
    if root != skill_dir and root not in skill_dir.parents:
        raise PackageBuildError("refusing path traversal outside forge workspace")
    if skill_dir.exists() and not allow_existing:
        raise PackageBuildError(f"skill package already exists in workspace: {skill_dir}")
    skill_dir.mkdir(parents=True, exist_ok=True)
    return skill_dir


def write_package(
    spec: SkillSpec,
    workspace: Path,
    *,
    adapter_name: str,
    plan: ForgePlan,
    allow_existing: bool = False,
    only_files: Iterable[str] | None = None,
) -> list[str]:
    skill_dir = safe_skill_dir(workspace, spec.name, allow_existing=allow_existing)
    renderers = {
        "SKILL.md": lambda: render_skill_md(spec),
        "manifest.json": lambda: json.dumps(render_manifest(spec, adapter_name), ensure_ascii=False, indent=2) + "\n",
        "executor.py": lambda: render_executor(spec),
        "tests/eval_cases.json": lambda: json.dumps(render_eval_cases(spec), ensure_ascii=False, indent=2) + "\n",
        "tests/test_executor.py": lambda: render_executor_test(spec),
        "CHANGELOG.md": lambda: render_changelog(spec, adapter_name),
    }
    allowed = set(only_files) if only_files is not None else {item.path for item in plan.files}
    written: list[str] = []
    for item in plan.files:
        if item.path not in allowed:
            continue
        renderer = renderers.get(item.path)
        if renderer is None:
            continue
        path = skill_dir / item.path
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(renderer(), encoding="utf-8")
        written.append(item.path)
    return sorted(written)


def render_skill_md(spec: SkillSpec) -> str:
    triggers = "\n".join(f"- {trigger.phrase}: {trigger.intent}" for trigger in spec.triggers)
    anti = "\n".join(f"- {trigger.phrase}: {trigger.reason}" for trigger in spec.anti_triggers)
    inputs = "\n".join(
        f"- `{name}` ({field.type}, required={field.required}): {field.description}"
        for name, field in spec.inputs.fields.items()
    )
    outputs = "\n".join(f"- `{name}`" for name in spec.outputs.required_fields)
    workflow = "\n".join(
        f"{index}. `{step.step_id}`: {step.action} "
        f"(tool={step.tool or 'none'}, optional={step.optional})"
        for index, step in enumerate(spec.workflow, start=1)
    )
    tools = "\n".join(f"- `{tool.name}`: {tool.purpose}" for tool in spec.tools_required) or "- none"
    permissions = "\n".join(
        f"- `{permission.name.value}` ({permission.risk_level}): {permission.reason}; scope={permission.scope}"
        for permission in spec.permissions
    ) or "- none"
    failures = "\n".join(f"- {item}" for item in spec.failure_handling)
    examples = "\n".join(f"- {case.description}" for case in spec.eval_cases)
    limits = "\n".join(f"- {item}" for item in spec.success_criteria.forbidden_actions) or "- See success criteria."
    desc = _one_line(spec.problem)
    return f"""---
name: {spec.name}
description: "{_yaml_escape(desc)}"
metadata:
  triggers:
{_yaml_list([trigger.phrase for trigger in spec.triggers], indent=4)}
  version: "{spec.version}"
---

# {spec.display_name}

## Purpose
{spec.problem}

## Version
{spec.version}

## Rationale
{spec.rationale}

## Triggers
{triggers}

## Anti-Triggers
{anti or '- None declared; see metadata.'}

## Inputs
{inputs}

## Outputs
Required fields:
{outputs}

Output type: `{spec.outputs.output_type}`

## Workflow
{workflow}

## Tools
{tools}

## Permissions
{permissions}

## Failure Handling
{failures}

## Examples
{examples}

## Limitations
{limits}

## Existing Skill Relationship
- relationship: `{spec.existing_skill_relationship.relationship.value}`
- base_skill: `{spec.existing_skill_relationship.base_skill or ''}`
"""


def render_manifest(spec: SkillSpec, adapter_name: str) -> dict[str, Any]:
    return {
        "name": spec.name,
        "version": spec.version,
        "entrypoint": "executor.py",
        "description": spec.problem,
        "triggers": [trigger.phrase for trigger in spec.triggers],
        "anti_triggers": [trigger.phrase for trigger in spec.anti_triggers],
        "permissions": [permission.model_dump(mode="json") for permission in spec.permissions],
        "dependencies": [dependency.model_dump(mode="json") for dependency in spec.dependencies],
        "inputs": spec.inputs.model_dump(mode="json"),
        "outputs": spec.outputs.model_dump(mode="json"),
        "workflow": [step.model_dump(mode="json") for step in spec.workflow],
        "tools_required": [tool.model_dump(mode="json") for tool in spec.tools_required],
        "generated_from_spec": {
            "name": spec.name,
            "version": spec.version,
            "evidence_ids": list(spec.evidence_ids),
            "relationship": spec.existing_skill_relationship.model_dump(mode="json"),
        },
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "forge_adapter": adapter_name,
        "status": "forged",
    }


def render_executor(spec: SkillSpec) -> str:
    required_inputs = {
        name: field.model_dump(mode="json")
        for name, field in spec.inputs.fields.items()
        if field.required
    }
    required_outputs = list(spec.outputs.required_fields)
    error_schema = spec.outputs.error_schema
    return f'''\
"""Executor for {spec.name}.

Generated from a validated Satellite SkillSpec. This Native Forge executor
implements the declared input/output contract and keeps side effects disabled
until a richer backend supplies domain-specific tool calls.
"""

from __future__ import annotations

from typing import Any

SPEC_NAME = {spec.name!r}
SPEC_VERSION = {spec.version!r}
REQUIRED_INPUTS = {required_inputs!r}
REQUIRED_OUTPUTS = {required_outputs!r}
ERROR_SCHEMA = {error_schema!r}


def _structured_error(error_type: str, message: str, *, recoverable: bool = True) -> dict[str, Any]:
    return {{
        "success": False,
        "error": {{
            "error_type": error_type,
            "message": message,
            "recoverable": recoverable,
        }},
    }}


def run(**kwargs: Any) -> dict[str, Any]:
    """Run the generated Skill contract.

    Native Forge intentionally performs no undeclared external side effects.
    Future Forge backends may replace this body after evaluation.
    """
    missing = [name for name in REQUIRED_INPUTS if kwargs.get(name) in (None, "")]
    if missing:
        return _structured_error(
            "missing_required_input",
            "Missing required input(s): " + ", ".join(missing),
        )
    result: dict[str, Any] = {{"success": True, "skill": SPEC_NAME, "version": SPEC_VERSION}}
    for field in REQUIRED_OUTPUTS:
        if field == "summary":
            result[field] = f"{{SPEC_NAME}} accepted the request and produced a contract-shaped result."
        elif field.endswith("steps") or field.endswith("plan") or field in {{"risks", "findings", "limitations"}}:
            result[field] = []
        else:
            result[field] = {{}}
    result["warnings"] = [
        "Native Forge executor is a safe contract implementation; semantic automation is verified in later evaluation stages."
    ]
    return result
'''


def render_eval_cases(spec: SkillSpec) -> list[dict[str, Any]]:
    return [case.model_dump(mode="json") for case in spec.eval_cases]


def render_executor_test(spec: SkillSpec) -> str:
    required_outputs = list(spec.outputs.required_fields)
    sample = dict(spec.inputs.examples[0])
    return f'''\
from __future__ import annotations

import importlib.util
from pathlib import Path


def _load_executor():
    path = Path(__file__).resolve().parents[1] / "executor.py"
    spec = importlib.util.spec_from_file_location("_generated_executor", path)
    module = importlib.util.module_from_spec(spec)
    assert spec is not None and spec.loader is not None
    spec.loader.exec_module(module)
    return module


def test_run_contract_outputs_required_fields():
    module = _load_executor()
    result = module.run(**{sample!r})
    assert isinstance(result, dict)
    assert result.get("success") is True
    for field in {required_outputs!r}:
        assert field in result
'''


def render_changelog(spec: SkillSpec, adapter_name: str) -> str:
    return f"""# Changelog

## {spec.version} - {datetime.now(timezone.utc).date().isoformat()}

- Generated by Satellite Skill Forge using `{adapter_name}`.
- Source SkillSpec: `{spec.name}`.
- Relationship: `{spec.existing_skill_relationship.relationship.value}`.
- Evidence IDs: {", ".join(spec.evidence_ids)}
"""


def _one_line(value: str, *, limit: int = 280) -> str:
    text = " ".join(str(value).split())
    return text if len(text) <= limit else text[: limit - 3].rstrip() + "..."


def _yaml_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"')


def _yaml_list(values: list[str], *, indent: int) -> str:
    pad = " " * indent
    return "\n".join(f'{pad}- "{_yaml_escape(value)}"' for value in values) or f"{pad}[]"
