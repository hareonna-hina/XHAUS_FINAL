"""Single production orchestrator for the Satellite modular lifecycle."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from candidate import detect_skill_candidates
from cognition import (
    apply_cognition_changes,
    generate_cognition_proposal,
    restore_cognition_application,
)
from config.wiring import (
    candidate_policy,
    candidate_weights,
    context_config,
    evaluation_config,
    forge_config,
    install_policy,
)
from context import build_context_snapshot
from evaluation import aggregate_shadow_results, evaluate_forged_skill, run_offline_shadow
from forge import ForgeFailure, ForgeOrchestrator
from forge.package_validator import validate_package
from gateway_router import CapabilityDecisionType, decide_capability, is_explicit_skill_request
from registry import SkillRegistry, activate_skill, install_skill_package, rollback_skill
from skill_gateway import SkillRoot
from spec import build_spec_from_candidate, build_spec_from_explicit_request, validate_skill_spec
from telemetry import ingest_telemetry

from .result_store import ResultStore, atomic_write_json
from .reporting_stage import generate_lifecycle_report
from .run_models import (
    LifecycleRunRequest,
    LifecycleRunResult,
    LifecycleStage,
    LifecycleTerminalState,
    StageStatus,
    utc_now_iso,
)
from .runtime_publisher import (
    finalize_runtime_publication,
    import_existing_runtime_skills,
    publish_registry_entry,
    restore_runtime_publication,
)

logger = logging.getLogger("satellite.lifecycle")
APPROVAL_PROMPT = "操作指令: [Y]确认激活并发布 | [N]拒绝并保留审计记录: "


class _ActivationTransaction:
    """Compensate activation/publication/cognition on unexpected BaseException exits."""

    def __init__(self, registry: SkillRegistry, skill_name: str, version: str, document_dir: Path) -> None:
        self.registry = registry
        self.skill_name = skill_name
        self.version = version
        self.document_dir = document_dir
        self.publication: Any | None = None
        self.cognition: Any | None = None

    def __enter__(self) -> "_ActivationTransaction":
        return self

    def __exit__(self, exc_type, _exc, _traceback) -> bool:
        if exc_type is None:
            return False
        errors: list[str] = []
        try:
            if self.cognition is not None and self.cognition.success:
                errors.extend(
                    restore_cognition_application(self.cognition, document_dir=self.document_dir)
                )
        except BaseException as rollback_exc:  # noqa: BLE001
            errors.append(f"cognition_rollback:{type(rollback_exc).__name__}: {rollback_exc}")
        try:
            if self.publication is not None and self.publication.success:
                errors.extend(restore_runtime_publication(self.publication))
        except BaseException as rollback_exc:  # noqa: BLE001
            errors.append(f"publication_rollback:{type(rollback_exc).__name__}: {rollback_exc}")
        try:
            active = self.registry.active_entry(self.skill_name)
            if active is not None and active.version == self.version:
                rollback = rollback_skill(
                    self.skill_name,
                    registry=self.registry,
                    reason="lifecycle_transaction_interrupted",
                )
                errors.extend(rollback.errors)
        except BaseException as rollback_exc:  # noqa: BLE001
            errors.append(f"registry_rollback:{type(rollback_exc).__name__}: {rollback_exc}")
        if errors:
            logger.error("Lifecycle compensation errors: %s", "; ".join(errors))
        return False


def run_lifecycle(request: LifecycleRunRequest) -> LifecycleRunResult:
    """Run the production lifecycle and persist a result after every stage."""

    result = LifecycleRunResult.create(request.run_id)
    store = ResultStore(request.result_file)
    registry: SkillRegistry | None = None
    result.execution_options = {
        "provider": request.provider,
        "model": request.model,
        "provider_neutral_stages": ["capability_decision", "cognition_proposal"],
        "model_driven_stages": ["llm_forge"],
    }

    def persist() -> None:
        store.save(result)

    def start(stage: LifecycleStage) -> None:
        result.current_stage = stage.value
        record = result.stages[stage.value]
        record.status = StageStatus.RUNNING
        record.started_at = utc_now_iso()
        persist()

    def finish(stage: LifecycleStage, summary: dict[str, Any] | None = None) -> None:
        record = result.stages[stage.value]
        record.status = StageStatus.SUCCEEDED
        record.completed_at = utc_now_iso()
        record.summary = summary or {}
        persist()

    def skip_remaining(after: LifecycleStage, reason: str) -> None:
        seen = False
        for stage in LifecycleStage:
            if stage == after:
                seen = True
                continue
            if seen and result.stages[stage.value].status == StageStatus.PENDING:
                result.stages[stage.value].status = StageStatus.SKIPPED
                result.stages[stage.value].summary = {"reason": reason}

    def skip_stages(stages: list[LifecycleStage], reason: str) -> None:
        for stage in stages:
            record = result.stages[stage.value]
            if record.status == StageStatus.PENDING:
                record.status = StageStatus.SKIPPED
                record.summary = {"reason": reason}

    def terminate(state: LifecycleTerminalState, after: LifecycleStage, reason: str = "") -> LifecycleRunResult:
        result.terminal_state = state
        result.completed_at = utc_now_iso()
        skip_remaining(after, reason or state.value)
        try:
            persist()
        except Exception as exc:  # noqa: BLE001 - the in-memory result is still the structured boundary.
            message = f"Result persistence failed: {type(exc).__name__}: {exc}"
            if message not in result.errors:
                result.errors.append(message)
            result.terminal_state = LifecycleTerminalState.FAILED
            record = result.stages[after.value]
            if record.status == StageStatus.RUNNING:
                record.status = StageStatus.FAILED
                record.completed_at = utc_now_iso()
            if message not in record.errors:
                record.errors.append(message)
        return result

    def fail(stage: LifecycleStage, exc: Exception | str) -> LifecycleRunResult:
        message = str(exc)
        record = result.stages[stage.value]
        record.status = StageStatus.FAILED
        record.completed_at = utc_now_iso()
        record.errors.append(message)
        result.errors.append(f"{stage.value}: {message}")
        return terminate(LifecycleTerminalState.FAILED, stage, message)

    try:
        request.staging_dir.mkdir(parents=True, exist_ok=True)
        registry = SkillRegistry(request.registry_dir / "registry.json")
        registry.initialize()

        start(LifecycleStage.TELEMETRY)
        ingestion_summary: dict[str, Any] = {"source": request.source, "hours": request.hours}
        ingestor = request.telemetry_ingestor or ingest_telemetry
        ingested = ingestor(
            hours=request.hours,
            source=request.source,
            memory_dir=request.memory_dir,
            db_path=request.db_path,
            table=request.table,
        )
        ingestion_summary["result"] = _as_dict(ingested)
        finish(LifecycleStage.TELEMETRY, ingestion_summary)

        start(LifecycleStage.CONTEXT)
        snapshot = build_context_snapshot(
            db_path=request.db_path,
            current_request=request.current_request or None,
            max_items=request.config.context.max_snapshot_items,
            persist_derived=True,
            config=context_config(request.config),
        )
        snapshot_dict = _as_dict(snapshot)
        finish(LifecycleStage.CONTEXT, {"degraded": bool(snapshot_dict.get("degraded")), "snapshot": snapshot_dict})
        if snapshot_dict.get("degraded"):
            return terminate(LifecycleTerminalState.NO_ACTION, LifecycleStage.CONTEXT, "context_degraded")

        start(LifecycleStage.COGNITION)
        cognition = generate_cognition_proposal(snapshot, config=request.config.cognition)
        result.cognition_proposal = cognition.as_dict()
        cognition_path = request.staging_dir / "cognition_proposal.json"
        atomic_write_json(cognition_path, result.cognition_proposal)
        result.artifacts["cognition_proposal"] = str(cognition_path)
        finish(
            LifecycleStage.COGNITION,
            {"proposal_count": len(cognition.proposals), "skipped_count": len(cognition.skipped)},
        )

        start(LifecycleStage.CANDIDATE)
        roots = [SkillRoot(request.skills_dir, "user")]
        explicit_create_skill = is_explicit_skill_request(request.current_request)
        detected = detect_skill_candidates(
            db_path=request.db_path,
            skill_roots=roots,
            policy=candidate_policy(request.config),
            weights=candidate_weights(request.config),
            explicit_user_request=explicit_create_skill,
            persist=True,
        )
        if detected.degraded:
            return fail(LifecycleStage.CANDIDATE, detected.error or "candidate detection degraded")
        eligible = [
            item for item in detected.candidates
            if item.frequency >= request.config.candidate.min_frequency
            and getattr(item, "confidence", 1.0)
            >= getattr(request.config.candidate, "min_confidence", 0.0)
            and item.score >= request.config.candidate.min_score
        ]
        eligible.sort(key=lambda item: (item.score, item.frequency), reverse=True)
        selected = eligible[: min(request.config.candidate.top_k, request.config.candidate.max_skills_per_run)]
        result.candidates = [_as_dict(item) for item in selected]
        finish(LifecycleStage.CANDIDATE, {"detected": len(detected.candidates), "selected": len(selected)})

        start(LifecycleStage.CAPABILITY)
        decision = decide_capability(
            request.current_request,
            context_snapshot=snapshot,
            candidates=selected,
            workflow_patterns=detected.workflow_patterns,
            skill_roots=roots,
            explicit_create_skill=explicit_create_skill,
            min_existing_skill_score=request.config.candidate.existing_skill_overlap_threshold,
        )
        result.capability_decision = decision.as_dict()
        finish(LifecycleStage.CAPABILITY, result.capability_decision)
        actionable = {
            CapabilityDecisionType.PROPOSE_NEW_SKILL,
            CapabilityDecisionType.UPGRADE_EXISTING_SKILL,
        }
        if decision.decision not in actionable:
            if cognition.proposals:
                skip_stages(
                    [
                        LifecycleStage.SPEC,
                        LifecycleStage.FORGE,
                        LifecycleStage.EVALUATION,
                        LifecycleStage.SHADOW,
                        LifecycleStage.REGISTRY_INSTALL,
                    ],
                    "cognition_only",
                )
                start(LifecycleStage.APPROVAL)
                if request.proposal_only:
                    finish(LifecycleStage.APPROVAL, {"approved": False, "proposal_only": True})
                    skip_stages(
                        [LifecycleStage.ACTIVATION, LifecycleStage.PUBLICATION],
                        "cognition_proposal_only",
                    )
                    start(LifecycleStage.REPORTING)
                    report = generate_lifecycle_report(
                        config=request.config,
                        report_type="cognition_advice",
                        cognition_proposals=cognition.proposals,
                    )
                    result.artifacts.update(report.artifacts)
                    result.warnings.extend(report.warnings)
                    finish(LifecycleStage.REPORTING, report.as_dict())
                    return terminate(
                        LifecycleTerminalState.PROPOSAL_READY,
                        LifecycleStage.REPORTING,
                        "cognition_proposal_only",
                    )
                try:
                    approved = request.input_fn(APPROVAL_PROMPT).strip().upper() == "Y"
                except (EOFError, KeyboardInterrupt):
                    approved = False
                finish(LifecycleStage.APPROVAL, {"approved": approved, "cognition_only": True})
                if not approved:
                    return terminate(
                        LifecycleTerminalState.USER_REJECTED,
                        LifecycleStage.APPROVAL,
                        "user_rejected",
                    )
                skip_stages(
                    [LifecycleStage.ACTIVATION, LifecycleStage.PUBLICATION],
                    "cognition_only",
                )
                start(LifecycleStage.REPORTING)
                cognition_apply = apply_cognition_changes(
                    cognition.proposals,
                    document_dir=request.identity_path.parent,
                    backup_before_apply=request.config.cognition.backup_before_apply,
                )
                result.cognition_proposal["application"] = cognition_apply.as_dict()
                if not cognition_apply.success:
                    return fail(
                        LifecycleStage.REPORTING,
                        "; ".join(cognition_apply.errors) or "Cognition application failed",
                    )
                report = generate_lifecycle_report(
                    config=request.config,
                    report_type="cognition_applied",
                    cognition_proposals=cognition.proposals,
                    cognition_application=cognition_apply,
                )
                result.artifacts.update(report.artifacts)
                result.warnings.extend(report.warnings)
                finish(LifecycleStage.REPORTING, report.as_dict())
                return terminate(LifecycleTerminalState.SUCCEEDED, LifecycleStage.REPORTING)
            return terminate(LifecycleTerminalState.NO_ACTION, LifecycleStage.CAPABILITY, decision.decision.value)
        candidate = next((item for item in detected.candidates if item.candidate_id == decision.candidate_id), None)
        explicit_without_candidate = (
            candidate is None
            and explicit_create_skill
            and decision.decision == CapabilityDecisionType.PROPOSE_NEW_SKILL
        )
        if explicit_without_candidate and request.config.evaluation.require_history_replay:
            result.warnings.append(
                "Historical replay is optional for an explicit first-time Skill request; "
                "all other configured Evaluation gates and Shadow remain required."
            )
        if candidate is None and not explicit_without_candidate:
            return fail(LifecycleStage.CAPABILITY, "Capability decision did not identify a persisted candidate")

        start(LifecycleStage.SPEC)
        if explicit_without_candidate:
            spec = build_spec_from_explicit_request(
                request.current_request,
                gateway_decision=decision,
                context_snapshot=snapshot,
            )
        else:
            spec = build_spec_from_candidate(
                candidate,
                gateway_decision=decision,
                user_request=request.current_request,
                context_snapshot=snapshot,
            )
        spec_validation = validate_skill_spec(spec, skill_roots=roots)
        result.skill_spec = spec.model_dump(mode="json")
        spec_path = request.staging_dir / "skill_spec.json"
        atomic_write_json(spec_path, result.skill_spec)
        result.artifacts["skill_spec"] = str(spec_path)
        result.artifacts["spec_validation"] = str(request.staging_dir / "spec_validation.json")
        atomic_write_json(result.artifacts["spec_validation"], spec_validation.as_dict())
        if not spec_validation.forge_allowed:
            return fail(LifecycleStage.SPEC, "; ".join(issue.message for issue in spec_validation.issues if issue.severity == "error"))
        finish(LifecycleStage.SPEC, spec_validation.as_dict())

        start(LifecycleStage.FORGE)
        forge_workspace = request.staging_dir / "forge"
        relationship = spec.existing_skill_relationship
        allowed_active_names = set(relationship.matched_skills)
        if relationship.base_skill:
            allowed_active_names.add(relationship.base_skill)
        forge_orchestrator = ForgeOrchestrator(config=forge_config(
            request.config,
            forge_workspace,
            [request.skills_dir, request.registry_dir / "packages"],
            allowed_active_skill_names=allowed_active_names,
            db_path=request.db_path,
            provider=request.provider,
            model=request.model,
        ))
        forge = forge_orchestrator.forge(
            spec,
            workspace=forge_workspace,
            adapter_name=request.config.create_skill.execution_mode if request.config.create_skill.execution_mode in {"native", "create-skill"} else None,
        )
        result.forge_summary = forge.as_dict()
        result.repair_rounds = forge.repair_count
        if not forge.success:
            return fail(LifecycleStage.FORGE, "; ".join(forge.errors) or "Forge failed")
        finish(LifecycleStage.FORGE, result.forge_summary)

        skill_dir = Path(forge.workspace) / spec.name
        evaluation = None
        shadow_aggregate = None
        lifecycle_repairs = 0
        while True:
            attempt = lifecycle_repairs + 1
            start(LifecycleStage.EVALUATION)
            package_validation = validate_package(spec, skill_dir)
            evaluation = evaluate_forged_skill(
                spec,
                forge,
                skill_dir=skill_dir,
                db_path=request.db_path,
                config=evaluation_config(
                    request.config,
                    request.staging_dir / "evaluation" / f"attempt-{attempt}",
                    require_history_replay=(
                        request.config.evaluation.require_history_replay
                        and not explicit_without_candidate
                    ),
                ),
            )
            evaluation_data = evaluation.as_dict()
            result.evaluation_summary = evaluation_data
            result.evaluation_attempts.append(
                {
                    "attempt": attempt,
                    "package_validation": package_validation.as_dict(),
                    "evaluation": evaluation_data,
                }
            )
            evaluation_passed = (
                package_validation.valid
                and evaluation.allowed_for_shadow
                and evaluation.score.final_score >= request.config.evaluation.minimum_score
            )
            if not evaluation_passed:
                failures = [
                    failure
                    for failure in package_validation.failures
                    if failure.severity == "error"
                ]
                failures.extend(_repairable_evaluation_failures(evaluation))
                if (
                    lifecycle_repairs >= request.config.evaluation.max_repair_attempts
                    or not failures
                ):
                    reasons = [failure.message for failure in failures]
                    reasons.extend(evaluation.score.failure_reasons)
                    return fail(
                        LifecycleStage.EVALUATION,
                        "; ".join(dict.fromkeys(reasons)) or "Evaluation threshold not met",
                    )
                forge = forge_orchestrator.repair(spec, forge, failures)
                lifecycle_repairs += 1
                result.repair_rounds += 1
                result.forge_summary = forge.as_dict()
                continue

            finish(
                LifecycleStage.EVALUATION,
                {
                    "final_score": evaluation.score.final_score,
                    "repairs": result.repair_rounds,
                    "attempt": attempt,
                },
            )
            start(LifecycleStage.SHADOW)
            shadows = [
                run_offline_shadow(
                    spec,
                    skill_dir,
                    task_id=f"{request.run_id}-shadow-{attempt}-{index}",
                    task_input=dict(case.input),
                    baseline_result=dict(case.expected_output),
                    timeout_seconds=request.config.shadow.timeout_seconds,
                )
                for index, case in enumerate(spec.eval_cases)
            ]
            shadow_aggregate = aggregate_shadow_results(
                shadows,
                minimum_success_rate=request.config.shadow.minimum_success_rate,
            )
            result.shadow_summary = shadow_aggregate.as_dict()
            result.shadow_attempts.append(
                {"attempt": attempt, "shadow": result.shadow_summary}
            )
            if shadow_aggregate.success:
                finish(LifecycleStage.SHADOW, result.shadow_summary)
                break

            failures = _repairable_shadow_failures(shadow_aggregate)
            if (
                lifecycle_repairs >= request.config.evaluation.max_repair_attempts
                or not failures
            ):
                return fail(
                    LifecycleStage.SHADOW,
                    f"Shadow success rate {shadow_aggregate.success_rate:.2f} is below threshold",
                )
            forge = forge_orchestrator.repair(spec, forge, failures)
            lifecycle_repairs += 1
            result.repair_rounds += 1
            result.forge_summary = forge.as_dict()
            shadow_record = result.stages[LifecycleStage.SHADOW.value]
            shadow_record.status = StageStatus.PENDING
            shadow_record.summary = {"retrying_after_attempt": attempt}
            shadow_record.completed_at = ""

        assert evaluation is not None and shadow_aggregate is not None

        start(LifecycleStage.REGISTRY_INSTALL)
        assert registry is not None
        imported = import_existing_runtime_skills(request.skills_dir, registry=registry)
        install = install_skill_package(
            spec,
            forge,
            evaluation,
            shadow_aggregate,
            registry=registry,
            registry_root=request.registry_dir,
            policy=install_policy(request.config),
        )
        if not install.success or install.entry is None:
            return fail(LifecycleStage.REGISTRY_INSTALL, "; ".join(install.errors) or "Registry install failed")
        result.registry_version = install.entry.version
        finish(LifecycleStage.REGISTRY_INSTALL, {**install.as_dict(), "imported_baselines": len(imported)})

        start(LifecycleStage.APPROVAL)
        if request.proposal_only:
            finish(LifecycleStage.APPROVAL, {"approved": False, "proposal_only": True})
            skip_stages(
                [LifecycleStage.ACTIVATION, LifecycleStage.PUBLICATION],
                "proposal_only",
            )
            start(LifecycleStage.REPORTING)
            report = generate_lifecycle_report(
                config=request.config,
                report_type=(
                    "upgraded"
                    if decision.decision == CapabilityDecisionType.UPGRADE_EXISTING_SKILL
                    else "created"
                ),
                candidate=candidate,
                gateway_decision=decision,
                spec=spec,
                forge_result=forge,
                evaluation_report=evaluation,
                registry_entry=install.entry,
                shadow_result=shadow_aggregate,
            )
            result.artifacts.update(report.artifacts)
            result.warnings.extend(report.warnings)
            finish(LifecycleStage.REPORTING, report.as_dict())
            return terminate(LifecycleTerminalState.PROPOSAL_READY, LifecycleStage.REPORTING, "proposal_only")
        try:
            approved = request.input_fn(APPROVAL_PROMPT).strip().upper() == "Y"
        except (EOFError, KeyboardInterrupt):
            approved = False
        finish(LifecycleStage.APPROVAL, {"approved": approved})
        if not approved:
            return terminate(LifecycleTerminalState.USER_REJECTED, LifecycleStage.APPROVAL, "user_rejected")

        start(LifecycleStage.ACTIVATION)
        with _ActivationTransaction(
            registry,
            spec.name,
            spec.version,
            request.identity_path.parent,
        ) as transaction, registry.locked():
            activation = activate_skill(
                spec.name,
                spec.version,
                registry=registry,
                reason=f"lifecycle:{request.run_id}",
            )
            if not activation.success or activation.active_entry is None:
                return fail(
                    LifecycleStage.ACTIVATION,
                    "; ".join(activation.errors) or "Activation failed",
                )
            activation_record = result.stages[LifecycleStage.ACTIVATION.value]
            activation_record.status = StageStatus.SUCCEEDED
            activation_record.completed_at = utc_now_iso()
            activation_record.summary = activation.as_dict()

            result.current_stage = LifecycleStage.PUBLICATION.value
            publication_record = result.stages[LifecycleStage.PUBLICATION.value]
            publication_record.status = StageStatus.RUNNING
            publication_record.started_at = utc_now_iso()
            publication = publish_registry_entry(
                activation.active_entry,
                spec=spec,
                skills_dir=request.skills_dir,
                backup_root=request.registry_dir / "publication_backups",
            )
            transaction.publication = publication
            result.publication = publication.as_dict()
            if not publication.success:
                rollback = rollback_skill(
                    spec.name,
                    registry=registry,
                    reason="runtime_publication_failed",
                )
                result.publication["registry_rollback"] = rollback.as_dict()
                return fail(LifecycleStage.PUBLICATION, "; ".join(publication.errors))
            try:
                registry.append_event(
                    "runtime_publish",
                    run_id=request.run_id,
                    **result.publication,
                )
            except BaseException as exc:  # noqa: BLE001 - interrupts share the transaction boundary.
                restore_errors = restore_runtime_publication(publication)
                rollback = rollback_skill(
                    spec.name,
                    registry=registry,
                    reason="runtime_publish_record_failed",
                )
                result.publication = publication.as_dict()
                result.publication["registry_rollback"] = rollback.as_dict()
                result.publication["restore_errors"] = restore_errors
                return fail(
                    LifecycleStage.PUBLICATION,
                    f"Registry publication record failed: {exc}",
                )

            if cognition.proposals:
                cognition_apply = apply_cognition_changes(
                    cognition.proposals,
                    document_dir=request.identity_path.parent,
                    backup_before_apply=request.config.cognition.backup_before_apply,
                )
                transaction.cognition = cognition_apply
                result.cognition_proposal["application"] = cognition_apply.as_dict()
                if not cognition_apply.success:
                    restore_errors = restore_runtime_publication(publication)
                    rollback = rollback_skill(
                        spec.name,
                        registry=registry,
                        reason="cognition_application_failed",
                    )
                    result.publication = publication.as_dict()
                    result.publication["registry_rollback"] = rollback.as_dict()
                    result.publication["restore_errors"] = restore_errors
                    return fail(
                        LifecycleStage.PUBLICATION,
                        "; ".join(cognition_apply.errors) or "Cognition application failed",
                    )
            result.publication = publication.as_dict()
            # Persist the committed publication snapshot before leaving the
            # activation transaction. A result-store failure must therefore
            # trigger the same runtime/Registry/Cognition compensation path.
            finish(LifecycleStage.PUBLICATION, result.publication)
        backup_cleanup_errors = finalize_runtime_publication(
            publication,
            retain_backup=request.config.publication.retain_backup,
        )
        result.warnings.extend(backup_cleanup_errors)

        start(LifecycleStage.REPORTING)
        report = generate_lifecycle_report(
            config=request.config,
            report_type=(
                "upgraded"
                if decision.decision == CapabilityDecisionType.UPGRADE_EXISTING_SKILL
                else "created"
            ),
            candidate=candidate,
            gateway_decision=decision,
            spec=spec,
            forge_result=forge,
            evaluation_report=evaluation,
            registry_entry=registry.active_entry(spec.name),
            shadow_result=shadow_aggregate,
            cognition_proposals=cognition.proposals,
        )
        result.artifacts.update(report.artifacts)
        result.warnings.extend(report.warnings)
        finish(LifecycleStage.REPORTING, report.as_dict())
        return terminate(LifecycleTerminalState.SUCCEEDED, LifecycleStage.REPORTING)
    except Exception as exc:  # noqa: BLE001 - always leave a structured terminal result.
        stage = LifecycleStage(result.current_stage) if result.current_stage else LifecycleStage.TELEMETRY
        logger.exception("Lifecycle failed at %s", stage.value)
        return fail(stage, f"{type(exc).__name__}: {exc}")
    except (KeyboardInterrupt, SystemExit) as exc:
        stage = LifecycleStage(result.current_stage) if result.current_stage else LifecycleStage.TELEMETRY
        logger.warning("Lifecycle interrupted at %s", stage.value)
        return fail(stage, f"{type(exc).__name__}: lifecycle interrupted")


def _repairable_evaluation_failures(report: Any) -> list[ForgeFailure]:
    hard = set(report.score.hard_gates)
    if hard & {"permission_violation", "trigger_conflict", "shadow_unsafe_permissions"}:
        return []
    repairable_codes = {
        "python_syntax_error", "python_compile_error", "missing_file", "invalid_json",
        "replay_case_failed", "missing_required_output", "unit_test_failed",
    }
    failures: list[ForgeFailure] = []
    for check in report.checks.values():
        for finding in check.findings:
            if finding.code in repairable_codes or finding.file in {"executor.py", "tests/test_executor.py", "tests/eval_cases.json"}:
                failures.append(ForgeFailure(finding.code, finding.message, finding.file or "executor.py"))
    return failures


def _repairable_shadow_failures(aggregate: Any) -> list[ForgeFailure]:
    failures: list[ForgeFailure] = []
    for case in aggregate.cases:
        eligibility = case.metadata.get("eligibility", {})
        if eligibility.get("blocked_permissions"):
            return []
        missing = case.comparison.get("missing_required_outputs", [])
        if missing:
            failures.append(
                ForgeFailure(
                    "missing_required_output",
                    f"Shadow case {case.task_id} missed outputs: {', '.join(missing)}",
                    "executor.py",
                )
            )
        elif not case.success and case.errors:
            failures.append(
                ForgeFailure(
                    "shadow_execution_failed",
                    f"Shadow case {case.task_id} failed: {'; '.join(case.errors)}",
                    "executor.py",
                )
            )
    return failures


def _as_dict(value: Any) -> dict[str, Any]:
    if value is None:
        return {}
    if hasattr(value, "as_dict"):
        return dict(value.as_dict())
    if hasattr(value, "model_dump"):
        return dict(value.model_dump(mode="json"))
    if hasattr(value, "__dataclass_fields__"):
        from dataclasses import asdict

        return asdict(value)
    if isinstance(value, dict):
        return dict(value)
    return {"value": str(value)}
