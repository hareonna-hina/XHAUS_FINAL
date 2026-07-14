"""Strongly typed explanation report models for Satellite."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex}"


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ReportType(str, Enum):
    SKILL_CREATED = "SKILL_CREATED"
    SKILL_UPGRADED = "SKILL_UPGRADED"
    COGNITION_ADVICE = "COGNITION_ADVICE"
    COGNITION_APPLIED = "COGNITION_APPLIED"


class LifecycleStatus(str, Enum):
    GENERATED_ONLY = "generated_only"
    TESTING = "testing"
    TEST_FAILED = "test_failed"
    SHADOW_ELIGIBLE = "shadow_eligible"
    SHADOW = "shadow"
    WAITING_USER_CONFIRMATION = "waiting_user_confirmation"
    INSTALLED = "installed"
    ACTIVE = "active"
    ROLLED_BACK = "rolled_back"
    DISABLED = "disabled"
    DEPRECATED = "deprecated"
    NOT_APPLIED = "not_applied"
    APPLIED = "applied"
    UNKNOWN = "unknown"


class DocumentTarget(str, Enum):
    IDENTITY = "IDENTITY"
    SOUL = "SOUL"
    AGENTS = "AGENTS"
    USER = "USER"


class CognitionChangeType(str, Enum):
    ADD = "add"
    MODIFY = "modify"
    DELETE = "delete"


class ProposalStatus(str, Enum):
    PROPOSED = "proposed"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    MODIFIED = "modified"
    APPLIED = "applied"
    ROLLED_BACK = "rolled_back"


class FeedbackType(str, Enum):
    ACCEPT = "accept"
    REJECT = "reject"
    MODIFY = "modify"
    TRIGGER_CORRECTION = "trigger_correction"
    OUTPUT_CORRECTION = "output_correction"
    PERMISSION_RESTRICTION = "permission_restriction"
    MISSING_CAPABILITY = "missing_capability"
    FALSE_POSITIVE = "false_positive"
    FALSE_NEGATIVE = "false_negative"
    DISABLE = "disable"
    ROLLBACK = "rollback"


class FeedbackParseStatus(str, Enum):
    PARSED = "parsed"
    NEEDS_REVIEW = "needs_review"


class ReportSection(StrictModel):
    summary: str = ""
    details: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)


class ExplanationReport(StrictModel):
    report_id: str = Field(default_factory=lambda: new_id("report"))
    report_type: ReportType
    title: str
    generated_at: str = Field(default_factory=utc_now_iso)
    subject_name: str
    subject_version: str = ""
    lifecycle_status: LifecycleStatus = LifecycleStatus.UNKNOWN
    origin: ReportSection = Field(default_factory=ReportSection)
    purpose: ReportSection = Field(default_factory=ReportSection)
    usage: ReportSection = Field(default_factory=ReportSection)
    changes: ReportSection = Field(default_factory=ReportSection)
    validation: ReportSection = Field(default_factory=ReportSection)
    limitations: ReportSection = Field(default_factory=ReportSection)
    feedback: ReportSection = Field(default_factory=ReportSection)
    evidence_ids: list[str] = Field(default_factory=list)
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    related_files: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)

    def compact_summary(self) -> str:
        lines = [
            f"{self.title}",
            f"状态: {self.lifecycle_status.value}",
            f"来源: {self.origin.summary or '证据不足'}",
            f"用途: {self.purpose.summary or '当前未验证'}",
            f"用法: {self.usage.summary or '等待用户确认'}",
            f"反馈: {self.feedback.summary or '可以接受、拒绝、修改、禁用或回滚。'}",
        ]
        return "\n".join(lines)

    def as_dict(self) -> dict[str, Any]:
        return self.model_dump(mode="json")


class CognitionChangeProposal(StrictModel):
    proposal_id: str = Field(default_factory=lambda: new_id("proposal"))
    target_document: DocumentTarget
    change_type: CognitionChangeType
    current_text_summary: str = ""
    proposed_text: str
    reason: str
    expected_effect: str = ""
    risk: str = ""
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)
    evidence_ids: list[str] = Field(default_factory=list)
    status: ProposalStatus = ProposalStatus.PROPOSED
    created_at: str = Field(default_factory=utc_now_iso)
    metadata: dict[str, Any] = Field(default_factory=dict)

    @field_validator("proposed_text")
    @classmethod
    def _proposal_text_not_empty(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("proposed_text cannot be empty")
        return value.strip()

    def as_dict(self) -> dict[str, Any]:
        return self.model_dump(mode="json")


class FeedbackEvent(StrictModel):
    feedback_id: str = Field(default_factory=lambda: new_id("feedback"))
    report_id: str
    subject_name: str = ""
    subject_version: str = ""
    feedback_type: FeedbackType
    content: str = ""
    target_id: str = ""
    created_at: str = Field(default_factory=utc_now_iso)
    source: str = "user"
    parse_status: FeedbackParseStatus = FeedbackParseStatus.PARSED
    metadata: dict[str, Any] = Field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return self.model_dump(mode="json")


class CognitionApplyResult(StrictModel):
    accepted_proposals: list[CognitionChangeProposal] = Field(default_factory=list)
    rejected_proposals: list[CognitionChangeProposal] = Field(default_factory=list)
    modified_proposals: list[CognitionChangeProposal] = Field(default_factory=list)
    applied_files: list[str] = Field(default_factory=list)
    backups: dict[str, str] = Field(default_factory=dict)
    before_summaries: dict[str, str] = Field(default_factory=dict)
    after_summaries: dict[str, str] = Field(default_factory=dict)
    errors: list[str] = Field(default_factory=list)
    metadata: dict[str, Any] = Field(default_factory=dict)

    @property
    def success(self) -> bool:
        return not self.errors

    def as_dict(self) -> dict[str, Any]:
        return self.model_dump(mode="json")


def explanation_report_schema() -> dict[str, Any]:
    return ExplanationReport.model_json_schema()


def cognition_change_proposal_schema() -> dict[str, Any]:
    return CognitionChangeProposal.model_json_schema()


def feedback_event_schema() -> dict[str, Any]:
    return FeedbackEvent.model_json_schema()
