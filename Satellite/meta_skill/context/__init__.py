"""Context engine for Satellite behavior memory.

Phase 4 infers current focus, active projects, stable interests, preferences,
and usage habits from recorded facts. It does not mine workflow patterns,
create Skill candidates, or change Gateway decisions.
"""

from .confidence_decay import ConfidenceDecayConfig, confidence_from_observations
from .context_aggregator import build_context_snapshot
from .context_snapshot import (
    ActiveProject,
    ContextSnapshot,
    CurrentFocus,
    InterestSignal,
    LowConfidenceInference,
    ToolAffinity,
    UsageHabit,
)

__all__ = [
    "ActiveProject",
    "ConfidenceDecayConfig",
    "ContextSnapshot",
    "CurrentFocus",
    "InterestSignal",
    "LowConfidenceInference",
    "ToolAffinity",
    "UsageHabit",
    "build_context_snapshot",
    "confidence_from_observations",
]
