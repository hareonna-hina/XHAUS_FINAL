"""Rollback operations for Satellite-managed Skill versions."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from memory import EventStore, SkillCandidate

from .activation_manager import activate_skill
from .skill_registry import SkillRegistry, SkillRegistryEntry, utc_now_iso
from .version_manager import compare_versions


@dataclass(slots=True)
class RollbackResult:
    success: bool
    rolled_back_entry: SkillRegistryEntry | None = None
    restored_entry: SkillRegistryEntry | None = None
    created_candidate_id: str | None = None
    errors: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "success": self.success,
            "rolled_back_entry": self.rolled_back_entry.as_dict() if self.rolled_back_entry else None,
            "restored_entry": self.restored_entry.as_dict() if self.restored_entry else None,
            "created_candidate_id": self.created_candidate_id,
            "errors": list(self.errors),
            "metadata": dict(self.metadata),
        }


def rollback_skill(
    skill_name: str,
    *,
    registry: SkillRegistry | None = None,
    target_version: str | None = None,
    reason: str = "manual_rollback",
    event_store: EventStore | None = None,
) -> RollbackResult:
    reg = registry or SkillRegistry()
    with reg.locked():
        active = reg.active_entry(skill_name)
        if active is None:
            return RollbackResult(success=False, errors=[f"No active Skill found: {skill_name}"])

        target = reg.get_entry(skill_name, target_version) if target_version else None
        if target is None:
            target = _previous_stable(reg, active)
        if target is not None and target.version == active.version:
            return RollbackResult(success=False, errors=["Rollback target is the current active version"])

        rolled_back = reg.update_status(
            active.skill_name,
            active.version,
            "rolled_back",
            metadata={"rollback_reason": reason, "rolled_back_at": utc_now_iso()},
            event="rollback_disable_new_version",
        )
        if target is None:
            candidate_id = _create_repair_candidate(active, None, reason, event_store)
            return RollbackResult(
                success=True,
                rolled_back_entry=rolled_back,
                restored_entry=None,
                created_candidate_id=candidate_id,
                metadata={"reason": reason, "no_previous_version": True},
            )

        activation = activate_skill(
            target.skill_name,
            target.version,
            registry=reg,
            reason=f"rollback:{reason}",
        )
        restored = activation.active_entry if activation.success else None
        candidate_id = _create_repair_candidate(active, restored, reason, event_store)
        if not activation.success:
            return RollbackResult(success=False, rolled_back_entry=rolled_back, errors=activation.errors)
        return RollbackResult(
            success=True,
            rolled_back_entry=reg.get_entry(active.skill_name, active.version),
            restored_entry=restored,
            created_candidate_id=candidate_id,
            metadata={"reason": reason},
        )


def _previous_stable(reg: SkillRegistry, active: SkillRegistryEntry) -> SkillRegistryEntry | None:
    if active.previous_version:
        previous = reg.get_entry(active.skill_name, active.previous_version)
        if previous and previous.status in {"disabled", "shadow", "active"}:
            return previous
    candidates = [
        entry for entry in reg.list_entries(skill_name=active.skill_name)
        if entry.version != active.version and entry.status in {"disabled", "shadow"}
    ]
    candidates.sort(key=lambda entry: entry.version)
    for entry in reversed(candidates):
        try:
            if compare_versions(entry.version, active.version) < 0:
                return entry
        except ValueError:
            continue
    return candidates[-1] if candidates else None


def _create_repair_candidate(
    failed: SkillRegistryEntry,
    restored: SkillRegistryEntry | None,
    reason: str,
    event_store: EventStore | None,
) -> str | None:
    if event_store is None:
        return None
    candidate = SkillCandidate(
        name=f"Repair {failed.skill_name}",
        problem=f"Version {failed.version} was rolled back: {reason}",
        evidence_ids=[],
        frequency=1,
        estimated_value=0.8,
        existing_skill_match=failed.skill_name,
        score=0.75,
        status="candidate",
        metadata={
            "type": "upgrade_repair",
            "base_skill": failed.skill_name,
            "failed_version": failed.version,
            "restored_version": restored.version if restored else None,
            "rollback_reason": reason,
        },
    )
    return event_store.add_skill_candidate(candidate)
