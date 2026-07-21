"""Create and transactionally apply evidence-backed cognition proposals."""

from __future__ import annotations

import hashlib
import os
import shutil
import tempfile
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Iterable

from reporting import CognitionChangeProposal, CognitionChangeType, DocumentTarget


DOCUMENT_NAMES = {
    DocumentTarget.IDENTITY: "IDENTITY.md",
    DocumentTarget.SOUL: "SOUL.md",
    DocumentTarget.AGENTS: "AGENTS.md",
    DocumentTarget.USER: "USER.md",
}


@dataclass(slots=True)
class CognitionProposalResult:
    proposals: list[CognitionChangeProposal] = field(default_factory=list)
    skipped: list[dict[str, Any]] = field(default_factory=list)
    generated_at: str = ""

    def as_dict(self) -> dict[str, Any]:
        return {
            "proposals": [proposal.as_dict() for proposal in self.proposals],
            "skipped": list(self.skipped),
            "generated_at": self.generated_at,
        }


@dataclass(slots=True)
class CognitionApplicationResult:
    success: bool
    applied_files: list[str] = field(default_factory=list)
    backups: dict[str, str] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)
    restored_files: list[str] = field(default_factory=list)
    originals: dict[str, str | None] = field(default_factory=dict, repr=False)

    def as_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data.pop("originals", None)
        return data


def generate_cognition_proposal(snapshot: Any, *, config: Any) -> CognitionProposalResult:
    """Turn stable Context signals into bounded, deterministic document proposals."""

    generated_at = str(getattr(snapshot, "generated_at", ""))
    result = CognitionProposalResult(generated_at=generated_at)
    if not bool(getattr(config, "enabled", True)) or bool(getattr(snapshot, "degraded", False)):
        result.skipped.append({"reason": "cognition_disabled_or_context_degraded"})
        return result

    signals: list[tuple[DocumentTarget, str, str, float, int, list[str], str]] = []
    for habit in list(getattr(snapshot, "usage_habits", []) or []):
        category = str(getattr(habit, "category", "")).strip()
        is_explicit_preference = category.lower() == "explicit_preference"
        if str(getattr(habit, "status", "active")).lower() in {"rejected", "superseded"}:
            result.skipped.append({
                "kind": "habit",
                "text": str(getattr(habit, "habit", "")).strip(),
                "reason": f"habit_status_{getattr(habit, 'status', '')}",
            })
            continue
        target = _habit_target(category)
        habit_text = str(getattr(habit, "habit", "")).strip()
        signals.append(
            (
                target,
                habit_text,
                "Explicit user-stated preference" if is_explicit_preference else f"Stable {category or 'usage'} habit",
                float(getattr(habit, "confidence", 0.0)),
                int(getattr(habit, "frequency", 0)),
                list(getattr(habit, "evidence_ids", []) or []),
                "explicit_preference" if is_explicit_preference else "habit",
            )
        )
    for interest in list(getattr(snapshot, "stable_interests", []) or []):
        signals.append(
            (
                DocumentTarget.USER,
                f"Stable interest: {getattr(interest, 'name', '')}",
                "Repeated stable interest",
                float(getattr(interest, "confidence", 0.0)),
                int(getattr(interest, "frequency", 0)),
                list(getattr(interest, "evidence_ids", []) or []),
                "interest",
            )
        )
    for project in list(getattr(snapshot, "active_projects", []) or []):
        description = str(getattr(project, "description", "")).strip()
        text = f"Active project: {getattr(project, 'project_name', '')}"
        if description:
            text += f" — {description}"
        evidence = list(getattr(project, "evidence_ids", []) or [])
        signals.append(
            (
                DocumentTarget.USER,
                text,
                "Repeated active project context",
                float(getattr(project, "confidence", 0.0)),
                len(evidence),
                evidence,
                "project",
            )
        )

    seen: set[tuple[str, str]] = set()
    for target, text, reason, confidence, frequency, evidence_ids, kind in signals:
        evidence_ids = list(dict.fromkeys(str(item) for item in evidence_ids if item))
        skip_reason = _proposal_skip_reason(
            target,
            text=text,
            confidence=confidence,
            frequency=frequency,
            evidence_count=len(evidence_ids),
            config=config,
            explicit_preference=kind == "explicit_preference",
        )
        if skip_reason:
            result.skipped.append({"kind": kind, "text": text, "reason": skip_reason})
            continue
        key = (target.value, " ".join(text.lower().split()))
        if key in seen:
            continue
        seen.add(key)
        proposal_id = _proposal_id(target, text, evidence_ids)
        result.proposals.append(
            CognitionChangeProposal(
                proposal_id=proposal_id,
                target_document=target,
                change_type=CognitionChangeType.ADD,
                proposed_text=f"- {text}",
                reason=reason,
                expected_effect="Keep future assistance aligned with repeated, evidence-backed context.",
                risk="The signal may become stale; the user can reject or remove it.",
                confidence=confidence,
                evidence_ids=evidence_ids,
                created_at=generated_at,
                metadata={"signal_kind": kind, "frequency": frequency},
            )
        )
    result.proposals.sort(key=lambda item: (item.target_document.value, item.proposal_id))
    return result


