# -*- coding: utf-8 -*-
"""高德 POI 导入 —— reset / admin 时灌入餐厅与娱乐场所快照。

运行时排队/座位/营业态仍由模拟层驱动；本模块只负责「事实层」元数据。
"""

from __future__ import annotations

import hashlib
import re
import time
from datetime import datetime, timedelta
from typing import TYPE_CHECKING, Any

from app import config
from app.providers.amap import ProviderUnavailable, amap_client
from app.world.places import nearest_area, parse_coord

if TYPE_CHECKING:
    from app.world.state import WorldState


_CUISINE_MAP = [
    ("火锅", "火锅"), ("烧烤", "烤肉"), ("日本料理", "日料"), ("日料", "日料"),
    ("韩国料理", "韩式烤肉"), ("西餐", "西餐"), ("咖啡", "茶饮甜品"),
    ("烤鸭", "北京菜"), ("北京菜", "北京菜"), ("川菜", "川菜"), ("湘菜", "湘菜"),
    ("粤菜", "粤菜"), ("江浙菜", "杭帮菜"), ("西北菜", "西北菜"), ("小吃", "小吃"),
]

_VENUE_TYPE_MAP = [
    ("电影院", "movie", "🎬 电影"),
    ("影城", "movie", "🎬 电影"),
    ("KTV", "ktv", "🎤 KTV"),
    ("酒吧", "bar", "🎵 酒吧"),
    ("密室", "escape_room", "🔐 密室逃脱"),
    ("健身", "fitness", "💪 健身"),
    ("公园", "park", "🌿 公园"),
]


def _sandbox_id(prefix: str, amap_poi_id: str | None, name: str, address: str) -> str:
    key = amap_poi_id or f"{name}|{address}"
    digest = hashlib.md5(key.encode("utf-8")).hexdigest()[:8]
    return f"{prefix}-{digest}"


def _stable_rating(seed: str) -> float:
    h = int(hashlib.md5(seed.encode("utf-8")).hexdigest()[:4], 16)
    return round(4.0 + (h % 9) * 0.08, 1)


def _parse_cuisine(type_str: str) -> str:
    for needle, cuisine in _CUISINE_MAP:
        if needle in type_str:
            return cuisine
    if "餐饮" in type_str:
        return "中餐"
    return "中餐"


def _parse_venue_type(keyword: str, type_str: str) -> tuple[str, str] | None:
    text = f"{keyword};{type_str}"
    for needle, vtype, label in _VENUE_TYPE_MAP:
        if needle in text:
            return vtype, label
    return None


def _estimate_price(cuisine: str, rating: float) -> int:
    bases = {
        "火锅": 120, "日料": 150, "韩式烤肉": 110, "烤肉": 100, "川菜": 90,
        "北京菜": 130, "西餐": 160, "茶饮甜品": 35, "中餐": 80,
    }
    base = bases.get(cuisine, config.POI_DEFAULT_PRICE)
    return max(25, int(base * (0.92 + (rating - 4.0) * 0.15)))


def _derive_capacity(cuisine: str, rating: float, price: int) -> int:
    cap = 28 + int(rating * 6) + (10 if price < 60 else 0)
    if cuisine in {"火锅", "烤肉", "韩式烤肉"}:
        cap += 12
    return min(80, max(20, cap))


def _derive_popularity(rating: float, price: int) -> float:
    pop = 0.35 + (rating - 3.8) * 0.35
    if price <= 50:
        pop += 0.08
    return min(0.98, max(0.25, round(pop, 2)))


def _derive_turnover(cuisine: str) -> float:
    if cuisine in {"火锅", "烤肉", "韩式烤肉"}:
        return 7.0
    if cuisine == "日料":
        return 10.0
    if cuisine == "茶饮甜品":
        return 4.0
    return 8.0


def _first_phone(tel: str | None) -> str:
    if not tel:
        return "010-0000-0000"
    part = re.split(r"[;,]", tel.strip())[0].strip()
    return part or "010-0000-0000"


def _assign_area(world: WorldState, lat: float, lon: float, hint: str) -> str:
    if hint in world.areas:
        area = world.areas[hint]
        if world._haversine_km(lat, lon, area.lat, area.lon) <= 6.0:
            return hint
    nearest = nearest_area(world, lat, lon)
    return nearest or hint


def _highlights(name: str, cuisine: str) -> list[str]:
    return [
        f"{name}人气推荐",
        f"经典{cuisine}",
        "适合朋友聚餐",
    ]


def _movie_shows(sim_now: datetime, rng) -> list[dict]:
    titles = ["流浪地球3", "疯狂动物城2", "星际迷航：新纪元", "默杀2"]
    rng.shuffle(titles)
    shows = []
    base = sim_now.replace(minute=0, second=0, microsecond=0)
    for i, title in enumerate(titles[:4]):
        start = base + timedelta(minutes=90 + i * 35)
        end = start + timedelta(minutes=125)
        shows.append({
            "movie": title,
            "time": start.strftime("%H:%M"),
            "endTime": end.strftime("%H:%M"),
            "price": 45 + i * 8,
            "hall": f"{i + 1}号厅",
            "rating": round(7.5 + i * 0.4, 1),
        })
    return shows


