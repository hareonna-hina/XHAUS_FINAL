"""Common adapter and result types for the Skill Forge pipeline."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol, Sequence, runtime_checkable


@dataclass(slots=True)
class ForgeConfig:
    workspace_root: Path
    max_repair_attempts: int = 2
    active_skill_roots: list[Path] = field(default_factory=list)
    allowed_active_skill_names: set[str] = field(default_factory=set)
    create_skill_enabled: bool = False
    create_skill_path: Path = field(default_factory=Path)
    timeout_seconds: int = 900
    code_generation_client: Any | None = None
    llm_unavailable_reason: str = ""
    event_store: Any | None = None
    require_llm_implementation: bool = True
    llm_max_attempts: int = 2
    max_historical_cases: int = 5


@dataclass(slots=True)
class ForgeFailure:
    code: str
    message: str
    file: str = ""
    severity: str = "error"

    def as_dict(self) -> dict[str, str]:
        return {
            "code": self.code,
            "message": self.message,
            "file": self.file,
            "severity": self.severity,
        }


@dataclass(slots=True)
class ForgeResult:
    success: bool
    skill_name: str
    version: str
    workspace: str
    generated_files: list[str] = field(default_factory=list)
    adapter: str = ""
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    review_findings: list[dict[str, Any]] = field(default_factory=list)
    repair_count: int = 0
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "success": self.success,
            "skill_name": self.skill_name,
            "version": self.version,
            "workspace": self.workspace,
            "generated_files": list(self.generated_files),
            "adapter": self.adapter,
            "warnings": list(self.warnings),
            "errors": list(self.errors),
            "review_findings": list(self.review_findings),
            "repair_count": self.repair_count,
            "metadata": dict(self.metadata),
        }

    def write_report(self, path: Path) -> Path:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(self.as_dict(), ensure_ascii=False, indent=2), encoding="utf-8")
        return path

    @classmethod
    def failed(
        cls,
        *,
        skill_name: str,
        version: str,
        workspace: Path | str,
        adapter: str,
        errors: Sequence[str],
        warnings: Sequence[str] = (),
        metadata: dict[str, Any] | None = None,
    ) -> "ForgeResult":
        return cls(
            success=False,
            skill_name=skill_name,
            version=version,
            workspace=str(workspace),
            adapter=adapter,
            warnings=list(warnings),
            errors=list(errors),
            metadata=dict(metadata or {}),
        )


@runtime_checkable
class SkillForgeAdapter(Protocol):
    name: str

    def supports(self, spec: Any) -> bool:
        ...

    def generate(self, spec: Any, workspace: Path) -> ForgeResult:
        ...

    def repair(
        self,
        spec: Any,
        previous_result: ForgeResult,
        failures: Sequence[ForgeFailure],
    ) -> ForgeResult:
        ...
