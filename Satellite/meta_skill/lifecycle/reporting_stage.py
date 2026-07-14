"""Explicit adapter from lifecycle artifacts to the Reporting module."""

from __future__ import annotations

import os
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

from reporting import (
    CognitionApplyResult,
    CognitionChangeProposal,
    ReportStore,
    ReportType,
    SkillReportContext,
    generate_cognition_advice_report,
    generate_cognition_applied_report,
    generate_skill_report,
    render_compact_summary,
)


@dataclass(slots=True)
class LifecycleReportingResult:
    success: bool
    artifacts: dict[str, str] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)
    report: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "success": self.success,
            "artifacts": dict(self.artifacts),
            "warnings": list(self.warnings),
            "report": dict(self.report),
        }


def generate_lifecycle_report(
    *,
    config: Any,
    report_type: str,
    candidate: Any | None = None,
    gateway_decision: Any | None = None,
    spec: Any | None = None,
    forge_result: Any | None = None,
    evaluation_report: Any | None = None,
    registry_entry: Any | None = None,
    shadow_result: Any | None = None,
    cognition_proposals: Iterable[CognitionChangeProposal] = (),
    cognition_application: Any | None = None,
) -> LifecycleReportingResult:
    """Generate configured reports without consulting process-global paths."""

    reporting = getattr(config, "reporting", None)
    if reporting is None:
        return LifecycleReportingResult(success=True, report={"disabled": True})
    if not reporting.enabled:
        return LifecycleReportingResult(success=True, report={"disabled": True})

    store = ReportStore(
        config.paths.reports_dir,
        package_root=config.paths.package_reports_dir,
        mirror_to_package=reporting.mirror_to_package_reports,
        write_json=reporting.write_json,
        write_markdown=(reporting.write_markdown and reporting.generate_full_report),
    )
    if spec is not None:
        kind = ReportType.SKILL_UPGRADED if report_type == "upgraded" else ReportType.SKILL_CREATED
        report, saved = generate_skill_report(
            kind,
            SkillReportContext(
                candidate=candidate,
                gateway_decision=gateway_decision,
                skill_spec=spec,
                forge_result=forge_result,
                evaluation_report=evaluation_report,
                registry_entry=registry_entry,
                shadow_result=shadow_result,
            ),
            store=store,
            save=True,
        )
    else:
        proposals = list(cognition_proposals)
        if not proposals:
            return LifecycleReportingResult(success=True, report={"empty": True})
        if cognition_application is None:
            report, saved = generate_cognition_advice_report(proposals, store=store, save=True)
        else:
            report, saved = generate_cognition_applied_report(
                CognitionApplyResult(
                    accepted_proposals=proposals,
                    applied_files=list(getattr(cognition_application, "applied_files", [])),
                    backups=dict(getattr(cognition_application, "backups", {})),
                    errors=list(getattr(cognition_application, "errors", [])),
                ),
                store=store,
                save=True,
            )

    artifacts: dict[str, str] = {}
    warnings: list[str] = []
    success = True
    if saved is not None:
        success = saved.success
        warnings.extend(saved.warnings)
        if saved.json_path:
            artifacts["report_json"] = saved.json_path
        if saved.markdown_path:
            artifacts["report_markdown"] = saved.markdown_path

    if reporting.generate_compact_report:
        compact_path = Path(config.paths.reports_dir) / "compact" / f"{report.report_id}.txt"
        try:
            _atomic_write_text(compact_path, render_compact_summary(report))
            artifacts["report_compact"] = str(compact_path)
        except OSError as exc:
            success = False
            warnings.append(f"compact_report_write_failed:{type(exc).__name__}: {exc}")

    return LifecycleReportingResult(
        success=success,
        artifacts=artifacts,
        warnings=warnings,
        report=report.as_dict(),
    )


def _atomic_write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    handle = tempfile.NamedTemporaryFile(
        mode="w",
        encoding="utf-8",
        dir=path.parent,
        prefix=f".{path.name}.",
        suffix=".tmp",
        delete=False,
    )
    temp_path = Path(handle.name)
    try:
        with handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp_path, path)
    finally:
        temp_path.unlink(missing_ok=True)
