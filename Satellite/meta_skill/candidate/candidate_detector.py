"""Skill Candidate detection orchestration."""

from __future__ import annotations

import os
import sqlite3
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

from memory import RepositoryBundle, SatelliteMemoryError, open_database
from skill_gateway import SkillRoot

from .candidate_policy import CandidatePolicyConfig, CandidateScoringWeights
from .candidate_ranker import CandidateScore, score_candidate
from .duplicate_checker import DuplicateCheckResult, check_existing_skill_overlap
from .workflow_miner import WorkflowPatternDraft, mine_workflow_patterns


@dataclass(slots=True)
class SkillCandidateDraft:
    candidate_id: str
    name: str
    problem: str
    source_pattern_id: str
    evidence_ids: list[str]
    frequency: int
    confidence: float
    estimated_value: float
    input_output_stability: float
    verifiability: float
    existing_skill_match: str
    permission_risk: float
    failure_risk: float
    score: float
    recommendation: str
    status: str
    scoring_breakdown: dict[str, float]
    duplicate: DuplicateCheckResult
    reasons: list[str] = field(default_factory=list)


@dataclass(slots=True)
class CandidateDetectionResult:
    workflow_patterns: list[WorkflowPatternDraft] = field(default_factory=list)
    candidates: list[SkillCandidateDraft] = field(default_factory=list)
    degraded: bool = False
    error: str = ""


def detect_skill_candidates(
    *,
    db_path: str | os.PathLike[str] | None = None,
    skill_roots: Iterable[SkillRoot] | None = None,
    limit: int = 300,
    policy: CandidatePolicyConfig = CandidatePolicyConfig(),
    weights: CandidateScoringWeights = CandidateScoringWeights(),
    explicit_user_request: bool = False,
    persist: bool = True,
) -> CandidateDetectionResult:
    """Detect repeated workflows and persist patterns/candidates if requested."""

    try:
        with open_database(db_path) as conn:
            repos = RepositoryBundle(conn)
            interactions = repos.interactions.list_recent(limit=limit)
            tools_by_interaction = {
                event.event_id: repos.tool_events.list_for_interaction(event.event_id)
                for event in interactions
            }
            patterns = mine_workflow_patterns(
                interactions,
                tools_by_interaction,
                policy=policy,
            )
            candidates: list[SkillCandidateDraft] = []
            for pattern in patterns:
                duplicate = check_existing_skill_overlap(
                    pattern,
                    skill_roots=skill_roots,
                    policy=policy,
                )
                pattern.covered_by_skill = duplicate.overlap_score >= policy.max_full_overlap_score
                score = score_candidate(
                    pattern,
                    duplicate,
                    policy=policy,
                    weights=weights,
                    explicit_user_request=explicit_user_request,
                )
                candidates.append(_candidate_from_pattern(pattern, duplicate, score))

            if persist:
                from .candidate_repository import persist_candidate_results

                persist_candidate_results(
                    repos,
                    patterns=patterns,
                    candidates=candidates,
                )

    except (OSError, sqlite3.Error, SatelliteMemoryError) as exc:
        return CandidateDetectionResult(degraded=True, error=str(exc))

    return CandidateDetectionResult(
        workflow_patterns=patterns,
        candidates=candidates,
    )


def _candidate_from_pattern(
    pattern: WorkflowPatternDraft,
    duplicate: DuplicateCheckResult,
    score: CandidateScore,
) -> SkillCandidateDraft:
    candidate_id = stable_candidate_id(pattern.pattern_id)
    existing = ", ".join(match.skill_name for match in duplicate.matched_skills[:3])
    return SkillCandidateDraft(
        candidate_id=candidate_id,
        name=f"Automate {pattern.name}",
        problem=pattern.description,
        source_pattern_id=pattern.pattern_id,
        evidence_ids=pattern.evidence_ids,
        frequency=pattern.frequency,
        confidence=pattern.confidence,
        estimated_value=score.estimated_value,
        input_output_stability=score.input_output_stability,
        verifiability=score.verifiability,
        existing_skill_match=existing,
        permission_risk=score.permission_risk,
        failure_risk=score.failure_risk,
        score=score.score,
        recommendation=score.recommendation.value,
        status=score.status,
        scoring_breakdown=score.breakdown,
        duplicate=duplicate,
        reasons=score.reasons,
    )


def stable_candidate_id(pattern_id: str) -> str:
    return f"candidate_{pattern_id.removeprefix('pattern_')}"
