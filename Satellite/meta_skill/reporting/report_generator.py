"""Generate structured explanation reports from Satellite artifacts."""

from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any, Iterable

from .evidence_summarizer import redact_text, summarize_evidence
from .report_context import SkillReportContext, _dict
from .report_models import (
    CognitionApplyResult,
    CognitionChangeProposal,
    DocumentTarget,
    ExplanationReport,
    LifecycleStatus,
    ProposalStatus,
    ReportSection,
    ReportType,
    utc_now_iso,
)
from .report_store import ReportStore, ReportStoreResult


DOC_FILENAMES = {
    DocumentTarget.IDENTITY: "IDENTITY.md",
    DocumentTarget.SOUL: "SOUL.md",
    DocumentTarget.AGENTS: "AGENTS.md",
    DocumentTarget.USER: "USER.md",
}


def generate_skill_report(
    report_type: ReportType,
    context: SkillReportContext,
    *,
    store: ReportStore | None = None,
    save: bool = True,
) -> tuple[ExplanationReport, ReportStoreResult | None]:
    if report_type not in {ReportType.SKILL_CREATED, ReportType.SKILL_UPGRADED}:
        raise ValueError("generate_skill_report only supports Skill report types")
    spec = context.skill_spec
    spec_data = _model_dict(spec)
    forge = _dict(context.forge_result)
    evaluation = _dict(context.evaluation_report)
    registry = _model_dict(context.registry_entry)
    candidate = _model_dict(context.candidate)
    gateway = _model_dict(context.gateway_decision)
    status = context.lifecycle_status()
    evidence_ids = _evidence_ids(spec_data, candidate, gateway)
    evidence = summarize_evidence(
        evidence_ids,
        event_store=context.event_store,
        fallback_summaries=[candidate.get("problem", ""), gateway.get("reason", "")],
        confidence=_confidence(spec_data, candidate, gateway, evaluation),
    )
    title = (
        f"Skill 创建报告: {context.subject_name}"
        if report_type == ReportType.SKILL_CREATED
        else f"Skill 升级报告: {context.subject_name}"
    )
    report = ExplanationReport(
        report_type=report_type,
        title=title,
        subject_name=context.subject_name,
        subject_version=context.subject_version,
        lifecycle_status=status,
        origin=_skill_origin(spec_data, candidate, gateway, evidence),
        purpose=_skill_purpose(spec_data),
        usage=_skill_usage(spec_data),
        changes=_skill_changes(spec_data, forge, registry),
        validation=_skill_validation(evaluation, forge, context.shadow_result),
        limitations=_skill_limitations(spec_data, evaluation, status),
        feedback=_skill_feedback(status),
        evidence_ids=evidence_ids,
        confidence=_confidence(spec_data, candidate, gateway, evaluation),
        related_files=_related_files(context, forge, registry),
        metadata={
            "evidence_summary": evidence.as_dict(),
            "candidate": _compact(candidate),
            "gateway_decision": _compact(gateway),
            "lifecycle_truth_source": "registry/evaluation/forge",
        },
    )
    result = None
    if save:
        store = store or ReportStore()
        result = store.save(report)
        copy_result = store.save_skill_report_copy(report, context.skill_dir())
        if copy_result.warnings:
            report.metadata.setdefault("warnings", []).extend(copy_result.warnings)
    return report, result


