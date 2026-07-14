"""Render explanation reports to compact and full Markdown."""

from __future__ import annotations

from .report_models import ExplanationReport


def render_compact_summary(report: ExplanationReport) -> str:
    return report.compact_summary() + "\n"


def render_full_report(report: ExplanationReport) -> str:
    sections = [
        f"# {report.title}",
        "",
        f"- Report ID: `{report.report_id}`",
        f"- Type: `{report.report_type.value}`",
        f"- Subject: `{report.subject_name}`",
        f"- Version: `{report.subject_version or 'n/a'}`",
        f"- Status: `{report.lifecycle_status.value}`",
        f"- Confidence: `{report.confidence:.2f}`",
        f"- Generated at: `{report.generated_at}`",
        "",
        "## Compact Summary",
        render_compact_summary(report).strip(),
        "",
        _render_section("Origin", report.origin),
        _render_section("Purpose", report.purpose),
        _render_section("Usage", report.usage),
        _render_section("Changes", report.changes),
        _render_section("Validation", report.validation),
        _render_section("Limitations", report.limitations),
        _render_section("Feedback", report.feedback),
        "## Evidence",
    ]
    if report.evidence_ids:
        sections.extend(f"- `{item}`" for item in report.evidence_ids)
    else:
        sections.append("- 证据不足")
    sections.extend(["", "## Related Files"])
    if report.related_files:
        sections.extend(f"- `{item}`" for item in report.related_files)
    else:
        sections.append("- none")
    return "\n".join(sections).rstrip() + "\n"


def _render_section(title: str, section) -> str:
    lines = [f"## {title}", section.summary or "当前未验证"]
    for item in section.details:
        lines.append(f"- {item}")
    if section.metadata:
        lines.append("")
        lines.append("Metadata:")
        for key, value in section.metadata.items():
            lines.append(f"- `{key}`: {value}")
    return "\n".join(lines) + "\n"
