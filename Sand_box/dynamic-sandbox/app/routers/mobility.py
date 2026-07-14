# -*- coding: utf-8 -*-
"""出行 router（prefix /mobility）。

GET /mobility/areas   区域坐标 + 出行配置（subway/taxi/walk；taxiConfig.currentSurge 动态）
GET /mobility/plan    出行方案对比 + 高德导航推荐（含雨天 surge / ETA 联动，E6）
GET /mobility/route   单条真实路线（高德优先，本地降级）

`from` 是 Python 保留字，用 Query(alias="from") 映射；同时兼容 `to`。
"""

from __future__ import annotations

from fastapi import APIRouter, Query

from app import config
from app.models import NavStartRequest, NavEndRequest
from app.providers.amap import ProviderUnavailable, amap_client
from app.world.places import resolve_place
from app.world.state import world

router = APIRouter(prefix="/mobility", tags=["mobility"])


def _normalize_amap_route(raw: dict, mode: str) -> dict:
    route = raw.get("route") if isinstance(raw.get("route"), dict) else {}
    paths = route.get("paths") if isinstance(route.get("paths"), list) else []
    transits = route.get("transits") if isinstance(route.get("transits"), list) else []
    first = paths[0] if paths else (transits[0] if transits else {})
    if not isinstance(first, dict):
        first = {}

    distance = first.get("distance") or route.get("distance")
    cost_info = first.get("cost") if isinstance(first.get("cost"), dict) else {}
    duration = first.get("duration") or cost_info.get("duration")
    try:
        distance_km = round(float(distance) / 1000, 1) if distance is not None else None
    except (TypeError, ValueError):
        distance_km = None
    try:
        duration_min = round(float(duration) / 60) if duration is not None else None
    except (TypeError, ValueError):
        duration_min = None

    steps = first.get("steps") if isinstance(first.get("steps"), list) else []
    polyline_parts: list[str] = []
    instructions: list[str] = []
    for step in steps[:20]:
        if not isinstance(step, dict):
            continue
        polyline = step.get("polyline")
        instruction = step.get("instruction")
        if isinstance(polyline, str) and polyline:
            polyline_parts.append(polyline)
        if isinstance(instruction, str) and instruction:
            instructions.append(instruction)

    return {
        "source": "amap",
        "mode": mode,
        "distance": f"{distance_km} km" if distance_km is not None else None,
        "distanceKm": distance_km,
        "durationMinutes": duration_min,
        "duration": f"约 {duration_min} 分钟" if duration_min is not None else None,
        "polyline": ";".join(polyline_parts) if polyline_parts else None,
        "instructions": instructions,
        "rawSummary": first,
    }


def _nav_mode_for_plan(mode: str) -> str:
    if mode == "subway":
        return "transit"
    if mode in {"walk", "bike", "bicycling"}:
        return "walking"
    if mode == "taxi":
        return "driving"
    return "driving"


def _nav_mode_label(nav_mode: str) -> str:
    return {
        "driving": "🚗 驾车",
        "transit": "🚇 公交地铁",
        "walking": "🚶 步行",
        "bicycling": "🚲 骑行",
    }.get(nav_mode, "🗺️ 导航")


def _attach_amap_navigation(result: dict, *, mode: str, city: str | None) -> dict:
    """在 plan 响应上附加高德导航推荐（比价摘要仍保留在 plans[]）。"""
    if not result.get("success") or amap_client.mode == "mock":
        result["provider_mode"] = amap_client.mode
        return result

    origin = result.get("fromResolved")
    dest = result.get("toResolved")
    if not origin or not dest:
        result["provider_mode"] = amap_client.mode
        return result

    nav_mode = _nav_mode_for_plan(mode)
    provider_error = None
    navigation = None
    try:
        raw = amap_client.route(
            origin=origin["location"],
            destination=dest["location"],
            mode=nav_mode,
            city=city or config.AMAP_CITY,
        )
        navigation = _normalize_amap_route(raw, nav_mode)
    except ProviderUnavailable as exc:
        provider_error = str(exc)

    result["provider_mode"] = amap_client.mode
    if navigation:
        result["navigation"] = navigation
        result["navigationSource"] = "amap"
        label = _nav_mode_label(nav_mode)
        duration = navigation.get("duration") or ""
        result["recommendedRoute"] = f"{label} {duration}".strip()
    if provider_error:
        result["navigationError"] = provider_error
    return result


