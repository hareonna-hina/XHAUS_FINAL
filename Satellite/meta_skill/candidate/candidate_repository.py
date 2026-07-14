"""Persistence helpers for workflow patterns and Skill Candidates."""

from __future__ import annotations

from dataclasses import asdict

from memory import RepositoryBundle, SkillCandidate, utc_now_iso

from .candidate_detector import CandidateDetectionResult, SkillCandidateDraft
from .workflow_miner import WorkflowPatternDraft


def persist_candidate_results(
    repos: RepositoryBundle,
    *,
    patterns: list[WorkflowPatternDraft],
    candidates: list[SkillCandidateDraft],
) -> CandidateDetectionResult:
    """Persist patterns and candidates idempotently.

    Pattern IDs and candidate IDs are stable. Existing candidates are not
    duplicated; their status/score/metadata are refreshed through the existing
    repository update method.
    """

    for pattern in patterns:
        repos.workflow_patterns.upsert(pattern.to_model())

    for candidate in candidates:
        existing = repos.skill_candidates.get(candidate.candidate_id)
        metadata = _candidate_metadata(candidate)
        if existing is None:
            repos.skill_candidates.add(
                SkillCandidate(
                    candidate_id=candidate.candidate_id,
                    name=candidate.name,
                    problem=candidate.problem,
                    evidence_ids=candidate.evidence_ids,
                    frequency=candidate.frequency,
                    estimated_value=candidate.estimated_value,
                    existing_skill_match=candidate.existing_skill_match,
                    score=candidate.score,
                    status=candidate.status,
                    metadata=metadata,
                )
            )
        else:
            repos.skill_candidates.update_status(
                candidate.candidate_id,
                candidate.status,
                score=candidate.score,
                metadata=metadata,
            )

    return CandidateDetectionResult(
        workflow_patterns=patterns,
        candidates=candidates,
    )


def _candidate_metadata(candidate: SkillCandidateDraft) -> dict:
    return {
        "source_pattern_id": candidate.source_pattern_id,
        "recommendation": candidate.recommendation,
        "input_output_stability": candidate.input_output_stability,
        "verifiability": candidate.verifiability,
        "permission_risk": candidate.permission_risk,
        "failure_risk": candidate.failure_risk,
        "scoring_breakdown": candidate.scoring_breakdown,
        "reasons": candidate.reasons,
        "duplicate": {
            "matched_skills": [asdict(match) for match in candidate.duplicate.matched_skills],
            "overlap_score": candidate.duplicate.overlap_score,
            "overlap_reason": candidate.duplicate.overlap_reason,
            "recommended_action": str(candidate.duplicate.recommended_action),
        },
        "updated_by": "candidate.candidate_repository",
        "updated_at": utc_now_iso(),
    }
