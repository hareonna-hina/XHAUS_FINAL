"""Activation and disable operations for Registry-managed Skills."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from .skill_registry import SkillRegistry, SkillRegistryEntry, utc_now_iso


@dataclass(slots=True)
class ActivationResult:
    success: bool
    active_entry: SkillRegistryEntry | None = None
    previous_entry: SkillRegistryEntry | None = None
    errors: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "success": self.success,
            "active_entry": self.active_entry.as_dict() if self.active_entry else None,
            "previous_entry": self.previous_entry.as_dict() if self.previous_entry else None,
            "errors": list(self.errors),
            "metadata": dict(self.metadata),
        }


def activate_skill(
    skill_name: str,
    version: str,
    *,
    registry: SkillRegistry | None = None,
    reason: str = "manual_activation",
) -> ActivationResult:
    reg = registry or SkillRegistry()
    with reg.locked():
        data = reg.load()
        versions = data.get("skills", {}).get(skill_name, {})
        raw_target = versions.get(version)
        if not isinstance(raw_target, dict):
            return ActivationResult(success=False, errors=[f"Skill version is not installed: {skill_name}@{version}"])

        target = SkillRegistryEntry.from_dict(raw_target)
        if target.status not in {"shadow", "testing", "disabled", "generated"}:
            return ActivationResult(
                success=False,
                errors=[f"Skill version cannot be activated from status: {target.status}"],
            )

        previous: SkillRegistryEntry | None = None
        for raw in versions.values():
            if not isinstance(raw, dict):
                continue
            entry = SkillRegistryEntry.from_dict(raw)
            if entry.status == "active":
                previous = entry
                entry.status = "disabled"
                entry.metadata["disabled_by_activation"] = version
                data["skills"][skill_name][entry.version] = entry.as_dict()

        target.status = "active"
        target.activated_at = utc_now_iso()
        target.previous_version = previous.version if previous else target.previous_version
        target.metadata["activation_reason"] = reason
        data["skills"][skill_name][version] = target.as_dict()
        data.setdefault("events", []).append(
            {
                "event_type": "activate",
                "timestamp": utc_now_iso(),
                "skill_name": skill_name,
                "version": version,
                "previous_version": previous.version if previous else None,
                "reason": reason,
            }
        )
        reg.save(data)
        return ActivationResult(success=True, active_entry=target, previous_entry=previous)


def disable_skill(
    skill_name: str,
    version: str,
    *,
    registry: SkillRegistry | None = None,
    reason: str = "manual_disable",
) -> ActivationResult:
    reg = registry or SkillRegistry()
    entry = reg.update_status(
        skill_name,
        version,
        "disabled",
        metadata={"disable_reason": reason},
        event="disable",
    )
    if entry is None:
        return ActivationResult(success=False, errors=[f"Skill version not found: {skill_name}@{version}"])
    return ActivationResult(success=True, active_entry=entry, metadata={"reason": reason})
