#!/usr/bin/env python3
"""Phase C — POI import tests (mocked amap, no network).

Run from Sand_box/dynamic-sandbox:
  SANDBOX_MAP_MODE=mock python3 tests/test_poi_import.py
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.world.seed import build_world  # noqa: E402
from app.world.poi_import import (  # noqa: E402
    import_from_amap,
    poi_to_restaurant,
    poi_to_venue,
)
from app import config  # noqa: E402


def assert_true(value, message: str) -> None:
    if not value:
        raise AssertionError(message)


MOCK_POIS = {
    "望京火锅": {
        "pois": [
            {
                "id": "B000TEST01",
                "name": "测试火锅望京店",
                "type": "餐饮服务;中餐厅;火锅店",
                "address": "北京市朝阳区望京街1号",
                "location": "116.474,39.997",
                "tel": "010-12345678",
            },
            {
                "id": "B000TEST02",
                "name": "测试烤肉望京店",
                "type": "餐饮服务;中餐厅;烧烤店",
                "address": "北京市朝阳区望京街2号",
                "location": "116.475,39.998",
            },
        ],
    },
    "望京电影院": {
        "pois": [
            {
                "id": "B000TEST03",
                "name": "测试影城望京店",
                "type": "体育休闲服务;影剧院;电影院",
                "address": "北京市朝阳区望京街3号",
                "location": "116.476,39.999",
            },
        ],
    },
}


class FakeAmap:
    mode = "hybrid"
    available = True

    def place_text(self, keywords: str, *, city: str | None = None, limit: int = 10):
        for key, payload in MOCK_POIS.items():
            if key in keywords:
                return payload
        return {"pois": []}


def test_poi_to_restaurant() -> None:
    world = build_world(seed=1, randomize=False)
    poi = MOCK_POIS["望京火锅"]["pois"][0]
    r = poi_to_restaurant(world, poi, "望京")
    assert_true(r is not None, "restaurant normalize failed")
    assert_true(r.id.startswith("r-"), f"bad id {r.id}")
    assert_true(r.amap_poi_id == "B000TEST01", "amap_poi_id missing")
    assert_true(r.cuisine == "火锅", f"cuisine {r.cuisine}")
    assert_true(r.capacity >= 20, "capacity too low")
    assert_true(0 < r.base_popularity <= 1, "popularity out of range")


def test_poi_to_venue_movie() -> None:
    world = build_world(seed=1, randomize=False)
    poi = MOCK_POIS["望京电影院"]["pois"][0]
    v = poi_to_venue(world, poi, "望京", "电影院")
    assert_true(v is not None, "venue normalize failed")
    assert_true(v.type == "movie", f"type {v.type}")
    assert_true(v.shows and len(v.shows) >= 1, "movie shows missing")


def test_import_from_amap_mocked() -> None:
    import app.world.poi_import as poi_mod

    world = build_world(seed=42, randomize=False)
    original = poi_mod.amap_client
    poi_mod.amap_client = FakeAmap()
    try:
        result = import_from_amap(
            world,
            areas=["望京"],
            restaurant_keywords=["火锅"],
            venue_keywords=["电影院"],
            replace=True,
            randomize=False,
            min_restaurants=10,
        )
    finally:
        poi_mod.amap_client = original

    assert_true(result["success"], f"import failed: {result}")
    assert_true(result["restaurants_total"] >= config.POI_MIN_RESTAURANTS,
                f"min restaurants not met: {result}")
    assert_true(result["restaurants_from_amap"] >= 1, "expected amap restaurants")
    assert_true(result["venues_from_amap"] >= 1, "expected amap venues")
    assert_true(any(r.amap_poi_id for r in world.restaurants.values()), "no amap poi in world")


def test_import_ids_stable() -> None:
    world = build_world(seed=1, randomize=False)
    poi = MOCK_POIS["望京火锅"]["pois"][0]
    r1 = poi_to_restaurant(world, poi, "望京")
    r2 = poi_to_restaurant(world, poi, "望京")
    assert_true(r1 is not None and r2 is not None, "normalize failed")
    assert_true(r1.id == r2.id, "sandbox id should be stable per amap poi")


def main() -> None:
    prev = os.environ.get("SANDBOX_MAP_MODE")
    os.environ["SANDBOX_MAP_MODE"] = "mock"
    try:
        test_poi_to_restaurant()
        test_poi_to_venue_movie()
        test_import_ids_stable()
        test_import_from_amap_mocked()
        print("poi import tests OK")
    finally:
        if prev is None:
            os.environ.pop("SANDBOX_MAP_MODE", None)
        else:
            os.environ["SANDBOX_MAP_MODE"] = prev


if __name__ == "__main__":
    main()