def generate_cognition_advice_report(
    proposals: Iterable[CognitionChangeProposal],
    *,
    documents_without_advice: Iterable[DocumentTarget] | None = None,
    store: ReportStore | None = None,
    save: bool = True,
    confidence: float | None = None,
) -> tuple[ExplanationReport, ReportStoreResult | None]:
    items = list(proposals)
    no_advice = [doc.value for doc in documents_without_advice or []]
    evidence_ids = list(dict.fromkeys(eid for item in items for eid in item.evidence_ids))
    avg_conf = confidence if confidence is not None else (
        sum(item.confidence for item in items) / len(items) if items else 0.0
    )
    report = ExplanationReport(
        report_type=ReportType.COGNITION_ADVICE,
        title="四文档修改建议报告",
        subject_name="self-cognition-documents",
        lifecycle_status=LifecycleStatus.WAITING_USER_CONFIRMATION,
        origin=ReportSection(
            summary="基于结构化行为证据提出建议；尚未写入 Markdown。",
            details=[_proposal_line(item) for item in items] or ["没有建议。"],
            metadata={"documents_without_advice": no_advice},
        ),
        purpose=ReportSection(
            summary="帮助用户确认哪些长期稳定信息适合写入四个自我认知文档。",
            details=[
                "提出建议不等于已经写入文件。",
                "低置信度建议应继续观察或等待用户确认。",
            ],
        ),
        usage=ReportSection(
            summary="用户可以说：接受 USER-20260701-001、拒绝 SOUL-20260701-002、或修改建议内容。",
            details=["支持接受、拒绝、修改、继续观察。"],
        ),
        changes=ReportSection(
            summary="当前没有实际文件修改。",
            details=[f"{item.proposal_id}: {item.change_type.value} -> {item.target_document.value}" for item in items],
        ),
        validation=ReportSection(
            summary="当前只是建议，尚未应用；需要用户确认。",
            details=["未运行文件写入。", "未更新 Markdown Memory。"],
        ),
        limitations=ReportSection(
            summary="建议可能误判，特别是证据少或置信度低时。",
            details=[f"{item.proposal_id}: risk={item.risk or '未声明'}" for item in items],
        ),
        feedback=ReportSection(
            summary="请明确接受、拒绝、修改或继续观察。",
            details=["模糊反馈会被标记为 needs_review。"],
        ),
        evidence_ids=evidence_ids,
        confidence=avg_conf,
        related_files=[DOC_FILENAMES[item.target_document] for item in items],
        metadata={
            "proposals": [item.as_dict() for item in items],
            "documents_without_advice": no_advice,
            "applied": False,
        },
    )
    result = None
    if save:
        result = (store or ReportStore()).save(report)
    return report, result


def apply_cognition_proposals(
    proposals: Iterable[CognitionChangeProposal],
    *,
    document_dir: Path,
    accepted_ids: Iterable[str],
    rejected_ids: Iterable[str] = (),
    modified_text: dict[str, str] | None = None,
) -> CognitionApplyResult:
    accepted = set(accepted_ids)
    rejected = set(rejected_ids)
    modified_text = dict(modified_text or {})
    accepted_items: list[CognitionChangeProposal] = []
    rejected_items: list[CognitionChangeProposal] = []
    modified_items: list[CognitionChangeProposal] = []
    applied_files: list[str] = []
    backups: dict[str, str] = {}
    before: dict[str, str] = {}
    after: dict[str, str] = {}
    errors: list[str] = []
    for proposal in proposals:
        if proposal.proposal_id in rejected:
            rejected_items.append(proposal.model_copy(update={"status": ProposalStatus.REJECTED}))
            continue
        if proposal.proposal_id not in accepted and proposal.proposal_id not in modified_text:
            continue
        text = modified_text.get(proposal.proposal_id, proposal.proposed_text)
        status = ProposalStatus.MODIFIED if proposal.proposal_id in modified_text else ProposalStatus.ACCEPTED
        item = proposal.model_copy(update={"proposed_text": text, "status": status})
        filename = DOC_FILENAMES[item.target_document]
        path = document_dir / filename
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            original = path.read_text(encoding="utf-8") if path.exists() else ""
            before[filename] = _summarize_doc(original)
            backup = path.with_suffix(path.suffix + f".bak-{utc_now_iso().replace(':', '').replace('+', 'Z')}")
            if path.exists():
                shutil.copy2(path, backup)
                backups[filename] = str(backup)
            new_text = _apply_text(original, text, item.change_type.value)
            path.write_text(new_text, encoding="utf-8")
            after[filename] = _summarize_doc(new_text)
            applied_files.append(filename)
            applied = item.model_copy(update={"status": ProposalStatus.APPLIED})
            if status == ProposalStatus.MODIFIED:
                modified_items.append(applied)
            else:
                accepted_items.append(applied)
        except OSError as exc:
            errors.append(f"{filename}: {exc}")
    return CognitionApplyResult(
        accepted_proposals=accepted_items,
        rejected_proposals=rejected_items,
        modified_proposals=modified_items,
        applied_files=sorted(set(applied_files)),
        backups=backups,
        before_summaries=before,
        after_summaries=after,
        errors=errors,
        metadata={"document_dir": str(document_dir)},
    )


