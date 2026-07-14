"""Load and merge Satellite configuration from all sources."""

from __future__ import annotations

import os
import sys
from dataclasses import fields
from pathlib import Path
from typing import Any

from .defaults import (
    DEFAULT_CANDIDATE,
    DEFAULT_COGNITION,
    DEFAULT_CONFIG_FILE,
    DEFAULT_CONTEXT,
    DEFAULT_CREATE_SKILL,
    DEFAULT_DATABASE,
    DEFAULT_EVALUATION,
    DEFAULT_HISTORY,
    DEFAULT_OPENCLAW_WORKSPACE,
    DEFAULT_PATH_TEMPLATES,
    DEFAULT_PRIVACY,
    DEFAULT_PUBLICATION,
    DEFAULT_REPORTING,
    DEFAULT_RUNTIME,
    DEFAULT_SHADOW,
    DEFAULT_SKILL_GENERATION,
    LEGACY_ENV_MAP,
    PACKAGE_ROOT,
)
from .models import (
    CandidateConfig,
    CognitionConfig,
    ConfigSource,
    ContextConfig,
    CreateSkillConfig,
    DatabaseConfig,
    EvaluationConfig,
    HistoryConfig,
    PathConfig,
    PrivacyConfig,
    PublicationConfig,
    ReportingConfig,
    ResolvedValue,
    RuntimeConfig,
    SatelliteConfig,
    ShadowConfig,
    SkillGenerationConfig,
)
from .resolver import (
    coerce_bool,
    coerce_float,
    coerce_int,
    normalize_relative_path,
    resolve_all_paths,
)


SECTION_DEFAULTS: dict[str, dict[str, object]] = {
    "history": DEFAULT_HISTORY,
    "database": DEFAULT_DATABASE,
    "context": DEFAULT_CONTEXT,
    "candidate": DEFAULT_CANDIDATE,
    "create_skill": DEFAULT_CREATE_SKILL,
    "skill_generation": DEFAULT_SKILL_GENERATION,
    "evaluation": DEFAULT_EVALUATION,
    "shadow": DEFAULT_SHADOW,
    "publication": DEFAULT_PUBLICATION,
    "cognition": DEFAULT_COGNITION,
    "reporting": DEFAULT_REPORTING,
    "privacy": DEFAULT_PRIVACY,
    "runtime": DEFAULT_RUNTIME,
}


def _workspace_from_config_path(path: Path | None) -> Path | None:
    if path is None:
        return None
    resolved = path.expanduser().resolve()
    if resolved.parent.name == ".satellite":
        return resolved.parent.parent.resolve()
    return None


def _discover_workspace_from(start: Path) -> Path | None:
    candidate = start.resolve()
    for _ in range(8):
        if (candidate / "skills").is_dir():
            return candidate
        if candidate.parent == candidate:
            break
        candidate = candidate.parent
    return None


def discover_openclaw_workspace(
    config_path: str | Path | None = None,
) -> tuple[Path, ConfigSource]:
    for env_name in ("OPENCLAW_WORKSPACE", "SATELLITE_WORKSPACE"):
        raw = os.environ.get(env_name)
        if raw:
            return Path(raw).expanduser().resolve(), ConfigSource.ENV

    hinted = _workspace_from_config_path(Path(config_path) if config_path else None)
    if hinted is not None:
        return hinted, ConfigSource.AUTO_DISCOVERY

    env_cfg = os.environ.get("SATELLITE_CONFIG_PATH")
    hinted_env = _workspace_from_config_path(Path(env_cfg)) if env_cfg else None
    if hinted_env is not None:
        return hinted_env, ConfigSource.AUTO_DISCOVERY

    # Prefer current working directory (multi-tenant service can chdir per workspace),
    # then fall back to package-root based discovery.
    for start in (Path.cwd(), PACKAGE_ROOT):
        found = _discover_workspace_from(start)
        if found is not None:
            return found, ConfigSource.AUTO_DISCOVERY

    return DEFAULT_OPENCLAW_WORKSPACE.expanduser().resolve(), ConfigSource.DEFAULT


def discover_satellite_skill_dir(workspace: Path) -> tuple[Path, ConfigSource]:
    """Prefer the Satellite package that is actually executing."""

    running = PACKAGE_ROOT.resolve()
    if (running / "SKILL.md").exists() or (running / "meta_skill").is_dir():
        return running, ConfigSource.AUTO_DISCOVERY

    for name in ("Satellite", "satellite"):
        path = workspace / "skills" / name
        if (path / "SKILL.md").exists() or (path / "meta_skill").is_dir():
            return path.resolve(), ConfigSource.AUTO_DISCOVERY

    default = (workspace / "skills" / "Satellite").resolve()
    return default, ConfigSource.DEFAULT


