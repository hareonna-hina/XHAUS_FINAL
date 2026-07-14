"""Persist explanation reports without blocking the main Satellite flow."""

from __future__ import annotations

import json
import logging
import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .report_models import ExplanationReport
from .report_renderer import render_full_report

logger = logging.getLogger(__name__)
_UNSET = object()


def _load_config_reports() -> tuple[Path | None, Path | None, bool]:
    try:
        import sys
        from pathlib import Path as _Path

        package_root = _Path(__file__).resolve().parents[2]
        if str(package_root) not in sys.path:
            sys.path.insert(0, str(package_root))
        from config import load_config

        cfg = load_config()
        mirror = cfg.reporting.mirror_to_package_reports
        return cfg.paths.reports_dir, cfg.paths.package_reports_dir, mirror
    except Exception:  # noqa: BLE001
        return None, None, True


def default_report_root() -> Path:
    configured = os.environ.get("SATELLITE_EXPLANATION_REPORT_DIR")
    if configured:
        return Path(configured)
    state_reports, _, _ = _load_config_reports()
    if state_reports is not None:
        return state_reports
    return Path(__file__).resolve().parent.parent / "reports"


def package_report_root() -> Path | None:
    _, package_reports, _ = _load_config_reports()
    if package_reports is not None:
        return package_reports
    return Path(__file__).resolve().parents[2] / "reports"


@dataclass(slots=True)
class ReportStoreResult:
    success: bool
    json_path: str = ""
    markdown_path: str = ""
    warnings: list[str] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return {
            "success": self.success,
            "json_path": self.json_path,
            "markdown_path": self.markdown_path,
            "warnings": list(self.warnings),
        }


class ReportStore:
    def __init__(
        self,
        root: str | os.PathLike[str] | None = None,
        *,
        package_root: str | os.PathLike[str] | None | object = _UNSET,
        mirror_to_package: bool | None = None,
        write_json: bool = True,
        write_markdown: bool = True,
    ) -> None:
        needs_config = root is None or package_root is _UNSET or mirror_to_package is None
        configured_root, configured_package_root, configured_mirror = (
            _load_config_reports() if needs_config else (None, None, True)
        )
        self.root = Path(root) if root is not None else (configured_root or default_report_root())
        if package_root is _UNSET:
            self.package_root = configured_package_root or package_report_root()
        else:
            self.package_root = Path(package_root) if package_root is not None else None
        self.mirror_to_package = (
            configured_mirror if mirror_to_package is None else mirror_to_package
        )
        self.write_json = write_json
        self.write_markdown = write_markdown

    def save(self, report: ExplanationReport) -> ReportStoreResult:
        warnings: list[str] = []
        try:
            json_path: Path | None = None
            md_path: Path | None = None
            if self.write_json:
                json_dir = self.root / "json"
                json_dir.mkdir(parents=True, exist_ok=True)
                json_path = json_dir / f"{report.report_id}.json"
                payload = json.dumps(report.as_dict(), ensure_ascii=False, indent=2)
                json_path.write_text(payload, encoding="utf-8")
            if self.write_markdown:
                md_dir = self.root / "markdown"
                md_dir.mkdir(parents=True, exist_ok=True)
                md_path = md_dir / f"{report.report_id}.md"
                md_text = render_full_report(report)
                md_path.write_text(md_text, encoding="utf-8")

            if self.mirror_to_package and self.package_root is not None:
                try:
                    if json_path is not None:
                        pkg_json = self.package_root / "json"
                        pkg_json.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(json_path, pkg_json / json_path.name)
                    if md_path is not None:
                        pkg_md = self.package_root / "markdown"
                        pkg_md.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(md_path, pkg_md / md_path.name)
                        overview = self.package_root / "latest-overview.md"
                        overview.write_text(
                            self._overview_markdown(report, md_path),
                            encoding="utf-8",
                        )
                except OSError as exc:
                    warnings.append(f"package_report_mirror_failed: {exc}")

            return ReportStoreResult(
                True,
                str(json_path) if json_path is not None else "",
                str(md_path) if md_path is not None else "",
                warnings=warnings,
            )
        except OSError as exc:
            return ReportStoreResult(False, warnings=[f"report_write_failed: {exc}"])

    @staticmethod
    def _overview_markdown(report: ExplanationReport, full_md_path: Path) -> str:
        return (
            f"# Satellite 报告概述\n\n"
            f"- 报告 ID: {report.report_id}\n"
            f"- 类型: {report.report_type.value}\n"
            f"- 主题: {report.subject_name}\n"
            f"- 生成时间: {report.generated_at}\n"
            f"- 完整报告: {full_md_path.name}\n"
        )

    def save_skill_report_copy(self, report: ExplanationReport, skill_dir: Path | None) -> ReportStoreResult:
        if not self.write_markdown:
            return ReportStoreResult(True)
        if skill_dir is None:
            return ReportStoreResult(False, warnings=["skill_dir_unavailable"])
        try:
            reports_dir = skill_dir / "reports"
            reports_dir.mkdir(parents=True, exist_ok=True)
            name = "creation-report.md" if "CREATED" in report.report_type.value else "upgrade-report.md"
            path = reports_dir / name
            path.write_text(render_full_report(report), encoding="utf-8")
            return ReportStoreResult(True, markdown_path=str(path))
        except OSError as exc:
            return ReportStoreResult(False, warnings=[f"skill_report_copy_failed: {exc}"])
