"""Persistent Skill Registry for Satellite lifecycle management."""

from __future__ import annotations

import json
import os
import threading
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

try:
    import fcntl
except ImportError:  # pragma: no cover - production targets are POSIX.
    fcntl = None  # type: ignore[assignment]


REGISTRY_SCHEMA_VERSION = 1
REGISTRY_STATUSES = {
    "generated",
    "testing",
    "shadow",
    "active",
    "disabled",
    "deprecated",
    "rolled_back",
}


class RegistryCorruptionError(RuntimeError):
    """Raised when an existing Registry cannot be parsed without data loss."""

_THREAD_LOCKS_GUARD = threading.Lock()
_THREAD_LOCKS: dict[str, threading.RLock] = {}


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def default_registry_root() -> Path:
    configured = os.environ.get("SATELLITE_SKILL_REGISTRY_ROOT")
    if configured:
        return Path(configured)
    return Path(__file__).resolve().parent.parent / ".skill_registry"


def default_registry_path() -> Path:
    configured = os.environ.get("SATELLITE_SKILL_REGISTRY_PATH")
    if configured:
        return Path(configured)
    return default_registry_root() / "registry.json"


@dataclass(slots=True)
class SkillRegistryEntry:
    skill_name: str
    version: str
    status: str
    package_path: str
    spec_path: str
    evaluation_report_path: str
    installed_at: str = ""
    activated_at: str = ""
    previous_version: str | None = None
    health: dict[str, Any] = field(default_factory=dict)
    metadata: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.status not in REGISTRY_STATUSES:
            raise ValueError(f"unsupported Skill status: {self.status}")

    @property
    def key(self) -> str:
        return f"{self.skill_name}@{self.version}"

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "SkillRegistryEntry":
        return cls(
            skill_name=str(data.get("skill_name", "")),
            version=str(data.get("version", "")),
            status=str(data.get("status", "generated")),
            package_path=str(data.get("package_path", "")),
            spec_path=str(data.get("spec_path", "")),
            evaluation_report_path=str(data.get("evaluation_report_path", "")),
            installed_at=str(data.get("installed_at", "")),
            activated_at=str(data.get("activated_at", "")),
            previous_version=data.get("previous_version"),
            health=dict(data.get("health", {}) or {}),
            metadata=dict(data.get("metadata", {}) or {}),
        )


