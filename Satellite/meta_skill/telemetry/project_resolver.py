"""Low-risk project attribution for telemetry events."""

from __future__ import annotations

import hashlib
import logging
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable

from memory import EventStore

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class ProjectResolution:
    project_id: str | None = None
    project_name: str = ""
    confidence: float = 0.0
    evidence: list[str] = field(default_factory=list)
    resolution_method: str = "unresolved"


PROJECT_HINT_RE = re.compile(
    r"(?:project|项目|仓库|repo)\s*[:：]\s*([A-Za-z0-9_\-\u4e00-\u9fff .]{2,80})",
    re.IGNORECASE,
)


def project_id_for_name(name: str) -> str:
    clean = " ".join(name.strip().split())
    digest = hashlib.sha1(clean.lower().encode("utf-8")).hexdigest()[:12]
    slug = re.sub(r"[^A-Za-z0-9_\-]+", "-", clean).strip("-").lower()[:40]
    return f"project_{slug or 'unnamed'}_{digest}"


def resolve_project(
    *,
    user_intent: str = "",
    project_hint: str | None = None,
    repo_path: str | Path | None = None,
    file_paths: Iterable[str | Path] | None = None,
    session_project_id: str | None = None,
    event_store: EventStore | None = None,
    min_confidence: float = 0.5,
) -> ProjectResolution:
    """Resolve a likely project without building a long-term profile."""

    if session_project_id:
        return ProjectResolution(
            project_id=session_project_id,
            project_name="",
            confidence=0.8,
            evidence=["session_project_id"],
            resolution_method="session_context",
        )

    explicit_name = _explicit_project_name(project_hint, user_intent)
    if explicit_name:
        return _maybe_bind(
            ProjectResolution(
                project_id=project_id_for_name(explicit_name),
                project_name=explicit_name,
                confidence=0.9,
                evidence=["explicit_project_hint"],
                resolution_method="explicit_hint",
            ),
            min_confidence,
        )

    repo_name = _repo_name(repo_path)
    if repo_name:
        return _maybe_bind(
            ProjectResolution(
                project_id=project_id_for_name(repo_name),
                project_name=repo_name,
                confidence=0.75,
                evidence=[f"repo_path:{Path(repo_path).name}"],
                resolution_method="current_repo",
            ),
            min_confidence,
        )

    path_name = _project_from_paths(file_paths)
    if path_name:
        return _maybe_bind(
            ProjectResolution(
                project_id=project_id_for_name(path_name),
                project_name=path_name,
                confidence=0.62,
                evidence=["file_path"],
                resolution_method="file_path",
            ),
            min_confidence,
        )

    recent = _recent_project(event_store)
    if recent:
        return _maybe_bind(recent, min_confidence)

    return ProjectResolution(
        project_id=None,
        project_name="",
        confidence=0.0,
        evidence=[],
        resolution_method="unresolved",
    )


def _maybe_bind(resolution: ProjectResolution, min_confidence: float) -> ProjectResolution:
    if resolution.confidence < min_confidence:
        resolution.project_id = None
    return resolution


def _explicit_project_name(project_hint: str | None, user_intent: str) -> str:
    if project_hint and project_hint.strip():
        return project_hint.strip()
    match = PROJECT_HINT_RE.search(user_intent or "")
    if not match:
        return ""
    name = match.group(1).strip(" .，。")
    name = re.split(r"\s*(?:请|帮|麻烦|,|，|。|;|；)\s*", name, maxsplit=1)[0]
    return name.strip(" .，。")


def _repo_name(repo_path: str | Path | None) -> str:
    if not repo_path:
        return ""
    path = Path(repo_path).expanduser()
    return path.name if path.name else ""


def _project_from_paths(file_paths: Iterable[str | Path] | None) -> str:
    for raw_path in file_paths or []:
        path = Path(raw_path).expanduser()
        parts = [part for part in path.parts if part not in {"/", "", "Users", "home"}]
        if len(parts) >= 2:
            return parts[-2] if path.suffix else parts[-1]
    return ""


def _recent_project(event_store: EventStore | None) -> ProjectResolution | None:
    if event_store is None:
        return None
    try:
        with event_store.repositories() as repos:
            projects = repos.projects.list_recent(limit=1)
    except Exception as exc:  # noqa: BLE001 - telemetry must never block callers
        logger.warning("Could not read recent project context: %s", exc)
        return None
    if not projects:
        return None
    project = projects[0]
    return ProjectResolution(
        project_id=project.project_id,
        project_name=project.project_name,
        confidence=min(float(project.confidence), 0.7),
        evidence=["recent_project_context"],
        resolution_method="recent_project",
    )