def generate_cognition_applied_report(
    apply_result: CognitionApplyResult,
    *,
    store: ReportStore | None = None,
    save: bool = True,
) -> tuple[ExplanationReport, ReportStoreResult | None]:
    proposals = [
        *apply_result.accepted_proposals,
        *apply_result.modified_proposals,
        *apply_result.rejected_proposals,
    ]
    evidence_ids = list(dict.fromkeys(eid for item in proposals for eid in item.evidence_ids))
    report = ExplanationReport(
        report_type=ReportType.COGNITION_APPLIED,
        title="四文档修改应用报告",
        subject_name="self-cognition-documents",
        lifecycle_status=LifecycleStatus.APPLIED if apply_result.success else LifecycleStatus.TEST_FAILED,
        origin=ReportSection(
            summary="根据用户确认应用四文档建议。",
            details=[_proposal_line(item) for item in proposals] or ["没有 proposal 被处理。"],
        ),
        purpose=ReportSection(summary="让用户知道哪些建议真正写入，以及如何撤销。"),
        usage=ReportSection(summary="如需撤销，可使用报告中的备份路径恢复。"),
        changes=ReportSection(
            summary="实际修改文件: " + (", ".join(apply_result.applied_files) or "无"),
            details=[
                f"{name}: {apply_result.before_summaries.get(name, '')} -> {apply_result.after_summaries.get(name, '')}"
                for name in apply_result.applied_files
            ],
            metadata={"backups": dict(apply_result.backups)},
        ),
        validation=ReportSection(
            summary="已生成备份；文件写入错误会列入报告。",
            details=apply_result.errors or ["写入完成。"],
        ),
        limitations=ReportSection(
            summary="应用报告只说明实际写入，不代表建议一定长期正确。",
            details=["后续可以通过备份回滚或提交新的修改建议。"],
        ),
        feedback=ReportSection(summary="用户可以要求撤销、继续修改或限制该建议的适用范围。"),
        evidence_ids=evidence_ids,
        confidence=_avg_confidence(proposals),
        related_files=list(apply_result.applied_files),
        metadata=apply_result.as_dict(),
    )
    result = None
    if save:
        result = (store or ReportStore()).save(report)
    return report, result


def _skill_origin(spec: dict[str, Any], candidate: dict[str, Any], gateway: dict[str, Any], evidence) -> ReportSection:
    reason = gateway.get("reason") or candidate.get("problem") or spec.get("rationale") or "证据不足"
    details = [
        f"证据数量: {evidence.count}",
        f"证据时间范围: {evidence.time_range}",
        f"置信度说明: {evidence.confidence_note}",
    ]
    details.extend(f"证据摘要: {item}" for item in evidence.summaries)
    return ReportSection(summary=redact_text(reason), details=details, metadata=evidence.as_dict())


def _skill_purpose(spec: dict[str, Any]) -> ReportSection:
    return ReportSection(
        summary=redact_text(spec.get("problem") or "当前未验证"),
        details=[redact_text(spec.get("rationale") or "证据不足")],
    )


def _skill_usage(spec: dict[str, Any]) -> ReportSection:
    triggers = [item.get("phrase", "") for item in spec.get("triggers", []) if isinstance(item, dict)]
    anti = [item.get("phrase", "") for item in spec.get("anti_triggers", []) if isinstance(item, dict)]
    examples = spec.get("inputs", {}).get("examples", [])
    return ReportSection(
        summary=f"Trigger: {triggers[0] if triggers else '当前未验证'}",
        details=[
            "Anti-trigger: " + (", ".join(anti) if anti else "未声明"),
            "最简单示例: " + redact_text(examples[0] if examples else "当前未验证"),
            "完整示例: " + redact_text(examples[-1] if examples else "当前未验证"),
        ],
        metadata={
            "triggers": triggers,
            "anti_triggers": anti,
            "inputs": spec.get("inputs", {}),
            "outputs": spec.get("outputs", {}),
        },
    )


def _skill_changes(spec: dict[str, Any], forge: dict[str, Any], registry: dict[str, Any]) -> ReportSection:
    files = forge.get("generated_files", []) or []
    return ReportSection(
        summary=f"生成文件 {len(files)} 个；Registry 状态: {registry.get('status', '尚未安装')}",
        details=[f"{item}: 由 Forge 生成或验证" for item in files],
        metadata={
            "generated_files": files,
            "forge_adapter": forge.get("adapter", ""),
            "registry": registry,
        },
    )


def _skill_validation(evaluation: dict[str, Any], forge: dict[str, Any], shadow: Any) -> ReportSection:
    score = evaluation.get("score", {})
    checks = evaluation.get("checks", {})
    details = [
        f"Forge success: {forge.get('success', '当前未验证')}",
        f"Final score: {score.get('final_score', '当前未验证')}",
        f"Hard gates: {score.get('hard_gates', []) or 'none'}",
    ]
    for key in ("static_check", "trigger_evaluation", "unit_tests", "historical_replay"):
        check = checks.get(key, {})
        details.append(f"{key}: passed={check.get('passed', '当前未验证')} score={check.get('score', 'n/a')}")
    shadow_data = _model_dict(shadow)
    details.append(f"Shadow: success={shadow_data.get('success', '当前未验证')}")
    return ReportSection(
        summary="可进入 Shadow" if score.get("allowed_for_shadow") else "当前未验证或测试失败",
        details=details,
        metadata={"evaluation": evaluation, "shadow": shadow_data},
    )


