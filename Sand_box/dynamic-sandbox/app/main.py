# -*- coding: utf-8 -*-
"""FastAPI 应用入口（API 层）。

职责（spec.md §8.3）：
  - 创建 FastAPI 实例。
  - lifespan：startup 用 asyncio.create_task 拉起后台世界时钟（E2），shutdown 优雅取消。
  - include 全部 7 个 router（restaurants / queue / weather / mobility /
    entertainment / events / admin）。
  - 加 CORS（全开，便于浏览器端 / skill 直接 fetch）。
  - 提供 GET /（健康检查 + 世界概览）与 GET /health（存活探针）。

并发约定：所有「读多字段拼响应」都在 `async with world.lock:` 内完成，
避免读到 tick 半途的撕裂状态。业务逻辑全在 world 单例的方法里，本层只做拼装。
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.world.state import world
from app.world.clock import world_clock_loop
from app.world.persist import persist_loop, persist_world
from app import config
from app.routers import (
    restaurants,
    queue,
    orders,
    weather,
    mobility,
    geo,
    entertainment,
    events,
    admin,
    context,
    travel,
)

logger = logging.getLogger("sandbox.main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """启动后台时钟（E2）与定时快照；退出时写盘并取消任务。"""
    clock_task = asyncio.create_task(world_clock_loop())
    persist_task = asyncio.create_task(persist_loop(world))
    logger.info(
        "后台世界时钟已启动；快照 %s（间隔 %.0fs）",
        "开启" if config.SNAPSHOT_ENABLED else "关闭",
        config.SNAPSHOT_INTERVAL_SECONDS,
    )
    try:
        yield
    finally:
        for task in (persist_task, clock_task):
            task.cancel()
        for task in (persist_task, clock_task):
            try:
                await task
            except asyncio.CancelledError:
                pass
        try:
            path = await persist_world(world)
            if path:
                logger.info("关闭前快照已写入 %s", path)
        except Exception:  # noqa: BLE001
            logger.exception("关闭前快照写入失败")
        logger.info("后台世界时钟已停止")


app = FastAPI(
    title="全天候私人管家 · 动态沙盒",
    version="1.0",
    description="美团黑客松 · 任务④ 自建动态 Mock 后端 + 任务③ 7×24 主动协同事件流",
    lifespan=lifespan,
)

# CORS 全开，便于本地前端 / skill 直接 fetch
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 注册全部 router（模块名 + router 变量名 + prefix 均与 SPEC 契约一致）
for _m in (restaurants, queue, orders, weather, mobility, geo, entertainment, events, admin, context, travel):
    app.include_router(_m.router)


@app.get("/", tags=["meta"])
async def root() -> dict:
    """健康检查 + 世界概览（对齐 api.md §1）。"""
    async with world.lock:
        return world.overview()


@app.get("/health", tags=["meta"])
async def health() -> dict:
    """存活探针（对齐 api.md §2）。单字段只读，无需持锁。"""
    from app.providers.amap import amap_client
    from app.world.persist import snapshot_exists

    return {
        "status": "ok",
        "tick_count": world.tick_count,
        "sim_now": world.sim_iso(),
        "weather_source": world.weather.source,
        "map_provider_mode": amap_client.mode,
        "amap": amap_client.call_stats(),
        "snapshot_enabled": config.SNAPSHOT_ENABLED,
        "snapshot_exists": snapshot_exists(),
    }
