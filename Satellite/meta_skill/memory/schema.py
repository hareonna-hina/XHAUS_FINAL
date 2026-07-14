"""SQLite schema declarations for Satellite's local behavior memory."""

from __future__ import annotations

SCHEMA_VERSION = 1

SCHEMA_VERSION_TABLE = """
CREATE TABLE IF NOT EXISTS schema_version (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL,
    description TEXT NOT NULL
)
"""

INITIAL_SCHEMA_STATEMENTS: tuple[str, ...] = (
    """
    CREATE TABLE IF NOT EXISTS interaction_events (
        event_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        user_intent TEXT NOT NULL DEFAULT '',
        task_type TEXT NOT NULL DEFAULT '',
        project_id TEXT,
        input_summary TEXT NOT NULL DEFAULT '',
        output_summary TEXT NOT NULL DEFAULT '',
        result_status TEXT NOT NULL DEFAULT 'unknown',
        source TEXT NOT NULL DEFAULT 'unknown',
        privacy_level TEXT NOT NULL DEFAULT 'normal',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS tool_events (
        event_id TEXT PRIMARY KEY,
        interaction_id TEXT NOT NULL,
        sequence_index INTEGER NOT NULL,
        tool_name TEXT NOT NULL,
        tool_action TEXT NOT NULL DEFAULT '',
        arguments_summary TEXT NOT NULL DEFAULT '',
        result_summary TEXT NOT NULL DEFAULT '',
        started_at TEXT NOT NULL,
        finished_at TEXT,
        success INTEGER NOT NULL DEFAULT 0,
        error_type TEXT NOT NULL DEFAULT '',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        FOREIGN KEY (interaction_id)
            REFERENCES interaction_events(event_id)
            ON DELETE RESTRICT
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS project_contexts (
        project_id TEXT PRIMARY KEY,
        project_name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        keywords_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'observed',
        current_stage TEXT NOT NULL DEFAULT '',
        first_seen_at TEXT NOT NULL,
        last_active_at TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.0,
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        metadata_json TEXT NOT NULL DEFAULT '{}'
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS preference_facts (
        fact_id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        fact TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.0,
        frequency INTEGER NOT NULL DEFAULT 1,
        first_seen_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'unknown',
        confirmed_by_user INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        metadata_json TEXT NOT NULL DEFAULT '{}'
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS workflow_patterns (
        pattern_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        trigger_intents_json TEXT NOT NULL DEFAULT '[]',
        tool_sequence_json TEXT NOT NULL DEFAULT '[]',
        input_pattern_json TEXT NOT NULL DEFAULT '{}',
        output_pattern_json TEXT NOT NULL DEFAULT '{}',
        frequency INTEGER NOT NULL DEFAULT 0,
        success_rate REAL NOT NULL DEFAULT 0.0,
        last_seen_at TEXT NOT NULL,
        confidence REAL NOT NULL DEFAULT 0.0,
        covered_by_skill INTEGER NOT NULL DEFAULT 0,
        metadata_json TEXT NOT NULL DEFAULT '{}'
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS skill_candidates (
        candidate_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        problem TEXT NOT NULL,
        evidence_ids_json TEXT NOT NULL DEFAULT '[]',
        frequency INTEGER NOT NULL DEFAULT 0,
        estimated_value REAL NOT NULL DEFAULT 0.0,
        existing_skill_match TEXT NOT NULL DEFAULT '',
        score REAL NOT NULL DEFAULT 0.0,
        status TEXT NOT NULL DEFAULT 'candidate',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS skill_usage_events (
        usage_id TEXT PRIMARY KEY,
        skill_name TEXT NOT NULL,
        skill_version TEXT NOT NULL DEFAULT '',
        trigger_reason TEXT NOT NULL DEFAULT '',
        task_id TEXT NOT NULL DEFAULT '',
        success INTEGER NOT NULL DEFAULT 0,
        user_modified_result INTEGER NOT NULL DEFAULT 0,
        user_retried INTEGER NOT NULL DEFAULT 0,
        fallback_used INTEGER NOT NULL DEFAULT 0,
        error_type TEXT NOT NULL DEFAULT '',
        duration REAL NOT NULL DEFAULT 0.0,
        timestamp TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
    )
    """,
    """
    CREATE TABLE IF NOT EXISTS skill_eval_runs (
        eval_id TEXT PRIMARY KEY,
        skill_name TEXT NOT NULL,
        skill_version TEXT NOT NULL DEFAULT '',
        test_case_id TEXT NOT NULL DEFAULT '',
        expected_result TEXT NOT NULL DEFAULT '',
        actual_result TEXT NOT NULL DEFAULT '',
        score REAL NOT NULL DEFAULT 0.0,
        failure_reason TEXT NOT NULL DEFAULT '',
        timestamp TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}'
    )
    """,
    "CREATE INDEX IF NOT EXISTS idx_interaction_events_session_id ON interaction_events(session_id)",
    "CREATE INDEX IF NOT EXISTS idx_interaction_events_timestamp ON interaction_events(timestamp)",
    "CREATE INDEX IF NOT EXISTS idx_interaction_events_project_id ON interaction_events(project_id)",
    "CREATE INDEX IF NOT EXISTS idx_tool_events_interaction_id ON tool_events(interaction_id)",
    "CREATE INDEX IF NOT EXISTS idx_tool_events_interaction_sequence ON tool_events(interaction_id, sequence_index)",
    "CREATE INDEX IF NOT EXISTS idx_tool_events_tool_name ON tool_events(tool_name)",
    "CREATE INDEX IF NOT EXISTS idx_project_contexts_last_active_at ON project_contexts(last_active_at)",
    "CREATE INDEX IF NOT EXISTS idx_preference_facts_category ON preference_facts(category)",
    "CREATE INDEX IF NOT EXISTS idx_workflow_patterns_last_seen_at ON workflow_patterns(last_seen_at)",
    "CREATE INDEX IF NOT EXISTS idx_skill_candidates_status ON skill_candidates(status)",
    "CREATE INDEX IF NOT EXISTS idx_skill_usage_events_skill_name ON skill_usage_events(skill_name)",
    "CREATE INDEX IF NOT EXISTS idx_skill_eval_runs_skill_name ON skill_eval_runs(skill_name)",
)