def _skill_limitations(spec: dict[str, Any], evaluation: dict[str, Any], status: LifecycleStatus) -> ReportSection:
    permissions = [
        f"{item.get('name')}: {item.get('reason', '')}"
        for item in spec.get("permissions", [])
        if isinstance(item, dict)
    ]
    failures = evaluation.get("score", {}).get("failure_reasons", [])
    return ReportSection(
        summary="尚未启用" if status not in {LifecycleStatus.ACTIVE} else "已启用，但仍受权限和触发边界限制。",
        details=[
            "权限: " + (", ".join(permissions) if permissions else "无声明权限"),
            "失败/限制: " + (", ".join(failures) if failures else "无明确失败原因"),
            "不适用场景见 Anti-trigger。",
        ],
    )


def _skill_feedback(status: LifecycleStatus) -> ReportSection:
    return ReportSection(
        summary="你可以要求修改、拒绝、禁用或回滚；当前状态为 " + status.value,
        details=[
            "修改 Trigger: 说明哪些请求该触发或不该触发。",
            "修改输出: 指出缺失字段或格式偏好。",
            "禁用: 说“禁用这个 Skill”。",
            "回滚: 说“回滚到上一个版本”。",
        ],
    )


def _related_files(context: SkillReportContext, forge: dict[str, Any], registry: dict[str, Any]) -> list[str]:
    files = []
    skill_dir = context.skill_dir()
    for item in forge.get("generated_files", []) or []:
        files.append(str(skill_dir / item) if skill_dir else str(item))
    for key in ("package_path", "spec_path", "evaluation_report_path"):
        if registry.get(key):
            files.append(str(registry[key]))
    return files


def _evidence_ids(*sources: dict[str, Any]) -> list[str]:
    ids: list[str] = []
    for source in sources:
        for key in ("evidence_ids",):
            value = source.get(key, [])
            if isinstance(value, list):
                ids.extend(str(item) for item in value)
        if source.get("candidate_id"):
            ids.append(str(source["candidate_id"]))
    return list(dict.fromkeys(item for item in ids if item))


def _confidence(*sources: dict[str, Any]) -> float:
    values: list[float] = []
    for source in sources:
        for key in ("confidence", "score"):
            try:
                values.append(float(source.get(key)))
            except (TypeError, ValueError):
                pass
        score = source.get("score")
        if isinstance(score, dict):
            try:
                values.append(float(score.get("final_score")))
            except (TypeError, ValueError):
                pass
    return max(0.0, min(1.0, sum(values) / len(values))) if values else 0.0


def _compact(data: dict[str, Any]) -> dict[str, Any]:
    return {key: data[key] for key in sorted(data) if key in {"candidate_id", "name", "decision", "reason", "score", "status"}}


def _model_dict(obj: Any) -> dict[str, Any]:
    if obj is None:
        return {}
    if isinstance(obj, dict):
        return dict(obj)
    if hasattr(obj, "model_dump"):
        return dict(obj.model_dump(mode="json"))
    if hasattr(obj, "as_dict"):
        return dict(obj.as_dict())
    return {
        key: getattr(obj, key)
        for key in dir(obj)
        if not key.startswith("_") and isinstance(getattr(obj, key), (str, int, float, bool, list, dict, type(None)))
    }


def _proposal_line(item: CognitionChangeProposal) -> str:
    return (
        f"{item.proposal_id}: {item.target_document.value} {item.change_type.value}; "
        f"reason={redact_text(item.reason)}; status={item.status.value}; confidence={item.confidence:.2f}"
    )


def _summarize_doc(text: str) -> str:
    return redact_text(text, limit=160) if text else "空文件或新建文件"


def _apply_text(original: str, proposed: str, change_type: str) -> str:
    if change_type == "delete":
        return original.replace(proposed, "").rstrip() + "\n"
    if change_type == "modify":
        return (original.rstrip() + "\n\n" + proposed.strip() + "\n").lstrip()
    return (original.rstrip() + "\n\n" + proposed.strip() + "\n").lstrip()


def _avg_confidence(proposals: list[CognitionChangeProposal]) -> float:
    return sum(item.confidence for item in proposals) / len(proposals) if proposals else 0.0
