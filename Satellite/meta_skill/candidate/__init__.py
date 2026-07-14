"""Workflow discovery and Skill Candidate system for Satellite.

Phase 5 discovers repeated workflows and proposes candidates only. It never
generates SkillSpec, code, shadow runs, or active Skills.
"""

from .candidate_detector import CandidateDetectionResult, detect_skill_candidates
from .candidate_policy import CandidatePolicyConfig, Recommendation
from .candidate_ranker import CandidateScore, score_candidate
from .candidate_repository import persist_candidate_results
from .duplicate_checker import DuplicateCheckResult, check_existing_skill_overlap
from .sequence_analyzer import SequencePattern, analyze_tool_sequences
from .workflow_miner import WorkflowPatternDraft, mine_workflow_patterns

__all__ = [
    "CandidateDetectionResult",
    "CandidatePolicyConfig",
    "CandidateScore",
    "DuplicateCheckResult",
    "Recommendation",
    "SequencePattern",
    "WorkflowPatternDraft",
    "analyze_tool_sequences",
    "check_existing_skill_overlap",
    "detect_skill_candidates",
    "mine_workflow_patterns",
    "persist_candidate_results",
    "score_candidate",
]
