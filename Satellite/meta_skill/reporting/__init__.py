"""Structured explanation reports and user feedback for Satellite."""

from .evidence_summarizer import EvidenceSummary, redact_text, summarize_evidence
from .feedback_parser import parse_feedback
from .feedback_schema import FeedbackEvent, FeedbackParseStatus, FeedbackType
from .report_context import SkillReportContext
from .report_generator import (
    apply_cognition_proposals,
    generate_cognition_advice_report,
    generate_cognition_applied_report,
    generate_skill_report,
)
from .report_models import (
    CognitionApplyResult,
    CognitionChangeProposal,
    CognitionChangeType,
    DocumentTarget,
    ExplanationReport,
    LifecycleStatus,
    ProposalStatus,
    ReportType,
    cognition_change_proposal_schema,
    explanation_report_schema,
    feedback_event_schema,
)
from .report_renderer import render_compact_summary, render_full_report
from .report_store import ReportStore, ReportStoreResult

__all__ = [
    "CognitionApplyResult",
    "CognitionChangeProposal",
    "CognitionChangeType",
    "DocumentTarget",
    "EvidenceSummary",
    "ExplanationReport",
    "FeedbackEvent",
    "FeedbackParseStatus",
    "FeedbackType",
    "LifecycleStatus",
    "ProposalStatus",
    "ReportStore",
    "ReportStoreResult",
    "ReportType",
    "SkillReportContext",
    "apply_cognition_proposals",
    "cognition_change_proposal_schema",
    "explanation_report_schema",
    "feedback_event_schema",
    "generate_cognition_advice_report",
    "generate_cognition_applied_report",
    "generate_skill_report",
    "parse_feedback",
    "redact_text",
    "render_compact_summary",
    "render_full_report",
    "summarize_evidence",
]
