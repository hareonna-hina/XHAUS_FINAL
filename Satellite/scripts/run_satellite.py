#!/usr/bin/env python3
"""Satellite CLI: configuration management and cycle runner."""

from __future__ import annotations

import argparse
import json
import logging
import os
import sys
from pathlib import Path

PACKAGE_ROOT = Path(__file__).resolve().parent.parent
META_SKILL_ROOT = PACKAGE_ROOT / "meta_skill"
sys.path.insert(0, str(PACKAGE_ROOT))
sys.path.insert(0, str(META_SKILL_ROOT))

from config import init_config_file, load_config, run_doctor  # noqa: E402
from config.loader import apply_legacy_env_to_process  # noqa: E402


def _config_show(args: argparse.Namespace) -> int:
    config = load_config(
        config_path=args.config,
        cli_overrides=_cli_overrides(args),
    )
    if args.json:
        payload = {
            "config": config.as_flat_dict(),
            "provenance": config.provenance_dict(),
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        flat = config.as_flat_dict()
        print(f"Config file: {config.config_file_path}")
        print(json.dumps(flat, ensure_ascii=False, indent=2))
        print("\nProvenance (sample):")
        for key in sorted(config.provenance)[:20]:
            item = config.provenance[key]
            print(f"  {key}: {item.value} [{item.source.value}]")
        if len(config.provenance) > 20:
            print(f"  ... and {len(config.provenance) - 20} more")
    return 0


def _config_init(args: argparse.Namespace) -> int:
    try:
        path = init_config_file(args.output, force=args.force)
    except FileExistsError as exc:
        print(str(exc))
        return 1
    print(f"Initialized config at {path}")
    return 0


def _config_doctor(args: argparse.Namespace) -> int:
    report, code = run_doctor(
        config_path=args.config,
        cli_overrides=_cli_overrides(args),
        as_json=args.json,
    )
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(report)
    return code


def _cli_overrides(args: argparse.Namespace) -> dict[str, object]:
    overrides: dict[str, object] = {}
    if getattr(args, "openclaw_workspace", None):
        overrides["paths.openclaw_workspace"] = args.openclaw_workspace
    if getattr(args, "history_days", None) is not None:
        overrides["history.default_days"] = args.history_days
    if getattr(args, "database_path", None):
        overrides["paths.database_path"] = args.database_path
    if getattr(args, "reports_dir", None):
        overrides["paths.reports_dir"] = args.reports_dir
    return overrides


def _run_cycle(args: argparse.Namespace) -> int:
    try:
        config = load_config(
            config_path=args.config,
            cli_overrides=_cli_overrides(args),
        )
    except Exception as exc:  # noqa: BLE001 - preserve CLI configuration exit category.
        logging.getLogger("satellite.cli").error("Configuration initialization failed: %s", exc)
        return 2
    apply_legacy_env_to_process(config)
    if config.config_file_path:
        os.environ["SATELLITE_CONFIG_PATH"] = str(config.config_file_path)

    # Always ensure workspace-local state root exists.
    config.paths.state_dir.mkdir(parents=True, exist_ok=True)

    if config.runtime.cleanup_on_start:
        for directory in (
            config.paths.runs_dir,
            config.paths.reports_dir,
            config.paths.package_reports_dir,
            config.paths.database_path.parent,
        ):
            directory.mkdir(parents=True, exist_ok=True)

    logging.basicConfig(
        level=logging.DEBUG
        if getattr(args, "verbose", False)
        else getattr(logging, config.runtime.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    from lifecycle import LifecycleRunRequest, LifecycleTerminalState, run_lifecycle  # noqa: E402

    hours = args.hours if args.hours is not None else config.history.default_days * 24
    source = args.source or (
        config.history.provider if config.history.provider in {"markdown", "sqlite"} else "markdown"
    )
    memory_dir = Path(args.memory) if args.memory else config.paths.daily_memory_dir
    db_path = Path(args.db) if args.db else config.paths.database_path
    staging_dir = Path(args.staging) if args.staging else config.paths.generated_skill_staging_dir(args.run_id)
    table = args.table
    skills_dir = Path(args.skills_dir) if args.skills_dir else config.paths.skills_install_dir
    identity_path = Path(args.identity) if args.identity else config.paths.cognition_identity_file
    staging_dir.mkdir(parents=True, exist_ok=True)

    provider = args.provider
    registry_dir = Path(args.registry_dir)
    result_file = Path(args.result_file)

    result = run_lifecycle(LifecycleRunRequest(
        run_id=args.run_id,
        config=config,
        hours=hours,
        source=source,
        memory_dir=memory_dir,
        db_path=db_path,
        table=table,
        staging_dir=staging_dir,
        skills_dir=skills_dir,
        registry_dir=registry_dir,
        result_file=result_file,
        identity_path=identity_path,
        provider=provider,
        model=args.model,
        proposal_only=args.proposal_only,
        current_request=args.request or "",
    ))
    print(
        f"Satellite run {result.run_id}: {result.terminal_state.value} "
        f"(stage={result.current_stage}, result={result_file})"
    )
    for warning in result.warnings:
        print(f"Warning: {warning}", file=sys.stderr)
    if result.terminal_state == LifecycleTerminalState.CONFIGURATION_ERROR:
        return 2
    if result.terminal_state == LifecycleTerminalState.FAILED:
        return 1
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Satellite configuration and runner")
    parser.add_argument("--config", help="Path to config.toml (or SATELLITE_CONFIG_PATH)")
    sub = parser.add_subparsers(dest="command", required=True)

    show = sub.add_parser("config", help="Configuration commands")
    show_sub = show.add_subparsers(dest="config_command", required=True)

    show_cmd = show_sub.add_parser("show", help="Show resolved configuration")
    show_cmd.add_argument("--json", action="store_true")
    show_cmd.add_argument("--openclaw-workspace")
    show_cmd.add_argument("--history-days", type=int)
    show_cmd.add_argument("--database-path")
    show_cmd.add_argument("--reports-dir")
    show_cmd.set_defaults(handler=_config_show)

    init_cmd = show_sub.add_parser("init", help="Initialize config.toml from defaults")
    init_cmd.add_argument("--output", help="Destination path")
    init_cmd.add_argument("--force", action="store_true", help="Overwrite existing file")
    init_cmd.set_defaults(handler=_config_init)

    doctor_cmd = show_sub.add_parser("doctor", help="Validate configuration and environment")
    doctor_cmd.add_argument("--json", action="store_true")
    doctor_cmd.add_argument("--openclaw-workspace")
    doctor_cmd.add_argument("--history-days", type=int)
    doctor_cmd.add_argument("--database-path")
    doctor_cmd.add_argument("--reports-dir")
    doctor_cmd.set_defaults(handler=_config_doctor)

    run_cmd = sub.add_parser("run", help="Run Satellite cycle using unified configuration")
    run_cmd.add_argument("--run-id", default="cli-run")
    run_cmd.add_argument("--hours", type=int, default=None)
    run_cmd.add_argument(
        "--source",
        choices=["markdown", "sqlite"],
        default=None,
        help="History source override (default: resolved history.provider or markdown)",
    )
    run_cmd.add_argument("--memory", default=None, help="Override memory markdown directory")
    run_cmd.add_argument("--db", default=None, help="Override sqlite/event db path")
    run_cmd.add_argument("--table", default="interaction_logs")
    run_cmd.add_argument(
        "--provider",
        default=None,
        help="Optional LLM Forge provider override (credentials still come from environment)",
    )
    run_cmd.add_argument(
        "--model",
        default=None,
        help="Optional LLM Forge model override",
    )
    run_cmd.add_argument("--skills-dir", default=None, help="Override live skills directory")
    run_cmd.add_argument("--identity", default=None, help="Override identity file path")
    run_cmd.add_argument("--staging", default=None, help="Override staging directory")
    run_cmd.add_argument(
        "--registry-dir",
        required=True,
        help="Required per-run Registry root (must be isolated by caller/user)",
    )
    run_cmd.add_argument(
        "--result-file",
        required=True,
        help="Required lifecycle result JSON path",
    )
    run_cmd.add_argument("--request", default="", help="Optional current request context")
    run_cmd.add_argument("--proposal-only", action="store_true", help="Stop after producing an installable proposal")
    run_cmd.add_argument("--openclaw-workspace")
    run_cmd.add_argument("--history-days", type=int)
    run_cmd.add_argument("--database-path")
    run_cmd.add_argument("--reports-dir")
    run_cmd.add_argument("-v", "--verbose", action="store_true")
    run_cmd.set_defaults(handler=_run_cycle)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return args.handler(args)


if __name__ == "__main__":
    raise SystemExit(main())
