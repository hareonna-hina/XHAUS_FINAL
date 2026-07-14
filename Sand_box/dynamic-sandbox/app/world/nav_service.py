# -*- coding: utf-8 -*-
"""导航会话 —— 启动 / 查询 / 结束 + tick 演化。"""

from __future__ import annotations

import uuid
from datetime import timedelta
from typing import TYPE_CHECKING, Any

from app import config
from app.providers.amap import ProviderUnavailable, amap_client
from app.world.places import resolve_place
from app.world.context_service import sync_navigation

if TYPE_CHECKING:
    from app.world.state import NavSession, WorldState


def _duration_from_plan(plan: dict) -> tuple[int, float | None]:
    plans = plan.get("plans") or []
    if not plans:
        return 20, None
    best = min(plans, key=lambda p: p.get("durationMinutes", 9999))
    minutes = int(best.get("durationMinutes") or 20)
    dist_text = plan.get("distance") or ""
    dist_km = None
    if isinstance(dist_text, str) and "km" in dist_text:
        try:
            dist_km = float(dist_text.replace("km", "").strip())
        except ValueError:
            dist_km = None
    return max(5, minutes), dist_km


def _fetch_route_meta(world: WorldState, origin, dest, mode: str, city: str | None) -> dict[str, Any]:
    from app.routers.mobility import _normalize_amap_route

    nav_mode = mode
    if nav_mode == "taxi":
        nav_mode = "driving"
    if nav_mode == "subway":
        nav_mode = "transit"
    if nav_mode in {"walk", "bike"}:
        nav_mode = "walking"

    meta: dict[str, Any] = {"source": "sandbox", "instructions": []}
    plan = world.plan_route(origin.query, dest.query, mode={
        "driving": "taxi", "transit": "subway", "walking": "walk",
    }.get(nav_mode, "all"))
    minutes, dist_km = _duration_from_plan(plan)
    meta["duration_minutes"] = minutes
    meta["distance_km"] = dist_km

    if amap_client.mode != "mock":
        try:
            raw = amap_client.route(
                origin=origin.location,
                destination=dest.location,
                mode=nav_mode,
                city=city or config.AMAP_CITY,
            )
            route = _normalize_amap_route(raw, nav_mode)
            if route.get("durationMinutes"):
                meta["duration_minutes"] = int(route["durationMinutes"])
            if route.get("distanceKm") is not None:
                meta["distance_km"] = float(route["distanceKm"])
            meta["instructions"] = list(route.get("instructions") or [])
            meta["source"] = "amap"
        except ProviderUnavailable:
            pass
    return meta


def start_nav(
    world: WorldState,
    *,
    frm: str,
    to: str,
    mode: str = "driving",
    user_id: str = "default",
    city: str | None = None,
) -> dict[str, Any]:
    """创建导航会话。调用方需持 world.lock。"""
    from app.world.state import NavSession

    user_id = (user_id or "default").strip() or "default"
    mode = (mode or "driving").strip().lower()

    origin = resolve_place(world, frm, amap_client=amap_client, city=city)
    if origin is None:
        return {"success": False, "error": f"无法识别出发地「{frm}」"}
    dest = resolve_place(world, to, amap_client=amap_client, city=city)
    if dest is None:
        return {"success": False, "error": f"无法识别目的地「{to}」"}

    meta = _fetch_route_meta(world, origin, dest, mode, city)
    total_min = max(5, int(meta["duration_minutes"]))
    eta_end = world.sim_now + timedelta(minutes=total_min)
    nav_id = f"nav-{uuid.uuid4().hex[:8]}"

    session = NavSession(
        nav_id=nav_id,
        user_id=user_id,
        status="active",
        mode=mode,
        from_name=origin.name,
        to_name=dest.name,
        from_location=origin.location,
        to_location=dest.location,
        from_area=origin.area,
        to_area=dest.area,
        started_at=world.sim_now,
        eta_end=eta_end,
        total_minutes=total_min,
        remaining_minutes=float(total_min),
        progress=0.0,
        distance_km=meta.get("distance_km"),
        instructions=list(meta.get("instructions") or []),
        source=str(meta.get("source") or "sandbox"),
        last_progress_at=world.sim_now,
    )
    world.nav_sessions[nav_id] = session
    sync_navigation(world, session)

    from app.world.events import push_event
    push_event(
        world,
        "nav.started",
        {"kind": "navigation", "id": nav_id, "name": f"{origin.name}→{dest.name}"},
        {
            "nav_id": nav_id,
            "from": origin.name,
            "to": dest.name,
            "mode": mode,
            "eta_minutes": total_min,
            "eta_end": eta_end.replace(microsecond=0).isoformat(),
        },
        f"🧭 已开始导航：{origin.name} → {dest.name}，预计 {total_min} 分钟到达",
        severity="notice",
    )

    return {
        "success": True,
        "nav_id": nav_id,
        "session": session.to_public(world.sim_now),
        "message": f"导航已开始，预计 {total_min} 分钟后到达「{dest.name}」",
    }


