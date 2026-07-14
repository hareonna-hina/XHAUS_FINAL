"""Lightweight, idempotent SQLite migrations for Satellite memory."""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass

from .models import utc_now_iso
from .schema import INITIAL_SCHEMA_STATEMENTS, SCHEMA_VERSION_TABLE


@dataclass(frozen=True, slots=True)
class Migration:
    version: int
    description: str
    statements: tuple[str, ...]


MIGRATIONS: tuple[Migration, ...] = (
    Migration(
        version=1,
        description="initial Satellite behavior memory schema",
        statements=INITIAL_SCHEMA_STATEMENTS,
    ),
)


def ensure_schema_version_table(conn: sqlite3.Connection) -> None:
    conn.execute(SCHEMA_VERSION_TABLE)


def get_schema_version(conn: sqlite3.Connection) -> int:
    ensure_schema_version_table(conn)
    row = conn.execute("SELECT MAX(version) AS version FROM schema_version").fetchone()
    if row is None:
        return 0
    version = row["version"] if isinstance(row, sqlite3.Row) else row[0]
    return int(version or 0)


def apply_migrations(conn: sqlite3.Connection) -> int:
    """Apply all pending migrations and return the final schema version."""

    ensure_schema_version_table(conn)
    current_version = get_schema_version(conn)
    for migration in MIGRATIONS:
        if migration.version <= current_version:
            continue
        conn.execute("BEGIN")
        try:
            for statement in migration.statements:
                conn.execute(statement)
            conn.execute(
                """
                INSERT INTO schema_version(version, applied_at, description)
                VALUES (?, ?, ?)
                """,
                (migration.version, utc_now_iso(), migration.description),
            )
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise
        current_version = migration.version
    return current_version
