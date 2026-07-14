# -*- coding: utf-8 -*-
"""控场 router（prefix /admin）—— E7 演示控场。

POST /admin/inject   注入剧情（让某餐厅立刻满座/剩N桌/立刻下雨等）
POST /admin/clock    改世界倍速 / tick 间隔 / 暂停（加速让 10min 演化在数十秒看完）
POST /admin/reset    重置世界（可选 seed 复现同一随机世界）
GET  /admin/state    世界全局快照（debug）
GET  /admin/snapshot 磁盘持久化快照（路线图别名）

控场算子全在 app.world.events（inject_scenario / set_clock / reset_world），本层只持锁转调。
"""

from __future__ import annotations

import hmac

from fastapi import APIRouter, Depends, Header, HTTPException

from app import config
from app.models import InjectRequest, ClockRequest, ResetRequest, TimeAdvanceRequest, PoiImportRequest
from app.world.state import world
from app.world import events as ev


async def require_admin(x_admin_token: str | None = Header(default=None)) -> None:
    """所有 /admin/* 要求 X-Admin-Token 匹配（env SANDBOX_ADMIN_TOKEN 或本地默认值）。"""
    if not x_admin_token or not hmac.compare_digest(x_admin_token, config.ADMIN_TOKEN):
        raise HTTPException(status_code=401, detail="admin 鉴权失败：缺少或错误的 X-Admin-Token")


router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(require_admin)])


@router.post("/inject")
async def inject(req: InjectRequest) -> dict:
    """注入剧情（对齐 api.md §14）。未知 kind / 找不到资源 → 200 + {success:false,error}。"""
    # 把请求体里 kind 之外的字段收成 params 传给算子（None 也无妨，算子内有默认值）
    params = {
        "restaurant_id": req.restaurant_id,
        "venue_id": req.venue_id,
        "queue_code": req.queue_code,
        "seats": req.seats,
        "waiting": req.waiting,
        "minutes": req.minutes,
        "reason": req.reason,
    }
    async with world.lock:
        return ev.inject_scenario(world, req.kind, params)


@router.post("/clock")
async def clock(req: ClockRequest) -> dict:
    """改世界倍速 / 暂停（对齐 api.md §15）。只改传入的非 None 字段。"""
    async with world.lock:
        return ev.set_clock(
            world,
            time_scale=req.time_scale,
            tick_seconds=req.tick_seconds,
            paused=req.paused,
        )


@router.post("/time/advance")
async def advance_time(req: TimeAdvanceRequest) -> dict:
    """确定性推进世界时间，并返回推进期间产生的事件。"""
    async with world.lock:
        return ev.advance_time(
            world,
            minutes=req.minutes,
            reason=req.reason,
            step_minutes=req.step_minutes,
        )


@router.post("/reset")
async def reset(req: ResetRequest | None = None) -> dict:
    """重置世界（对齐 api.md §16）。传 seed 可复现同一随机世界。"""
    seed = req.seed if req is not None else None
    randomize = req.randomize if req is not None else None
    import_poi = req.import_poi if req is not None else None
    async with world.lock:
        ev.reset_world(world, seed, randomize=randomize, import_poi=import_poi)
        return {
            "success": True,
            "message": "世界已重置",
            "seed": seed,
            "randomize": randomize,
            "import_poi": import_poi,
            "sim_now": world.sim_iso(),
            "counts": {
                "restaurants": len(world.restaurants),
                "venues": len(world.venues),
                "areas": len(world.areas),
            },
            "poi_import": world.scripted_overrides.get("_poi_import"),
        }


@router.post("/import/poi")
async def import_poi(req: PoiImportRequest | None = None) -> dict:
    """从高德拉取 POI 刷新餐厅/娱乐场所快照（Phase C）。"""
    from app.world.poi_import import import_from_amap

    body = req or PoiImportRequest()
    async with world.lock:
        return import_from_amap(
            world,
            areas=body.areas,
            restaurant_keywords=body.restaurant_keywords,
            venue_keywords=body.venue_keywords,
            replace=body.replace,
            randomize=body.randomize,
            min_restaurants=body.min_restaurants,
        )


def _jsonable(obj):
    """把快照里可能出现的 set（scripted_overrides 的 locked_restaurants 等）
    递归转成 list，保证 FastAPI 能序列化（核心层 snapshot 会原样返回 set）。"""
    if isinstance(obj, set):
        return sorted(obj, key=str)
    if isinstance(obj, dict):
        return {k: _jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_jsonable(v) for v in obj]
    return obj


@router.get("/state")
async def state() -> dict:
    """世界全局快照（对齐 api.md §17）。"""
    async with world.lock:
        return _jsonable(world.snapshot())


@router.get("/snapshot")
async def snapshot() -> dict:
    """持久化视角的世界快照（路线图别名；优先读磁盘快照文件）。"""
    from app.world import persist

    disk = persist.read_snapshot_file()
    if disk is not None:
        return _jsonable(disk)
    async with world.lock:
        body = _jsonable(world.snapshot())
        body["schema_version"] = config.SNAPSHOT_SCHEMA_VERSION
        body["saved_at"] = None
        body["note"] = "内存快照（尚未写入磁盘）"
        return body