def get_nav(world: WorldState, nav_id: str, *, user_id: str | None = None) -> dict[str, Any]:
    session = world.nav_sessions.get(nav_id)
    if session is None:
        return {"success": False, "error": f"找不到导航会话 {nav_id}"}
    if user_id and session.user_id != user_id:
        return {"success": False, "error": f"导航会话 {nav_id} 不属于用户 {user_id}"}
    return {"success": True, "session": session.to_public(world.sim_now)}


def end_nav(world: WorldState, nav_id: str, *, user_id: str | None = None,
            reason: str = "manual") -> dict[str, Any]:
    session = world.nav_sessions.get(nav_id)
    if session is None:
        return {"success": False, "error": f"找不到导航会话 {nav_id}"}
    if user_id and session.user_id != user_id:
        return {"success": False, "error": f"导航会话 {nav_id} 不属于用户 {user_id}"}
    if session.status != "active":
        return {
            "success": True,
            "nav_id": nav_id,
            "status": session.status,
            "message": f"导航已处于 {session.status} 状态",
        }

    session.status = "cancelled" if reason == "cancel" else "arrived"
    if reason == "cancel":
        session.remaining_minutes = 0
        session.progress = session.progress
    else:
        session.remaining_minutes = 0
        session.progress = 1.0
    sync_navigation(world, session)

    from app.world.events import push_event
    evt_type = "nav.cancelled" if reason == "cancel" else "nav.ended"
    push_event(
        world,
        evt_type,
        {"kind": "navigation", "id": nav_id, "name": f"{session.from_name}→{session.to_name}"},
        {"nav_id": nav_id, "reason": reason},
        f"🛑 导航已结束（{reason}）",
        severity="info",
    )
    return {"success": True, "nav_id": nav_id, "status": session.status,
            "session": session.to_public(world.sim_now)}


def evolve_nav_sessions(world: WorldState) -> None:
    """每 tick 推进导航 ETA 并推送 nav.progress / nav.arrived。调用方需持锁。"""
    from app.world.events import push_event

    dt = world.tick_minutes()
    if dt <= 0:
        return

    ttl_cutoff = world.sim_now - timedelta(minutes=config.NAV_SESSION_TTL_MIN)
    for nav_id, nav in list(world.nav_sessions.items()):
        if nav.status == "active" and nav.started_at < ttl_cutoff:
            nav.status = "expired"
            sync_navigation(world, nav)
            continue

        if nav.status != "active":
            continue

        prev_remaining = nav.remaining_minutes
        nav.remaining_minutes = max(0.0, nav.remaining_minutes - dt)
        nav.progress = 1.0 - (nav.remaining_minutes / max(1.0, nav.total_minutes))

        should_progress = False
        if nav.last_progress_at is None:
            should_progress = True
        else:
            elapsed = (world.sim_now - nav.last_progress_at).total_seconds() / 60.0
            if elapsed >= config.NAV_PROGRESS_EVENT_EVERY_MIN:
                should_progress = True

        if should_progress and prev_remaining > nav.remaining_minutes:
            nav.last_progress_at = world.sim_now
            push_event(
                world,
                "nav.progress",
                {"kind": "navigation", "id": nav_id, "name": f"{nav.from_name}→{nav.to_name}"},
                {
                    "nav_id": nav_id,
                    "remaining_minutes": round(nav.remaining_minutes, 1),
                    "progress": round(nav.progress, 3),
                    "eta_end": nav.eta_end.replace(microsecond=0).isoformat(),
                },
                f"🧭 导航进行中，距「{nav.to_name}」约 {max(0, round(nav.remaining_minutes))} 分钟",
                severity="info",
            )
            sync_navigation(world, nav)

        if nav.remaining_minutes <= 0 and nav.status == "active":
            nav.status = "arrived"
            nav.progress = 1.0
            sync_navigation(world, nav)
            push_event(
                world,
                "nav.arrived",
                {"kind": "navigation", "id": nav_id, "name": nav.to_name},
                {"nav_id": nav_id, "destination": nav.to_name},
                f"📍 已到达「{nav.to_name}」",
                severity="alert",
            )
