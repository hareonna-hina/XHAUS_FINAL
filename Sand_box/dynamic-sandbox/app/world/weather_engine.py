# -*- coding: utf-8 -*-
"""天气演化：Open-Meteo 预报索引 + 本地马尔可夫降级。

被 events.evolve_weather 调用；调用方需持 world.lock。
"""

from __future__ import annotations

import os

from app import config
from app.providers.amap import ProviderUnavailable
from app.world.state import WorldState


def weather_coords(world: WorldState) -> tuple[float, float]:
    """默认商圈坐标，供 Open-Meteo 拉预报。"""
    area_name = world.scripted_overrides.get("weather_area") or config.WEATHER_DEFAULT_AREA
    resolved, _ = world.resolve_area(area_name)
    resolved = resolved or config.WEATHER_DEFAULT_AREA
    a = world.areas.get(resolved)
    if a is not None:
        return a.lat, a.lon
    return 39.997, 116.474


def evolve_weather_mock(world: WorldState) -> None:
    """本地马尔可夫 + 高斯游走（原 evolve_weather 逻辑）。"""
    w = world.weather
    prev_code = w.weather_code

    drift = {"warming": 0.3, "cooling": -0.3}.get(w.trend, 0.0)
    w.temperature += world.rng.gauss(drift, config.TEMP_STEP_SIGMA)
    w.temperature = max(config.TEMP_MIN, min(config.TEMP_MAX, w.temperature))

    w.humidity = int(max(config.HUMIDITY_MIN, min(config.HUMIDITY_MAX,
                     w.humidity + world.rng.gauss(0, config.HUMIDITY_STEP_SIGMA))))
    w.wind_speed = max(config.WIND_MIN, min(config.WIND_MAX,
                     w.wind_speed + world.rng.gauss(0, config.WIND_STEP_SIGMA)))

    table = config.WEATHER_MARKOV.get(prev_code)
    if table:
        codes = [c for c, _ in table]
        weights = [p for _, p in table]
        w.weather_code = world.rng.choices(codes, weights=weights, k=1)[0]

    if w.weather_code in config.RAINY_CODES:
        w.humidity = max(w.humidity, world.rng.randint(70, 95))
    w.apparent_temperature = round(
        w.temperature - (w.wind_speed * 0.05) - (max(0, w.humidity - 60) * 0.02), 1)

    w.is_raining = w.weather_code in config.RAINY_CODES

    if world.rng.random() < 0.15:
        w.trend = world.rng.choice(["warming", "cooling", "stable"])

    w.source = "sandbox"
    w.provider_error = None


def emit_weather_edges(world: WorldState, prev_raining: bool) -> None:
    """下雨跨边界 → weather.changed 事件。"""
    from app.world.events import push_event

    w = world.weather
    if w.is_raining and not prev_raining:
        push_event(world, "weather.changed", {"kind": "weather", "area": "全城"},
                   {"weather_code": w.weather_code, "is_raining": True,
                    "temperature": round(w.temperature, 1)},
                   "🌧️ 开始下雨了，已为你联动调整出行与户外安排",
                   severity="notice")
    elif (not w.is_raining) and prev_raining:
        push_event(world, "weather.changed", {"kind": "weather", "area": "全城"},
                   {"weather_code": w.weather_code, "is_raining": False,
                    "temperature": round(w.temperature, 1)},
                   "🌤️ 雨停了，户外场所恢复推荐",
                   severity="notice")


def evolve_weather(world: WorldState) -> None:
    """天气低频刷新：Open-Meteo 按 sim_now 索引，失败则 hybrid 降级马尔可夫。

    若 weather_locked（inject rain/clear）则跳过自然演化。
    """
    if world.scripted_overrides.get("weather_locked"):
        return
    if world.tick_count % config.WEATHER_TICK_EVERY != 0:
        return

    w = world.weather
    prev_raining = w.is_raining
    mode = os.environ.get("SANDBOX_WEATHER_MODE", config.WEATHER_PROVIDER_MODE).strip().lower()

    if mode == "mock":
        evolve_weather_mock(world)
    else:
        try:
            from app.providers.open_meteo import apply_forecast_at_sim, open_meteo_client
            lat, lon = weather_coords(world)
            forecast = open_meteo_client.fetch_forecast(lat, lon)
            apply_forecast_at_sim(world, forecast)
        except ProviderUnavailable as exc:
            if mode == "real":
                w.provider_error = str(exc)
                return
            evolve_weather_mock(world)
            w.provider_error = str(exc)

    emit_weather_edges(world, prev_raining)
