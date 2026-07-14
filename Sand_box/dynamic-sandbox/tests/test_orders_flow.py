#!/usr/bin/env python3
"""Phase 2 orders flow tests."""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app import config  # noqa: E402
from app.world.seed import build_world  # noqa: E402
from app.world import orders_service as orders  # noqa: E402
from app.world import events as ev  # noqa: E402
from app.world.context_service import get_active_context  # noqa: E402

config.SIM_ANCHOR_REAL_CLOCK = False


def assert_true(value, message: str) -> None:
    if not value:
        raise AssertionError(message)


def test_order_happy_path() -> None:
    world = build_world(seed=42, randomize=False)
    menu = orders.get_menu(world, "r004")
    assert_true(menu["success"], f"menu failed: {menu}")
    item_id = menu["menu"][0]["id"]

    draft = orders.draft_order(
        world,
        "r004",
        [{"item_id": item_id, "quantity": 1}],
        user_id="u1",
        customer_name="测试",
    )
    assert_true(draft["success"], f"draft failed: {draft}")
    oid = draft["order_id"]
    assert_true(draft["requires_user_confirmation"], "draft should need confirmation")

    bare_pay = orders.pay_order(world, oid, user_id="u1")
    assert_true(bare_pay["success"] is False, "pay before confirm must fail")

    confirm = orders.confirm_order(world, oid, user_id="u1")
    assert_true(confirm["success"] and confirm["can_pay"], f"confirm failed: {confirm}")

    paid = orders.pay_order(world, oid, user_id="u1", payment_method="wechat")
    assert_true(paid["success"], f"pay failed: {paid}")
    assert_true(world.orders[oid].status == "preparing", "should be preparing after pay")

    ctx = get_active_context(world, "u1")
    assert_true(ctx.get("order"), "context.order missing after pay")
    assert_true(ctx["order"]["order_id"] == oid, "context order_id mismatch")
    assert_true(ctx["order"]["status"] in ("preparing", "paid"), f"bad order status in context: {ctx['order']['status']}")
    assert_true(ctx["order"]["total"] == world.orders[oid].total, "context total mismatch")

    ev.advance_time(world, minutes=30, reason="test")
    st = orders.get_order(world, oid, user_id="u1")
    assert_true(st["status"] in ("ready", "preparing"), f"unexpected after advance: {st}")
    if st["status"] == "ready":
        ctx_ready = get_active_context(world, "u1")
        assert_true(ctx_ready.get("order", {}).get("status") == "ready", "context should reflect ready")
        done = orders.complete_order(world, oid, user_id="u1")
        assert_true(done["success"], f"complete failed: {done}")
        ctx_done = get_active_context(world, "u1")
        assert_true(ctx_done.get("order") is None, "order context should clear after complete")


def test_pay_failed_scenario() -> None:
    world = build_world(seed=7, randomize=False)
    menu = orders.get_menu(world, "r003")
    item_id = menu["menu"][0]["id"]
    draft = orders.draft_order(world, "r003", [{"item_id": item_id, "quantity": 1}], user_id="u2")
    oid = draft["order_id"]
    orders.confirm_order(world, oid, user_id="u2")
    failed = orders.pay_order(world, oid, user_id="u2", scenario="pay_failed")
    assert_true(failed["success"] is False, "pay_failed should return failure")
    assert_true(world.orders[oid].status == "confirmed", "should stay confirmed after failed pay")


def main() -> None:
    test_order_happy_path()
    test_pay_failed_scenario()
    print("orders flow OK")


if __name__ == "__main__":
    main()
