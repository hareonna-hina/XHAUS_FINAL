"""Configurable confidence and time-decay rules for context inference."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from math import exp
from typing import Iterable


@dataclass(frozen=True, slots=True)
class ConfidenceDecayConfig:
    current_focus_window_days: int = 3
    project_merge_threshold: float = 0.82
    current_half_life_days: float = 2.0
    interest_half_life_days: float = 45.0
    habit_half_life_days: float = 21.0
    project_half_life_days: float = 14.0
    explicit_confirmation_boost: float = 0.25
    explicit_rejection_confidence: float = 1.0
    stable_interest_threshold: float = 0.65
    stable_interest_min_frequency: int = 3
    emerging_interest_threshold: float = 0.38
    stable_habit_threshold: float = 0.62
    stable_habit_min_frequency: int = 2
    preference_write_threshold: float = 0.68
    low_confidence_threshold: float = 0.5


DEFAULT_DECAY_CONFIG = ConfidenceDecayConfig()


def parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    text = str(value).strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def days_since(value: str | None, *, now: datetime | None = None) -> float:
    parsed = parse_time(value)
    if parsed is None:
        return 9999.0
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    return max((now.astimezone(timezone.utc) - parsed).total_seconds() / 86400.0, 0.0)


def recency_weight(
    value: str | None,
    *,
    half_life_days: float,
    now: datetime | None = None,
) -> float:
    if half_life_days <= 0:
        return 0.0
    age = days_since(value, now=now)
    return 0.5 ** (age / half_life_days)


def frequency_weight(frequency: int, *, saturation: float = 4.0) -> float:
    if frequency <= 0:
        return 0.0
    return 1.0 - exp(-float(frequency) / saturation)


def confidence_from_observations(
    *,
    frequency: int,
    last_seen_at: str | None,
    kind: str,
    explicit_confirmed: bool = False,
    explicit_rejected: bool = False,
    depth: float = 0.0,
    user_initiated_ratio: float = 1.0,
    project_association: float = 0.0,
    config: ConfidenceDecayConfig = DEFAULT_DECAY_CONFIG,
    now: datetime | None = None,
) -> float:
    if explicit_rejected:
        return config.explicit_rejection_confidence

    half_life = {
        "current": config.current_half_life_days,
        "interest": config.interest_half_life_days,
        "habit": config.habit_half_life_days,
        "project": config.project_half_life_days,
        "preference": config.habit_half_life_days,
    }.get(kind, config.interest_half_life_days)

    freq_score = frequency_weight(frequency)
    recency_score = recency_weight(last_seen_at, half_life_days=half_life, now=now)
    base = (
        0.45 * freq_score
        + 0.25 * recency_score
        + 0.12 * min(max(depth, 0.0), 1.0)
        + 0.10 * min(max(user_initiated_ratio, 0.0), 1.0)
        + 0.08 * min(max(project_association, 0.0), 1.0)
    )
    if explicit_confirmed:
        base += config.explicit_confirmation_boost
    return round(min(max(base, 0.0), 1.0), 3)


def average(values: Iterable[float]) -> float:
    values = list(values)
    if not values:
        return 0.0
    return sum(values) / len(values)