def _ktv_packages() -> list[dict]:
    return [
        {"name": "欢唱2小时（小包）", "capacity": "2-4人", "price": 168, "period": "18:00-23:00"},
        {"name": "欢唱2小时（中包）", "capacity": "4-8人", "price": 268, "period": "18:00-23:00"},
    ]


def _bar_event(sim_now: datetime) -> dict:
    return {
        "name": "Tonight Live Session",
        "time": (sim_now.replace(minute=0, second=0) + timedelta(hours=2)).strftime("%H:%M"),
        "coverCharge": 80,
    }


def poi_to_restaurant(world: WorldState, poi: dict, hint_area: str):
    from app.world.state import Restaurant

    loc = poi.get("location")
    if not loc or not isinstance(loc, str):
        return None
    try:
        lat, lon = parse_coord(loc)
    except (ValueError, TypeError):
        return None

    name = str(poi.get("name") or "").strip()
    if not name:
        return None
    amap_id = str(poi.get("id") or "").strip() or None
    type_str = str(poi.get("type") or "")
    cuisine = _parse_cuisine(type_str)
    rating = _stable_rating(amap_id or name)
    price = _estimate_price(cuisine, rating)
    area = _assign_area(world, lat, lon, hint_area)
    cap = _derive_capacity(cuisine, rating, price)
    pop = _derive_popularity(rating, price)
    turnover = _derive_turnover(cuisine)
    seats = max(1, cap // 3)

    tags = [cuisine]
    for part in type_str.split(";"):
        part = part.strip()
        if part and part not in tags and len(tags) < 5:
            tags.append(part[-4:] if len(part) > 4 else part)

    return Restaurant(
        id=_sandbox_id("r", amap_id, name, str(poi.get("address") or "")),
        name=name,
        cuisine=cuisine,
        area=area,
        address=str(poi.get("address") or area),
        rating=rating,
        pricePerPerson=price,
        tags=tags[:5],
        openHours=config.POI_DEFAULT_OPEN_HOURS,
        phone=_first_phone(poi.get("tel")),
        highlights=_highlights(name, cuisine),
        capacity=cap,
        seats_free=seats,
        queue_waiting=0,
        turnover_min_per_table=turnover,
        is_full=False,
        base_popularity=pop,
        amap_poi_id=amap_id,
    )


def poi_to_venue(world: WorldState, poi: dict, hint_area: str, keyword: str):
    from app.world.state import Venue

    parsed = _parse_venue_type(keyword, str(poi.get("type") or ""))
    if parsed is None:
        return None
    vtype, type_label = parsed

    loc = poi.get("location")
    if not loc or not isinstance(loc, str):
        return None
    try:
        lat, lon = parse_coord(loc)
    except (ValueError, TypeError):
        return None

    name = str(poi.get("name") or "").strip()
    if not name:
        return None
    amap_id = str(poi.get("id") or "").strip() or None
    rating = _stable_rating(amap_id or name)
    area = _assign_area(world, lat, lon, hint_area)
    is_outdoor = vtype == "park"

    venue = Venue(
        id=_sandbox_id("e", amap_id, name, str(poi.get("address") or "")),
        type=vtype,
        typeLabel=type_label,
        name=name,
        area=area,
        address=str(poi.get("address") or area),
        rating=rating,
        priceRange=f"{max(30, rating * 12):.0f}-{max(80, rating * 28):.0f}",
        openHours="10:00-22:00" if vtype != "bar" else "19:00-次日02:00",
        tags=[keyword, vtype],
        is_outdoor=is_outdoor,
        is_open_now=True,
        rating_effective=rating,
        amap_poi_id=amap_id,
    )

    if vtype == "movie":
        venue.shows = _movie_shows(world.sim_now, world.rng)
    elif vtype == "ktv":
        venue.packages = _ktv_packages()
    elif vtype == "bar":
        venue.tonightEvent = _bar_event(world.sim_now)
        venue.highlights = ["现场演出", "鸡尾酒", "氛围感"]
    elif vtype == "park":
        venue.highlights = ["城市绿地", "适合散步"]
    return venue


def _fetch_pois(keywords: str, *, limit: int) -> list[dict]:
    raw = amap_client.place_text(keywords, city=config.AMAP_CITY, limit=limit)
    pois = raw.get("pois") if isinstance(raw.get("pois"), list) else []
    return [p for p in pois if isinstance(p, dict)]


def _supplement_from_seed(world: WorldState, restaurants: dict, *, min_count: int) -> int:
    from app.world.seed import _restaurants

    added = 0
    if len(restaurants) >= min_count:
        return 0
    for r in _restaurants().values():
        if len(restaurants) >= min_count:
            break
        if r.id in restaurants:
            continue
        if r.amap_poi_id and any(x.amap_poi_id == r.amap_poi_id for x in restaurants.values()):
            continue
        restaurants[r.id] = r
        added += 1
    return added


def import_from_amap(
    world: WorldState,
    *,
    areas: list[str] | None = None,
    restaurant_keywords: list[str] | None = None,
    venue_keywords: list[str] | None = None,
    replace: bool = False,
    randomize: bool | None = None,
    min_restaurants: int | None = None,
) -> dict[str, Any]:
    """从高德拉取 POI 并写入 world.restaurants / world.venues。调用方需持锁。"""
    from app.world.seed import randomize_restaurant_states

    areas = areas or list(config.POI_IMPORT_AREAS)
    restaurant_keywords = restaurant_keywords or list(config.POI_RESTAURANT_KEYWORDS)
    venue_keywords = venue_keywords or list(config.POI_VENUE_KEYWORDS)
    min_restaurants = min_restaurants if min_restaurants is not None else config.POI_MIN_RESTAURANTS

    errors: list[str] = []
    restaurants: dict = {} if replace else dict(world.restaurants)
    venues: dict = {} if replace else dict(world.venues)
    seen_amap: set[str] = set()

    if amap_client.mode == "mock" or not amap_client.available:
        errors.append("高德不可用（mock 或未配置 Key），将仅使用种子数据补足")
    else:
        for area in areas:
            for kw in restaurant_keywords:
                query = f"{area}{kw}"
                try:
                    pois = _fetch_pois(query, limit=config.POI_MAX_PER_QUERY)
                except ProviderUnavailable as exc:
                    errors.append(f"{query}: {exc}")
                    continue
                finally:
                    if config.POI_IMPORT_QUERY_DELAY_SECONDS > 0:
                        time.sleep(config.POI_IMPORT_QUERY_DELAY_SECONDS)
                for poi in pois:
                    amap_id = str(poi.get("id") or "")
                    if amap_id and amap_id in seen_amap:
                        continue
                    r = poi_to_restaurant(world, poi, area)
                    if r is None:
                        continue
                    if amap_id:
                        seen_amap.add(amap_id)
                    restaurants[r.id] = r

            for kw in venue_keywords:
                query = f"{area}{kw}"
                try:
                    pois = _fetch_pois(query, limit=config.POI_MAX_PER_QUERY)
                except ProviderUnavailable as exc:
                    errors.append(f"{query}: {exc}")
                    continue
                finally:
                    if config.POI_IMPORT_QUERY_DELAY_SECONDS > 0:
                        time.sleep(config.POI_IMPORT_QUERY_DELAY_SECONDS)
                for poi in pois:
                    amap_id = str(poi.get("id") or "")
                    if amap_id and amap_id in seen_amap:
                        continue
                    v = poi_to_venue(world, poi, area, kw)
                    if v is None:
                        continue
                    if amap_id:
                        seen_amap.add(amap_id)
                    venues[v.id] = v

    seed_added = _supplement_from_seed(world, restaurants, min_count=min_restaurants)

    world.restaurants = restaurants
    world.venues = venues

    do_randomize = config.RANDOMIZE_RESTAURANTS_ON_RESET if randomize is None else randomize
    if do_randomize:
        randomize_restaurant_states(world)

    world.scripted_overrides["_poi_import"] = {
        "source": "amap" if amap_client.available else "seed-fallback",
        "areas": areas,
        "sim_time": world.sim_iso(),
        "restaurant_count": len(restaurants),
        "venue_count": len(venues),
    }

    from app.world.persist import save_world_locked
    save_world_locked(world)

    amap_rest = sum(1 for r in restaurants.values() if r.amap_poi_id)
    amap_venue = sum(1 for v in venues.values() if v.amap_poi_id)

    return {
        "success": True,
        "provider_mode": amap_client.mode,
        "restaurants_from_amap": amap_rest,
        "venues_from_amap": amap_venue,
        "seed_supplemented": seed_added,
        "restaurants_total": len(restaurants),
        "venues_total": len(venues),
        "min_restaurants": min_restaurants,
        "errors": errors,
        "sim_now": world.sim_iso(),
    }


def live_restaurant_supplements(
    world: WorldState,
    *,
    area: str | None = None,
    cuisine: str | None = None,
    limit: int = 5,
) -> list[dict]:
    """高德实时 POI 补充项（不写入世界，仅搜索响应附加）。"""
    if amap_client.mode == "mock" or not amap_client.available:
        return []

    query_parts = [p for p in [area, cuisine, "餐厅"] if p]
    if not query_parts:
        query_parts = ["美食"]
    query = "".join(query_parts)

    try:
        pois = _fetch_pois(query, limit=limit)
    except ProviderUnavailable:
        return []

    out: list[dict] = []
    existing_amap = {r.amap_poi_id for r in world.restaurants.values() if r.amap_poi_id}
    existing_names = {r.name for r in world.restaurants.values()}

    for poi in pois:
        amap_id = str(poi.get("id") or "")
        name = str(poi.get("name") or "")
        if not name or name in existing_names:
            continue
        if amap_id and amap_id in existing_amap:
            continue
        r = poi_to_restaurant(world, poi, area or config.POI_IMPORT_AREAS[0])
        if r is None:
            continue
        pub = world.restaurant_to_public(r)
        pub["source"] = "amap"
        pub["liveOnly"] = True
        out.append(pub)
        if len(out) >= limit:
            break
    return out
