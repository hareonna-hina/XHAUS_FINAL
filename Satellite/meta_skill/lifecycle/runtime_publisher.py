"""Transactional publication of Registry packages into a runtime skills root."""

from __future__ import annotations

import os
import shutil
import tempfile
import uuid
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from forge.package_validator import validate_package
from registry import SkillRegistry, SkillRegistryEntry
from registry.package_integrity import package_digest
from registry.skill_registry import utc_now_iso
from spec import SkillSpec

try:
    import fcntl
except ImportError:  # pragma: no cover - Satellite's production targets are POSIX.
    fcntl = None  # type: ignore[assignment]


@dataclass(slots=True)
class PublicationResult:
    success: bool
    destination: str
    version: str
    digest: str = ""
    backup_path: str = ""
    restored: bool = False
    errors: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


def import_existing_runtime_skills(
    skills_dir: str | Path,
    *,
    registry: SkillRegistry,
) -> list[SkillRegistryEntry]:
    """Idempotently register pre-existing runtime packages as immutable baselines."""

    root = Path(skills_dir)
    imported: list[SkillRegistryEntry] = []
    if not root.is_dir():
        return imported
    with registry.locked():
        for package in sorted(root.iterdir()):
            if not package.is_dir() or package.name.startswith("."):
                continue
            if registry.list_entries(skill_name=package.name):
                continue
            entry = SkillRegistryEntry(
                skill_name=package.name,
                version="0.0.0-imported",
                status="active",
                package_path=str(package),
                spec_path="",
                evaluation_report_path="",
                installed_at=utc_now_iso(),
                activated_at=utc_now_iso(),
                health={"status": "imported_baseline"},
                metadata={"imported": True, "digest": package_digest(package)},
            )
            registry.upsert_entry(entry, event="import_runtime_baseline")
            imported.append(entry)
    return imported


def publish_registry_entry(
    entry: Any,
    *,
    spec: SkillSpec,
    skills_dir: str | Path,
    backup_root: str | Path | None = None,
) -> PublicationResult:
    source = Path(entry.package_path)
    destination_root = Path(skills_dir)
    destination = destination_root / entry.skill_name
    result = PublicationResult(
        success=False,
        destination=str(destination),
        version=str(entry.version),
    )
    if not source.is_dir():
        result.errors.append(f"Registry package does not exist: {source}")
        return result

    destination_root.mkdir(parents=True, exist_ok=True)
    with runtime_skill_lock(destination_root, entry.skill_name):
        backup_dir = Path(backup_root) if backup_root is not None else destination_root / ".satellite-backups"
        backup_dir.mkdir(parents=True, exist_ok=True)
        temp = Path(tempfile.mkdtemp(prefix=f".{entry.skill_name}.publish-", dir=destination_root))
        backup = backup_dir / f"{entry.skill_name}-{entry.version}-{uuid.uuid4().hex}"
        moved_old = False
        installed_new = False
        try:
            staged = temp / entry.skill_name
            shutil.copytree(source, staged)
            validation = validate_package(spec, staged)
            failures = [failure.message for failure in validation.failures if failure.severity == "error"]
            if failures:
                raise RuntimeError("Published package validation failed: " + "; ".join(failures))
            result.digest = package_digest(staged)
            expected_digest = str(getattr(entry, "metadata", {}).get("digest", ""))
            if expected_digest and result.digest != expected_digest:
                raise RuntimeError(
                    "Published package digest does not match the installed Registry entry"
                )
            if destination.exists() or destination.is_symlink():
                os.replace(destination, backup)
                moved_old = True
                result.backup_path = str(backup)
            os.replace(staged, destination)
            installed_new = True
            result.success = True
            result.metadata = {"source": str(source), "validated": True}
            return result
        except BaseException as exc:  # noqa: BLE001 - interrupts must also restore the transaction.
            result.errors.append(f"{type(exc).__name__}: {exc}")
            try:
                if installed_new and (destination.exists() or destination.is_symlink()):
                    _remove_path(destination)
                if moved_old and backup.exists():
                    os.replace(backup, destination)
                    result.restored = True
            except BaseException as restore_exc:  # noqa: BLE001
                result.errors.append(f"restore_failed:{type(restore_exc).__name__}: {restore_exc}")
            return result
        finally:
            shutil.rmtree(temp, ignore_errors=True)


def restore_runtime_publication(publication: PublicationResult) -> list[str]:
    """Restore the pre-publication runtime directory from its backup."""

    errors: list[str] = []
    destination = Path(publication.destination)
    backup = Path(publication.backup_path) if publication.backup_path else None
    try:
        with runtime_skill_lock(destination.parent, destination.name):
            if not publication.success and not publication.backup_path:
                return errors
            if destination.exists() or destination.is_symlink():
                if publication.digest and destination.is_dir() and not destination.is_symlink():
                    current_digest = package_digest(destination)
                    if current_digest != publication.digest:
                        return [
                            "runtime_restore_refused: destination no longer belongs to "
                            f"publication {publication.version}"
                        ]
                _remove_path(destination)
            if backup is not None and backup.exists():
                os.replace(backup, destination)
                publication.restored = True
    except Exception as exc:  # noqa: BLE001
        errors.append(f"runtime_restore_failed:{type(exc).__name__}: {exc}")
    return errors


def finalize_runtime_publication(
    publication: PublicationResult,
    *,
    retain_backup: bool,
) -> list[str]:
    """Apply the configured retention policy after the transaction commits."""

    if retain_backup or not publication.backup_path:
        return []
    backup = Path(publication.backup_path)
    try:
        if backup.exists() or backup.is_symlink():
            _remove_path(backup)
    except OSError as exc:
        return [f"publication_backup_cleanup_failed:{type(exc).__name__}: {exc}"]
    return []


@contextmanager
def runtime_skill_lock(skills_dir: str | Path, skill_name: str):
    """Serialize publication and restoration for one runtime Skill."""

    lock_root = Path(skills_dir) / ".satellite-locks"
    lock_root.mkdir(parents=True, exist_ok=True)
    safe_name = skill_name.replace("/", "_").replace("\\", "_")
    lock_path = lock_root / f"{safe_name}.lock"
    with lock_path.open("a+", encoding="utf-8") as handle:
        if fcntl is not None:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            if fcntl is not None:
                fcntl.flock(handle.fileno(), fcntl.LOCK_UN)


def _remove_path(path: Path) -> None:
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path)
    else:
        path.unlink(missing_ok=True)
