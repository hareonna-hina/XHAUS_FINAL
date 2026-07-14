# -*- coding: utf-8 -*-
"""跨 skill 结构化上下文 —— GET/POST /context/active。"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from app import config

logger = logging.getLogger(__name__)


def empty_context(user_id: str = "default") -> dict[str, Any]:
    return {
        "user_id": user_id,
        "updated_at": None,
        "dining": None,
        "mobility": None,
        "navigation": None,
        "order": None,
        "travel": None,
    }


def get_active_context(world, user_id: str = "default") -> dict[str, Any]:
    """读取用户活跃上下文。调用方需持锁。"""
    user_id = (user_id or "default").strip() or "default"
    ctx = world.active_context.get(user_id)
    if ctx is None:
        return empty_context(user_id)
    return dict(ctx)


def patch_active_context(world, patch: dict[str, Any], *, user_id: str = "default") -> dict[str, Any]:
    """合并更新活跃上下文。调用方需持锁。"""
    user_id = (user_id or patch.get("user_id") or "default").strip() or "default"
    ctx = dict(world.active_context.get(user_id) or empty_context(user_id))

    for key in ("dining", "mobility", "navigation", "order", "travel"):
        if key in patch:
            ctx[key] = patch[key]

    if patch.get("clear"):
        for key in patch["clear"]:
            if key in ctx:
                ctx[key] = None

    ctx["user_id"] = user_id
    ctx["updated_at"] = world.sim_iso()
    world.active_context[user_id] = ctx

    if user_id == "default":
        _write_context_file(ctx)

    return ctx


def _write_context_file(ctx: dict[str, Any]) -> None:
    path = Path(config.ACTIVE_CONTEXT_PATH)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(ctx, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except OSError as exc:
        logger.warning("写入 active-context.json 失败: %s", exc)


def sync_dining_from_queue(world, ticket, restaurant) -> None:
    """取号成功后写入 dining 块。"""
    eta_end = (world.sim_now + __import__("datetime").timedelta(minutes=ticket.eta_min)).replace(microsecond=0)
    patch_active_context(world, {
        "dining": {
            "restaurant": restaurant.name,
            "restaurant_id": restaurant.id,
            "area": restaurant.area,
            "people": ticket.people,
            "queue_code": ticket.queue_code,
            "ticket_id": ticket.ticket_id,
            "eta_end": eta_end.isoformat(),
            "ahead": ticket.ahead,
        },
    }, user_id=ticket.user_id)


def sync_mobility_from_plan(world, plan: dict, *, user_id: str = "default") -> None:
    """出行规划成功后写入 mobility 块。"""
    patch_active_context(world, {
        "mobility": {
            "from": plan.get("from"),
            "to": plan.get("to"),
            "recommended": plan.get("recommended"),
            "recommended_route": plan.get("recommendedRoute"),
            "distance": plan.get("distance"),
            "departure_time": plan.get("departureTime"),
        },
    }, user_id=user_id)


def sync_navigation(world, nav_session) -> None:
    """导航会话变更时写入 navigation 块。"""
    patch_active_context(world, {
        "navigation": {
            "nav_id": nav_session.nav_id,
            "status": nav_session.status,
            "from": nav_session.from_name,
            "to": nav_session.to_name,
            "mode": nav_session.mode,
            "eta_end": nav_session.eta_end.replace(microsecond=0).isoformat(),
            "remaining_minutes": max(0, round(nav_session.remaining_minutes, 1)),
            "progress": round(nav_session.progress, 3),
        },
    }, user_id=nav_session.user_id)


def sync_order_from_order(world, order, *, event: str | None = None) -> None:
    """订单状态变更时写入 order 块（draft / confirm / pay / ready / complete）。"""
    from app.world.state import Order

    assert isinstance(order, Order)
    restaurant = world.restaurants.get(order.restaurant_id)
    ready_at = order.ready_at.replace(microsecond=0).isoformat() if order.ready_at else None
    paid_at = order.paid_at.replace(microsecond=0).isoformat() if order.paid_at else None
    prep_remaining = None
    if order.status in ("preparing", "paid", "ready"):
        prep_remaining = max(0, round(order.prep_eta_min * (1.0 - order.prep_progress)))

    patch_active_context(world, {
        "order": {
            "order_id": order.order_id,
            "restaurant": order.restaurant_name,
            "restaurant_id": order.restaurant_id,
            "area": restaurant.area if restaurant else None,
            "status": order.status,
            "payment_status": order.payment_status,
            "total": order.total,
            "people": order.people,
            "queue_code": order.queue_code,
            "prep_eta_min": order.prep_eta_min,
            "prep_remaining_min": prep_remaining,
            "paid_at": paid_at,
            "ready_at": ready_at,
            "can_pay": order.status == "confirmed",
            "event": event,
        },
    }, user_id=order.user_id)


def clear_order_context(world, *, user_id: str = "default") -> None:
    """订单完成/取消后清理 order 块。"""
    patch_active_context(world, {"clear": ["order"]}, user_id=user_id)
