"""Normalize structured Satellite artifacts for report generation."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .report_models import LifecycleStatus


@dataclass(slots=True)
class SkillReportContext:
    candidate: Any | None = None
    gateway_decision: Any | None = None
    skill_spec: Any | None = None
    forge_result: Any | None = None
    evaluation_report: Any | None = None
    registry_entry: Any | None = None
    shadow_result: Any | None = None
    event_store: Any | None = None
    metadata: dict[str, Any] = field(default_factory=dict)

    @property
    def subject_name(self) -> str:
        for item, attr in (
            (self.skill_spec, "name"),
            (self.registry_entry, "skill_name"),
            (self.forge_result, "skill_name"),
            (self.candidate, "name"),
        ):
            value = _read(item, attr)
            if value:
                return str(value)
        return "unknown-skill"

    @property
    def subject_version(self) -> str:
        for item, attr in (
            (self.skill_spec, "version"),
            (self.registry_entry, "version"),
            (self.forge_result, "version"),
        ):
            value = _read(item, attr)
            if value:
                return str(value)
        return ""

    def lifecycle_status(self) -> LifecycleStatus:
        entry_status = str(_read(self.registry_entry, "status") or "")
        if entry_status == "active":
            return LifecycleStatus.ACTIVE
        if entry_status == "shadow":
            return LifecycleStatus.SHADOW
        if entry_status == "rolled_back":
            return LifecycleStatus.ROLLED_BACK
        if entry_status == "disabled":
            return LifecycleStatus.DISABLED
        if entry_status == "deprecated":
            return LifecycleStatus.DEPRECATED
        if entry_status:
            return LifecycleStatus.INSTALLED

        shadow = _dict(self.shadow_result)
        if shadow.get("success") is True:
            return LifecycleStatus.SHADOW

        evaluation = _dict(self.evaluation_report)
        score = evaluation.get("score", {})
        if score.get("hard_gates"):
            return LifecycleStatus.TEST_FAILED
        if score.get("allowed_for_shadow") is True:
            return LifecycleStatus.SHADOW_ELIGIBLE

        forge = _dict(self.forge_result)
        if forge.get("success") is True:
            return LifecycleStatus.GENERATED_ONLY
        if forge:
            return LifecycleStatus.TEST_FAILED
        return LifecycleStatus.UNKNOWN

    def skill_dir(self) -> Path | None:
        forge = _dict(self.forge_result)
        workspace = forge.get("workspace")
        if workspace:
            return Path(str(workspace)) / self.subject_name
        package_path = _read(self.registry_entry, "package_path")
        return Path(str(package_path)) if package_path else None


def _read(obj: Any, attr: str) -> Any:
    if obj is None:
        return None
    if isinstance(obj, dict):
        return obj.get(attr)
    if hasattr(obj, attr):
        return getattr(obj, attr)
    if hasattr(obj, "as_dict"):
        try:
            return obj.as_dict().get(attr)
        except Exception:  # noqa: BLE001
            return None
    return None


def _dict(obj: Any) -> dict[str, Any]:
    if obj is None:
        return {}
    if isinstance(obj, dict):
        return dict(obj)
    if hasattr(obj, "as_dict"):
        try:
            return dict(obj.as_dict())
        except Exception:  # noqa: BLE001
            return {}
    if hasattr(obj, "model_dump"):
        try:
            return dict(obj.model_dump(mode="json"))
        except Exception:  # noqa: BLE001
            return {}
    return {}