class SkillRegistry:
    """File-backed registry that is the source of truth for Skill state."""

    def __init__(self, registry_path: str | os.PathLike[str] | None = None) -> None:
        self.registry_path = Path(registry_path) if registry_path is not None else default_registry_path()
        self.root = self.registry_path.parent
        self._lock_depth = 0
        self._lock_handle: Any | None = None

    @contextmanager
    def locked(self):
        """Hold the cross-thread/process Registry mutation lock."""

        key = str(self.registry_path.expanduser().resolve())
        with _THREAD_LOCKS_GUARD:
            thread_lock = _THREAD_LOCKS.setdefault(key, threading.RLock())
        with thread_lock:
            if self._lock_depth == 0:
                self.root.mkdir(parents=True, exist_ok=True)
                handle = (self.root / f".{self.registry_path.name}.lock").open("a+", encoding="utf-8")
                if fcntl is not None:
                    fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
                self._lock_handle = handle
            self._lock_depth += 1
            try:
                yield self
            finally:
                self._lock_depth -= 1
                if self._lock_depth == 0 and self._lock_handle is not None:
                    handle = self._lock_handle
                    self._lock_handle = None
                    if fcntl is not None:
                        fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
                    handle.close()

    def load(self) -> dict[str, Any]:
        if not self.registry_path.exists():
            return _empty_registry()
        try:
            data = json.loads(self.registry_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise RegistryCorruptionError(f"Cannot read Registry {self.registry_path}: {exc}") from exc
        if not isinstance(data, dict):
            raise RegistryCorruptionError(f"Registry root must be an object: {self.registry_path}")
        data.setdefault("schema_version", REGISTRY_SCHEMA_VERSION)
        data.setdefault("updated_at", "")
        data.setdefault("skills", {})
        data.setdefault("events", [])
        if not isinstance(data["skills"], dict) or not isinstance(data["events"], list):
            raise RegistryCorruptionError(f"Registry skills/events have invalid types: {self.registry_path}")
        return data

    def save(self, data: dict[str, Any]) -> None:
        with self.locked():
            self.root.mkdir(parents=True, exist_ok=True)
            data["schema_version"] = REGISTRY_SCHEMA_VERSION
            data["updated_at"] = utc_now_iso()
            tmp = self.registry_path.with_name(
                f".{self.registry_path.name}.{os.getpid()}.{threading.get_ident()}.tmp"
            )
            try:
                tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2, sort_keys=True), encoding="utf-8")
                os.replace(tmp, self.registry_path)
            finally:
                tmp.unlink(missing_ok=True)

    def initialize(self) -> None:
        with self.locked():
            if not self.registry_path.exists():
                self.save(_empty_registry())

    def upsert_entry(self, entry: SkillRegistryEntry, *, event: str = "upsert") -> SkillRegistryEntry:
        with self.locked():
            data = self.load()
            versions = data["skills"].setdefault(entry.skill_name, {})
            versions[entry.version] = entry.as_dict()
            _append_event(data, event, skill_name=entry.skill_name, version=entry.version, status=entry.status)
            self.save(data)
        return entry

    def get_entry(self, skill_name: str, version: str) -> SkillRegistryEntry | None:
        raw = self.load().get("skills", {}).get(skill_name, {}).get(version)
        return SkillRegistryEntry.from_dict(raw) if isinstance(raw, dict) else None

    def list_entries(
        self,
        *,
        skill_name: str | None = None,
        status: str | None = None,
    ) -> list[SkillRegistryEntry]:
        data = self.load()
        entries: list[SkillRegistryEntry] = []
        names: Iterable[str] = [skill_name] if skill_name else data.get("skills", {}).keys()
        for name in names:
            for raw in data.get("skills", {}).get(name, {}).values():
                if not isinstance(raw, dict):
                    continue
                entry = SkillRegistryEntry.from_dict(raw)
                if status and entry.status != status:
                    continue
                entries.append(entry)
        return sorted(entries, key=lambda item: (item.skill_name, item.version))

    def active_entry(self, skill_name: str) -> SkillRegistryEntry | None:
        entries = self.list_entries(skill_name=skill_name, status="active")
        return entries[-1] if entries else None

    def update_status(
        self,
        skill_name: str,
        version: str,
        status: str,
        *,
        metadata: dict[str, Any] | None = None,
        event: str = "status_update",
    ) -> SkillRegistryEntry | None:
        if status not in REGISTRY_STATUSES:
            raise ValueError(f"unsupported Skill status: {status}")
        with self.locked():
            data = self.load()
            raw = data.get("skills", {}).get(skill_name, {}).get(version)
            if not isinstance(raw, dict):
                return None
            entry = SkillRegistryEntry.from_dict(raw)
            entry.status = status
            entry.metadata.update(metadata or {})
            if status == "active" and not entry.activated_at:
                entry.activated_at = utc_now_iso()
            data["skills"][skill_name][version] = entry.as_dict()
            _append_event(data, event, skill_name=skill_name, version=version, status=status, metadata=metadata or {})
            self.save(data)
            return entry

    def update_health(
        self,
        skill_name: str,
        version: str,
        health: dict[str, Any],
    ) -> SkillRegistryEntry | None:
        with self.locked():
            data = self.load()
            raw = data.get("skills", {}).get(skill_name, {}).get(version)
            if not isinstance(raw, dict):
                return None
            entry = SkillRegistryEntry.from_dict(raw)
            entry.health = dict(health)
            data["skills"][skill_name][version] = entry.as_dict()
            _append_event(data, "health_update", skill_name=skill_name, version=version)
            self.save(data)
            return entry

    def append_event(self, event_type: str, **payload: Any) -> None:
        with self.locked():
            data = self.load()
            _append_event(data, event_type, **payload)
            self.save(data)


def _empty_registry() -> dict[str, Any]:
    return {
        "schema_version": REGISTRY_SCHEMA_VERSION,
        "updated_at": utc_now_iso(),
        "skills": {},
        "events": [],
    }


def _append_event(data: dict[str, Any], event_type: str, **payload: Any) -> None:
    events = data.setdefault("events", [])
    events.append(
        {
            "event_type": event_type,
            "timestamp": utc_now_iso(),
            **payload,
        }
    )
