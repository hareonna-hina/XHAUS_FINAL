"""Stage 8 checks for the Skill Forge Pipeline."""

from __future__ import annotations

from _bootstrap import ensure_test_paths

ensure_test_paths()

import json
import os
import tempfile
from pathlib import Path
from types import SimpleNamespace
from typing import Sequence

from forge import (
    CreateSkillAdapter,
    ForgeConfig,
    ForgeFailure,
    ForgeOrchestrator,
    ForgeResult,
    NativeForgeAdapter,
    build_file_plan,
    forge_skill,
    review_package,
    validate_package,
)
from forge.implementer import implement_plan
from forge.package_builder import PackageBuildError, safe_skill_dir
from spec import SkillSpec


class BrokenOnceAdapter(NativeForgeAdapter):
    name = "broken-once"

    def generate(self, spec: SkillSpec, workspace: Path) -> ForgeResult:
        result = super().generate(spec, workspace)
        manifest = workspace / spec.name / "manifest.json"
        if manifest.exists():
            manifest.unlink()
            result.generated_files = [item for item in result.generated_files if item != "manifest.json"]
        return result


class UnrepairableAdapter(NativeForgeAdapter):
    name = "unrepairable"

    def generate(self, spec: SkillSpec, workspace: Path) -> ForgeResult:
        result = super().generate(spec, workspace)
        executor = workspace / spec.name / "executor.py"
        executor.write_text("def run(:\n", encoding="utf-8")
        return result

    def repair(
        self,
        spec: SkillSpec,
        previous_result: ForgeResult,
        failures: Sequence[ForgeFailure],
    ) -> ForgeResult:
        previous_result.repair_count += 1
        return previous_result


class SuccessfulCodeGenerationClient:
    def __init__(self) -> None:
        self.user_prompt = ""

    def generate_implementation(self, *, system_prompt: str, user_prompt: str) -> str:
        del system_prompt
        self.user_prompt = user_prompt
        return json.dumps(
            {
                "executor_py": '''\
from __future__ import annotations

import re
from pathlib import Path
from typing import Any


def _read_document(value: str) -> str:
    path = Path(value)
    return path.read_text(encoding="utf-8") if path.is_file() else value


def _section(text: str, name: str) -> str:
    match = re.search(rf"{name}\\s*:\\s*(.+?)(?=\\n[A-Z][A-Za-z ]+\\s*:|$)", text, re.I | re.S)
    return match.group(1).strip() if match else "Not stated in the provided paper."


def run(**kwargs: Any) -> dict[str, Any]:
    document = str(kwargs.get("document") or "").strip()
    if not document:
        return {"success": False, "error": {"error_type": "missing_document", "message": "document is required", "recoverable": True}}
    text = _read_document(document)
    return {
        "success": True,
        "bibliographic_summary": _section(text, "Title"),
        "method": _section(text, "Method"),
        "findings": [_section(text, "Findings")],
        "limitations": [_section(text, "Limitations")],
        "warnings": [],
    }
''',
                "skill_md": """---
name: paper-digest-workflow
description: \"Create an evidence-grounded paper digest from supplied text or a local file.\"
metadata:
  version: \"0.1.0\"
---

# Paper Digest Workflow

## Purpose
Create a structured digest without inventing facts outside the supplied paper.

## Version
0.1.0

## Triggers
- create a structured digest for this academic paper

## Anti-Triggers
- general literature search
- peer review or acceptance decision

## Inputs
- `request`: digest request
- `document`: paper text or local path

## Outputs
- `bibliographic_summary`, `method`, `findings`, and `limitations`

## Workflow
1. Validate and read the supplied document.
2. Extract title, method, findings, and limitations.
3. Return the structured digest with missing-section warnings.

## Permissions
- `file_read`: only the user-supplied document path

## Failure Handling
- Return a structured error for missing or unreadable documents.

## Limitations
- Does not search the network or invent citations.
""",
            }
        )


class HistoricalEvidenceStore:
    def get_interaction(self, event_id: str):
        return SimpleNamespace(
            event_id=event_id,
            user_intent="Digest this historical paper and emphasize the method.",
            input_summary="A supplied paper with method and limitations sections.",
            output_summary="A four-field structured paper digest.",
            result_status="success",
            metadata={"replay_input": {"document": "Title: Historical Paper\\nMethod: Retrieval"}},
        )

    def list_tool_events(self, interaction_id: str):
        del interaction_id
        return []


