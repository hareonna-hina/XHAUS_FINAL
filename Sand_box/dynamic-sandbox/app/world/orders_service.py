# -*- coding: utf-8 -*-
"""点单 + 两阶段支付业务逻辑（Phase 2）。

状态机：
  draft → confirmed → paid/preparing → ready → completed
  draft|confirmed → cancelled

支付必须在 confirm 之后；confirm 前 agent 应向用户复述订单并获确认。
"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import timedelta

from app import config
from app.world.menus import build_menu, menu_item_map
from app.world.state import Order, OrderLine, Restaurant
from app.world import events as ev


def _sim_iso(world) -> str:
    return world.sim_iso()


def _flow_step(world, step: str, ok: bool, message: str) -> dict:
    return {"step": step, "ok": ok, "message": message, "sim_time": _sim_iso(world)}


def _calc_totals(lines: list[OrderLine]) -> tuple[int, int, int]:
    subtotal = sum(line.line_total for line in lines)
    service_fee = round(subtotal * config.ORDER_SERVICE_FEE_RATE)
    return subtotal, service_fee, subtotal + service_fee


def _estimate_prep_minutes(lines: list[OrderLine], restaurant: Restaurant) -> int:
    qty = sum(line.quantity for line in lines)
    base = config.ORDER_PREP_BASE_MIN + max(0, qty - 1) * config.ORDER_PREP_PER_ITEM_MIN
    turnover_factor = restaurant.turnover_min_per_table / 8.0
    return max(5, round(base * turnover_factor))


def _order_response(order: Order, *, extra: dict | None = None) -> dict:
    out = {
        "success": True,
        "order_id": order.order_id,
        "restaurant_id": order.restaurant_id,
        "restaurant": order.restaurant_name,
        "user_id": order.user_id,
        "customer_name": order.customer_name,
        "people": order.people,
        "status": order.status,
        "payment_status": order.payment_status,
        "payment_method": order.payment_method,
        "lines": [
            {
                "item_id": line.item_id,
                "name": line.name,
                "category": line.category,
                "unit_price": line.unit_price,
                "quantity": line.quantity,
                "line_total": line.line_total,
                "note": line.note,
            }
            for line in order.lines
        ],
        "subtotal": order.subtotal,
        "service_fee": order.service_fee,
        "total": order.total,
        "note": order.note,
        "queue_code": order.queue_code,
        "prep_eta_min": order.prep_eta_min,
        "prep_progress": round(order.prep_progress, 3),
        "requires_user_confirmation": order.status == "draft",
        "can_pay": order.status == "confirmed",
        "flow": list(order.flow),
        "incidents": list(order.incidents),
        "possible_accidents": list(config.ORDER_PAY_ACCIDENT_CATALOG),
        "sim_now": order.created_at.replace(microsecond=0).isoformat(),
    }
    if order.confirmed_at:
        out["confirmed_at"] = order.confirmed_at.replace(microsecond=0).isoformat()
    if order.paid_at:
        out["paid_at"] = order.paid_at.replace(microsecond=0).isoformat()
    if order.ready_at:
        out["ready_at"] = order.ready_at.replace(microsecond=0).isoformat()
    if order.status in ("paid", "preparing", "ready"):
        remaining = max(0, round(order.prep_eta_min * (1.0 - order.prep_progress)))
        out["prep_remaining_min"] = remaining
    if extra:
        out.update(extra)
    return out


def _pay_fingerprint(order_id: str, payment_method: str, user_id: str) -> str:
    payload = {"order_id": order_id, "payment_method": payment_method, "user_id": user_id}
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def get_menu(world, restaurant_id: str) -> dict:
    """GET /orders/menu"""
    r = world.restaurants.get(restaurant_id)
    if r is None:
        return {"success": False, "error": f"找不到餐厅 {restaurant_id}"}
    is_open, reason = world.restaurant_open_info(r)
    items = build_menu(r)
    return {
        "success": True,
        "restaurant_id": restaurant_id,
        "restaurant": r.name,
        "cuisine": r.cuisine,
        "is_open": is_open,
        "closed_reason": reason,
        "count": len(items),
        "sim_now": _sim_iso(world),
        "menu": [item.to_public() for item in items],
        "hint": "先选菜生成 draft，向用户复述订单后 confirm，再 pay。",
    }


def draft_order(
    world,
    restaurant_id: str,
    lines: list[dict],
    *,
    user_id: str = "default",
    customer_name: str = "顾客",
    people: int = 1,
    note: str = "",
    queue_code: str | None = None,
) -> dict:
    """POST /orders/draft"""
    r = world.restaurants.get(restaurant_id)
    if r is None:
        return {"success": False, "error": f"找不到餐厅 {restaurant_id}"}

    is_open, reason = world.restaurant_open_info(r)
    if not is_open:
        return {
            "success": False,
            "error": f"「{r.name}」当前{reason or '未营业'}，暂不可点餐",
            "incident": "restaurant_closed",
        }

    if not lines:
        return {"success": False, "error": "订单不能为空，请至少选择一道菜"}

    if len(lines) > config.ORDER_MAX_LINES:
        return {"success": False, "error": f"单次最多 {config.ORDER_MAX_LINES} 道菜"}

    catalog = menu_item_map(r)
    order_lines: list[OrderLine] = []
    for raw in lines:
        item_id = str(raw.get("item_id") or "").strip()
        qty = max(1, int(raw.get("quantity") or 1))
        item = catalog.get(item_id)
        if item is None:
            return {"success": False, "error": f"菜单中找不到菜品 {item_id}"}
        order_lines.append(OrderLine(
            item_id=item.id,
            name=item.name,
            category=item.category,
            unit_price=item.price,
            quantity=qty,
            line_total=item.price * qty,
            note=str(raw.get("note") or ""),
        ))

    subtotal, service_fee, total = _calc_totals(order_lines)
    people = max(1, people)
    user_id = (user_id or "default").strip() or "default"
    order_id = f"ord-{uuid.uuid4().hex[:12]}"

    order = Order(
        order_id=order_id,
        restaurant_id=restaurant_id,
        restaurant_name=r.name,
        user_id=user_id,
        customer_name=customer_name,
        people=people,
        status="draft",
        lines=order_lines,
        subtotal=subtotal,
        service_fee=service_fee,
        total=total,
        note=note or "",
        created_at=world.sim_now,
        prep_eta_min=_estimate_prep_minutes(order_lines, r),
        queue_code=queue_code,
        payment_status=None,
        flow=[
            _flow_step(world, "validate_restaurant", True, f"{r.name} 可点餐"),
            _flow_step(world, "build_cart", True, f"共 {len(order_lines)} 项，合计 ¥{total}"),
        ],
    )
    world.orders[order_id] = order

    from app.world.context_service import sync_order_from_order
    sync_order_from_order(world, order, event="draft")

    resp = _order_response(order)
    resp["message"] = "订单草稿已生成，请向用户复述明细并确认后再支付"
    resp["tips"] = [
        "请向用户确认菜品、数量与金额",
        "确认后调用 confirm，再调用 pay",
        f"预计出餐约 {order.prep_eta_min} 分钟（支付后开始计时）",
    ]
    return resp


def confirm_order(world, order_id: str, *, user_id: str | None = None) -> dict:
    """POST /orders/confirm — 用户确认订单内容后方可支付。"""
    order = world.orders.get(order_id)
    if order is None:
        return {"success": False, "error": f"找不到订单 {order_id}"}
    if user_id and order.user_id != user_id:
        return {"success": False, "error": f"订单 {order_id} 不属于用户 {user_id}"}
    if order.status != "draft":
        return {"success": False, "error": f"订单当前状态「{order.status}」，仅 draft 可确认"}

    order.status = "confirmed"
    order.confirmed_at = world.sim_now
    order.flow.append(_flow_step(world, "user_confirm", True, "用户已确认订单内容"))
    from app.world.context_service import sync_order_from_order
    sync_order_from_order(world, order, event="confirmed")
    resp = _order_response(order)
    resp["requires_user_confirmation"] = False
    resp["can_pay"] = True
    resp["message"] = "订单已确认，可发起支付"
    return resp


def pay_order(
    world,
    order_id: str,
    *,
    payment_method: str = "wechat",
    user_id: str | None = None,
    idempotency_key: str | None = None,
    scenario: str | None = None,
) -> dict:
    """POST /orders/pay — 模拟支付（须已 confirm）。"""
    order = world.orders.get(order_id)
    if order is None:
        return {"success": False, "error": f"找不到订单 {order_id}"}
    if user_id and order.user_id != user_id:
        return {"success": False, "error": f"订单 {order_id} 不属于用户 {user_id}"}
    if order.status not in ("confirmed", "paying"):
        return {
            "success": False,
            "error": f"订单状态「{order.status}」不可支付，请先 confirm",
            "requires_user_confirmation": order.status == "draft",
        }

    scenario = (scenario or "normal").strip().lower()
    method = (payment_method or "wechat").strip().lower()
    idem = idempotency_key.strip() if idempotency_key else None
    fingerprint = _pay_fingerprint(order_id, method, order.user_id)

    if idem and idem in world.order_idempotency_index:
        existing_id = world.order_idempotency_index[idem]
        existing = world.orders.get(existing_id)
        if existing is not None:
            if existing.status in ("paid", "preparing", "ready", "completed"):
                dup = _order_response(existing, extra={"duplicate": True})
                dup["message"] = "检测到重复支付请求，已返回同一订单"
                return dup
            return {"success": False, "error": "幂等键已绑定到未完成支付，请稍后重试", "incident": "idempotency_conflict"}

    order.payment_method = method
    order.payment_status = "processing"
    order.status = "paying"
    order.flow.append(_flow_step(world, "pay_start", True, f"发起{method}支付 ¥{order.total}"))

    if scenario == config.ORDER_PAY_FAIL_SCENARIO:
        order.payment_status = "failed"
        order.status = "confirmed"
        order.incidents.append({
            "type": "pay_failed",
            "message": "支付失败，请重试",
            "sim_time": _sim_iso(world),
        })
        order.flow.append(_flow_step(world, "pay_failed", False, "支付渠道返回失败"))
        return {
            "success": False,
            "error": "支付失败，请检查余额或更换支付方式后重试",
            "incident": "pay_failed",
            "order_id": order.order_id,
            "total": order.total,
            "possible_accidents": list(config.ORDER_PAY_ACCIDENT_CATALOG),
        }

    if scenario == config.ORDER_PAY_TIMEOUT_SCENARIO:
        order.payment_status = "failed"
        order.status = "confirmed"
        order.incidents.append({
            "type": "pay_timeout",
            "message": "支付超时，请查询订单状态后重试",
            "sim_time": _sim_iso(world),
        })
        return {
            "success": False,
            "ambiguous": True,
            "error": "支付请求超时，请用同一 idempotency_key 重试",
            "incident": "pay_timeout",
            "order_id": order.order_id,
            "recovery": {"idempotency_key": idem, "order_id": order.order_id},
        }

    # 支付成功 → 厨房开始制作
    order.status = "preparing"
    order.payment_status = "success"
    order.paid_at = world.sim_now
    order.prep_progress = 0.0
    if idem:
        order.idempotency_key = idem
        world.order_idempotency_index[idem] = order.order_id
    order.flow.append(_flow_step(world, "pay_success", True, f"已支付 ¥{order.total}"))

    ev.push_event(
        world,
        "order.paid",
        {"kind": "order", "id": order.order_id, "name": order.restaurant_name},
        {"order_id": order.order_id, "restaurant_id": order.restaurant_id, "total": order.total},
        f"💳 订单 {order.order_id} 支付成功 ¥{order.total}，厨房开始制作",
        severity="notice",
    )

    from app.world.context_service import sync_order_from_order
    sync_order_from_order(world, order, event="paid")

    resp = _order_response(order)
    resp["message"] = f"支付成功，预计 {order.prep_eta_min} 分钟后出餐"
    resp["tips"] = ["制作中，出餐后会通过事件流提醒"]
    return resp


def get_order(world, order_id: str, *, user_id: str | None = None) -> dict:
    order = world.orders.get(order_id)
    if order is None:
        return {"success": False, "error": f"找不到订单 {order_id}"}
    if user_id and order.user_id != user_id:
        return {"success": False, "error": f"订单 {order_id} 不属于用户 {user_id}"}
    resp = _order_response(order)
    resp["sim_now"] = _sim_iso(world)
    if order.status == "ready":
        resp["status_text"] = "餐品已备好，请取餐"
    elif order.status in ("paid", "preparing"):
        resp["status_text"] = f"制作中，预计还需 {max(0, round(order.prep_eta_min * (1 - order.prep_progress)))} 分钟"
    elif order.status == "confirmed":
        resp["status_text"] = "已确认，待支付"
    elif order.status == "draft":
        resp["status_text"] = "草稿，待确认"
    elif order.status == "completed":
        resp["status_text"] = "已完成"
    elif order.status == "cancelled":
        resp["status_text"] = "已取消"
    return resp


def list_orders(world, user_id: str | None = None, include_finished: bool = False) -> dict:
    items = []
    for order in world.orders.values():
        if user_id and order.user_id != user_id:
            continue
        if not include_finished and order.status in ("completed", "cancelled"):
            continue
        items.append({
            "order_id": order.order_id,
            "restaurant": order.restaurant_name,
            "status": order.status,
            "total": order.total,
            "created_at": order.created_at.replace(microsecond=0).isoformat(),
        })
    items.sort(key=lambda x: x["created_at"], reverse=True)
    return {
        "success": True,
        "user_id": user_id,
        "count": len(items),
        "sim_now": _sim_iso(world),
        "orders": items,
    }


def cancel_order(world, order_id: str, *, user_id: str | None = None) -> dict:
    order = world.orders.get(order_id)
    if order is None:
        return {"success": False, "error": f"找不到订单 {order_id}"}
    if user_id and order.user_id != user_id:
        return {"success": False, "error": f"订单 {order_id} 不属于用户 {user_id}"}
    if order.status not in ("draft", "confirmed"):
        return {"success": False, "error": f"订单状态「{order.status}」不可取消"}
    order.status = "cancelled"
    order.cancelled_at = world.sim_now
    order.flow.append(_flow_step(world, "cancel", True, "订单已取消"))
    from app.world.context_service import clear_order_context
    clear_order_context(world, user_id=order.user_id)
    return {
        "success": True,
        "order_id": order.order_id,
        "status": "cancelled",
        "message": f"订单 {order.order_id} 已取消",
    }


def complete_order(world, order_id: str, *, user_id: str | None = None) -> dict:
    """标记订单已完成（取餐/就餐结束）。"""
    order = world.orders.get(order_id)
    if order is None:
        return {"success": False, "error": f"找不到订单 {order_id}"}
    if user_id and order.user_id != user_id:
        return {"success": False, "error": f"订单 {order_id} 不属于用户 {user_id}"}
    if order.status != "ready":
        return {"success": False, "error": f"订单状态「{order.status}」，仅 ready 可完成"}
    order.status = "completed"
    order.completed_at = world.sim_now
    order.flow.append(_flow_step(world, "complete", True, "用户已取餐"))
    from app.world.context_service import clear_order_context
    clear_order_context(world, user_id=order.user_id)
    return {"success": True, "order_id": order.order_id, "status": "completed", "message": "订单已完成"}


def evolve_orders(world) -> None:
    """tick 内推进厨房制作进度。调用方需持锁。"""
    dt_min = world.tick_minutes()
    if dt_min <= 0:
        return

    for order in world.orders.values():
        if order.status not in ("preparing", "paid"):
            continue
        if order.prep_eta_min <= 0:
            order.prep_eta_min = 10
        rate = 1.0 / order.prep_eta_min
        order.prep_progress = min(1.0, order.prep_progress + rate * dt_min)

        if order.prep_progress >= 1.0 and order.status in ("preparing", "paid"):
            order.status = "ready"
            order.ready_at = world.sim_now
            order.flow.append(_flow_step(world, "kitchen_ready", True, "餐品已出餐"))
            ev.push_event(
                world,
                "order.ready",
                {"kind": "order", "id": order.order_id, "name": order.restaurant_name},
                {
                    "order_id": order.order_id,
                    "restaurant_id": order.restaurant_id,
                    "queue_code": order.queue_code,
                },
                f"🍽️ 「{order.restaurant_name}」订单 {order.order_id} 已备好，请取餐",
                severity="alert",
            )
            from app.world.context_service import sync_order_from_order
            sync_order_from_order(world, order, event="ready")
