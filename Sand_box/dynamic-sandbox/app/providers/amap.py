# -*- coding: utf-8 -*-
"""高德 Web 服务适配器。

Provider 只负责“尽量拿真实地图事实”。业务层仍然拥有沙盒时间、天气、
排队和控场状态；高德失败时路由会回退到本地模拟。
"""

from __future__ import annotations

import json
import logging
import os
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass
from typing import Any

from app import config

logger = logging.getLogger(__name__)


class ProviderUnavailable(Exception):
    """External provider cannot be used in the current request."""


@dataclass
class CacheEntry:
    expires_at: float
    value: dict[str, Any]


class AmapClient:
    """Small stdlib-only client for AMap Web Service APIs."""

    def __init__(self) -> None:
        self.mode = os.environ.get("SANDBOX_MAP_MODE", config.MAP_PROVIDER_MODE).strip().lower()
        self.key = self._resolve_key()
        self._cache: dict[str, CacheEntry] = {}
        self._call_count = 0
        self._call_window_start = time.time()

    def call_stats(self) -> dict[str, Any]:
        return {
            "mode": self.mode,
            "available": self.available,
            "calls_in_window": self._call_count,
            "window_started_at": self._call_window_start,
        }

    def _record_call(self, path: str) -> None:
        now = time.time()
        if now - self._call_window_start >= 3600:
            self._call_count = 0
            self._call_window_start = now
        self._call_count += 1
        if self._call_count >= config.AMAP_RATE_WARN_PER_HOUR:
            logger.warning(
                "高德 API 调用量偏高：过去 1h 内约 %s 次（path=%s，阈值 %s）",
                self._call_count,
                path,
                config.AMAP_RATE_WARN_PER_HOUR,
            )

    @staticmethod
    def _resolve_key() -> str | None:
        for env_name in config.AMAP_KEY_ENV_NAMES:
            value = os.environ.get(env_name, "").strip()
            if value:
                return value
        return None

    @property
    def available(self) -> bool:
        return self.mode != "mock" and bool(self.key)

    def _cache_key(self, path: str, params: dict[str, Any]) -> str:
        normalized = urllib.parse.urlencode(sorted((k, str(v)) for k, v in params.items()))
        return f"{path}?{normalized}"

    def _get(self, path: str, params: dict[str, Any]) -> dict[str, Any]:
        if not self.available:
            raise ProviderUnavailable("AMAP_KEY 未配置或 SANDBOX_MAP_MODE=mock")

        self._record_call(path)
        merged = {
            **params,
            "key": self.key,
            "output": "json",
        }
        cache_key = self._cache_key(path, merged)
        now = time.time()
        cached = self._cache.get(cache_key)
        if cached and cached.expires_at > now:
            value = dict(cached.value)
            value["_cached"] = True
            return value

        query = urllib.parse.urlencode(merged)
        url = f"{config.AMAP_BASE_URL}{path}?{query}"
        req = urllib.request.Request(url, headers={"Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=config.AMAP_TIMEOUT_SECONDS) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
        except OSError as exc:
            raise ProviderUnavailable(f"高德 API 网络失败: {exc}") from exc

        try:
            data = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ProviderUnavailable("高德 API 返回非 JSON") from exc

        if str(data.get("status")) not in {"1", "true", "True"}:
            info = data.get("info") or data.get("infocode") or "unknown"
            raise ProviderUnavailable(f"高德 API 错误: {info}")

        self._cache[cache_key] = CacheEntry(
            expires_at=now + config.MAP_CACHE_TTL_SECONDS,
            value=data,
        )
        return data

    def geocode(self, address: str, *, city: str | None = None) -> dict[str, Any]:
        return self._get(
            "/v3/geocode/geo",
            {
                "address": address,
                "city": city or config.AMAP_CITY,
            },
        )

    def place_text(self, keywords: str, *, city: str | None = None, limit: int = 10) -> dict[str, Any]:
        return self._get(
            "/v3/place/text",
            {
                "keywords": keywords,
                "city": city or config.AMAP_CITY,
                "offset": max(1, min(limit, 25)),
                "page": 1,
                "extensions": "base",
            },
        )

    def route(
        self,
        *,
        origin: str,
        destination: str,
        mode: str,
        city: str | None = None,
    ) -> dict[str, Any]:
        mode = (mode or "driving").lower()
        if mode == "walking":
            return self._get("/v3/direction/walking", {"origin": origin, "destination": destination})
        if mode == "transit":
            return self._get(
                "/v3/direction/transit/integrated",
                {
                    "origin": origin,
                    "destination": destination,
                    "city": city or config.AMAP_CITY,
                },
            )
        if mode in {"bicycling", "bike"}:
            return self._get("/v4/direction/bicycling", {"origin": origin, "destination": destination})
        return self._get(
            "/v3/direction/driving",
            {
                "origin": origin,
                "destination": destination,
                "extensions": "base",
                "strategy": 0,
            },
        )


amap_client = AmapClient()