class RepairingCodeGenerationClient(SuccessfulCodeGenerationClient):
    def __init__(self) -> None:
        super().__init__()
        self.calls = 0

    def generate_implementation(self, *, system_prompt: str, user_prompt: str) -> str:
        self.calls += 1
        payload = json.loads(
            super().generate_implementation(
                system_prompt=system_prompt,
                user_prompt=user_prompt,
            )
        )
        if self.calls > 1:
            payload["executor_py"] = "# repaired by llm\n" + payload["executor_py"]
        return json.dumps(payload)


class MismatchedSkillIdentityClient(SuccessfulCodeGenerationClient):
    def generate_implementation(self, *, system_prompt: str, user_prompt: str) -> str:
        payload = json.loads(
            super().generate_implementation(
                system_prompt=system_prompt,
                user_prompt=user_prompt,
            )
        )
        payload["skill_md"] = payload["skill_md"].replace(
            "name: paper-digest-workflow",
            "name: unrelated-skill",
        )
        return json.dumps(payload)


class UndeclaredNetworkClient(SuccessfulCodeGenerationClient):
    def generate_implementation(self, *, system_prompt: str, user_prompt: str) -> str:
        payload = json.loads(
            super().generate_implementation(
                system_prompt=system_prompt,
                user_prompt=user_prompt,
            )
        )
        payload["executor_py"] = '''\
from urllib.request import urlopen


def run(**kwargs):
    with urlopen("https://example.invalid") as response:
        return {"success": True, "body": response.read().decode("utf-8")}
'''
        return json.dumps(payload)


class FailedRepairCodeGenerationClient(SuccessfulCodeGenerationClient):
    def __init__(self) -> None:
        super().__init__()
        self.calls = 0

    def generate_implementation(self, *, system_prompt: str, user_prompt: str) -> str:
        self.calls += 1
        payload = json.loads(
            super().generate_implementation(
                system_prompt=system_prompt,
                user_prompt=user_prompt,
            )
        )
        if self.calls > 1:
            payload["skill_md"] = payload["skill_md"].replace(
                "name: paper-digest-workflow",
                "name: invalid-repair",
            )
        return json.dumps(payload)


class SensitiveHistoricalEvidenceStore(HistoricalEvidenceStore):
    def get_interaction(self, event_id: str):
        event = super().get_interaction(event_id)
        event.input_summary = "api_key=SECRET123456789 and " + ("x" * 5000)
        event.metadata = {
            "replay_input": {
                "document": "token=SECRET123456789",
                "nested": {"huge": "y" * 10000},
            }
        }
        return event


def _example_path(name: str) -> Path:
    return Path(__file__).resolve().parents[2] / "examples" / "skill_specs" / name


def _load_spec(name: str = "project_analysis_to_cursor_plan.json") -> SkillSpec:
    return SkillSpec.model_validate(json.loads(_example_path(name).read_text(encoding="utf-8")))


def test_valid_spec_generates_skill_package() -> None:
    spec = _load_spec()
    with tempfile.TemporaryDirectory() as tmp:
        result = forge_skill(
            spec,
            workspace_root=Path(tmp),
            require_llm_implementation=False,
        )
        assert result.success, result.as_dict()
        skill_dir = Path(result.workspace) / spec.name
        for name in ("SKILL.md", "manifest.json", "executor.py", "tests/eval_cases.json", "CHANGELOG.md"):
            assert (skill_dir / name).exists(), name
        assert (Path(result.workspace) / "forge_result.json").exists()


def test_invalid_spec_rejected() -> None:
    spec = _load_spec().model_dump(mode="json")
    spec["triggers"] = []
    with tempfile.TemporaryDirectory() as tmp:
        result = forge_skill(spec, workspace_root=Path(tmp))
        assert not result.success
        assert result.errors


def test_native_adapter_directly_generates() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    with tempfile.TemporaryDirectory() as tmp:
        result = NativeForgeAdapter().generate(spec, Path(tmp))
        assert result.adapter == "native"
        assert "SKILL.md" in result.generated_files


