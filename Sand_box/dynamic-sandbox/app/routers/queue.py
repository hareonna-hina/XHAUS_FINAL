# -*- coding: utf-8 -*-
"""排队 router（prefix /queue）。

POST /queue/take      取号
GET  /queue/status    查进度（query: ticket_id 或 queue_code）
POST /queue/cancel    取消

字段贴近现有 skill 的排队读法（ticket_id/queue_code/status/ahead/eta_min/status_text）。
排队的演化（ahead 递减 / 叫号 / 概率取消）由后台 tick 主动做，本层只读写一次状态。
"""

from __future__ import annotations

from fastapi import APIRouter, Query

from app.models import QueueTakeRequest, QueueCancelRequest
from app.world.state import world

router = APIRouter(prefix="/queue", tags=["queue"])


@router.post("/take")
async def take(req: QueueTakeRequest) -> dict:
    """取号（对齐 api.md §5）。业务失败返回 200 + {success:false,error}。"""
    async with world.lock:
        return world.take_queue(
            restaurant_id=req.restaurant_id,
            people=req.people,
            customer_name=req.customer_name,
            user_id=req.user_id,
            idempotency_key=req.idempotency_key,
            scenario=req.scenario,
        )


@router.get("/status")
async def status(
    queue_code: str | None = Query(default=None, description="展示排队号，例 R004-001"),
    ticket_id: str | None = Query(default=None, description="票据唯一 ID，例 qt-xxxx"),
    user_id: str | None = Query(default=None, description="传入时校验票据归属"),
) -> dict:
    """查排队进度（对齐 api.md §6）。"""
    if not queue_code and not ticket_id:
        return {"success": False, "error": "缺少 ticket_id 或 queue_code"}
    async with world.lock:
        return world.queue_status(queue_code=queue_code, ticket_id=ticket_id, user_id=user_id)


@router.get("/list")
async def list_tickets(
    user_id: str | None = Query(default=None, description="按用户过滤；不传返回全部"),
    include_finished: bool = Query(default=False, description="是否含已完成/取消的票"),
) -> dict:
    """列出排队票（多用户隔离查询入口）。"""
    async with world.lock:
        return world.list_queue(user_id=user_id, include_finished=include_finished)


@router.post("/cancel")
async def cancel(req: QueueCancelRequest) -> dict:
    """取消排队（对齐 api.md §7）。非 waiting 不可取消。"""
    if not req.queue_code and not req.ticket_id:
        return {"success": False, "error": "缺少 ticket_id 或 queue_code"}
    async with world.lock:
        return world.cancel_queue(queue_code=req.queue_code, ticket_id=req.ticket_id, user_id=req.user_id)
