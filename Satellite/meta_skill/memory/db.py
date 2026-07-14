"""SQLite connection, path resolution, and transaction helpers."""

from __future__ import annotations

import logging
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from .migrations import apply_migrations

logger = logging.getLogger(__name__)

ENV_DB_PATH = "SATELLITE_MEMORY_DB_PATH"
DEFAULT_DB_FILENAME = "satellite_memory.db"
DEFAULT_BUSY_TIMEOUT_MS = 5000

# memory/db.py -> memory -> meta_skill -> Satellite
SATELLITE_ROOT = Path(__file__).resolve().parents[2]


class SatelliteMemoryError(Exception):
    """Base exception for the structured memory store."""


class DatabaseInitializationError(SatelliteMemoryError):
    """Raised when the database cannot be initialized."""


class DatabaseOperationError(SatelliteMemoryError):
    """Raised when a repository operation fails."""


def resolve_db_path(configured_path: str | os.PathLike[str] | None = None) -> Path:
    """Resolve the Satellite memory database path.

    Priority:
    1. Explicit path passed by the caller.
    2. SATELLITE_MEMORY_DB_PATH (legacy env).
    3. Unified Satellite config (paths.database_path).
    4. Satellite project root / satellite_memory.db (legacy default).

    Relative paths are resolved under the Satellite project root so daemon
    launches from different working directories still use the same location.
    """

    if configured_path is not None:
        raw = Path(configured_path)
    elif os.environ.get(ENV_DB_PATH):
        raw = Path(os.environ[ENV_DB_PATH])
    else:
        raw = _configured_db_path() or Path(DEFAULT_DB_FILENAME)

    raw = raw.expanduser()
    return raw if raw.is_absolute() else SATELLITE_ROOT / raw


def _configured_db_path() -> Path | None:
    try:
        import sys

        package_root = Path(__file__).resolve().parents[2]
        if str(package_root) not in sys.path:
            sys.path.insert(0, str(package_root))
        from config import load_config

        return load_config().paths.database_path
    except Exception:  # noqa: BLE001
        return None


def configure_connection(
    conn: sqlite3.Connection,
    *,
    busy_timeout_ms: int = DEFAULT_BUSY_TIMEOUT_MS,
    enable_wal: bool = True,
) -> None:
    """Apply connection-level safety settings."""

    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute(f"PRAGMA busy_timeout = {int(busy_timeout_ms)}")
    if enable_wal:
        try:
            conn.execute("PRAGMA journal_mode = WAL")
        except sqlite3.Error as exc:
            logger.warning("Unable to enable WAL journal mode: %s", exc)


def initialize_database(
    db_path: str | os.PathLike[str] | None = None,
    *,
    busy_timeout_ms: int = DEFAULT_BUSY_TIMEOUT_MS,
    enable_wal: bool = True,
) -> Path:
    """Create or migrate the local SQLite database.

    This function is idempotent and creates missing parent directories.
    """

    resolved = resolve_db_path(db_path)
    try:
        resolved.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(
            resolved,
            timeout=max(busy_timeout_ms / 1000.0, 0.1),
            isolation_level=None,
        )
        try:
            configure_connection(
                conn,
                busy_timeout_ms=busy_timeout_ms,
                enable_wal=enable_wal,
            )
            apply_migrations(conn)
        finally:
            conn.close()
    except (OSError, sqlite3.Error) as exc:
        raise DatabaseInitializationError(
            f"Failed to initialize Satellite memory DB at {resolved}: {exc}"
        ) from exc
    return resolved


def connect(
    db_path: str | os.PathLike[str] | None = None,
    *,
    initialize: bool = True,
    busy_timeout_ms: int = DEFAULT_BUSY_TIMEOUT_MS,
    enable_wal: bool = True,
) -> sqlite3.Connection:
    """Open a configured SQLite connection."""

    resolved = resolve_db_path(db_path)
    if initialize:
        initialize_database(
            resolved,
            busy_timeout_ms=busy_timeout_ms,
            enable_wal=enable_wal,
        )
    try:
        conn = sqlite3.connect(
            resolved,
            timeout=max(busy_timeout_ms / 1000.0, 0.1),
            isolation_level=None,
        )
        configure_connection(
            conn,
            busy_timeout_ms=busy_timeout_ms,
            enable_wal=enable_wal,
        )
        return conn
    except sqlite3.Error as exc:
        raise DatabaseOperationError(
            f"Failed to open Satellite memory DB at {resolved}: {exc}"
        ) from exc


@contextmanager
def open_database(
    db_path: str | os.PathLike[str] | None = None,
    *,
    initialize: bool = True,
    busy_timeout_ms: int = DEFAULT_BUSY_TIMEOUT_MS,
    enable_wal: bool = True,
) -> Iterator[sqlite3.Connection]:
    conn = connect(
        db_path,
        initialize=initialize,
        busy_timeout_ms=busy_timeout_ms,
        enable_wal=enable_wal,
    )
    try:
        yield conn
    finally:
        conn.close()


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[None]:
    """Run a write block in a transaction with rollback on failure."""

    if conn.in_transaction:
        yield
        return

    conn.execute("BEGIN")
    try:
        yield
    except Exception:
        conn.execute("ROLLBACK")
        raise
    else:
        conn.execute("COMMIT")
