#!/usr/bin/env python3
"""Phase B — mobility geocode + amap navigation tests.

Run from Sand_box/dynamic-sandbox:
  SANDBOX_MAP_MODE=mock python3 tests/test_mobility_geocode.py
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.world.seed import build_world  # noqa: E402
from app.world.places import resolve_place, nearest_area, parse_coord  # noqa: E402
from app.providers.amap import ProviderUnavailable  # noqa: E402


def assert_true(value, message: str) -> None:
    if not value:
        raise AssertionError(message)


def test_resolve_area_alias() -> None:
    world = build_world(seed=42, randomize=False)
    place = resolve_place(world, "光熙家园", allow_amap=False)
    assert_true(place is not None, "光熙家园 should resolve via alias")
    assert_true(place.area == "望京", f"expected 望京, got {place.area}")
    assert_true(place.source == "sandbox-alias", f"unexpected source {place.source}")


def test_plan_route_with_alias() -> None:
    world = build_world(seed=42, randomize=False)
    result = world.plan_route("光熙家园", "三里屯")
    assert_true(result["success"], f"plan failed: {result}")
    assert_true("fromResolved" in result, "missing fromResolved")
    assert_true(result["fromResolved"]["area"] == "望京", "alias origin area wrong")
    assert_true(len(result["plans"]) >= 2, "expected multiple plans")


def test_plan_route_with_coords() -> None:
    world = build_world(seed=42, randomize=False)
    wj = world.areas["望京"]
    slt = world.areas["三里屯"]
    frm = f"{wj.lon},{wj.lat}"
    to = f"{slt.lon},{slt.lat}"
    result = world.plan_route(frm, to)
    assert_true(result["success"], f"coord plan failed: {result}")
    assert_true(result["fromResolved"]["source"] == "input", "coord source should be input")


def test_amap_geocode_fallback_mocked() -> None:
    world = build_world(seed=42, randomize=False)

    class FakeClient:
        mode = "hybrid"

        def geocode(self, address: str, *, city: str | None = None):
            if "ZZ-Test" in address:
                return {
                    "geocodes": [{
                        "formatted_address": "北京市海淀区丹棱街1号",
                        "location": "116.316464,39.984104",
                        "city": "北京市",
                    }],
                }
            raise ProviderUnavailable("not found")

    place = resolve_place(world, "ZZ-Test-Place-998877", amap_client=FakeClient())
    assert_true(place is not None, "amap geocode should resolve unknown address")
    assert_true(place.source == "amap", f"expected amap source, got {place.source}")
    lat, lon = parse_coord("116.316464,39.984104")
    assert_true(abs(place.lat - lat) < 1e-4 and abs(place.lon - lon) < 1e-4, "coords mismatch")


def test_nearest_area() -> None:
    world = build_world(seed=42, randomize=False)
    wj = world.areas["望京"]
    name = nearest_area(world, wj.lat, wj.lon)
    assert_true(name == "望京", f"expected 望京 nearest, got {name}")


def test_mobility_router_attach_navigation() -> None:
    from app.routers.mobility import _attach_amap_navigation

    base = {
        "success": True,
        "fromResolved": {"location": "116.474,39.997"},
        "toResolved": {"location": "116.454,39.936"},
        "plans": [],
    }

    class FakeAmap:
        mode = "mock"

    with patch("app.routers.mobility.amap_client", FakeAmap()):
        out = _attach_amap_navigation(dict(base), mode="all", city="北京")
    assert_true(out.get("provider_mode") == "mock", "mock mode should skip navigation")


def main() -> None:
    prev = os.environ.get("SANDBOX_MAP_MODE")
    os.environ["SANDBOX_MAP_MODE"] = "mock"
    try:
        test_resolve_area_alias()
        test_plan_route_with_alias()
        test_plan_route_with_coords()
        test_amap_geocode_fallback_mocked()
        test_nearest_area()
        test_mobility_router_attach_navigation()
        print("mobility geocode tests OK")
    finally:
        if prev is None:
            os.environ.pop("SANDBOX_MAP_MODE", None)
        else:
            os.environ["SANDBOX_MAP_MODE"] = prev


if __name__ == "__main__":
    main()
