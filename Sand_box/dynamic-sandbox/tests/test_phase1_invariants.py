#!/usr/bin/env python3
"""Phase 1 sandbox invariants.

Run from Sand_box/dynamic-sandbox:
  python3 tests/test_phase1_invariants.py
"""

from __future__ import annotations

import sys
from datetime import timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app import config  # noqa: E402
from app.world.seed import build_world  # noqa: E402
from app.world.events import advance_time, evolve_queue, push_event  # noqa: E402

config.SIM_ANCHOR_REAL_CLOCK = False


def assert_true(value, message: str) -> None:
    if not value:
        raise AssertionError(message)


def test_ticket_identity_no_overwrite() -> None:
    world = build_world(seed=42, randomize=False)

    first = world.take_queue("r004", 2, "A")
    second = world.take_queue("r013", 2, "B")

    assert_true(first["success"], f"first take failed: {first}")
    assert_true(second["success"], f"second take failed: {second}")
    assert_true(first["ticket_id"] != second["ticket_id"], "ticket_id must be unique")
    assert_true(first["queue_code"] != second["queue_code"], "queue_code must not collide")
    assert_true(len(world.queue) == 2, "tickets should not overwrite each other")
    assert_true(world.queue_code_index[first["queue_code"]] == first["ticket_id"], "first code index broken")
    assert_true(world.queue_code_index[second["queue_code"]] == second["ticket_id"], "second code index broken")
    assert_true(world.queue_status(ticket_id=first["ticket_id"])["restaurant_id"] == "r004", "ticket_id lookup failed")
    assert_true(world.queue_status(queue_code=second["queue_code"])["restaurant_id"] == "r013", "queue_code lookup failed")


def test_idempotency_key_binds_request_shape() -> None:
    world = build_world(seed=42, randomize=False)

    first = world.take_queue("r004", 2, "A", idempotency_key="same-key")
    duplicate = world.take_queue("r004", 2, "A", idempotency_key="same-key")
    conflict = world.take_queue("r004", 4, "A", idempotency_key="same-key")

    assert_true(first["success"], f"first take failed: {first}")
    assert_true(duplicate["success"] and duplicate.get("duplicate"), f"duplicate not recognized: {duplicate}")
    assert_true(conflict["success"] is False, "different request must not reuse idempotency key")
    assert_true(conflict.get("incident") == "idempotency_conflict", f"wrong conflict payload: {conflict}")


def test_event_gap_detection() -> None:
    world = build_world(seed=42, randomize=False)

    for index in range(505):
        push_event(
            world,
            "test.event",
            {"kind": "test", "id": str(index)},
            {"index": index},
            f"event {index}",
        )

    resp = world.read_events(since=0, limit=10)
    assert_true(resp["truncated"], "event log should report truncated history")
    assert_true(resp["gap_detected"], "old since should report gap")
    assert_true(resp["missed_count"] > 0, "missed_count should be positive")
    assert_true(resp["oldest_seq"] > 1, "oldest_seq should advance after truncation")


def test_manual_time_advance_resolves_ticket_id_snapshots() -> None:
    world = build_world(seed=42, randomize=False)
    taken = world.take_queue("r004", 2, "A", scenario="ahead_10")

    assert_true(taken["success"], f"take failed: {taken}")
    before = world.queue_status(ticket_id=taken["ticket_id"])
    assert_true(before["status"] == "waiting", f"ticket should be waiting: {before}")

    advance_time(world, minutes=8, reason="test")
    after = world.queue_status(ticket_id=taken["ticket_id"])

    assert_true(after["status"] in {"waiting", "called"}, f"unexpected status after advance: {after}")
    assert_true(after["ahead"] < before["ahead"], f"manual advance did not move queue: before={before} after={after}")


def test_ticket_cleanup_removes_secondary_indexes() -> None:
    world = build_world(seed=42, randomize=False)
    taken = world.take_queue("r004", 2, "A", idempotency_key="ttl-key", scenario="ahead_10")

    assert_true(taken["success"], f"take failed: {taken}")
    ticket = world.queue[taken["ticket_id"]]
    ticket.status = "cancelled"
    ticket.cancelled_at = world.sim_now
    world.sim_now += timedelta(minutes=config.QUEUE_TICKET_TTL_MIN + 1)

    evolve_queue(world)

    assert_true(taken["ticket_id"] not in world.queue, "expired ticket should be removed")
    assert_true(taken["queue_code"] not in world.queue_code_index, "queue_code index should be removed")
    assert_true("ttl-key" not in world.idempotency_index, "idempotency index should be removed")


def main() -> None:
    test_ticket_identity_no_overwrite()
    test_idempotency_key_binds_request_shape()
    test_event_gap_detection()
    test_manual_time_advance_resolves_ticket_id_snapshots()
    test_ticket_cleanup_removes_secondary_indexes()
    print("phase1 invariants OK")


if __name__ == "__main__":
    main()
