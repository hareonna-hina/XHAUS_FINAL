#!/usr/bin/env python3
"""Phase E — navigation session + active context tests."""

from __future__ import annotations

import os
import sys
from datetime import timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app import config  # noqa: E402
from app.world.seed import build_world  # noqa: E402
from app.world.nav_service import start_nav, get_nav, evolve_nav_sessions  # noqa: E402
from app.world.context_service import get_active_context, patch_active_context  # noqa: E402


def assert_true(value, message: str) -> None:
    if not value:
        raise AssertionError(message)


def test_start_nav_and_context() -> None:
    world = build_world(seed=7, randomize=False)
    result = start_nav(world, frm="望京", to="三里屯", mode="driving", user_id="default")
    assert_true(result["success"], f"start_nav failed: {result}")
    nav_id = result["nav_id"]
    assert_true(nav_id in world.nav_sessions, "session not stored")

    ctx = get_active_context(world, "default")
    assert_true(ctx.get("navigation"), "navigation context missing")
    assert_true(ctx["navigation"]["nav_id"] == nav_id, "nav_id mismatch in context")

    status = get_nav(world, nav_id)
    assert_true(status["success"], f"get_nav failed: {status}")
    assert_true(status["session"]["status"] == "active", "should be active")


def test_nav_progress_on_tick() -> None:
    world = build_world(seed=8, randomize=False)
    result = start_nav(world, frm="望京", to="国贸", mode="walking", user_id="u1")
    nav_id = result["nav_id"]
    before_seq = world.event_seq
    session = world.nav_sessions[nav_id]
    session.last_progress_at = world.sim_now - timedelta(minutes=config.NAV_PROGRESS_EVENT_EVERY_MIN + 1)

    world.tick_count += 1
    evolve_nav_sessions(world)

    new_events = [e for e in world.events if e.seq > before_seq]
    types = {e.type for e in new_events}
    assert_true("nav.progress" in types or session.remaining_minutes < session.total_minutes,
                f"expected progress evolution, events={types}")


def test_context_patch() -> None:
    world = build_world(seed=1, randomize=False)
    ctx = patch_active_context(world, {
        "dining": {"restaurant": "测试店", "queue_code": "R001-001"},
    }, user_id="default")
    assert_true(ctx["dining"]["restaurant"] == "测试店", "dining patch failed")
    ctx2 = patch_active_context(world, {"clear": ["dining"]}, user_id="default")
    assert_true(ctx2["dining"] is None, "clear dining failed")


def test_travel_context_on_search() -> None:
    world = build_world(seed=3, randomize=False)
    from app.routers.travel import _stub_hotels, _stub_trains
    hotels = _stub_hotels("北京", "武汉火车票")
    assert_true(len(hotels) >= 1, "stub hotels empty")
    patch_active_context(world, {
        "travel": {
            "query": "武汉火车票",
            "city": "北京",
            "hotels_count": len(hotels),
            "trains_count": len(_stub_trains("北京", "武汉火车票")),
        },
    }, user_id="default")
    ctx = get_active_context(world, "default")
    assert_true(ctx.get("travel"), "travel context should be set")


def main() -> None:
    os.environ["SANDBOX_MAP_MODE"] = "mock"
    test_start_nav_and_context()
    test_nav_progress_on_tick()
    test_context_patch()
    test_travel_context_on_search()
    print("nav + context tests OK")


if __name__ == "__main__":
    main()
