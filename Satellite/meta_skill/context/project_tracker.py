"""Project tracking from factual interaction events."""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Iterable

from memory import InteractionEvent, ProjectContext
from telemetry.project_resolver import project_id_for_name

from .confidence_decay import (
    ConfidenceDecayConfig,
    confidence_from_observations,
    parse_time,
)
from .context_snapshot import ActiveProject, LowConfidenceInference


PROJECT_STATUS_VALUES = {"active", "paused", "completed", "archived", "unknown"}


@dataclass(slots=True)
class ProjectTrackerResult:
    active_projects: list[ActiveProject] = field(default_factory=list)
    low_confidence: list[LowConfidenceInference] = field(default_factory=list)
    project_contexts: list[ProjectContext] = field(default_factory=list)


@dataclass(slots=True)
class _ProjectBucket:
    name: str
    canonical: str
    evidence_ids: list[str] = field(default_factory=list)
    keywords: set[str] = field(default_factory=set)
    first_seen_at: str = ""
    last_active_at: str = ""
    stages: list[str] = field(default_factory=list)
    intents: list[str] = field(default_factory=list)
    explicit_hits: int = 0


def canonical_project_name(name: str) -> str:
    clean = " ".join(str(name or "").strip().split())
    lowered = clean.lower()
    if "satellite" in lowered:
        return "Satellite"
    if "openclaw" in lowered:
        return "OpenClaw"
    if "godot" in lowered:
        return "Godot"
    if "deepfake" in lowered or "视频取证" in clean or "视频伪造" in clean:
        return "Video Forensics"

    lowered = re.sub(r"\b(skill|meta[_-]?skill|project|repo|系统|用户感知)\b", "", lowered)
    lowered = re.sub(r"[^a-z0-9\u4e00-\u9fff]+", " ", lowered).strip()
    return lowered.title() if lowered else clean


def track_projects(
    interactions: Iterable[InteractionEvent],
    *,
    config: ConfidenceDecayConfig = ConfidenceDecayConfig(),
    now: datetime | None = None,
) -> ProjectTrackerResult:
    now = now or datetime.now(timezone.utc)
    buckets: dict[str, _ProjectBucket] = {}
    low: list[LowConfidenceInference] = []

    for event in interactions:
        resolution = _project_resolution(event)
        raw_name = resolution.get("project_name") or _name_from_project_id(event.project_id)
        if not raw_name:
            continue
        canonical = canonical_project_name(raw_name)
        if not canonical:
            continue
        canonical = _merge_project_name(canonical, buckets, config.project_merge_threshold)
        bucket = buckets.setdefault(
            canonical,
            _ProjectBucket(name=canonical, canonical=canonical),
        )
        bucket.evidence_ids.append(event.event_id)
        bucket.intents.append(event.user_intent or event.input_summary)
        bucket.keywords.update(_keywords_for_text(event.user_intent))
        stage = infer_project_stage(event)
        if stage:
            bucket.stages.append(stage)
        if resolution.get("resolution_method") in {"explicit_hint", "session_context"}:
            bucket.explicit_hits += 1
        timestamp = event.timestamp or event.created_at
        if not bucket.first_seen_at or _older(timestamp, bucket.first_seen_at):
            bucket.first_seen_at = timestamp
        if not bucket.last_active_at or _newer(timestamp, bucket.last_active_at):
            bucket.last_active_at = timestamp

    projects: list[ActiveProject] = []
    contexts: list[ProjectContext] = []
    for bucket in buckets.values():
        confidence = confidence_from_observations(
            frequency=len(bucket.evidence_ids),
            last_seen_at=bucket.last_active_at,
            kind="project",
            explicit_confirmed=bucket.explicit_hits > 0,
            depth=min(len(bucket.keywords) / 6.0, 1.0),
            project_association=1.0,
            config=config,
            now=now,
        )
        stage = most_common(bucket.stages) or "unknown"
        status = infer_status(stage, bucket.last_active_at, now=now)
        description = summarize_project(bucket.intents)
        project_id = project_id_for_name(bucket.name)

        project = ActiveProject(
            project_id=project_id,
            project_name=bucket.name,
            description=description,
            status=status,
            current_stage=stage,
            keywords=sorted(bucket.keywords)[:8],
            first_seen_at=bucket.first_seen_at,
            last_active_at=bucket.last_active_at,
            confidence=confidence,
            evidence_ids=bucket.evidence_ids[:12],
        )
        if confidence >= config.low_confidence_threshold:
            projects.append(project)
            contexts.append(
                ProjectContext(
                    project_id=project.project_id,
                    project_name=project.project_name,
                    description=project.description,
                    keywords=project.keywords,
                    status=project.status,
                    current_stage=project.current_stage,
                    first_seen_at=project.first_seen_at,
                    last_active_at=project.last_active_at,
                    confidence=project.confidence,
                    evidence_ids=project.evidence_ids,
                    metadata={"source": "context.project_tracker"},
                )
            )
        else:
            low.append(
                LowConfidenceInference(
                    kind="project",
                    label=bucket.name,
                    confidence=confidence,
                    evidence_ids=bucket.evidence_ids[:6],
                    reason="project mentioned too rarely or too long ago",
                )
            )

    projects.sort(key=lambda p: (p.confidence, p.last_active_at), reverse=True)
    return ProjectTrackerResult(
        active_projects=projects,
        low_confidence=low,
        project_contexts=contexts,
    )


