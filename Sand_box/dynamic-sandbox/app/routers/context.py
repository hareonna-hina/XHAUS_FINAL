# -*- coding: utf-8 -*-
"""跨 skill 上下文 router（prefix /context）。"""

from __future__ import annotations

from fastapi import APIRouter, Query

from app.models import ContextPatchRequest
from app.world.context_service import get_active_context, patch_active_context
from app.world.state import world

router = APIRouter(prefix="/context", tags=["context"])


@router.get("/active")
async def get_context(
    user_id: str = Query(default="default", description="用户 ID"),
) -> dict:
    """读取结构化活跃上下文（对齐 active-context.json）。"""
    async with world.lock:
        ctx = get_active_context(world, user_id=user_id)
    return {"success": True, "context": ctx}


@router.post("/active")
async def update_context(req: ContextPatchRequest) -> dict:
    """合并更新活跃上下文；default 用户会同步写入 workspace/active-context.json。"""
    async with world.lock:
        ctx = patch_active_context(world, req.model_dump(exclude_none=True), user_id=req.user_id)
    return {"success": True, "context": ctx}
