"""Policy and scoring configuration for Skill Candidates."""

from __future__ import annotations

from dataclasses import dataclass
try:
    from enum import StrEnum
except ImportError:  # Python < 3.11
    from enum import Enum

    class StrEnum(str, Enum):
        pass


class Recommendation(StrEnum):
    CREATE_NEW = "CREATE_NEW"
    COMPOSE_EXISTING = "COMPOSE_EXISTING"
    UPGRADE_EXISTING = "UPGRADE_EXISTING"
    KEEP_OBSERVING = "KEEP_OBSERVING"
    REJECT = "REJECT"


class CandidateStatus(StrEnum):
    OBSERVED = "observed"
    CANDIDATE = "candidate"
    REJECTED = "rejected"
    APPROVED_FOR_SPEC = "approved_for_spec"
    MERGED = "merged"
    COVERED_BY_EXISTING_SKILL = "covered_by_existing_skill"


@dataclass(frozen=True, slots=True)
class CandidatePolicyConfig:
    min_pattern_frequency: int = 2
    min_candidate_frequency: int = 3
    explicit_user_request_min_frequency: int = 2
    min_success_rate: float = 0.45
    max_full_overlap_score: float = 0.82
    partial_overlap_score: float = 0.45
    composition_overlap_score: float = 0.58
    high_permission_risk: float = 0.7
    high_failure_risk: float = 0.55
    min_create_score: float = 0.58
    min_upgrade_score: float = 0.52
    min_compose_score: float = 0.45


@dataclass(frozen=True, slots=True)
class CandidateScoringWeights:
    frequency_score: float = 0.20
    automation_value: float = 0.18
    input_output_stability: float = 0.16
    user_benefit: float = 0.14
    verifiability: float = 0.14
    project_repetition: float = 0.08
    success_score: float = 0.10
    existing_skill_overlap_penalty: float = 0.22
    permission_risk_penalty: float = 0.18
    failure_risk_penalty: float = 0.16
