"""Path and value resolution for Satellite configuration."""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any

REF_PATTERN = re.compile(r"\$\{paths\.([a-z_]+)\}")
ENV_VAR_PATTERN = re.compile(r"\$\{([A-Z][A-Z0-9_]*)\}")


class ConfigResolutionError(ValueError):
    """Raised when a configuration value cannot be resolved."""


def expand_user(value: str) -> str:
    return os.path.expanduser(value)


def expand_env_vars(value: str) -> str:
    def repl(match: re.Match[str]) -> str:
        name = match.group(1)
        return os.environ.get(name, match.group(0))

    return ENV_VAR_PATTERN.sub(repl, value)


def resolve_path_reference(
    raw: str,
    path_values: dict[str, Path],
    *,
    _stack: tuple[str, ...] = (),
) -> Path:
    text = expand_env_vars(expand_user(raw.strip()))
    if "${" not in text:
        path = Path(text)
        return path if path.is_absolute() else path

    match = REF_PATTERN.search(text)
    if not match:
        path = Path(text)
        return path.resolve() if path.is_absolute() else path

    key = match.group(1)
    if key in _stack:
        chain = " -> ".join((*_stack, key))
        raise ConfigResolutionError(f"Circular path reference: {chain}")

    if key not in path_values:
        raise ConfigResolutionError(f"Unknown path reference: paths.{key}")

    base = path_values[key]
    suffix = text[match.end() :]
    if suffix.startswith("/"):
        suffix = suffix[1:]
    combined = str(base / suffix) if suffix else str(base)
    return resolve_path_reference(
        combined,
        path_values,
        _stack=(*_stack, key),
    )


def resolve_all_paths(
    templates: dict[str, str],
    *,
    base_workspace: Path | None = None,
) -> dict[str, Path]:
    """Resolve ${paths.xxx} references in dependency order."""

    values: dict[str, Path] = {}
    if base_workspace is not None:
        values["openclaw_workspace"] = base_workspace.resolve()

    pending = dict(templates)
    max_rounds = len(pending) + 1
    for _ in range(max_rounds):
        progressed = False
        for key, raw in list(pending.items()):
            try:
                if "${paths." in raw and not all(
                    ref in values for ref in REF_PATTERN.findall(raw)
                ):
                    continue
                values[key] = resolve_path_reference(raw, values).resolve()
                del pending[key]
                progressed = True
            except ConfigResolutionError:
                continue
        if not pending:
            break
        if not progressed:
            missing = ", ".join(f"paths.{k}" for k in pending)
            raise ConfigResolutionError(f"Unable to resolve path keys: {missing}")
    return values


def normalize_relative_path(raw: str | Path, *, base: Path) -> Path:
    path = Path(expand_user(str(raw)))
    if path.is_absolute():
        return path.resolve()
    return (base / path).resolve()


def is_within(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except ValueError:
        return False


def coerce_bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    text = str(value).strip().lower()
    if text in {"1", "true", "yes", "on"}:
        return True
    if text in {"0", "false", "no", "off"}:
        return False
    raise ValueError(f"Cannot coerce {value!r} to bool")


def coerce_int(value: Any, *, key: str) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{key} must be an integer") from exc
    return parsed


def coerce_float(value: Any, *, key: str) -> float:
    try:
        parsed = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{key} must be a number") from exc
    return parsed
