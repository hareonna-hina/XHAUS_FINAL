"""Explicit adapters from unified config to lifecycle subsystem configs."""

from __future__ import annotations

from pathlib import Path

from candidate import CandidatePolicyConfig
from candidate.candidate_policy import CandidateScoringWeights
from context.confidence_decay import ConfidenceDecayConfig
from evaluation.evaluation_orchestrator import EvaluationConfig as PipelineEvaluationConfig
from forge import ForgeConfig
from llm import code_generation_client_from_environment
from memory import EventStore
from registry import InstallPolicy

from .models import SatelliteConfig


def context_config(config: SatelliteConfig) -> ConfidenceDecayConfig:
    defaults = ConfidenceDecayConfig()
    section = config.context
    return ConfidenceDecayConfig(
        current_focus_window_days=int(
            getattr(section, "current_focus_window_days", defaults.current_focus_window_days)
        ),
        project_merge_threshold=float(
            getattr(section, "project_merge_threshold", defaults.project_merge_threshold)
        ),
        current_half_life_days=float(
            getattr(section, "current_focus_window_days", defaults.current_half_life_days)
        ),
        interest_half_life_days=defaults.interest_half_life_days,
        habit_half_life_days=defaults.habit_half_life_days,
        project_half_life_days=defaults.project_half_life_days,
        explicit_confirmation_boost=defaults.explicit_confirmation_boost,
        explicit_rejection_confidence=defaults.explicit_rejection_confidence,
        stable_interest_threshold=getattr(
            section, "stable_interest_min_confidence", defaults.stable_interest_threshold
        ),
        stable_interest_min_frequency=getattr(
            section, "stable_interest_min_frequency", defaults.stable_interest_min_frequency
        ),
        emerging_interest_threshold=defaults.emerging_interest_threshold,
        stable_habit_threshold=getattr(
            section, "habit_min_confidence", defaults.stable_habit_threshold
        ),
        stable_habit_min_frequency=getattr(
            section, "habit_min_frequency", defaults.stable_habit_min_frequency
        ),
        preference_write_threshold=getattr(
            section, "habit_min_confidence", defaults.preference_write_threshold
        ),
        low_confidence_threshold=getattr(
            section, "low_confidence_threshold", defaults.low_confidence_threshold
        ),
    )


def candidate_policy(config: SatelliteConfig) -> CandidatePolicyConfig:
    return CandidatePolicyConfig(
        min_pattern_frequency=config.candidate.min_frequency,
        min_candidate_frequency=config.candidate.min_frequency,
        explicit_user_request_min_frequency=(
            1 if config.candidate.allow_explicit_single_occurrence else config.candidate.min_frequency
        ),
        max_full_overlap_score=config.candidate.existing_skill_overlap_threshold,
        high_permission_risk=max(0.0, 1.0 - config.candidate.high_risk_permission_penalty),
        min_create_score=config.candidate.min_score,
        min_upgrade_score=config.candidate.min_score,
    )


def candidate_weights(config: SatelliteConfig) -> CandidateScoringWeights:
    defaults = CandidateScoringWeights()
    return CandidateScoringWeights(
        frequency_score=defaults.frequency_score,
        automation_value=defaults.automation_value,
        input_output_stability=defaults.input_output_stability,
        user_benefit=defaults.user_benefit,
        verifiability=defaults.verifiability,
        project_repetition=defaults.project_repetition,
        success_score=defaults.success_score,
        existing_skill_overlap_penalty=defaults.existing_skill_overlap_penalty,
        permission_risk_penalty=config.candidate.high_risk_permission_penalty,
        failure_risk_penalty=defaults.failure_risk_penalty,
    )


def forge_config(
    config: SatelliteConfig,
    workspace_root: Path,
    active_roots: list[Path],
    *,
    allowed_active_skill_names: set[str] | None = None,
    db_path: Path | None = None,
    provider: str | None = None,
    model: str | None = None,
) -> ForgeConfig:
    client = None
    llm_unavailable_reason = ""
    if config.skill_generation.llm_implementation_enabled:
        client = code_generation_client_from_environment(
            provider=provider,
            model=model,
            timeout_seconds=config.skill_generation.llm_timeout_seconds,
        )
        if (
            client is not None
            and getattr(client, "provider", "") != "openclaw"
            and not config.privacy.allow_network_export
        ):
            llm_unavailable_reason = (
                "External LLM generation is blocked by privacy.allow_network_export=false."
            )
            client = None
    historical_context_allowed = bool(
        client is not None
        and (
            config.privacy.allow_network_export
            or getattr(client, "provider", "") == "openclaw"
        )
    )
    return ForgeConfig(
        workspace_root=workspace_root,
        max_repair_attempts=config.create_skill.max_repair_attempts,
        active_skill_roots=active_roots,
        allowed_active_skill_names=set(allowed_active_skill_names or set()),
        create_skill_enabled=config.create_skill.enabled,
        create_skill_path=config.create_skill.path,
        timeout_seconds=config.create_skill.timeout_seconds,
        code_generation_client=client,
        llm_unavailable_reason=llm_unavailable_reason,
        event_store=EventStore(db_path or config.paths.database_path) if client is not None else None,
        require_llm_implementation=(
            config.skill_generation.llm_implementation_enabled
            and config.skill_generation.require_llm_implementation
        ),
        llm_max_attempts=config.skill_generation.llm_max_attempts,
        max_historical_cases=(
            config.skill_generation.max_historical_cases
            if historical_context_allowed
            else 0
        ),
    )


def evaluation_config(
    config: SatelliteConfig,
    report_root: Path,
    *,
    require_history_replay: bool | None = None,
) -> PipelineEvaluationConfig:
    return PipelineEvaluationConfig(
        report_root=report_root,
        unit_test_timeout_seconds=config.evaluation.test_timeout_seconds,
        replay_timeout_seconds=config.evaluation.test_timeout_seconds,
        replay_limit=config.evaluation.max_replay_cases,
        enable_llm_judge=False,
        allow_high_risk_runtime=False,
        shadow_threshold=config.evaluation.minimum_score,
        require_static_check=config.evaluation.require_static_check,
        require_trigger_tests=config.evaluation.require_trigger_tests,
        require_unit_tests=config.evaluation.require_unit_tests,
        require_history_replay=(
            config.evaluation.require_history_replay
            if require_history_replay is None
            else require_history_replay
        ),
    )


def install_policy(config: SatelliteConfig) -> InstallPolicy:
    return InstallPolicy(
        require_shadow_success=not config.evaluation.allow_unverified_install,
        allow_existing_installed_version=config.skill_generation.allow_overwrite,
    )