def config_file_path(explicit: str | Path | None = None) -> Path:
    if explicit is not None:
        return Path(explicit).expanduser().resolve()
    env_path = os.environ.get("SATELLITE_CONFIG_PATH")
    if env_path:
        return Path(env_path).expanduser().resolve()
    workspace, _ = discover_openclaw_workspace()
    return (workspace / ".satellite" / "config.toml").resolve()


def _load_toml(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {}
    try:
        import tomllib
    except ModuleNotFoundError:  # pragma: no cover - Python < 3.11
        try:
            import tomli as tomllib  # type: ignore[no-redef]
        except ModuleNotFoundError as exc:
            raise RuntimeError(
                "Reading Satellite TOML config on Python 3.10 requires tomli. "
                "Install it with: python3 -m pip install --user tomli"
            ) from exc
    with path.open("rb") as handle:
        return tomllib.load(handle)


def _merge_section(
    section: str,
    *,
    file_data: dict[str, Any],
    env_overrides: dict[str, tuple[Any, ConfigSource]],
    cli_overrides: dict[str, tuple[Any, ConfigSource]],
    provenance: dict[str, ResolvedValue],
) -> dict[str, Any]:
    merged = dict(SECTION_DEFAULTS.get(section, {}))
    prefix = f"{section}."
    for key, value in file_data.get(section, {}).items():
        merged[key] = value
        provenance[f"{prefix}{key}"] = ResolvedValue(value, ConfigSource.CONFIG_FILE, f"{prefix}{key}")

    for key, (value, source) in env_overrides.items():
        if key.startswith(prefix):
            field_name = key[len(prefix) :]
            merged[field_name] = value
            provenance[key] = ResolvedValue(value, source, key)

    for key, (value, source) in cli_overrides.items():
        if key.startswith(prefix):
            field_name = key[len(prefix) :]
            merged[field_name] = value
            provenance[key] = ResolvedValue(value, source, key)

    return merged


def _collect_env_overrides() -> dict[str, tuple[Any, ConfigSource]]:
    overrides: dict[str, tuple[Any, ConfigSource]] = {}
    mapping = {
        "SATELLITE_HISTORY_DAYS": ("history.default_days", int),
        "SATELLITE_HISTORY_PROVIDER": ("history.provider", str),
        "SATELLITE_DATABASE_FAIL_OPEN": ("database.fail_open", coerce_bool),
        "SATELLITE_CANDIDATE_MIN_FREQUENCY": ("candidate.min_frequency", int),
        "SATELLITE_CANDIDATE_MIN_CONFIDENCE": ("candidate.min_confidence", float),
        "SATELLITE_AUTO_INSTALL": ("skill_generation.auto_install", coerce_bool),
        "SATELLITE_LLM_IMPLEMENTATION_ENABLED": ("skill_generation.llm_implementation_enabled", coerce_bool),
        "SATELLITE_LLM_REQUIRED": ("skill_generation.require_llm_implementation", coerce_bool),
        "SATELLITE_LLM_TIMEOUT_SECONDS": ("skill_generation.llm_timeout_seconds", int),
        "SATELLITE_LLM_MAX_ATTEMPTS": ("skill_generation.llm_max_attempts", int),
        "SATELLITE_LLM_MAX_HISTORICAL_CASES": ("skill_generation.max_historical_cases", int),
        "SATELLITE_ALLOW_NETWORK_EXPORT": ("privacy.allow_network_export", coerce_bool),
        "SATELLITE_AUTO_APPLY": ("cognition.auto_apply", coerce_bool),
        "SATELLITE_REPORTS_DIR": ("paths.reports_dir", str),
        "SATELLITE_PACKAGE_REPORTS_DIR": ("paths.package_reports_dir", str),
        "OPENCLAW_WORKSPACE": ("paths.openclaw_workspace", str),
        "SATELLITE_MEMORY_DB_PATH": ("paths.database_path", str),
        "SATELLITE_EXPLANATION_REPORT_DIR": ("paths.reports_dir", str),
        "SATELLITE_ENABLE_CREATE_SKILL_FORGE": ("create_skill.enabled", coerce_bool),
        "MAX_FORGE_REPAIR_ATTEMPTS": ("create_skill.max_repair_attempts", int),
    }
    for env_name, (key, caster) in mapping.items():
        raw = os.environ.get(env_name)
        if raw is None:
            continue
        try:
            value = caster(raw) if caster is not coerce_bool else coerce_bool(raw)
        except (TypeError, ValueError):
            value = raw
        overrides[key] = (value, ConfigSource.ENV)
    return overrides


def _build_dataclass(cls: type, data: dict[str, Any]) -> Any:
    kwargs: dict[str, Any] = {}
    for f in fields(cls):
        if f.name in data:
            kwargs[f.name] = data[f.name]
    return cls(**kwargs)


def load_config(
    *,
    config_path: str | Path | None = None,
    cli_overrides: dict[str, Any] | None = None,
) -> SatelliteConfig:
    """Load Satellite configuration with priority CLI > ENV > file > auto > default."""

    provenance: dict[str, ResolvedValue] = {}
    resolved_config_path = config_file_path(config_path)
    file_data = _load_toml(resolved_config_path)
    if file_data:
        provenance["config_file_path"] = ResolvedValue(
            str(resolved_config_path), ConfigSource.CONFIG_FILE, "config_file_path"
        )
    else:
        provenance["config_file_path"] = ResolvedValue(
            str(resolved_config_path), ConfigSource.DEFAULT, "config_file_path"
        )

    env_overrides = _collect_env_overrides()
    cli_map: dict[str, tuple[Any, ConfigSource]] = {}
    if cli_overrides:
        for key, value in cli_overrides.items():
            if value is not None:
                cli_map[key] = (value, ConfigSource.CLI)

    # Paths: merge templates then resolve.
    path_templates = dict(DEFAULT_PATH_TEMPLATES)
    for key, value in file_data.get("paths", {}).items():
        path_templates[key] = str(value)
        provenance[f"paths.{key}"] = ResolvedValue(value, ConfigSource.CONFIG_FILE, f"paths.{key}")

    for key, (value, source) in env_overrides.items():
        if key.startswith("paths."):
            field_name = key.split(".", 1)[1]
            path_templates[field_name] = str(value)
            provenance[key] = ResolvedValue(value, source, key)

    for key, (value, source) in cli_map.items():
        if key.startswith("paths."):
            field_name = key.split(".", 1)[1]
            path_templates[field_name] = str(value)
            provenance[key] = ResolvedValue(value, source, key)

    def _path_explicit(name: str) -> bool:
        return (
            name in file_data.get("paths", {})
            or f"paths.{name}" in env_overrides
            or f"paths.{name}" in cli_map
        )

    workspace_cli = cli_map.get("paths.openclaw_workspace")
    workspace_env = env_overrides.get("paths.openclaw_workspace")
    workspace: Path | None
    if workspace_cli:
        workspace = Path(str(workspace_cli[0])).expanduser().resolve()
        path_templates["openclaw_workspace"] = str(workspace)
        provenance["paths.openclaw_workspace"] = ResolvedValue(
            workspace, ConfigSource.CLI, "paths.openclaw_workspace"
        )
    elif workspace_env:
        workspace = Path(str(workspace_env[0])).expanduser().resolve()
        path_templates["openclaw_workspace"] = str(workspace)
        provenance["paths.openclaw_workspace"] = ResolvedValue(
            workspace, ConfigSource.ENV, "paths.openclaw_workspace"
        )
    elif "openclaw_workspace" in file_data.get("paths", {}):
        workspace = None
    else:
        workspace, ws_source = discover_openclaw_workspace(resolved_config_path)
        path_templates["openclaw_workspace"] = str(workspace)
        provenance["paths.openclaw_workspace"] = ResolvedValue(
            workspace, ws_source, "paths.openclaw_workspace"
        )

    if not _path_explicit("satellite_skill_dir"):
        ws_for_skill = workspace or Path(path_templates["openclaw_workspace"]).expanduser().resolve()
        skill_dir, skill_source = discover_satellite_skill_dir(ws_for_skill)
        path_templates["satellite_skill_dir"] = str(skill_dir)
        provenance["paths.satellite_skill_dir"] = ResolvedValue(
            skill_dir, skill_source, "paths.satellite_skill_dir"
        )

    resolved_paths = resolve_all_paths(path_templates, base_workspace=workspace)

    for key, path in resolved_paths.items():
        provenance.setdefault(f"paths.{key}", ResolvedValue(path, ConfigSource.DEFAULT, f"paths.{key}"))

    from dataclasses import fields as dc_fields

    path_field_names = {f.name for f in dc_fields(PathConfig)}
    paths = PathConfig(**{k: v for k, v in resolved_paths.items() if k in path_field_names})

    history_data = _merge_section("history", file_data=file_data, env_overrides=env_overrides, cli_overrides=cli_map, provenance=provenance)
    database_data = _merge_section("database", file_data=file_data, env_overrides=env_overrides, cli_overrides=cli_map, provenance=provenance)
    context_data = _merge_section("context", file_data=file_data, env_overrides=env_overrides, cli_overrides=cli_map, provenance=provenance)
    candidate_data = _merge_section("candidate", file_data=file_data, env_overrides=env_overrides, cli_overrides=cli_map, provenance=provenance)
    create_skill_data = _merge_section("create_skill", file_data=file_data, env_overrides=env_overrides, cli_overrides=cli_map, provenance=provenance)
    skill_gen_data = _merge_section("skill_generation", file_data=file_data, env_overrides=env_overrides, cli_overrides=cli_map, provenance=provenance)
    evaluation_data = _merge_section("evaluation", file_data=file_data, env_overrides=env_overrides, cli_overrides=cli_map, provenance=provenance)
    shadow_data = _merge_section("shadow", file_data=file_data, env_overrides=env_overrides, cli_overrides=cli_map, provenance=provenance)
    publication_data = _merge_section("publication", file_data=file_data, env_overrides=env_overrides, cli_overrides=cli_map, provenance=provenance)
    cognition_data = _merge_section("cognition", file_data=file_data, env_overrides=env_overrides, cli_overrides=cli_map, provenance=provenance)
    reporting_data = _merge_section("reporting", file_data=file_data, env_overrides=env_overrides, cli_overrides=cli_map, provenance=provenance)
    privacy_data = _merge_section("privacy", file_data=file_data, env_overrides=env_overrides, cli_overrides=cli_map, provenance=provenance)
    runtime_data = _merge_section("runtime", file_data=file_data, env_overrides=env_overrides, cli_overrides=cli_map, provenance=provenance)

    create_skill_path_raw = create_skill_data.get("path", str(paths.create_skill_dir))
    if isinstance(create_skill_path_raw, str) and "${" in create_skill_path_raw:
        create_skill_path = resolve_all_paths(
            {**path_templates, "create_skill_dir": path_templates.get("create_skill_dir", str(paths.create_skill_dir))},
            base_workspace=paths.openclaw_workspace,
        ).get("create_skill_dir", paths.create_skill_dir)
        if create_skill_path_raw != "${paths.create_skill_dir}":
            from .resolver import resolve_path_reference

            create_skill_path = resolve_path_reference(create_skill_path_raw, resolved_paths)
    else:
        create_skill_path = normalize_relative_path(str(create_skill_path_raw), base=paths.openclaw_workspace)

    create_skill_data["path"] = create_skill_path

    return SatelliteConfig(
        paths=paths,
        history=_build_dataclass(HistoryConfig, history_data),
        database=_build_dataclass(DatabaseConfig, database_data),
        context=_build_dataclass(ContextConfig, context_data),
        candidate=_build_dataclass(CandidateConfig, candidate_data),
        create_skill=_build_dataclass(CreateSkillConfig, create_skill_data),
        skill_generation=_build_dataclass(SkillGenerationConfig, skill_gen_data),
        evaluation=_build_dataclass(EvaluationConfig, evaluation_data),
        shadow=_build_dataclass(ShadowConfig, shadow_data),
        publication=_build_dataclass(PublicationConfig, publication_data),
        cognition=_build_dataclass(CognitionConfig, cognition_data),
        reporting=_build_dataclass(ReportingConfig, reporting_data),
        privacy=_build_dataclass(PrivacyConfig, privacy_data),
        runtime=_build_dataclass(RuntimeConfig, runtime_data),
        config_file_path=resolved_config_path,
        provenance=provenance,
    )


def init_config_file(
    target: str | Path | None = None,
    *,
    force: bool = False,
) -> Path:
    """Write a starter config.toml from the packaged default template."""

    destination = Path(target).expanduser().resolve() if target else config_file_path()
    if destination.exists() and not force:
        raise FileExistsError(f"Config file already exists: {destination}")

    template = PACKAGE_ROOT / "config" / "satellite.default.toml"
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(template.read_text(encoding="utf-8"), encoding="utf-8")
    return destination


def apply_legacy_env_to_process(config: SatelliteConfig) -> None:
    """Optional: expose resolved paths via legacy env for older modules."""

    os.environ.setdefault("OPENCLAW_WORKSPACE", str(config.paths.openclaw_workspace))
    os.environ.setdefault("SATELLITE_MEMORY_DB_PATH", str(config.paths.database_path))