def apply_cognition_changes(
    proposals: Iterable[CognitionChangeProposal],
    *,
    document_dir: str | Path,
    backup_before_apply: bool = True,
) -> CognitionApplicationResult:
    """Atomically append fresh proposal text, restoring every document on failure."""

    root = Path(document_dir)
    root.mkdir(parents=True, exist_ok=True)
    grouped: dict[str, list[str]] = {}
    for proposal in proposals:
        filename = DOCUMENT_NAMES[proposal.target_document]
        grouped.setdefault(filename, []).append(proposal.proposed_text.strip())

    originals: dict[str, str | None] = {}
    replacements: dict[str, str] = {}
    for filename, additions in grouped.items():
        path = root / filename
        original = path.read_text(encoding="utf-8") if path.exists() else None
        originals[filename] = original
        current = original or f"# {filename.removesuffix('.md')}\n"
        fresh = [text for text in dict.fromkeys(additions) if text and text not in current]
        if not fresh:
            continue
        if current and not current.endswith("\n"):
            current += "\n"
        replacements[filename] = current.rstrip() + "\n\n" + "\n".join(fresh) + "\n"

    if not replacements:
        return CognitionApplicationResult(success=True)

    backups: dict[str, str] = {}
    applied: list[str] = []
    try:
        if backup_before_apply:
            backup_root = root / ".satellite-cognition-backups"
            backup_root.mkdir(parents=True, exist_ok=True)
            token = uuid.uuid4().hex
            for filename in replacements:
                path = root / filename
                if path.exists():
                    backup = backup_root / f"{filename}.{token}.bak"
                    shutil.copy2(path, backup)
                    backups[filename] = str(backup)
        for filename, content in replacements.items():
            _atomic_write_text(root / filename, content)
            applied.append(filename)
        return CognitionApplicationResult(
            success=True,
            applied_files=sorted(applied),
            backups=backups,
            originals=originals,
        )
    except BaseException as exc:  # noqa: BLE001 - interrupts must restore the full transaction.
        restored: list[str] = []
        restore_errors: list[str] = []
        for filename in reversed(applied):
            path = root / filename
            try:
                original = originals[filename]
                if original is None:
                    path.unlink(missing_ok=True)
                else:
                    _atomic_write_text(path, original)
                restored.append(filename)
            except BaseException as restore_exc:  # noqa: BLE001
                restore_errors.append(f"{filename}:{type(restore_exc).__name__}: {restore_exc}")
        return CognitionApplicationResult(
            success=False,
            applied_files=sorted(applied),
            backups=backups,
            errors=[f"{type(exc).__name__}: {exc}", *restore_errors],
            restored_files=sorted(restored),
            originals=originals,
        )


def restore_cognition_application(
    application: CognitionApplicationResult,
    *,
    document_dir: str | Path,
) -> list[str]:
    """Restore a successful cognition application during outer transaction rollback."""

    root = Path(document_dir)
    errors: list[str] = []
    restored: list[str] = []
    for filename in reversed(application.applied_files):
        path = root / filename
        try:
            original = application.originals.get(filename)
            if original is None:
                path.unlink(missing_ok=True)
            else:
                _atomic_write_text(path, original)
            restored.append(filename)
        except BaseException as exc:  # noqa: BLE001 - rollback must report every failed restoration.
            errors.append(f"{filename}:{type(exc).__name__}: {exc}")
    application.restored_files = sorted(set(application.restored_files + restored))
    return errors


def _habit_target(category: str) -> DocumentTarget:
    lowered = category.lower()
    if any(marker in lowered for marker in ("workflow", "process", "tool", "操作", "流程", "方法")):
        return DocumentTarget.AGENTS
    if any(marker in lowered for marker in ("tone", "style", "voice", "语气", "风格")):
        return DocumentTarget.SOUL
    if any(marker in lowered for marker in ("identity", "persona", "身份", "角色")):
        return DocumentTarget.IDENTITY
    return DocumentTarget.USER


def _proposal_skip_reason(
    target: DocumentTarget,
    *,
    text: str,
    confidence: float,
    frequency: int,
    evidence_count: int,
    config: Any,
    explicit_preference: bool = False,
) -> str:
    if not text:
        return "empty_signal"
    switches = {
        DocumentTarget.IDENTITY: "allow_identity_changes",
        DocumentTarget.SOUL: "allow_soul_changes",
        DocumentTarget.AGENTS: "allow_agents_changes",
        DocumentTarget.USER: "allow_user_changes",
    }
    if not bool(getattr(config, switches[target], True)):
        return "target_disabled"
    if explicit_preference:
        return ""
    if confidence < float(getattr(config, "min_confidence", 0.75)):
        return "confidence_below_threshold"
    required = int(getattr(config, "min_evidence_count", 3))
    if evidence_count < required or frequency < required:
        return "evidence_below_threshold"
    switches = {
        DocumentTarget.IDENTITY: "allow_identity_changes",
        DocumentTarget.SOUL: "allow_soul_changes",
        DocumentTarget.AGENTS: "allow_agents_changes",
        DocumentTarget.USER: "allow_user_changes",
    }
    if not bool(getattr(config, switches[target], True)):
        return "target_disabled"
    return ""


def _proposal_id(target: DocumentTarget, text: str, evidence_ids: list[str]) -> str:
    payload = "\0".join([target.value, text, *sorted(evidence_ids)]).encode("utf-8")
    return f"cognition_{hashlib.sha256(payload).hexdigest()[:24]}"


def _atomic_write_text(path: Path, content: str) -> None:
    fd, raw_temp = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    temp = Path(raw_temp)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp, path)
    except BaseException:
        temp.unlink(missing_ok=True)
        raise
