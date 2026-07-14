"""Semantic version helpers for Skill lifecycle management."""

from __future__ import annotations

import re
from dataclasses import dataclass


SEMVER_RE = re.compile(r"^(\d+)\.(\d+)\.(\d+)$")


@dataclass(frozen=True, slots=True)
class SemVer:
    major: int
    minor: int
    patch: int

    @classmethod
    def parse(cls, version: str) -> "SemVer":
        match = SEMVER_RE.fullmatch(version.strip())
        if not match:
            raise ValueError(f"version must be semver: {version!r}")
        return cls(*(int(part) for part in match.groups()))

    def bump(self, change_type: str) -> "SemVer":
        change = change_type.upper()
        if change == "PATCH":
            return SemVer(self.major, self.minor, self.patch + 1)
        if change == "MINOR":
            return SemVer(self.major, self.minor + 1, 0)
        if change == "MAJOR":
            return SemVer(self.major + 1, 0, 0)
        raise ValueError("change_type must be PATCH, MINOR, or MAJOR")

    def __str__(self) -> str:
        return f"{self.major}.{self.minor}.{self.patch}"


def bump_version(version: str, change_type: str = "PATCH") -> str:
    return str(SemVer.parse(version).bump(change_type))


def compare_versions(left: str, right: str) -> int:
    l = SemVer.parse(left)
    r = SemVer.parse(right)
    if (l.major, l.minor, l.patch) < (r.major, r.minor, r.patch):
        return -1
    if (l.major, l.minor, l.patch) > (r.major, r.minor, r.patch):
        return 1
    return 0