@router.get("/areas")
async def areas() -> dict:
    """区域 + 出行配置（对齐 api.md §9）。taxiConfig.currentSurge 随天气动态。"""
    async with world.lock:
        return world.mobility_config()


@router.get("/plan")
async def plan(
    frm: str = Query(..., alias="from", description="出发地（商圈/地址/坐标）"),
    to: str = Query(..., description="目的地（商圈/地址/坐标）"),
    time: str | None = Query(default=None, description="出发时刻 HH:MM，默认用 sim_now"),
    mode: str = Query(default="all", description="all | subway | taxi | walk | bike"),
    city: str | None = Query(default=None, description="高德公交路线城市，默认北京"),
) -> dict:
    """出行方案对比 + 高德导航推荐。识别不到地点时尝试 geocode。"""
    async with world.lock:
        result = world.plan_route(frm=frm, to=to, time_str=time, mode=mode)
    result = _attach_amap_navigation(result, mode=mode, city=city)
    if result.get("success"):
        from app.world.context_service import sync_mobility_from_plan
        async with world.lock:
            sync_mobility_from_plan(world, result)
    return result


@router.get("/route")
async def route(
    frm: str = Query(..., alias="from", description="出发地：区域名/地址/餐厅id/经纬度"),
    to: str = Query(..., description="目的地：区域名/地址/餐厅id/经纬度"),
    mode: str = Query(default="driving", description="driving | walking | transit | bicycling"),
    time: str | None = Query(default=None, description="本地 fallback 用的出发时刻 HH:MM"),
    city: str | None = Query(default=None, description="高德公交路线城市，默认北京"),
) -> dict:
    """真实地图优先的路线接口。高德不可用时自动回退到本地 plan_route。"""
    async with world.lock:
        origin = resolve_place(world, frm, amap_client=amap_client, city=city)
        destination = resolve_place(world, to, amap_client=amap_client, city=city)
        raining = world.weather.is_raining

        fallback = world.plan_route(frm=frm, to=to, time_str=time, mode={
            "driving": "taxi",
            "transit": "subway",
            "bicycling": "walk",
            "bike": "walk",
            "walking": "walk",
        }.get(mode, mode))

    if origin is None:
        return {"success": False, "error": f"无法识别出发地「{frm}」", "fallback": fallback}
    if destination is None:
        return {"success": False, "error": f"无法识别目的地「{to}」", "fallback": fallback}

    provider_error = None
    route_data = None
    if amap_client.mode != "mock":
        try:
            raw = amap_client.route(
                origin=origin.location,
                destination=destination.location,
                mode=mode,
                city=city or config.AMAP_CITY,
            )
            route_data = _normalize_amap_route(raw, mode)
        except ProviderUnavailable as exc:
            provider_error = str(exc)

    origin_pub = origin.to_public()
    dest_pub = destination.to_public()

    if route_data is None:
        return {
            "success": True,
            "source": "sandbox",
            "provider_mode": amap_client.mode,
            "provider_error": provider_error,
            "from": origin_pub,
            "to": dest_pub,
            "mode": mode,
            "weatherNote": "雨天会影响打车/步行体验" if raining else None,
            "fallback": fallback,
        }

    return {
        "success": True,
        "source": "amap",
        "provider_mode": amap_client.mode,
        "provider_error": provider_error,
        "from": origin_pub,
        "to": dest_pub,
        "mode": mode,
        "weatherNote": "沙盒天气：雨天会影响出行建议" if raining else None,
        "route": route_data,
        "fallback": fallback,
    }


@router.post("/nav/start")
async def nav_start(req: NavStartRequest) -> dict:
    """开始导航会话（ETA 随 sim 时间递减，推送 nav.progress）。"""
    from app.world.nav_service import start_nav

    async with world.lock:
        return start_nav(
            world,
            frm=req.from_place,
            to=req.to,
            mode=req.mode,
            user_id=req.user_id,
            city=req.city,
        )


@router.get("/nav/{nav_id}")
async def nav_status(
    nav_id: str,
    user_id: str | None = Query(default=None),
) -> dict:
    """查询导航进度。"""
    from app.world.nav_service import get_nav

    async with world.lock:
        return get_nav(world, nav_id, user_id=user_id)


@router.post("/nav/end")
async def nav_end(req: NavEndRequest) -> dict:
    """结束或取消导航。"""
    from app.world.nav_service import end_nav

    async with world.lock:
        return end_nav(world, req.nav_id, user_id=req.user_id, reason=req.reason)
