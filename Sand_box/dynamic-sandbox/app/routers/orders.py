# -*- coding: utf-8 -*-
"""点单 router（prefix /orders）。

GET  /orders/menu        菜单
POST /orders/draft       生成草稿
POST /orders/confirm     用户确认（支付前必须）
POST /orders/pay         模拟支付
GET  /orders/{order_id}  查状态
GET  /orders/list        列订单
POST /orders/cancel      取消
POST /orders/complete    取餐完成
"""

from __future__ import annotations

from fastapi import APIRouter, Query

from app.models import (
    OrderCancelRequest,
    OrderCompleteRequest,
    OrderConfirmRequest,
    OrderDraftRequest,
    OrderPayRequest,
)
from app.world.state import world
from app.world import orders_service as orders

router = APIRouter(prefix="/orders", tags=["orders"])


@router.get("/menu")
async def menu(restaurant_id: str = Query(..., description="餐厅 ID，如 r004")) -> dict:
    async with world.lock:
        return orders.get_menu(world, restaurant_id)


@router.post("/draft")
async def draft(req: OrderDraftRequest) -> dict:
    async with world.lock:
        return orders.draft_order(
            world,
            req.restaurant_id,
            [line.model_dump() for line in req.lines],
            user_id=req.user_id,
            customer_name=req.customer_name,
            people=req.people,
            note=req.note,
            queue_code=req.queue_code,
        )


@router.post("/confirm")
async def confirm(req: OrderConfirmRequest) -> dict:
    async with world.lock:
        return orders.confirm_order(world, req.order_id, user_id=req.user_id)


@router.post("/pay")
async def pay(req: OrderPayRequest) -> dict:
    async with world.lock:
        return orders.pay_order(
            world,
            req.order_id,
            payment_method=req.payment_method,
            user_id=req.user_id,
            idempotency_key=req.idempotency_key,
            scenario=req.scenario,
        )


@router.get("/list")
async def list_orders(
    user_id: str | None = Query(default=None),
    include_finished: bool = Query(default=False),
) -> dict:
    async with world.lock:
        return orders.list_orders(world, user_id=user_id, include_finished=include_finished)


@router.get("/{order_id}")
async def get_order(
    order_id: str,
    user_id: str | None = Query(default=None),
) -> dict:
    async with world.lock:
        return orders.get_order(world, order_id, user_id=user_id)


@router.post("/cancel")
async def cancel(req: OrderCancelRequest) -> dict:
    async with world.lock:
        return orders.cancel_order(world, req.order_id, user_id=req.user_id)


@router.post("/complete")
async def complete(req: OrderCompleteRequest) -> dict:
    async with world.lock:
        return orders.complete_order(world, req.order_id, user_id=req.user_id)
