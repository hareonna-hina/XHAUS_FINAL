"""Evidence-backed self-cognition proposal and application."""

from .cognition_orchestrator import (
    CognitionApplicationResult,
    CognitionProposalResult,
    apply_cognition_changes,
    generate_cognition_proposal,
    restore_cognition_application,
)

__all__ = [
    "CognitionApplicationResult",
    "CognitionProposalResult",
    "apply_cognition_changes",
    "generate_cognition_proposal",
    "restore_cognition_application",
]
