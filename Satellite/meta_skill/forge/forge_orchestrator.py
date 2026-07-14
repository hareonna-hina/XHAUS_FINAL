"""Orchestrates the Skill Forge pipeline."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any, Iterable, Sequence

from spec import SkillSpec, validate_skill_spec

from .create_skill_adapter import CreateSkillAdapter
from .forge_adapter import ForgeConfig, ForgeFailure, ForgeResult, SkillForgeAdapter
from .llm_forge_adapter import LLMForgeAdapter
from .native_forge_adapter import NativeForgeAdapter
from .package_validator import validate_package
from .reviewer import review_package


def default_workspace_root() -> Path:
    return Path(__file__).resolve().parent.parent / ".forge_workspace"


class ForgeOrchestrator:
    def __init__(
        self,
        *,
        adapters: Sequence[SkillForgeAdapter] | None = None,
        config: ForgeConfig | None = None,
    ) -> None:
        self.config = config or ForgeConfig(workspace_root=default_workspace_root())
        self.adapters: list[SkillForgeAdapter] = list(adapters) if adapters else self._default_adapters()

    def _default_adapters(self) -> list[SkillForgeAdapter]:
        adapters: list[SkillForgeAdapter] = []
        if self.config.code_generation_client is not None:
            adapters.append(
                LLMForgeAdapter(
                    self.config.code_generation_client,
                    event_store=self.config.event_store,
                    max_attempts=self.config.llm_max_attempts,
                    max_historical_cases=self.config.max_historical_cases,
                )
            )
        adapters.extend(
            [
                CreateSkillAdapter(
                    init_skill_path=(self.config.create_skill_path or None),
                    enabled=self.config.create_skill_enabled,
                    timeout_seconds=self.config.timeout_seconds,
                ),
                NativeForgeAdapter(),
            ]
        )
        return adapters

    def forge(
        self,
        spec: SkillSpec | dict[str, Any],
        *,
        workspace: Path | str | None = None,
        adapter_name: str | None = None,
    ) -> ForgeResult:
        validation = validate_skill_spec(spec)
        parsed = validation.spec
        if parsed is None or not validation.forge_allowed:
            skill_name = _read_spec_name(spec)
            result = ForgeResult.failed(
                skill_name=skill_name,
                version=_read_spec_version(spec),
                workspace=workspace or self.config.workspace_root,
                adapter=adapter_name or "",
                errors=[issue.message for issue in validation.issues],
                metadata={"spec_validation": validation.as_dict()},
            )
            return self._write_result(result)

        active_conflict = self._active_skill_conflict(parsed)
        if active_conflict:
            result = ForgeResult.failed(
                skill_name=parsed.name,
                version=parsed.version,
                workspace=workspace or self.config.workspace_root,
                adapter=adapter_name or "",
                errors=[f"Active Skill already exists; refusing to overwrite: {active_conflict}"],
                metadata={"active_conflict": str(active_conflict)},
            )
            return self._write_result(result)

        if self.config.require_llm_implementation and not any(
            adapter.name == "llm" and adapter.supports(parsed) for adapter in self.adapters
        ):
            detail = self.config.llm_unavailable_reason or (
                "No code-generation client is configured."
            )
            result = ForgeResult.failed(
                skill_name=parsed.name,
                version=parsed.version,
                workspace=workspace or self.config.workspace_root,
                adapter="llm",
                errors=[f"LLM implementation is required. {detail}"],
            )
            return self._write_result(result)

        job_workspace = Path(workspace) if workspace is not None else self._new_job_workspace(parsed)
        job_workspace.mkdir(parents=True, exist_ok=True)

        adapter, selection_reason, selection_warnings = self._select_adapter(
            parsed,
            adapter_name=adapter_name,
        )
        result = adapter.generate(parsed, job_workspace)
        result.warnings.extend(selection_warnings)
        result.metadata["adapter_selection_reason"] = selection_reason

        if result.errors:
            return self._write_result(result)

        result = self._review_validate_repair(parsed, adapter, result)
        return self._write_result(result)

    def repair(
        self,
        spec: SkillSpec,
        previous_result: ForgeResult,
        failures: Sequence[ForgeFailure],
    ) -> ForgeResult:
        """Repair with the same adapter that produced the package."""

        adapter = next(
            (item for item in self.adapters if item.name == previous_result.adapter),
            None,
        )
        if adapter is None or not adapter.supports(spec):
            previous_result.success = False
            previous_result.errors.append(
                f"Forge repair adapter is unavailable: {previous_result.adapter or 'unknown'}"
            )
            return self._write_result(previous_result)
        if previous_result.repair_count >= self.config.max_repair_attempts:
            previous_result.success = False
            previous_result.errors.append("Forge repair limit reached.")
            return self._write_result(previous_result)
        repaired = self._attempt_repair(adapter, spec, previous_result, failures)
        if repaired.errors:
            repaired.success = False
        repaired.generated_files = _list_generated_files(Path(repaired.workspace) / spec.name)
        return self._write_result(repaired)

    def _review_validate_repair(
        self,
        spec: SkillSpec,
        adapter: SkillForgeAdapter,
        result: ForgeResult,
    ) -> ForgeResult:
        failures = self._collect_failures(spec, result)
        while failures and result.repair_count < self.config.max_repair_attempts:
            result = self._attempt_repair(adapter, spec, result, failures)
            failures = self._collect_failures(spec, result)

        if failures:
            result.success = False
            result.errors = _dedupe(result.errors + [failure.message for failure in failures if failure.severity == "error"])
            result.review_findings = [failure.as_dict() for failure in failures]
            result.metadata["repair_limit_reached"] = result.repair_count >= self.config.max_repair_attempts
            return result

        result.success = True
        result.errors = []
        return result

    @staticmethod
    def _attempt_repair(
        adapter: SkillForgeAdapter,
        spec: SkillSpec,
        result: ForgeResult,
        failures: Sequence[ForgeFailure],
    ) -> ForgeResult:
        """Account for every repair attempt, including adapter/model failures."""

        expected_count = result.repair_count + 1
        try:
            repaired = adapter.repair(spec, result, failures)
        except Exception as exc:  # noqa: BLE001 - preserve the Forge result boundary.
            repaired = result
            repaired.errors.append(f"{type(exc).__name__}: {exc}")
        repaired.repair_count = max(repaired.repair_count, expected_count)
        repaired.metadata.setdefault("repair_attempts", []).append(
            {
                "attempt": expected_count,
                "adapter": adapter.name,
                "failure_codes": [failure.code for failure in failures],
                "successful": not repaired.errors,
            }
        )
        return repaired

    def _collect_failures(self, spec: SkillSpec, result: ForgeResult) -> list[ForgeFailure]:
        skill_dir = Path(result.workspace) / spec.name
        review = review_package(spec, skill_dir, _plan_from_result(result))
        package = validate_package(spec, skill_dir)
        failures = [
            *review.findings,
            *package.failures,
        ]
        result.review_findings = [failure.as_dict() for failure in failures]
        result.metadata["package_validation"] = package.as_dict()
        result.generated_files = _list_generated_files(skill_dir)
        result.warnings = _dedupe(
            result.warnings
            + [failure.message for failure in failures if failure.severity == "warning"]
        )
        return [failure for failure in failures if failure.severity == "error"]

    def _select_adapter(
        self,
        spec: SkillSpec,
        *,
        adapter_name: str | None,
    ) -> tuple[SkillForgeAdapter, str, list[str]]:
        warnings: list[str] = []
        if adapter_name:
            requested = next((adapter for adapter in self.adapters if adapter.name == adapter_name), None)
            if requested and requested.supports(spec):
                return requested, f"explicit adapter requested: {adapter_name}", warnings
            warnings.append(f"Requested adapter '{adapter_name}' is unavailable; falling back to native.")
            native = self._native_adapter()
            return native, f"fallback from unavailable adapter: {adapter_name}", warnings

        llm = next(
            (adapter for adapter in self.adapters if adapter.name == "llm" and adapter.supports(spec)),
            None,
        )
        if llm is not None:
            return llm, "LLM implementer selected for domain-specific package generation", warnings

        for adapter in self.adapters:
            if adapter.name == "create-skill" and _looks_tool_orchestration(spec) and adapter.supports(spec):
                return adapter, "standard tool orchestration selected create-skill", warnings
        return self._native_adapter(), "native adapter selected for deterministic template package", warnings

    def _native_adapter(self) -> SkillForgeAdapter:
        for adapter in self.adapters:
            if adapter.name == "native":
                return adapter
        return NativeForgeAdapter()

    def _active_skill_conflict(self, spec: SkillSpec) -> Path | None:
        if spec.name in self.config.allowed_active_skill_names:
            return None
        for root in self.config.active_skill_roots:
            candidate = root / spec.name
            if candidate.exists():
                return candidate
        return None

    def _new_job_workspace(self, spec: SkillSpec) -> Path:
        stamp = time.strftime("%Y%m%d-%H%M%S")
        return self.config.workspace_root / f"{spec.name}-{stamp}"

    def _write_result(self, result: ForgeResult) -> ForgeResult:
        workspace = Path(result.workspace)
        report_path = workspace / "forge_result.json"
        try:
            result.metadata["forge_result_path"] = str(report_path)
            result.write_report(report_path)
        except OSError as exc:
            result.errors.append(f"Could not write forge_result.json: {exc}")
            result.success = False
        return result


def forge_skill(
    spec: SkillSpec | dict[str, Any],
    *,
    workspace_root: Path | str | None = None,
    workspace: Path | str | None = None,
    adapter_name: str | None = None,
    max_repair_attempts: int | None = None,
    active_skill_roots: Iterable[Path | str] | None = None,
    allowed_active_skill_names: Iterable[str] | None = None,
    code_generation_client: Any | None = None,
    event_store: Any | None = None,
    require_llm_implementation: bool = True,
) -> ForgeResult:
    config = ForgeConfig(
        workspace_root=Path(workspace_root) if workspace_root is not None else default_workspace_root(),
        max_repair_attempts=max_repair_attempts if max_repair_attempts is not None else 2,
        active_skill_roots=[Path(path) for path in active_skill_roots or []],
        allowed_active_skill_names=set(allowed_active_skill_names or []),
        code_generation_client=code_generation_client,
        event_store=event_store,
        require_llm_implementation=require_llm_implementation,
    )
    return ForgeOrchestrator(config=config).forge(
        spec,
        workspace=workspace,
        adapter_name=adapter_name,
    )


def _plan_from_result(result: ForgeResult):
    from .planner import build_file_plan

    class _SpecProxy:
        name = result.skill_name
        workflow = []
        eval_cases = []

    return build_file_plan(_SpecProxy(), adapter=result.adapter)


def _list_generated_files(skill_dir: Path) -> list[str]:
    if not skill_dir.exists():
        return []
    return sorted(str(path.relative_to(skill_dir)) for path in skill_dir.rglob("*") if path.is_file())


def _read_spec_name(spec: SkillSpec | dict[str, Any]) -> str:
    return spec.name if isinstance(spec, SkillSpec) else str(spec.get("name", ""))


def _read_spec_version(spec: SkillSpec | dict[str, Any]) -> str:
    return spec.version if isinstance(spec, SkillSpec) else str(spec.get("version", ""))


def _looks_tool_orchestration(spec: SkillSpec) -> bool:
    return len(spec.tools_required) >= 1 or len(spec.workflow) >= 3


def _dedupe(values: Sequence[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for value in values:
        if value and value not in seen:
            seen.add(value)
            out.append(value)
    return out
