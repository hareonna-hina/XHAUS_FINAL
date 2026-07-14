# -*- coding: utf-8 -*-
"""Open-Meteo Forecast API 适配器。

按 world.sim_now 索引 hourly 预报，写回 WeatherState；失败时由 weather_engine 降级本地马尔可夫。
"""

from __future__ import annotations

import json
import os
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from app import config
from app.providers.amap import ProviderUnavailable


@dataclass
class _CacheEntry:
    lat: float
    lon: float
    expires_at: float
    payload: dict[str, Any]


class OpenMeteoClient:
    """stdlib-only Open-Meteo client with in-memory cache keyed by lat/lon."""

    def __init__(self) -> None:
        self.mode = os.environ.get("SANDBOX_WEATHER_MODE", config.WEATHER_PROVIDER_MODE).strip().lower()
        self._cache: _CacheEntry | None = None

    def fetch_forecast(self, lat: float, lon: float, *, force: bool = False) -> dict[str, Any]:
        """拉取（或命中缓存）Open-Meteo 预报 JSON。"""
        now = time.time()
        if (
            not force
            and self._cache is not None
            and self._cache.expires_at > now
            and abs(self._cache.lat - lat) < 1e-4
            and abs(self._cache.lon - lon) < 1e-4
        ):
            return self._cache.payload

        params = {
            "latitude": f"{lat:.4f}",
            "longitude": f"{lon:.4f}",
            "timezone": config.SIM_TIMEZONE,
            "forecast_days": max(config.WEATHER_FORECAST_DAYS, 2),
            "hourly": ",".join([
                "temperature_2m",
                "apparent_temperature",
                "relative_humidity_2m",
                "wind_speed_10m",
                "weather_code",
            ]),
            "daily": ",".join([
                "weather_code",
                "temperature_2m_max",
                "temperature_2m_min",
            ]),
        }
        query = urllib.parse.urlencode(params)
        url = f"{config.OPEN_METEO_BASE_URL}?{query}"
        req = urllib.request.Request(url, headers={"Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=config.OPEN_METEO_TIMEOUT_SECONDS) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
        except OSError as exc:
            raise ProviderUnavailable(f"Open-Meteo 网络失败: {exc}") from exc

        try:
            data = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ProviderUnavailable("Open-Meteo 返回非 JSON") from exc

        hourly = data.get("hourly") or {}
        daily = data.get("daily") or {}
        if not hourly.get("time") or not daily.get("time"):
            raise ProviderUnavailable("Open-Meteo 响应缺少 hourly/daily")

        self._cache = _CacheEntry(
            lat=lat,
            lon=lon,
            expires_at=now + config.WEATHER_CACHE_TTL_SECONDS,
            payload=data,
        )
        return data


def pick_hourly_index(times: list[str], sim_now: datetime) -> int:
    """取与 sim_now 最近的小时索引（按整点比较）。"""
    if not times:
        return 0
    target = sim_now.replace(minute=0, second=0, microsecond=0)
    best_i = 0
    best_delta = float("inf")
    for i, t in enumerate(times):
        try:
            dt = datetime.fromisoformat(t)
        except ValueError:
            continue
        delta = abs((dt - target).total_seconds())
        if delta < best_delta:
            best_delta = delta
            best_i = i
    return best_i


def daily_slice_from_forecast(daily: dict[str, Any], sim_now: datetime,
                              days: int | None = None) -> list[dict]:
    """从 Open-Meteo daily 数组切出 [{date, max, min, code}]。"""
    n = days if days is not None else config.WEATHER_FORECAST_DAYS
    times = daily.get("time") or []
    codes = daily.get("weather_code") or []
    maxes = daily.get("temperature_2m_max") or []
    mins = daily.get("temperature_2m_min") or []
    target_date = sim_now.date()
    result: list[dict] = []
    for i, date_str in enumerate(times):
        try:
            d = date.fromisoformat(date_str)
        except ValueError:
            continue
        if d < target_date:
            continue
        result.append({
            "date": date_str,
            "max": round(float(maxes[i]), 1) if i < len(maxes) else 0.0,
            "min": round(float(mins[i]), 1) if i < len(mins) else 0.0,
            "code": int(codes[i]) if i < len(codes) else 0,
        })
        if len(result) >= n:
            break
    return result


def apply_forecast_at_sim(world, forecast: dict[str, Any],
                          sim_now: datetime | None = None) -> None:
    """用预报在 sim_now 时刻更新 world.weather。"""
    sim = sim_now or world.sim_now
    hourly = forecast.get("hourly") or {}
    times = hourly.get("time") or []
    idx = pick_hourly_index(times, sim)

    def _at(key: str, default: float | int):
        arr = hourly.get(key) or []
        if idx < len(arr) and arr[idx] is not None:
            return arr[idx]
        return default

    w = world.weather
    prev_temp = w.temperature
    w.temperature = float(_at("temperature_2m", w.temperature))
    w.apparent_temperature = round(float(_at("apparent_temperature", w.apparent_temperature)), 1)
    w.humidity = int(_at("relative_humidity_2m", w.humidity))
    w.wind_speed = float(_at("wind_speed_10m", w.wind_speed))
    w.weather_code = int(_at("weather_code", w.weather_code))
    w.is_raining = w.weather_code in config.RAINY_CODES

    daily = daily_slice_from_forecast(forecast.get("daily") or {}, sim)
    if daily:
        w.daily = daily

    delta = w.temperature - prev_temp
    if delta > 0.3:
        w.trend = "warming"
    elif delta < -0.3:
        w.trend = "cooling"
    # else: keep existing trend

    w.source = "open-meteo"
    w.provider_error = None


open_meteo_client = OpenMeteoClient()