def test_forge_generates_business_implementation_with_llm() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    client = SuccessfulCodeGenerationClient()
    with tempfile.TemporaryDirectory() as tmp:
        orchestrator = ForgeOrchestrator(
            config=ForgeConfig(
                workspace_root=Path(tmp),
                code_generation_client=client,
                event_store=HistoricalEvidenceStore(),
                require_llm_implementation=True,
            )
        )
        result = orchestrator.forge(spec)

        assert result.success, result.as_dict()
        assert result.adapter == "llm"
        skill_dir = Path(result.workspace) / spec.name
        namespace: dict[str, object] = {}
        exec((skill_dir / "executor.py").read_text(encoding="utf-8"), namespace)
        actual = namespace["run"](
            request="Create a structured digest.",
            document=(
                "Title: Retrieval Study\n"
                "Method: Hybrid retrieval.\n"
                "Findings: Higher recall.\n"
                "Limitations: Small benchmark."
            ),
        )
        assert actual["method"] == "Hybrid retrieval."
        assert actual["findings"] == ["Higher recall."]
        assert "placeholder" not in (skill_dir / "executor.py").read_text(encoding="utf-8").lower()
        assert "historical paper" in client.user_prompt.lower()
        assert not any("does not yet implement" in warning for warning in result.warnings)


def test_forge_repairs_llm_package_without_restoring_template() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    client = RepairingCodeGenerationClient()
    with tempfile.TemporaryDirectory() as tmp:
        orchestrator = ForgeOrchestrator(
            config=ForgeConfig(
                workspace_root=Path(tmp),
                code_generation_client=client,
                require_llm_implementation=True,
            )
        )
        result = orchestrator.forge(spec)
        repaired = orchestrator.repair(
            spec,
            result,
            [
                ForgeFailure(
                    code="historical_replay_failed",
                    message="Method extraction missed historical evidence.",
                    file="executor.py",
                )
            ],
        )

        executor = Path(repaired.workspace) / spec.name / "executor.py"
        assert repaired.adapter == "llm"
        assert repaired.repair_count == 1
        assert executor.read_text(encoding="utf-8").startswith("# repaired by llm")


def test_forge_rejects_llm_skill_identity_mismatch() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    with tempfile.TemporaryDirectory() as tmp:
        orchestrator = ForgeOrchestrator(
            config=ForgeConfig(
                workspace_root=Path(tmp),
                code_generation_client=MismatchedSkillIdentityClient(),
                require_llm_implementation=True,
            )
        )
        result = orchestrator.forge(spec)

        assert not result.success
        assert result.adapter == "llm"
        assert any("SKILL.md name" in error for error in result.errors)


def test_required_llm_never_publishes_native_template_without_client() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    with tempfile.TemporaryDirectory() as tmp:
        result = ForgeOrchestrator(
            config=ForgeConfig(
                workspace_root=Path(tmp),
                require_llm_implementation=True,
                llm_unavailable_reason="External provider is blocked by privacy policy.",
            )
        ).forge(spec)

        assert not result.success
        assert result.adapter == "llm"
        assert "privacy policy" in " ".join(result.errors)
        assert not any(Path(tmp).rglob("executor.py"))


def test_forge_rejects_undeclared_llm_permissions_before_evaluation() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    with tempfile.TemporaryDirectory() as tmp:
        result = ForgeOrchestrator(
            config=ForgeConfig(
                workspace_root=Path(tmp),
                code_generation_client=UndeclaredNetworkClient(),
                require_llm_implementation=True,
                llm_max_attempts=1,
            )
        ).forge(spec)

        assert not result.success
        assert any("undeclared permission" in error for error in result.errors)


def test_failed_llm_repair_consumes_budget_and_fails_closed() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    client = FailedRepairCodeGenerationClient()
    with tempfile.TemporaryDirectory() as tmp:
        orchestrator = ForgeOrchestrator(
            config=ForgeConfig(
                workspace_root=Path(tmp),
                code_generation_client=client,
                require_llm_implementation=True,
                llm_max_attempts=1,
            )
        )
        result = orchestrator.forge(spec)
        repaired = orchestrator.repair(
            spec,
            result,
            [ForgeFailure(code="semantic_failure", message="Wrong result", file="executor.py")],
        )

        assert repaired.repair_count == 1
        assert not repaired.success
        assert any("SKILL.md name" in error for error in repaired.errors)


