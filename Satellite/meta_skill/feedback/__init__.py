"""Skill usage feedback, health, upgrade, and retirement loop."""

from .memory_sync_proposal import MemorySyncProposal, propose_memory_sync_for_skill_health
from .result_analyzer import UsageMetrics, analyze_usage_records
from .retirement_policy import RetirementDecision, apply_retirement_decision, evaluate_retirement
from .skill_health_monitor import (
    SkillHealthReport,
    classify_health,
    compute_skill_health,
    update_registry_health,
)
from .upgrade_detector import UpgradeCandidate, UpgradePolicy, detect_upgrade_candidate
from .usage_recorder import UsageRecordResult, record_skill_usage
from .user_revision_detector import UserRevisionSignal, detect_user_revision

__all__ = [
    "MemorySyncProposal",
    "RetirementDecision",
    "SkillHealthReport",
    "UpgradeCandidate",
    "UpgradePolicy",
    "UsageMetrics",
    "UsageRecordResult",
    "UserRevisionSignal",
    "analyze_usage_records",
    "apply_retirement_decision",
    "classify_health",
    "compute_skill_health",
    "detect_upgrade_candidate",
    "detect_user_revision",
    "evaluate_retirement",
    "propose_memory_sync_for_skill_health",
    "record_skill_usage",
    "update_registry_health",
]
