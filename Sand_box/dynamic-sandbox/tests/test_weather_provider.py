#!/usr/bin/env python3
"""Phase A — Open-Meteo weather provider tests.

Run from Sand_box/dynamic-sandbox:
  SANDBOX_WEATHER_MODE=mock python3 tests/test_weather_provider.py
"""

from __future__ import annotations

import os
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app import config  # noqa: E402
from app.providers.open_meteo import (  # noqa: E402
    apply_forecast_at_sim,
    daily_slice_from_forecast,
    pick_hourly_index,
)
from app.providers.amap import ProviderUnavailable  # noqa: E402
from app.world.seed import build_world  # noqa: E402
from app.world.weather_engine import evolve_weather  # noqa: E402
from app.world.events import inject_scenario  # noqa: E402


def assert_true(value, message: str) -> None:
    if not value:
        raise AssertionError(message)


FORECAST_FIXTURE = {
    "hourly": {
        "time": [
            "2026-07-06T14:00",
            "2026-07-06T15:00",
            "2026-07-06T16:00",
            "2026-07-06T17:00",
        ],
        "temperature_2m": [28.0, 30.5, 31.0, 22.0],
        "apparent_temperature": [27.0, 29.0, 30.0, 21.0],
        "relative_humidity_2m": [55, 60, 65, 80],
        "wind_speed_10m": [10.0, 12.0, 8.0, 15.0],
        "weather_code": [2, 3, 61, 0],
    },
    "daily": {
        "time": ["2026-07-06", "2026-07-07", "2026-07-08"],
        "weather_code": [2, 61, 0],
        "temperature_2m_max": [32.0, 28.0, 30.0],
        "temperature_2m_min": [20.0, 18.0, 19.0],
    },
}


def test_pick_hourly_index() -> None:
    times = FORECAST_FIXTURE["hourly"]["time"]
    idx = pick_hourly_index(times, datetime.fromisoformat("2026-07-06T15:30"))
    assert_true(idx == 1, f"expected index 1 for 15:30, got {idx}")


def test_apply_forecast_changes_with_sim_now() -> None:
    world = build_world(seed=42, randomize=False)
    world.sim_now = datetime.fromisoformat("2026-07-06T14:30:00")

    apply_forecast_at_sim(world, FORECAST_FIXTURE)
    temp_14 = world.weather.temperature
    code_14 = world.weather.weather_code
    assert_true(world.weather.source == "open-meteo", "source should be open-meteo")

    apply_forecast_at_sim(world, FORECAST_FIXTURE, sim_now=datetime.fromisoformat("2026-07-06T17:15:00"))
    assert_true(world.weather.temperature != temp_14 or world.weather.weather_code != code_14,
                "advancing sim_now should change forecast slice")
    assert_true(world.weather.weather_code == 0, f"17:00 slot should be clear, got {world.weather.weather_code}")
    assert_true(world.weather.temperature == 22.0, f"expected 22.0 at 17:00, got {world.weather.temperature}")


def test_daily_slice_from_forecast() -> None:
    sim = datetime.fromisoformat("2026-07-06T12:00:00")
    daily = daily_slice_from_forecast(FORECAST_FIXTURE["daily"], sim, days=3)
    assert_true(len(daily) == 3, f"expected 3 daily rows, got {len(daily)}")
    assert_true(daily[0]["date"] == "2026-07-06", f"unexpected first day: {daily[0]}")


def test_mock_mode_evolve() -> None:
    prev = os.environ.get("SANDBOX_WEATHER_MODE")
    os.environ["SANDBOX_WEATHER_MODE"] = "mock"
    try:
        world = build_world(seed=99, randomize=False)
        world.tick_count = config.WEATHER_TICK_EVERY
        before = world.weather.weather_code
        evolve_weather(world)
        assert_true(world.weather.source == "sandbox", "mock mode should use sandbox source")
        assert_true(world.weather.provider_error is None, "mock mode should not set provider_error")
        # Markov may or may not change code; at least evolve ran without error
        assert_true(world.weather.weather_code is not None, "weather_code missing after evolve")
        _ = before
    finally:
        if prev is None:
            os.environ.pop("SANDBOX_WEATHER_MODE", None)
        else:
            os.environ["SANDBOX_WEATHER_MODE"] = prev


def test_hybrid_fallback_on_provider_failure() -> None:
    from app.providers import open_meteo

    prev = os.environ.get("SANDBOX_WEATHER_MODE")
    os.environ["SANDBOX_WEATHER_MODE"] = "hybrid"
    original_fetch = open_meteo.open_meteo_client.fetch_forecast

    def _fail(*_args, **_kwargs):
        raise ProviderUnavailable("test offline")

    open_meteo.open_meteo_client.fetch_forecast = _fail  # type: ignore[method-assign]
    try:
        world = build_world(seed=7, randomize=False)
        world.tick_count = config.WEATHER_TICK_EVERY
        evolve_weather(world)
        assert_true(world.weather.source == "sandbox", "hybrid should fall back to sandbox")
        assert_true(world.weather.provider_error is not None, "hybrid should record provider_error")
    finally:
        open_meteo.open_meteo_client.fetch_forecast = original_fetch
        if prev is None:
            os.environ.pop("SANDBOX_WEATHER_MODE", None)
        else:
            os.environ["SANDBOX_WEATHER_MODE"] = prev


def test_inject_rain_blocks_evolve() -> None:
    world = build_world(seed=1, randomize=False)
    result = inject_scenario(world, "rain", {})
    assert_true(result["success"], f"inject rain failed: {result}")
    assert_true(world.weather.is_raining, "should be raining after inject")
    assert_true(world.scripted_overrides.get("weather_locked"), "weather should be locked")

    world.tick_count = config.WEATHER_TICK_EVERY
    for _ in range(5):
        evolve_weather(world)

    assert_true(world.weather.is_raining, "locked rain must survive evolve ticks")
    assert_true(world.weather.weather_code == 61, f"expected code 61, got {world.weather.weather_code}")


def test_weather_payload_includes_source() -> None:
    world = build_world(seed=42, randomize=False)
    payload = world.weather_payload(area="望京")
    assert_true("source" in payload, "weather_payload missing source")
    assert_true("provider_mode" in payload, "weather_payload missing provider_mode")
    assert_true(payload["current"]["weather_code"] == world.weather.weather_code,
                "current weather_code mismatch")


def main() -> None:
    test_pick_hourly_index()
    test_apply_forecast_changes_with_sim_now()
    test_daily_slice_from_forecast()
    test_mock_mode_evolve()
    test_hybrid_fallback_on_provider_failure()
    test_inject_rain_blocks_evolve()
    test_weather_payload_includes_source()
    print("weather provider tests OK")


if __name__ == "__main__":
    main()