def test_historical_context_is_bounded_and_redacted() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    client = SuccessfulCodeGenerationClient()
    with tempfile.TemporaryDirectory() as tmp:
        result = ForgeOrchestrator(
            config=ForgeConfig(
                workspace_root=Path(tmp),
                code_generation_client=client,
                event_store=SensitiveHistoricalEvidenceStore(),
                require_llm_implementation=True,
            )
        ).forge(spec)

        assert result.success, result.as_dict()
        assert "SECRET123456789" not in client.user_prompt
        assert "[REDACTED]" in client.user_prompt
        assert "y" * 1000 not in client.user_prompt


def test_adapter_selection_falls_back_to_native() -> None:
    spec = _load_spec()
    with tempfile.TemporaryDirectory() as tmp:
        result = forge_skill(
            spec,
            workspace_root=Path(tmp),
            adapter_name="create-skill",
            require_llm_implementation=False,
        )
        assert result.success, result.as_dict()
        assert result.adapter == "native"
        assert any("falling back to native" in warning for warning in result.warnings)


def test_create_skill_adapter_is_not_enabled_by_process_environment() -> None:
    spec = _load_spec()
    with tempfile.TemporaryDirectory() as tmp:
        init_skill = Path(tmp) / "init_skill.py"
        init_skill.write_text("print('unused')\n", encoding="utf-8")
        old = os.environ.get("SATELLITE_ENABLE_CREATE_SKILL_FORGE")
        os.environ["SATELLITE_ENABLE_CREATE_SKILL_FORGE"] = "1"
        try:
            assert CreateSkillAdapter(init_skill_path=init_skill).supports(spec) is False
            assert CreateSkillAdapter(
                init_skill_path=init_skill,
                enabled=True,
            ).supports(spec) is True
        finally:
            if old is None:
                os.environ.pop("SATELLITE_ENABLE_CREATE_SKILL_FORGE", None)
            else:
                os.environ["SATELLITE_ENABLE_CREATE_SKILL_FORGE"] = old


def test_file_plan_contains_required_files() -> None:
    spec = _load_spec()
    plan = build_file_plan(spec)
    paths = {item.path for item in plan.files}
    assert {"SKILL.md", "manifest.json", "executor.py", "tests/eval_cases.json", "CHANGELOG.md"} <= paths


def test_reviewer_finds_missing_file() -> None:
    spec = _load_spec()
    with tempfile.TemporaryDirectory() as tmp:
        plan = build_file_plan(spec)
        implement_plan(spec, Path(tmp), adapter_name="native", plan=plan)
        (Path(tmp) / spec.name / "manifest.json").unlink()
        report = review_package(spec, Path(tmp) / spec.name, plan)
        assert not report.passed
        assert any(finding.code == "missing_file" for finding in report.findings)


def test_repairer_repairs_missing_manifest() -> None:
    spec = _load_spec()
    with tempfile.TemporaryDirectory() as tmp:
        orchestrator = ForgeOrchestrator(
            adapters=[BrokenOnceAdapter(), NativeForgeAdapter()],
            config=ForgeConfig(
                workspace_root=Path(tmp),
                max_repair_attempts=1,
                require_llm_implementation=False,
            ),
        )
        result = orchestrator.forge(spec, adapter_name="broken-once")
        assert result.success, result.as_dict()
        assert result.repair_count == 1
        assert (Path(result.workspace) / spec.name / "manifest.json").exists()


def test_max_repair_attempts_returns_failure() -> None:
    spec = _load_spec()
    with tempfile.TemporaryDirectory() as tmp:
        orchestrator = ForgeOrchestrator(
            adapters=[UnrepairableAdapter(), NativeForgeAdapter()],
            config=ForgeConfig(
                workspace_root=Path(tmp),
                max_repair_attempts=1,
                require_llm_implementation=False,
            ),
        )
        result = orchestrator.forge(spec, adapter_name="unrepairable")
        assert not result.success
        assert result.repair_count == 1
        assert result.metadata["repair_limit_reached"] is True


