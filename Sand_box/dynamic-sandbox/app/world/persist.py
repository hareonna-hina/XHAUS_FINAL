# -*- coding: utf-8 -*-
"""世界快照持久化（Phase 0）。

启动时从磁盘恢复 WorldState；运行中定时写盘；关闭时最终写盘。
admin reset 会删除旧快照并立即写入新世界。
"""

from __future__ import annotations

import asyncio
import json
import logging
import random
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any

from app import config

logger = logging.getLogger("sandbox.persist")

# scripted_overrides 里以 set 存储的键
_OVERRIDE_SET_KEYS = frozenset({
    "locked_restaurants",
    "closed_restaurants",
    "closed_venues",
})


def _dt_to_str(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return dt.replace(microsecond=0).isoformat()


def _dt_from_str(value: str | None) -> datetime | None:
    if not value:
        return None
    return datetime.fromisoformat(value)


def _serialize_obj(obj: Any) -> Any:
    if isinstance(obj, datetime):
        return {"__dt__": _dt_to_str(obj)}
    if isinstance(obj, tuple):
        return {"__tuple__": [_serialize_obj(x) for x in obj]}
    if isinstance(obj, set):
        return {"__set__": sorted(obj, key=str)}
    if isinstance(obj, dict):
        return {k: _serialize_obj(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_serialize_obj(v) for v in obj]
    return obj


def _deserialize_obj(obj: Any) -> Any:
    if isinstance(obj, dict):
        if "__dt__" in obj:
            return _dt_from_str(obj["__dt__"])
        if "__tuple__" in obj:
            return tuple(_deserialize_obj(x) for x in obj["__tuple__"])
        if "__set__" in obj:
            return set(_deserialize_obj(x) for x in obj["__set__"])
        return {k: _deserialize_obj(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_deserialize_obj(v) for v in obj]
    return obj


def _rng_to_dict(rng: random.Random) -> dict:
    version, internal, gauss = rng.getstate()
    return {"version": version, "state": list(internal), "gauss": gauss}


def _rng_from_dict(data: dict) -> random.Random:
    rng = random.Random()
    rng.setstate((data["version"], tuple(data["state"]), data["gauss"]))
    return rng


def _restaurant_to_dict(r) -> dict:
    from dataclasses import asdict
    from app.world.state import Restaurant
    assert isinstance(r, Restaurant)
    return _serialize_obj(asdict(r))


def _restaurant_from_dict(data: dict):
    from app.world.state import Restaurant
    d = _deserialize_obj(data)
    return Restaurant(**d)


def _venue_to_dict(v) -> dict:
    from dataclasses import asdict
    from app.world.state import Venue
    assert isinstance(v, Venue)
    return _serialize_obj(asdict(v))


def _venue_from_dict(data: dict):
    from app.world.state import Venue
    d = _deserialize_obj(data)
    return Venue(**d)


def _area_to_dict(a) -> dict:
    from dataclasses import asdict
    from app.world.state import Area
    assert isinstance(a, Area)
    return _serialize_obj(asdict(a))


def _area_from_dict(data: dict):
    from app.world.state import Area, Station
    d = _deserialize_obj(data)
    stations = [Station(name=s["name"], lines=list(s["lines"])) for s in d.pop("stations")]
    return Area(stations=stations, **d)


def _weather_to_dict(w) -> dict:
    from dataclasses import asdict
    from app.world.state import WeatherState
    assert isinstance(w, WeatherState)
    return _serialize_obj(asdict(w))


def _weather_from_dict(data: dict):
    from app.world.state import WeatherState
    d = _deserialize_obj(data)
    return WeatherState(**d)


def _ticket_to_dict(t) -> dict:
    from dataclasses import asdict
    from app.world.state import QueueTicket
    assert isinstance(t, QueueTicket)
    return _serialize_obj(asdict(t))


def _ticket_from_dict(data: dict):
    from app.world.state import QueueTicket
    d = _deserialize_obj(data)
    return QueueTicket(**d)


def _order_to_dict(o) -> dict:
    from dataclasses import asdict
    from app.world.state import Order
    assert isinstance(o, Order)
    return _serialize_obj(asdict(o))


def _order_from_dict(data: dict):
    from app.world.state import Order, OrderLine
    d = _deserialize_obj(data)
    lines = [OrderLine(**line) for line in d.pop("lines")]
    return Order(lines=lines, **d)


def _event_to_dict(e) -> dict:
    from dataclasses import asdict
    from app.world.state import WorldEvent
    assert isinstance(e, WorldEvent)
    return _serialize_obj(asdict(e))


def _event_from_dict(data: dict):
    from app.world.state import WorldEvent
    d = _deserialize_obj(data)
    return WorldEvent(**d)


def _nav_to_dict(nav) -> dict:
    from dataclasses import asdict
    from app.world.state import NavSession
    assert isinstance(nav, NavSession)
    return _serialize_obj(asdict(nav))


def _nav_from_dict(data: dict):
    from app.world.state import NavSession
    d = _deserialize_obj(data)
    return NavSession(**d)


def _overrides_to_dict(overrides: dict) -> dict:
    out: dict = {}
    for key, value in overrides.items():
        if key in _OVERRIDE_SET_KEYS and isinstance(value, set):
            out[key] = sorted(value, key=str)
        else:
            out[key] = value
    return out


def _overrides_from_dict(data: dict) -> dict:
    out: dict = {}
    for key, value in data.items():
        if key in _OVERRIDE_SET_KEYS and isinstance(value, list):
            out[key] = set(value)
        else:
            out[key] = value
    return out


def world_to_dict(world) -> dict:
    """序列化 WorldState。调用方需持 world.lock。"""
    return {
        "schema_version": config.SNAPSHOT_SCHEMA_VERSION,
        "saved_at": datetime.now().replace(microsecond=0).isoformat(),
        "sim_now": _dt_to_str(world.sim_now),
        "time_scale": world.time_scale,
        "tick_seconds": world.tick_seconds,
        "tick_count": world.tick_count,
        "paused": world.paused,
        "rng": _rng_to_dict(world.rng),
        "restaurants": {k: _restaurant_to_dict(v) for k, v in world.restaurants.items()},
        "venues": {k: _venue_to_dict(v) for k, v in world.venues.items()},
        "areas": {k: _area_to_dict(v) for k, v in world.areas.items()},
        "weather": _weather_to_dict(world.weather),
        "queue": {k: _ticket_to_dict(v) for k, v in world.queue.items()},
        "queue_code_index": dict(world.queue_code_index),
        "next_seq_per_rest": dict(world.next_seq_per_rest),
        "idempotency_index": dict(world.idempotency_index),
        "orders": {k: _order_to_dict(v) for k, v in world.orders.items()},
        "order_idempotency_index": dict(world.order_idempotency_index),
        "events": [_event_to_dict(e) for e in world.events],
        "event_seq": world.event_seq,
        "scripted_overrides": _overrides_to_dict(world.scripted_overrides),
        "nav_sessions": {k: _nav_to_dict(v) for k, v in world.nav_sessions.items()},
        "active_context": dict(world.active_context),
    }


def world_from_dict(data: dict):
    """从快照 dict 构造 WorldState（新 lock）。"""
    from app.world.state import WorldState

    if data.get("schema_version") not in (1, 2, config.SNAPSHOT_SCHEMA_VERSION):
        raise ValueError(f"不支持的快照版本: {data.get('schema_version')}")

    return WorldState(
        lock=asyncio.Lock(),
        rng=_rng_from_dict(data["rng"]),
        sim_now=_dt_from_str(data["sim_now"]),
        time_scale=float(data["time_scale"]),
        tick_seconds=float(data["tick_seconds"]),
        tick_count=int(data["tick_count"]),
        paused=bool(data["paused"]),
        restaurants={k: _restaurant_from_dict(v) for k, v in data["restaurants"].items()},
        venues={k: _venue_from_dict(v) for k, v in data["venues"].items()},
        areas={k: _area_from_dict(v) for k, v in data["areas"].items()},
        weather=_weather_from_dict(data["weather"]),
        queue={k: _ticket_from_dict(v) for k, v in data["queue"].items()},
        queue_code_index=dict(data["queue_code_index"]),
        next_seq_per_rest={k: int(v) for k, v in data["next_seq_per_rest"].items()},
        idempotency_index=dict(data["idempotency_index"]),
        orders={k: _order_from_dict(v) for k, v in data.get("orders", {}).items()},
        order_idempotency_index=dict(data.get("order_idempotency_index", {})),
        events=[_event_from_dict(e) for e in data["events"]],
        event_seq=int(data["event_seq"]),
        scripted_overrides=_overrides_from_dict(data.get("scripted_overrides") or {}),
        nav_sessions={k: _nav_from_dict(v) for k, v in data.get("nav_sessions", {}).items()},
        active_context={k: dict(v) for k, v in (data.get("active_context") or {}).items()},
    )


def snapshot_path() -> Path:
    return Path(config.SNAPSHOT_PATH)


def snapshot_exists() -> bool:
    return config.SNAPSHOT_ENABLED and snapshot_path().is_file()


def delete_snapshot_file() -> bool:
    """删除磁盘快照。返回是否删除了文件。"""
    path = snapshot_path()
    removed = False
    if path.is_file():
        path.unlink()
        removed = True
    bak = Path(config.SNAPSHOT_BACKUP_PATH)
    if bak.is_file():
        bak.unlink()
    return removed


def write_snapshot(data: dict) -> Path:
    """原子写入快照（先写 .tmp 再 replace）。"""
    path = snapshot_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    payload = json.dumps(data, ensure_ascii=False, indent=2)
    tmp.write_text(payload, encoding="utf-8")
    if path.is_file():
        shutil.copy2(path, config.SNAPSHOT_BACKUP_PATH)
    tmp.replace(path)
    return path


def read_snapshot_file() -> dict | None:
    if not config.SNAPSHOT_ENABLED:
        return None
    path = snapshot_path()
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        logger.warning("读取快照失败 (%s): %s", path, exc)
        bak = Path(config.SNAPSHOT_BACKUP_PATH)
        if bak.is_file():
            try:
                logger.info("尝试从备份恢复: %s", bak)
                return json.loads(bak.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as exc2:
                logger.warning("备份快照也无效: %s", exc2)
        return None


def load_world_or_none():
    """启动时加载世界；失败或不存在则返回 None。"""
    raw = read_snapshot_file()
    if raw is None:
        return None
    try:
        world = world_from_dict(raw)
        logger.info(
            "已从快照恢复世界 sim_now=%s tick_count=%s queue=%s",
            world.sim_iso(),
            world.tick_count,
            len(world.queue),
        )
        return world
    except Exception as exc:  # noqa: BLE001
        logger.error("快照反序列化失败，将使用种子世界: %s", exc)
        return None


def save_world_locked(world) -> Path | None:
    """从已持锁的 world 写盘。调用方需持 world.lock。"""
    if not config.SNAPSHOT_ENABLED:
        return None
    data = world_to_dict(world)
    path = write_snapshot(data)
    logger.debug("快照已写入 %s", path)
    return path


def persist_after_reset(world) -> Path | None:
    """reset 后：删旧快照并立即写入新世界。调用方需持 world.lock。"""
    delete_snapshot_file()
    return save_world_locked(world)


async def persist_world(world) -> Path | None:
    """异步安全写盘（内部持锁）。"""
    if not config.SNAPSHOT_ENABLED:
        return None
    async with world.lock:
        return save_world_locked(world)


async def persist_loop(world) -> None:
    """后台定时落盘。"""
    interval = max(10.0, config.SNAPSHOT_INTERVAL_SECONDS)
    logger.info("快照定时落盘已启动，间隔 %.0fs，路径 %s", interval, config.SNAPSHOT_PATH)
    while True:
        await asyncio.sleep(interval)
        try:
            await persist_world(world)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001
            logger.exception("定时快照失败（将继续重试）")
