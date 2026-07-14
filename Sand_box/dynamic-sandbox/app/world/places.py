# -*- coding: utf-8 -*-
"""地点解析 —— 沙盒实体优先，高德 geocode 兜底。

供 /mobility/plan、/mobility/route 共用；任意地址不再局限于 15 商圈。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from app.providers.amap import ProviderUnavailable

if TYPE_CHECKING:
    from app.providers.amap import AmapClient
    from app.world.state import WorldState


@dataclass
class ResolvedPlace:
    """解析后的地点（含 GCJ-02 坐标）。"""
    query: str
    name: str
    lat: float
    lon: float
    area: str | None = None
    source: str = "sandbox"
    note: str | None = None
    address: str | None = None
    id: str | None = None

    @property
    def location(self) -> str:
        return f"{self.lon},{self.lat}"

    def to_public(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "area": self.area,
            "address": self.address,
            "location": self.location,
            "lat": self.lat,
            "lon": self.lon,
            "source": self.source,
            "note": self.note,
        }


def is_coord(value: str) -> bool:
    parts = value.split(",")
    if len(parts) != 2:
        return False
    try:
        float(parts[0])
        float(parts[1])
        return True
    except ValueError:
        return False


def parse_coord(value: str) -> tuple[float, float]:
    lon, lat = [float(p) for p in value.split(",")]
    return lat, lon


def nearest_area(world: WorldState, lat: float, lon: float) -> str | None:
    """找距离最近的已收录商圈（地铁方案用）。"""
    best_name: str | None = None
    best_dist = float("inf")
    for name, area in world.areas.items():
        d = world._haversine_km(lat, lon, area.lat, area.lon)
        if d < best_dist:
            best_dist = d
            best_name = name
    return best_name


def _from_amap_geocode(query: str, raw: dict) -> ResolvedPlace | None:
    geocodes = raw.get("geocodes") if isinstance(raw.get("geocodes"), list) else []
    if not geocodes:
        return None
    first = geocodes[0]
    loc = first.get("location")
    if not loc or not is_coord(str(loc)):
        return None
    lat, lon = parse_coord(str(loc))
    return ResolvedPlace(
        query=query,
        name=str(first.get("formatted_address") or query),
        lat=lat,
        lon=lon,
        source="amap",
        address=str(first.get("formatted_address") or query),
        note=f"高德地理编码「{query}」",
    )


def resolve_place(
    world: WorldState,
    text: str,
    *,
    amap_client: AmapClient | None = None,
    city: str | None = None,
    allow_amap: bool = True,
) -> ResolvedPlace | None:
    """解析地点：坐标 → 沙盒实体 → 别名词表 → 高德 geocode。"""
    from app import config
    from app.providers.amap import amap_client as default_client

    client = amap_client or default_client
    t = (text or "").strip()
    if not t:
        return None

    if is_coord(t):
        lat, lon = parse_coord(t)
        return ResolvedPlace(
            query=t,
            name=t,
            lat=lat,
            lon=lon,
            area=nearest_area(world, lat, lon),
            source="input",
        )

    area = world.areas.get(t)
    if area is not None:
        return ResolvedPlace(
            query=t,
            name=area.name,
            lat=area.lat,
            lon=area.lon,
            area=area.name,
            source="sandbox",
            id=f"area:{area.name}",
        )

    for r in world.restaurants.values():
        if t in {r.id, r.name} or t in r.address:
            a = world.areas.get(r.area)
            if a is None:
                continue
            return ResolvedPlace(
                query=t,
                name=r.name,
                lat=a.lat,
                lon=a.lon,
                area=r.area,
                source="sandbox",
                address=r.address,
                id=r.id,
            )

    for v in world.venues.values():
        if t in {v.id, v.name} or t in v.address:
            a = world.areas.get(v.area)
            if a is None:
                continue
            return ResolvedPlace(
                query=t,
                name=v.name,
                lat=a.lat,
                lon=a.lon,
                area=v.area,
                source="sandbox",
                address=v.address,
                id=v.id,
            )

    resolved, note = world.resolve_area(t)
    if resolved:
        a = world.areas[resolved]
        return ResolvedPlace(
            query=t,
            name=t,
            lat=a.lat,
            lon=a.lon,
            area=resolved,
            source="sandbox-alias",
            note=note,
            id=f"area:{resolved}",
        )

    if allow_amap and client.mode != "mock":
        try:
            raw = client.geocode(t, city=city or config.AMAP_CITY)
            place = _from_amap_geocode(t, raw)
            if place is not None:
                place.area = nearest_area(world, place.lat, place.lon)
                return place
        except ProviderUnavailable:
            pass

    return None
