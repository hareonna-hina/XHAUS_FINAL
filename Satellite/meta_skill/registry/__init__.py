"""Skill Registry, versioning, activation, and rollback for Satellite."""

from .activation_manager import ActivationResult, activate_skill, disable_skill
from .installer import InstallPolicy, InstallResult, install_skill_package
from .rollback_manager import RollbackResult, rollback_skill
from .skill_matcher import RegistrySkillMatch, match_registry_skills
from .skill_registry import (
    REGISTRY_STATUSES,
    RegistryCorruptionError,
    SkillRegistry,
    SkillRegistryEntry,
    default_registry_path,
    default_registry_root,
)
from .version_manager import SemVer, bump_version, compare_versions

__all__ = [
    "ActivationResult",
    "InstallPolicy",
    "InstallResult",
    "REGISTRY_STATUSES",
    "RegistryCorruptionError",
    "RegistrySkillMatch",
    "RollbackResult",
    "SemVer",
    "SkillRegistry",
    "SkillRegistryEntry",
    "activate_skill",
    "bump_version",
    "compare_versions",
    "default_registry_path",
    "default_registry_root",
    "disable_skill",
    "install_skill_package",
    "match_registry_skills",
    "rollback_skill",
]