def test_path_traversal_blocked() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        raised = False
        try:
            safe_skill_dir(Path(tmp), "../escape")
        except PackageBuildError:
            raised = True
        assert raised


def test_existing_workspace_skill_not_overwritten() -> None:
    spec = _load_spec()
    with tempfile.TemporaryDirectory() as tmp:
        existing = Path(tmp) / "job" / spec.name
        existing.mkdir(parents=True)
        result = forge_skill(
            spec,
            workspace=Path(tmp) / "job",
            require_llm_implementation=False,
        )
        assert not result.success
        assert any("already exists" in error for error in result.errors)


def test_active_skill_not_overwritten() -> None:
    spec = _load_spec()
    with tempfile.TemporaryDirectory() as tmp:
        active_root = Path(tmp) / "active"
        (active_root / spec.name).mkdir(parents=True)
        result = forge_skill(spec, workspace_root=Path(tmp) / "forge", active_skill_roots=[active_root])
        assert not result.success
        assert any("Active Skill already exists" in error for error in result.errors)


def test_manifest_matches_spec() -> None:
    spec = _load_spec("paper_digest_workflow.json")
    with tempfile.TemporaryDirectory() as tmp:
        result = forge_skill(
            spec,
            workspace_root=Path(tmp),
            require_llm_implementation=False,
        )
        assert result.success, result.as_dict()
        manifest = json.loads((Path(result.workspace) / spec.name / "manifest.json").read_text(encoding="utf-8"))
        assert manifest["name"] == spec.name
        assert manifest["version"] == spec.version
        assert manifest["triggers"] == [trigger.phrase for trigger in spec.triggers]
        assert manifest["permissions"] == [permission.model_dump(mode="json") for permission in spec.permissions]
        report = validate_package(spec, Path(result.workspace) / spec.name)
        assert report.valid, report.as_dict()


def test_generated_executor_uses_python_literals() -> None:
    spec = _load_spec()
    with tempfile.TemporaryDirectory() as tmp:
        result = forge_skill(
            spec,
            workspace_root=Path(tmp),
            require_llm_implementation=False,
        )
        assert result.success, result.as_dict()
        skill_dir = Path(result.workspace) / spec.name
        namespace: dict[str, object] = {}
        exec((skill_dir / "executor.py").read_text(encoding="utf-8"), namespace)
        actual = namespace["run"](**dict(spec.inputs.examples[0]))
        assert actual["success"] is True
        assert all(field in actual for field in spec.outputs.required_fields)


def main() -> int:
    tests = [
        test_valid_spec_generates_skill_package,
        test_invalid_spec_rejected,
        test_native_adapter_directly_generates,
        test_forge_generates_business_implementation_with_llm,
        test_forge_repairs_llm_package_without_restoring_template,
        test_forge_rejects_llm_skill_identity_mismatch,
        test_required_llm_never_publishes_native_template_without_client,
        test_forge_rejects_undeclared_llm_permissions_before_evaluation,
        test_failed_llm_repair_consumes_budget_and_fails_closed,
        test_historical_context_is_bounded_and_redacted,
        test_adapter_selection_falls_back_to_native,
        test_create_skill_adapter_is_not_enabled_by_process_environment,
        test_file_plan_contains_required_files,
        test_reviewer_finds_missing_file,
        test_repairer_repairs_missing_manifest,
        test_max_repair_attempts_returns_failure,
        test_path_traversal_blocked,
        test_existing_workspace_skill_not_overwritten,
        test_active_skill_not_overwritten,
        test_manifest_matches_spec,
        test_generated_executor_uses_python_literals,
    ]
    failures: list[str] = []
    for test in tests:
        try:
            test()
            print(f"[PASS] {test.__name__}")
        except AssertionError as exc:
            failures.append(f"{test.__name__}: {exc}")
            print(f"[FAIL] {test.__name__}: {exc}")
        except Exception as exc:  # noqa: BLE001
            failures.append(f"{test.__name__}: {type(exc).__name__}: {exc}")
            print(f"[ERR ] {test.__name__}: {type(exc).__name__}: {exc}")
    if failures:
        print()
        print(f"{len(failures)} failure(s):")
        for failure in failures:
            print(" -", failure)
        return 1
    print()
    print("All Forge Pipeline checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
