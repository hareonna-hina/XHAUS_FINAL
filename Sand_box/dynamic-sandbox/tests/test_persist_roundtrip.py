#!/usr/bin/env python3
"""Phase 0 persistence tests.

Run from Sand_box/dynamic-sandbox:
  python3 tests/test_persist_roundtrip.py
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app import config  # noqa: E402
from app.world.seed import build_world  # noqa: E402
from app.world.persist import (  # noqa: E402
    delete_snapshot_file,
    load_world_or_none,
    persist_after_reset,
    read_snapshot_file,
    save_world_locked,
    world_from_dict,
    world_to_dict,
    write_snapshot,
)

config.SIM_ANCHOR_REAL_CLOCK = False


def assert_true(value, message: str) -> None:
    if not value:
        raise AssertionError(message)


def test_roundtrip_in_memory() -> None:
    world = build_world(seed=42, randomize=False)
    taken = world.take_queue("r004", 2, "持久化测试", user_id="persist-user")
    assert_true(taken["success"], f"take failed: {taken}")

    data = world_to_dict(world)
    restored = world_from_dict(data)

    assert_true(restored.sim_now == world.sim_now, "sim_now mismatch")
    assert_true(restored.tick_count == world.tick_count, "tick_count mismatch")
    assert_true(len(restored.queue) == len(world.queue), "queue size mismatch")
    assert_true(taken["ticket_id"] in restored.queue, "ticket missing after roundtrip")
    assert_true(restored.queue[taken["ticket_id"]].user_id == "persist-user", "user_id lost")
    assert_true(
        restored.restaurants["r004"].queue_waiting == world.restaurants["r004"].queue_waiting,
        "restaurant state mismatch",
    )


def test_disk_roundtrip(tmp_path: Path) -> None:
    old_enabled = config.SNAPSHOT_ENABLED
    old_path = config.SNAPSHOT_PATH
    old_bak = config.SNAPSHOT_BACKUP_PATH
    try:
        config.SNAPSHOT_ENABLED = True
        config.SNAPSHOT_PATH = str(tmp_path / "world.snapshot.json")
        config.SNAPSHOT_BACKUP_PATH = str(tmp_path / "world.snapshot.bak.json")

        world = build_world(seed=7, randomize=False)
        world.take_queue("r003", 2, "磁盘测试", user_id="disk-user")
        save_world_locked(world)

        raw = read_snapshot_file()
        assert_true(raw is not None, "snapshot file missing")
        assert_true(raw["schema_version"] == config.SNAPSHOT_SCHEMA_VERSION, "bad schema")

        loaded = load_world_or_none()
        assert_true(loaded is not None, "load_world_or_none failed")
        assert_true(len(loaded.queue) == 1, "loaded queue empty")
        ticket = next(iter(loaded.queue.values()))
        assert_true(ticket.user_id == "disk-user", "user_id not restored from disk")
    finally:
        config.SNAPSHOT_ENABLED = old_enabled
        config.SNAPSHOT_PATH = old_path
        config.SNAPSHOT_BACKUP_PATH = old_bak


def test_reset_persists_fresh_world(tmp_path: Path) -> None:
    from app.world import events as ev

    old_enabled = config.SNAPSHOT_ENABLED
    old_path = config.SNAPSHOT_PATH
    old_bak = config.SNAPSHOT_BACKUP_PATH
    try:
        config.SNAPSHOT_ENABLED = True
        config.SNAPSHOT_PATH = str(tmp_path / "world.snapshot.json")
        config.SNAPSHOT_BACKUP_PATH = str(tmp_path / "world.snapshot.bak.json")

        world = build_world(seed=1, randomize=False)
        world.take_queue("r004", 2, "将被重置")
        save_world_locked(world)

        ev.reset_world(world, seed=99, randomize=False)
        raw = read_snapshot_file()
        assert_true(raw is not None, "snapshot missing after reset")
        assert_true(len(raw["queue"]) == 0, "reset should clear queue in snapshot")
    finally:
        config.SNAPSHOT_ENABLED = old_enabled
        config.SNAPSHOT_PATH = old_path
        config.SNAPSHOT_BACKUP_PATH = old_bak


def main() -> None:
    import tempfile

    test_roundtrip_in_memory()
    with tempfile.TemporaryDirectory() as td:
        test_disk_roundtrip(Path(td))
        test_reset_persists_fresh_world(Path(td))
    print("persist roundtrip OK")


if __name__ == "__main__":
    main()
