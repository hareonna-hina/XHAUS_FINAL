# -*- coding: utf-8 -*-
"""地图/地理检索 router（prefix /geo）。

高德可用时返回真实 POI / 地理编码；不可用时使用沙盒内餐厅、娱乐场所、
区域坐标降级，保证演示不断。
"""

from __future__ import annotations

from fastapi import APIRouter, Query

from app import config
from app.providers.amap import ProviderUnavailable, amap_client
from app.world.state import world

router = APIRouter(prefix="/geo", tags=["geo"])


def _local_places(keyword: str, limit: int) -> list[dict]:
    kw = keyword.strip()
    items: list[dict] = []
    for area in world.areas.values():
        if not kw or kw in area.name:
            items.append({
                "id": f"area:{area.name}",
                "name": area.name,
                "type": "area",
                "address": area.name,
                "location": f"{area.lon},{area.lat}",
                "source": "sandbox",
            })
    for r in world.restaurants.values():
        if not kw or kw in r.name or kw in r.area or kw in r.address or kw in r.cuisine:
            area = world.areas.get(r.area)
            items.append({
                "id": r.id,
                "name": r.name,
                "type": "restaurant",
                "address": r.address,
                "area": r.area,
                "location": f"{area.lon},{area.lat}" if area else None,
                "source": "sandbox",
            })
    for v in world.venues.values():
        if not kw or kw in v.name or kw in v.area or kw in v.address or kw in v.typeLabel:
            area = world.areas.get(v.area)
            items.append({
                "id": v.id,
                "name": v.name,
                "type": "venue",
                "address": v.address,
                "area": v.area,
                "location": f"{area.lon},{area.lat}" if area else None,
                "source": "sandbox",
            })
    return items[: max(1, limit)]


def _normalize_amap_pois(raw: dict, limit: int) -> list[dict]:
    pois = raw.get("pois") if isinstance(raw.get("pois"), list) else []
    out: list[dict] = []
    for poi in pois[:limit]:
        if not isinstance(poi, dict):
            continue
        out.append({
            "id": poi.get("id"),
            "name": poi.get("name"),
            "type": poi.get("type"),
            "address": poi.get("address"),
            "area": poi.get("adname"),
            "location": poi.get("location"),
            "source": "amap",
        })
    return out


@router.get("/search")
async def search(
    keyword: str = Query(..., description="关键字，如 海底捞望京 / 三里屯"),
    city: str | None = Query(default=None, description="城市，默认北京"),
    limit: int = Query(default=10, ge=1, le=25),
) -> dict:
    async with world.lock:
        fallback = _local_places(keyword, limit)

    provider_error = None
    places = fallback
    source = "sandbox"
    if amap_client.mode != "mock":
        try:
            raw = amap_client.place_text(keyword, city=city or config.AMAP_CITY, limit=limit)
            amap_places = _normalize_amap_pois(raw, limit)
            if amap_places:
                places = amap_places
                source = "amap"
        except ProviderUnavailable as exc:
            provider_error = str(exc)

    return {
        "success": True,
        "query": {"keyword": keyword, "city": city or config.AMAP_CITY, "limit": limit},
        "source": source,
        "provider_mode": amap_client.mode,
        "provider_error": provider_error,
        "count": len(places),
        "places": places,
        "fallback_count": len(fallback),
    }


@router.get("/geocode")
async def geocode(
    address: str = Query(..., description="地址或沙盒区域/餐厅/场所名"),
    city: str | None = Query(default=None, description="城市，默认北京"),
) -> dict:
    async with world.lock:
        local = _local_places(address, 1)

    provider_error = None
    if amap_client.mode != "mock":
        try:
            raw = amap_client.geocode(address, city=city or config.AMAP_CITY)
            geocodes = raw.get("geocodes") if isinstance(raw.get("geocodes"), list) else []
            if geocodes:
                first = geocodes[0]
                return {
                    "success": True,
                    "source": "amap",
                    "provider_mode": amap_client.mode,
                    "address": first.get("formatted_address") or address,
                    "location": first.get("location"),
                    "city": first.get("city") or city or config.AMAP_CITY,
                    "raw": first,
                }
        except ProviderUnavailable as exc:
            provider_error = str(exc)

    if local:
        first = local[0]
        return {
            "success": True,
            "source": "sandbox",
            "provider_mode": amap_client.mode,
            "provider_error": provider_error,
            "address": first.get("address") or address,
            "location": first.get("location"),
            "raw": first,
        }

    # 兜底：别名词表 + 模糊匹配（如 光熙家园 → 望京）
    async with world.lock:
        resolved, note = world.resolve_area(address)
        if resolved:
            area = world.areas.get(resolved)
            return {
                "success": True,
                "source": "sandbox",
                "provider_mode": amap_client.mode,
                "provider_error": provider_error,
                "address": resolved,
                "location": f"{area.lon},{area.lat}",
                "resolveNote": note,
                "raw": {"id": f"area:{resolved}", "name": resolved, "type": "area",
                        "source": "sandbox-alias"},
            }

    return {
        "success": False,
        "source": "sandbox",
        "provider_mode": amap_client.mode,
        "provider_error": provider_error,
        "error": f"无法解析地址「{address}」",
        "hint": "支持的商圈：" + "、".join(config.AREAS),
    }