def infer_project_stage(event: InteractionEvent) -> str:
    text = f"{event.task_type} {event.user_intent} {event.input_summary} {event.output_summary}".lower()
    if any(word in text for word in ("文档", "docs", "overview", "说明")):
        return "documentation"
    if any(word in text for word in ("schema", "database", "sqlite", "repository", "数据库")):
        return "storage"
    if any(word in text for word in ("telemetry", "采集", "event", "行为")):
        return "telemetry"
    if any(word in text for word in ("context", "画像", "当前状态", "感知")):
        return "context"
    if any(word in text for word in ("test", "测试", "验证", "pass", "通过")):
        return "testing"
    if any(word in text for word in ("fix", "修复", "debug", "错误", "失败")):
        return "debugging"
    return ""


def infer_status(stage: str, last_active_at: str, *, now: datetime) -> str:
    parsed = parse_time(last_active_at)
    if parsed is None:
        return "unknown"
    age_days = (now - parsed).total_seconds() / 86400.0
    if stage in {"completed", "archived"}:
        return stage
    if age_days <= 14:
        return "active"
    if age_days <= 60:
        return "paused"
    return "archived"


def summarize_project(intents: list[str]) -> str:
    for text in reversed(intents[-5:]):
        clean = " ".join(str(text).split())
        if clean:
            return clean[:180]
    return ""


def most_common(values: Iterable[str]) -> str:
    counts: dict[str, int] = defaultdict(int)
    for value in values:
        if value:
            counts[value] += 1
    if not counts:
        return ""
    return max(counts.items(), key=lambda item: item[1])[0]


def _project_resolution(event: InteractionEvent) -> dict:
    metadata = event.metadata if isinstance(event.metadata, dict) else {}
    value = metadata.get("project_resolution", {})
    return value if isinstance(value, dict) else {}


def _name_from_project_id(project_id: str | None) -> str:
    if not project_id:
        return ""
    body = str(project_id).removeprefix("project_")
    body = body.rsplit("_", 1)[0]
    return body.replace("-", " ").strip().title()


def _keywords_for_text(text: str) -> set[str]:
    lowered = str(text or "").lower()
    keywords = set()
    for key in (
        "satellite",
        "meta_skill",
        "context",
        "telemetry",
        "database",
        "sqlite",
        "repository",
        "gateway",
        "openclaw",
        "godot",
        "deepfake",
    ):
        if key in lowered:
            keywords.add(key)
    for zh, key in (
        ("数据库", "database"),
        ("行为", "telemetry"),
        ("画像", "context"),
        ("网关", "gateway"),
        ("视频取证", "video-forensics"),
    ):
        if zh in text:
            keywords.add(key)
    return keywords


def _merge_project_name(candidate: str, buckets: dict[str, _ProjectBucket], threshold: float) -> str:
    candidate_tokens = set(candidate.lower().split())
    if not candidate_tokens:
        return candidate
    for existing in buckets:
        existing_tokens = set(existing.lower().split())
        overlap = len(candidate_tokens & existing_tokens) / max(len(candidate_tokens | existing_tokens), 1)
        if overlap >= threshold:
            return existing
    return candidate


def _newer(left: str, right: str) -> bool:
    ldt = parse_time(left)
    rdt = parse_time(right)
    if ldt is None:
        return False
    if rdt is None:
        return True
    return ldt > rdt


def _older(left: str, right: str) -> bool:
    ldt = parse_time(left)
    rdt = parse_time(right)
    if ldt is None:
        return False
    if rdt is None:
        return True
    return ldt < rdt
