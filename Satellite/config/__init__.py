"""Unified Satellite configuration package."""

from .defaults import DEFAULT_CONFIG_FILE, PACKAGE_ROOT
from .doctor import format_doctor_report, run_doctor
from .loader import config_file_path, init_config_file, load_config
from .models import ConfigSource, ResolvedValue, SatelliteConfig
from .validator import Severity, ValidationFinding, has_errors, validate_config

__all__ = [
    "ConfigSource",
    "DEFAULT_CONFIG_FILE",
    "PACKAGE_ROOT",
    "ResolvedValue",
    "SatelliteConfig",
    "Severity",
    "ValidationFinding",
    "config_file_path",
    "format_doctor_report",
    "has_errors",
    "init_config_file",
    "load_config",
    "run_doctor",
    "validate_config",
]
