# -*- coding: utf-8 -*-
"""酒旅沙盒 router（prefix /travel）—— 演示快照，替代真实 mttravel CLI。"""

from __future__ import annotations

from fastapi import APIRouter, Query

from app.world.state import world

router = APIRouter(prefix="/travel", tags=["travel"])


def _stub_hotels(city: str, query: str) -> list[dict]:
    return [
        {
            "name": f"{city}中心智选假日酒店",
            "rating": 4.6,
            "price": "￥398起/晚",
            "area": city,
            "tags": ["地铁近", "含早"],
            "source": "sandbox",
        },
        {
            "name": f"{city}望京凯悦酒店",
            "rating": 4.8,
            "price": "￥688起/晚",
            "area": "望京",
            "tags": ["商务", "泳池"],
            "source": "sandbox",
        },
    ]


def _stub_trains(city: str, query: str) -> list[dict]:
    return [
        {
            "train": "G79",
            "from": city,
            "to": "武汉",
            "depart": "08:00",
            "arrive": "12:18",
            "price": "￥520起",
            "seat": "二等座",
            "source": "sandbox",
        },
        {
            "train": "G505",
            "from": city,
            "to": "上海",
            "depart": "09:15",
            "arrive": "14:02",
            "price": "￥553起",
            "seat": "二等座",
            "source": "sandbox",
        },
    ]


@router.get("/search")
async def travel_search(
    query: str = Query(..., description="酒旅查询，如 周末武汉火车票 / 开封酒店"),
    city: str = Query(default="北京", description="出发或定位城市"),
    user_id: str = Query(default="default"),
) -> dict:
    """沙盒酒旅搜索（演示数据，非真实预订）。"""
    async with world.lock:
        from app.world.context_service import patch_active_context
        result = {
            "success": True,
            "source": "sandbox",
            "mode": "stub",
            "message": "沙盒酒旅演示数据（非真实美团 API）；如需真实供给请配置 mttravel CLI",
            "query": query,
            "city": city,
            "sim_now": world.sim_iso(),
            "hotels": _stub_hotels(city, query),
            "trains": _stub_trains(city, query),
        }
        patch_active_context(world, {
            "travel": {
                "query": query,
                "city": city,
                "mode": "sandbox_stub",
                "summary": f"{city} 酒旅演示结果（{len(result['hotels'])} 酒店 / {len(result['trains'])} 车次）",
            },
        }, user_id=user_id)
        return result
