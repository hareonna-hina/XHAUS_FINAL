# -*- coding: utf-8 -*-
"""世界内部状态 —— 全部用 @dataclass（不走 pydantic，频繁原地改字段）。

包含：
  - 各实体 dataclass：Restaurant / Venue / Area / Station / WeatherState / QueueTicket / WorldEvent
  - WorldState 总状态 dataclass（持有全部世界 + 一把 asyncio.Lock）
  - WorldState 上的查询/操作方法（搜餐厅、取号、查号、取消、查天气、算路线、搜娱乐、读事件流、
    快照、reset、inject、设时钟），供路由层直接调用——路由只做参数解析与响应拼装，业务都在这里。
  - 模块级全局单例 `world`（由 seed.build_world() 在导入末尾构造）。

并发约定（spec.md §11）：
  - 改世界 / 读多字段拼响应：在 `async with world.lock:` 内完成。
  - 本文件方法多为"纯计算 + 原地改"，**不自己拿锁**；由调用方（路由 / clock.tick）统一持锁，
    避免可重入死锁。方法文档里标注是否需要调用方持锁。
  - 唯一时间源是 world.sim_now；本文件计算时间一律读它，绝不 datetime.now()（real_time 戳记除外）。
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import math
import random
import re
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from app import config


# ════════════════════════ 实体 dataclass ════════════════════════

@dataclass
class Restaurant:
    """餐厅。对外可见字段贴合 mock-restaurants.json；隐藏状态驱动 waitInfo。"""
    # —— 对外可见 ——
    id: str
    name: str
    cuisine: str
    area: str
    address: str
    rating: float
    pricePerPerson: int
    tags: list[str]
    openHours: str
    phone: str
    highlights: list[str]
    shows: list[dict] | None = None
    # —— 隐藏演化状态（驱动 waitInfo / seatsFree / isFull）——
    capacity: int = 40                    # 总桌数
    seats_free: int = 10                  # 空桌数（0=已满），随机游走主变量
    queue_waiting: int = 0                # 当前排队桌数 = waitInfo.currentWait
    turnover_min_per_table: float = 8.0   # 每桌翻台耗时(分钟)，决定 avgWaitMinutes
    is_full: bool = False                 # seats_free==0
    base_popularity: float = 0.5          # 0~1 热门度，影响到店强度与涨满概率
    temporarily_closed: bool = False      # 临时打烊（重置时随机，与 openHours 无关）
    queue_paused_until: datetime | None = None
    queue_pause_reason: str | None = None
    amap_poi_id: str | None = None       # 高德 POI 溯源（非主键）
    # —— 演化辅助：用于"翻台释放"的累积小数（避免每 tick 都被取整抹平）——
    _release_carry: float = 0.0

    # —— 派生（出口处计算）——
    @property
    def avg_wait_minutes(self) -> int:
        return round(self.queue_waiting * self.turnover_min_per_table)

    def to_public(self, sim_now: datetime, *, is_open: bool = True,
                  closed_reason: str | None = None) -> dict:
        """投影成对外 dict（camelCase，对齐现有 skill 读法）。"""
        out = {
            "id": self.id,
            "name": self.name,
            "cuisine": self.cuisine,
            "area": self.area,
            "address": self.address,
            "rating": self.rating,
            "pricePerPerson": self.pricePerPerson,
            "tags": list(self.tags),
            "openHours": self.openHours,
            "phone": self.phone,
            "waitInfo": {
                "currentWait": self.queue_waiting,
                "avgWaitMinutes": self.avg_wait_minutes,
            },
            "highlights": list(self.highlights),
            "shows": self.shows,
            "seatsFree": self.seats_free,
            "isFull": self.is_full,
            "isOpen": is_open,
            "queuePaused": self.queue_paused_until is not None,
        }
        if self.queue_paused_until is not None:
            out["queuePausedUntil"] = self.queue_paused_until.replace(microsecond=0).isoformat()
            out["queuePauseReason"] = self.queue_pause_reason or "餐厅暂停取号"
        if not is_open and closed_reason:
            out["closedReason"] = closed_reason
        return out


@dataclass
class Venue:
    """娱乐场所。字段名严格沿用 mock-entertainment.json。"""
    id: str
    type: str
    typeLabel: str
    name: str
    area: str
    address: str
    rating: float
    priceRange: str
    openHours: str
    tags: list[str]
    shows: list[dict] | None = None      # movie
    packages: list[dict] | None = None   # ktv
    themes: list[dict] | None = None     # escape_room / board_game
    classes: list[dict] | None = None    # fitness
    highlights: list[str] | None = None
    tonightEvent: dict | None = None     # bar
    # —— 隐藏演化状态 ——
    is_outdoor: bool = False             # 户外（park 等），雨天联动关闭/降权
    is_open_now: bool = True             # 受 openHours + 天气联动影响
    weather_demoted: bool = False        # 因天气被降权
    rating_effective: float = 0.0        # 联动后的有效评分（晴=rating，雨天户外 -0.5）
    weather_note: str | None = None      # 雨天提示文案
    amap_poi_id: str | None = None       # 高德 POI 溯源

    def to_public(self) -> dict:
        """投影成对外 dict（含动态字段；themes 注入 themeName 别名）。"""
        # themes 补 themeName 别名（与 name 同值），让两种读法都成立
        themes = None
        if self.themes is not None:
            themes = []
            for t in self.themes:
                t2 = dict(t)
                if "name" in t2 and "themeName" not in t2:
                    t2["themeName"] = t2["name"]
                themes.append(t2)
        out = {
            "id": self.id,
            "name": self.name,
            "type": self.type,
            "typeLabel": self.typeLabel,
            "area": self.area,
            "address": self.address,
            "rating": self.rating,
            "priceRange": self.priceRange,
            "openHours": self.openHours,
            "tags": list(self.tags),
            "shows": self.shows,
            "packages": self.packages,
            "themes": themes,
            "classes": self.classes,
            "highlights": self.highlights,
            "tonightEvent": self.tonightEvent,
            # 动态字段
            "isOpenNow": self.is_open_now,
            "isOutdoor": self.is_outdoor,
            "weatherDemoted": self.weather_demoted,
            "weatherNote": self.weather_note,
        }
        # 去掉为 None 的可选结构字段，保持输出干净（与 mock JSON 一致：没有就不出现）
        for k in ("shows", "packages", "themes", "classes", "highlights", "tonightEvent"):
            if out[k] is None:
                out.pop(k)
        return out


@dataclass
class Station:
    name: str
    lines: list[str]


@dataclass
class Area:
    name: str
    lat: float
    lon: float
    stations: list[Station]

    def to_public(self) -> dict:
        return {
            "lat": self.lat,
            "lon": self.lon,
            "stations": [{"name": s.name, "lines": list(s.lines)} for s in self.stations],
        }


@dataclass
class WeatherState:
    """天气（仿 open-meteo current/daily）。"""
    temperature: float
    apparent_temperature: float
    humidity: int
    wind_speed: float
    weather_code: int
    is_raining: bool
    daily: list[dict]                # 长度3: [{date, max, min, code}]
    trend: str = "stable"            # warming | cooling | stable
    source: str = "sandbox"          # sandbox | open-meteo
    provider_error: str | None = None

    @staticmethod
    def code_is_rain(code: int) -> bool:
        return code in config.RAINY_CODES


@dataclass
class QueueTicket:
    """排队票。演化由后台 tick 主动做（ahead/eta 递减、概率叫号/取消）。"""
    ticket_id: str
    queue_code: str
    restaurant_id: str
    restaurant_name: str
    address: str
    table_type: str
    table_type_label: str
    people: int
    customer_name: str
    status: str                      # waiting | called | seated | cancelled
    taken_at: datetime
    ahead: int
    eta_min: int
    eta_range: tuple[int, int]
    confidence: float
    eta_reason: str
    user_id: str = "default"
    idempotency_key: str | None = None
    idempotency_fingerprint: str | None = None
    flow: list[dict] = field(default_factory=list)
    incidents: list[dict] = field(default_factory=list)
    initial_ahead: int = 0           # 取号时前面的桌数，用于"已服务 N 桌"进度
    threshold_hit: bool = False      # 是否已触发过 queue.threshold（边沿一次性）
    called_at: datetime | None = None
    seated_at: datetime | None = None
    cancelled_at: datetime | None = None


@dataclass
class MenuItem:
    """菜单项（由餐厅元数据动态生成，不持久化全量菜单库）。"""
    id: str
    name: str
    category: str
    price: int
    tags: list[str]
    is_signature: bool = False
    spicy_level: int = 0

    def to_public(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "category": self.category,
            "price": self.price,
            "tags": list(self.tags),
            "is_signature": self.is_signature,
            "spicy_level": self.spicy_level,
        }


@dataclass
class OrderLine:
    item_id: str
    name: str
    category: str
    unit_price: int
    quantity: int
    line_total: int
    note: str = ""


@dataclass
class Order:
    """点餐订单。draft → confirmed → paid/preparing → ready → completed。"""
    order_id: str
    restaurant_id: str
    restaurant_name: str
    user_id: str
    customer_name: str
    people: int
    status: str
    lines: list[OrderLine]
    subtotal: int
    service_fee: int
    total: int
    note: str
    created_at: datetime
    prep_eta_min: int = 0
    prep_progress: float = 0.0
    queue_code: str | None = None
    payment_method: str | None = None
    payment_status: str | None = None
    idempotency_key: str | None = None
    confirmed_at: datetime | None = None
    paid_at: datetime | None = None
    ready_at: datetime | None = None
    completed_at: datetime | None = None
    cancelled_at: datetime | None = None
    flow: list[dict] = field(default_factory=list)
    incidents: list[dict] = field(default_factory=list)


@dataclass
class NavSession:
    """导航会话 —— ETA 随 sim 时间递减，tick 推送 nav.progress。"""
    nav_id: str
    user_id: str
    status: str                    # active | arrived | cancelled | expired
    mode: str                        # driving | walking | transit
    from_name: str
    to_name: str
    from_location: str             # lon,lat
    to_location: str
    from_area: str | None
    to_area: str | None
    started_at: datetime
    eta_end: datetime
    total_minutes: int
    remaining_minutes: float
    progress: float = 0.0
    distance_km: float | None = None
    instructions: list[str] = field(default_factory=list)
    source: str = "sandbox"
    last_progress_at: datetime | None = None

    def to_public(self, sim_now: datetime) -> dict:
        return {
            "nav_id": self.nav_id,
            "user_id": self.user_id,
            "status": self.status,
            "mode": self.mode,
            "from": self.from_name,
            "to": self.to_name,
            "from_area": self.from_area,
            "to_area": self.to_area,
            "progress": round(min(1.0, max(0.0, self.progress)), 3),
            "remaining_minutes": max(0, round(self.remaining_minutes, 1)),
            "total_minutes": self.total_minutes,
            "eta_end": self.eta_end.replace(microsecond=0).isoformat(),
            "distance_km": self.distance_km,
            "next_instruction": self.instructions[0] if self.instructions else None,
            "source": self.source,
            "sim_now": sim_now.replace(microsecond=0).isoformat(),
        }


@dataclass
class WorldEvent:
    """世界事件（喂事件流，幂等去重靠 seq/id）。"""
    seq: int
    id: str
    type: str
    sim_time: str
    real_time: str
    subject: dict
    payload: dict
    message: str
    severity: str = "info"

    def to_dict(self) -> dict:
        return {
            "seq": self.seq,
            "id": self.id,
            "type": self.type,
            "severity": self.severity,
            "sim_time": self.sim_time,
            "real_time": self.real_time,
            "subject": self.subject,
            "payload": self.payload,
            "message": self.message,
        }


# ════════════════════════ 世界总状态 ════════════════════════

@dataclass
class WorldState:
    """世界单例。持有全部状态 + 一把锁；并暴露给路由调用的查询/操作方法。"""
    lock: asyncio.Lock
    rng: random.Random
    sim_now: datetime
    time_scale: float
    tick_seconds: float
    tick_count: int
    paused: bool
    restaurants: dict[str, Restaurant]
    venues: dict[str, Venue]
    areas: dict[str, Area]
    weather: WeatherState
    queue: dict[str, QueueTicket]
    queue_code_index: dict[str, str]
    next_seq_per_rest: dict[str, int]
    idempotency_index: dict[str, str]
    orders: dict[str, Order]
    order_idempotency_index: dict[str, str]
    events: list[WorldEvent]
    event_seq: int
    scripted_overrides: dict = field(default_factory=dict)
    nav_sessions: dict[str, NavSession] = field(default_factory=dict)
    active_context: dict[str, dict] = field(default_factory=dict)

    # ───────────────────── 工具 ─────────────────────

    def tick_minutes(self) -> float:
        """本 tick 世界推进了多少分钟（= tick_seconds * time_scale / 60）。"""
        return self.tick_seconds * self.time_scale / 60.0

    def sim_iso(self) -> str:
        return self.sim_now.replace(microsecond=0).isoformat()

    def resolve_area(self, text: str | None) -> tuple[str | None, str | None]:
        """把用户输入的地名解析为已收录商圈。返回 (商圈名, 提示文案|None)。

        解析顺序：精确匹配 → 别名词表（光熙家园→望京 等）→ 包含式模糊匹配。
        解析不到返回 (None, None)。
        """
        if not text:
            return None, None
        t = text.strip()
        if not t:
            return None, None
        if t in self.areas:
            return t, None
        alias = config.AREA_ALIASES.get(t)
        if alias and alias in self.areas:
            return alias, f"「{t}」未收录，已按最近商圈「{alias}」解析"
        for k, v in config.AREA_ALIASES.items():
            if (k in t or (len(t) >= 2 and t in k)) and v in self.areas:
                return v, f"「{t}」未收录，已按最近商圈「{v}」解析"
        for name in self.areas:
            if name in t or (len(t) >= 2 and t in name):
                if name == t:
                    return name, None
                return name, f"「{t}」已按商圈「{name}」解析"
        return None, None

    def restaurant_open_info(self, r: Restaurant) -> tuple[bool, str | None]:
        """是否可接待（营业时间 + 非临时打烊 + 非控场关闭）。"""
        if r.id in self.scripted_overrides.get("closed_restaurants", set()):
            return False, "暂停营业"
        if r.temporarily_closed:
            return False, "临时休息"
        from app.world.events import _open_now
        if not _open_now(self, r.openHours):
            return False, "非营业时间"
        return True, None

    def restaurant_to_public(self, r: Restaurant) -> dict:
        is_open, reason = self.restaurant_open_info(r)
        self.queue_accepting_info(r)
        out = r.to_public(self.sim_now, is_open=is_open, closed_reason=reason)
        out["sim_now"] = self.sim_iso()
        return out

    # ───────────────────── 餐厅查询 ─────────────────────

    def search_restaurants(
        self,
        area: str | None = None,
        cuisine: str | None = None,
        tag: str | None = None,
        budget: int | None = None,
        people: int = 1,
        sort: str = "rating",
        limit: int = 5,
        live: bool = False,
    ) -> dict:
        """搜索/筛选餐厅。调用方需持锁（读多个实体拼响应）。

        返回与 api.md §3 对齐的 dict（query/count/total/hint/sim_now/restaurants）。
        """
        people = max(1, people)
        items = list(self.restaurants.values())

        def match(r: Restaurant) -> bool:
            if area and area not in r.area and area not in r.address:
                return False
            if cuisine and cuisine not in r.cuisine and not any(cuisine in t for t in r.tags):
                return False
            if tag and not any(tag in t for t in r.tags):
                return False
            return True

        matched = [r for r in items if match(r)]

        # 预算过滤：人均×people <= budget；无结果软兜底放宽 20%
        if budget is not None:
            strict = [r for r in matched if r.pricePerPerson * people <= budget]
            if strict:
                matched = strict
            else:
                soft = [r for r in matched if r.pricePerPerson * people <= budget * 1.2]
                matched = soft

        total = len(matched)

        # 排序：rating(默认 高→低) | price(人均 低→高) | wait(排队桌数 少→多)
        if sort == "price":
            matched.sort(key=lambda r: (r.pricePerPerson, -r.rating))
        elif sort == "wait":
            matched.sort(key=lambda r: (r.queue_waiting, -r.rating))
        else:  # rating
            matched.sort(key=lambda r: (-r.rating, r.queue_waiting))

        limit = max(1, limit)
        top = matched[:limit]

        if total == 0:
            hint = "没有找到符合条件的餐厅，换个区域或放宽预算试试～"
        elif total <= limit:
            hint = f"共 {total} 家符合条件"
        else:
            hint = f"共 {total} 家符合，已为你优选前 {len(top)} 家"

        query = {k: v for k, v in {
            "area": area, "cuisine": cuisine, "tag": tag,
            "budget": budget, "people": people, "sort": sort, "limit": limit,
        }.items() if v is not None}

        live_supplements: list[dict] = []
        if live:
            from app.world.poi_import import live_restaurant_supplements
            live_supplements = live_restaurant_supplements(
                self, area=area, cuisine=cuisine, limit=limit,
            )

        return {
            "query": query,
            "count": len(top),
            "total": total,
            "hint": hint,
            "sim_now": self.sim_iso(),
            "restaurants": [self.restaurant_to_public(r) for r in top],
            "liveSupplements": live_supplements,
        }

    def get_restaurant(self, rid: str) -> Restaurant | None:
        return self.restaurants.get(rid)

    # ───────────────────── 排队操作 ─────────────────────

    @staticmethod
    def _table_type_for(people: int) -> tuple[str, str]:
        for max_p, t, label in config.TABLE_TYPES:
            if people <= max_p:
                return t, label
        return config.TABLE_TYPES[-1][1], config.TABLE_TYPES[-1][2]

    def queue_accepting_info(self, r: Restaurant) -> tuple[bool, str | None]:
        """餐厅当前是否接受取号。调用方需持锁。"""
        if r.queue_paused_until and r.queue_paused_until > self.sim_now:
            until = r.queue_paused_until.strftime("%H:%M")
            return False, f"暂停取号至 {until}（{r.queue_pause_reason or '餐厅控场'}）"
        if r.queue_paused_until and r.queue_paused_until <= self.sim_now:
            r.queue_paused_until = None
            r.queue_pause_reason = None
        return True, None

    def estimate_queue_wait(
        self,
        r: Restaurant,
        ahead: int,
        table_type: str,
    ) -> tuple[int, tuple[int, int], float, str]:
        """给排队等待时间一个区间估计，而不是单点乘法。调用方需持锁。"""
        ahead = max(0, ahead)
        if ahead == 0:
            return 0, (0, 3), 0.92, "前方无等待桌，按到店确认/叫号缓冲估算"

        table_mult = config.QUEUE_TABLE_TYPE_MULTIPLIER.get(table_type, 1.0)
        turnover = max(1.0, r.turnover_min_per_table * table_mult)
        parallel_rate = (r.capacity / turnover) * 0.035
        base_rate = config.QUEUE_SERVE_BASE_PER_MIN * (8.0 / turnover)
        call_rate = max(0.05, min(0.55, max(base_rate, parallel_rate)))

        eta = ahead / call_rate
        factors: list[str] = [f"前方 {ahead} 桌", f"{r.name} 当前叫号速率约 {call_rate:.2f} 桌/分钟"]
        hhmm = self.sim_now.strftime("%H:%M")
        if self._in_window(hhmm, config.MEAL_WINDOWS):
            eta *= 1.05
            factors.append("晚/午高峰略放大")
        if self.weather.is_raining:
            eta *= 1.10
            factors.append("雨天到店与翻台不确定性上升")
        if r.queue_waiting > r.capacity * 0.35:
            eta *= 1.08
            factors.append("当前队列负载偏高")

        eta_min = max(1, round(eta))
        spread_ratio = 0.18
        if self.weather.is_raining:
            spread_ratio += 0.07
        if self._in_window(hhmm, config.MEAL_WINDOWS):
            spread_ratio += 0.05
        spread = max(config.QUEUE_ETA_SPREAD_MIN, round(eta_min * spread_ratio))
        eta_range = (max(1, eta_min - spread), eta_min + spread)
        confidence = max(0.35, min(0.92, config.QUEUE_CONFIDENCE_BASE - spread_ratio * 0.35))
        return eta_min, eta_range, round(confidence, 2), "；".join(factors)

    def _ticket_response(self, t: QueueTicket, *, duplicate: bool = False) -> dict:
        """统一排队票响应，保持旧字段并补充新字段。调用方需持锁。"""
        est_call = self.sim_now + timedelta(minutes=t.eta_min)
        response = {
            "success": True,
            "ticket_id": t.ticket_id,
            "queue_code": t.queue_code,
            "user_id": t.user_id,
            "restaurant_id": t.restaurant_id,
            "restaurant": t.restaurant_name,
            "address": t.address,
            "table_type": t.table_type,
            "table_type_label": t.table_type_label,
            "people": t.people,
            "customer_name": t.customer_name,
            "ahead": t.ahead,
            "eta_min": t.eta_min,
            "eta_range": list(t.eta_range),
            "confidence": t.confidence,
            "eta_reason": t.eta_reason,
            "status": t.status,
            "taken_at": t.taken_at.replace(microsecond=0).isoformat(),
            "estimated_call_time": est_call.strftime("%H:%M"),
            "flow": list(t.flow),
            "incidents": list(t.incidents),
            "possible_accidents": list(config.QUEUE_TAKE_ACCIDENT_CATALOG),
        }
        if duplicate:
            response["duplicate"] = True
            response["message"] = "检测到重复取号请求，已返回同一张排队票"
        return response

    @staticmethod
    def _idempotency_fingerprint(
        restaurant_id: str,
        people: int,
        customer_name: str,
        table_type: str,
        scenario: str,
        user_id: str = "default",
    ) -> str:
        """Bind an idempotency key to the request shape, not just to a caller-provided string."""
        payload = {
            "restaurant_id": restaurant_id,
            "people": people,
            "customer_name": customer_name,
            "table_type": table_type,
            "scenario": scenario,
            "user_id": user_id,
        }
        encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(encoded.encode("utf-8")).hexdigest()

    @staticmethod
    def _make_queue_code(restaurant_id: str, seq: int) -> str:
        """Human-facing code. It is globally unique enough for the sandbox, but not the storage key."""
        return f"{restaurant_id.upper()}-{seq:03d}"

    def _resolve_ticket(self, ticket_id: str | None = None, queue_code: str | None = None) -> QueueTicket | None:
        """Resolve by canonical ticket_id first, then by legacy/display queue_code."""
        if ticket_id:
            t = self.queue.get(ticket_id)
            if t is not None:
                return t
        if queue_code:
            resolved = self.queue_code_index.get(queue_code)
            if resolved:
                t = self.queue.get(resolved)
                if t is not None:
                    return t
            # Backward compatibility for worlds created before ticket_id became the dict key.
            t = self.queue.get(queue_code)
            if t is not None:
                return t
        return None

    def take_queue(
        self,
        restaurant_id: str,
        people: int,
        customer_name: str,
        *,
        user_id: str = "default",
        idempotency_key: str | None = None,
        scenario: str | None = None,
    ) -> dict:
        """取号。调用方需持锁。返回与 api.md §5 对齐的 dict。"""
        r = self.restaurants.get(restaurant_id)
        if r is None:
            return {"success": False, "error": f"找不到餐厅 {restaurant_id}"}

        is_open, reason = self.restaurant_open_info(r)
        if not is_open:
            return {
                "success": False,
                "error": f"「{r.name}」当前{reason or '未营业'}，暂不可取号",
                "incident": "restaurant_closed",
                "possible_accidents": list(config.QUEUE_TAKE_ACCIDENT_CATALOG),
            }

        accepting, pause_reason = self.queue_accepting_info(r)
        if not accepting:
            return {
                "success": False,
                "error": f"「{r.name}」{pause_reason}",
                "incident": "queue_paused",
                "possible_accidents": list(config.QUEUE_TAKE_ACCIDENT_CATALOG),
            }

        people = max(1, people)
        user_id = (user_id or "default").strip() or "default"
        table_type, table_label = self._table_type_for(people)
        scenario = (scenario or "normal").strip() or "normal"

        if scenario == "table_type_unavailable":
            return {
                "success": False,
                "error": f"当前「{table_label}」临时不可取号，请改约其他桌型或稍后重试",
                "incident": "table_type_unavailable",
                "restaurant_id": restaurant_id,
                "table_type": table_type,
                "possible_accidents": list(config.QUEUE_TAKE_ACCIDENT_CATALOG),
            }

        scenario_ahead = self._scenario_ahead_count(scenario)
        if scenario_ahead is not None:
            r.seats_free = 0
            r.is_full = True
            r.queue_waiting = scenario_ahead

        idem = idempotency_key.strip() if idempotency_key else None
        idem_fingerprint = self._idempotency_fingerprint(
            restaurant_id,
            people,
            customer_name,
            table_type,
            scenario,
            user_id,
        )
        if idem and idem in self.idempotency_index:
            existing = self.queue.get(self.idempotency_index[idem])
            if existing is not None:
                if existing.idempotency_fingerprint != idem_fingerprint:
                    return {
                        "success": False,
                        "error": "同一个 idempotency_key 已绑定到不同取号请求，请更换 idempotency_key",
                        "incident": "idempotency_conflict",
                        "existing_ticket_id": existing.ticket_id,
                        "existing_queue_code": existing.queue_code,
                    }
                existing.incidents.append({
                    "type": "duplicate_request",
                    "message": "重复提交已被幂等拦截，未生成新号",
                    "sim_time": self.sim_iso(),
                })
                return self._ticket_response(existing, duplicate=True)

        # 生成展示排队号。票据主键是 ticket_id，展示码不再承担全局唯一存储职责。
        seq = self.next_seq_per_rest.get(restaurant_id, 0) + 1
        self.next_seq_per_rest[restaurant_id] = seq
        queue_code = self._make_queue_code(restaurant_id, seq)

        # 前面桌数 = 当前排队桌数。若有空桌，取号后立即进入 called，模拟到店确认。
        immediate = r.seats_free > 0
        ahead = 0 if immediate else r.queue_waiting
        if immediate:
            r.seats_free = max(0, r.seats_free - 1)
        else:
            r.queue_waiting += 1
            r.is_full = True

        eta_min, eta_range, confidence, eta_reason = self.estimate_queue_wait(r, ahead, table_type)
        ticket_status = "called" if immediate else "waiting"
        now_iso = self.sim_iso()
        ticket_id = f"qt-{uuid.uuid4().hex[:12]}"
        ticket = QueueTicket(
            ticket_id=ticket_id,
            queue_code=queue_code,
            restaurant_id=restaurant_id,
            restaurant_name=r.name,
            address=r.address,
            table_type=table_type,
            table_type_label=table_label,
            people=people,
            customer_name=customer_name,
            user_id=user_id,
            status=ticket_status,
            taken_at=self.sim_now,
            ahead=ahead,
            eta_min=eta_min,
            eta_range=eta_range,
            confidence=confidence,
            eta_reason=eta_reason,
            idempotency_key=idem,
            idempotency_fingerprint=idem_fingerprint if idem else None,
            flow=[
                {"step": "validate_restaurant", "ok": True, "message": "餐厅可取号", "sim_time": now_iso},
                {"step": "assign_table_type", "ok": True, "message": table_label, "sim_time": now_iso},
                *([{
                    "step": "apply_scenario",
                    "ok": True,
                    "message": f"演示场景：前方 {scenario_ahead} 桌",
                    "sim_time": now_iso,
                }] if scenario_ahead is not None else []),
                {"step": "estimate_wait", "ok": True, "message": eta_reason, "sim_time": now_iso},
                {"step": "issue_ticket", "ok": True, "message": f"生成排队号 {queue_code}", "sim_time": now_iso},
            ],
            initial_ahead=ahead,
            called_at=self.sim_now if immediate else None,
        )
        # 取号即满足阈值则直接标记（避免下一 tick 才触发，体验更顺）
        if ahead <= config.QUEUE_THRESHOLD_AHEAD:
            ticket.threshold_hit = True
        self.queue[ticket_id] = ticket
        self.queue_code_index[queue_code] = ticket_id
        if idem:
            self.idempotency_index[idem] = ticket_id

        est_call = self.sim_now + timedelta(minutes=eta_min)
        tips: list[str] = []
        if eta_min >= 20:
            tips.append("⏰ 等待较长，可以先去附近逛逛，快到号时我会提醒你")
        elif ahead == 0:
            tips.append("🎉 当前基本无需等位，可直接前往")
        else:
            tips.append("⏰ 等待不长，建议就近等候")
        if r.highlights:
            tips.append("🌟 推荐必点：" + "、".join(r.highlights[:2]))

        if scenario == "network_timeout_after_success":
            ticket.incidents.append({
                "type": "network_timeout_after_success",
                "message": "取号请求超时，但后台已成功生成排队票；可用幂等键或 queue_code 恢复",
                "sim_time": now_iso,
            })
            return {
                "success": False,
                "ambiguous": True,
                "incident": "network_timeout_after_success",
                "error": "取号请求超时，但后台可能已成功；请用同一 idempotency_key 重试",
                "recovery": {
                    "idempotency_key": idem,
                    "queue_code": queue_code,
                    "ticket_id": ticket.ticket_id,
                },
                "possible_accidents": list(config.QUEUE_TAKE_ACCIDENT_CATALOG),
            }

        response = self._ticket_response(ticket)
        response["estimated_call_time"] = est_call.strftime("%H:%M")
        response["tips"] = tips
        from app.world.context_service import sync_dining_from_queue
        sync_dining_from_queue(self, ticket, r)
        return response

    @staticmethod
    def _scenario_ahead_count(scenario: str) -> int | None:
        value = (scenario or "").strip().lower().replace(" ", "_")
        if value in {"ten_tables_ahead", "ten_ahead", "ahead_ten", "waiting_ten"}:
            return 10
        match = re.search(r"(?:ahead|waiting|queue|tables?)[_:-]?([0-9]{1,2})", value)
        if not match:
            match = re.search(r"([0-9]{1,2})[_:-]?(?:ahead|waiting|queue|tables?)", value)
        if not match:
            return None
        count = int(match.group(1))
        return max(0, min(count, 50))

    def queue_status(self, queue_code: str | None = None, ticket_id: str | None = None,
                     user_id: str | None = None) -> dict:
        """查排队进度。调用方需持锁。返回与 api.md §6 对齐的 dict。

        user_id 传入时做归属校验（多用户隔离）；不传保持向后兼容。
        """
        t = self._resolve_ticket(ticket_id=ticket_id, queue_code=queue_code)
        if t is None:
            label = ticket_id or queue_code or ""
            return {"success": False, "error": f"找不到排队票 {label}"}
        if user_id and t.user_id != user_id:
            return {"success": False, "error": f"排队票 {t.queue_code} 不属于用户 {user_id}"}

        if t.status == "waiting":
            r = self.restaurants.get(t.restaurant_id)
            if r is not None:
                t.eta_min, t.eta_range, t.confidence, t.eta_reason = self.estimate_queue_wait(
                    r,
                    t.ahead,
                    t.table_type,
                )

        status_text = self._status_text(t)
        served = max(0, t.initial_ahead - t.ahead)
        out = {
            "success": True,
            "ticket_id": t.ticket_id,
            "queue_code": t.queue_code,
            "user_id": t.user_id,
            "restaurant_id": t.restaurant_id,
            "restaurant": t.restaurant_name,
            "address": t.address,
            "table_type": t.table_type_label,
            "people": t.people,
            "status": t.status,
            "ahead": t.ahead,
            "eta_min": t.eta_min,
            "eta_range": list(t.eta_range),
            "confidence": t.confidence,
            "eta_reason": t.eta_reason,
            "status_text": status_text,
            "flow": list(t.flow),
            "incidents": list(t.incidents),
            "sim_now": self.sim_iso(),
        }
        if t.status == "waiting":
            est_call = self.sim_now + timedelta(minutes=t.eta_min)
            out["estimated_call_time"] = est_call.strftime("%H:%M")
            out["progress"] = f"已服务 {served} 桌"
        return out

    @staticmethod
    def _status_text(t: QueueTicket) -> str:
        if t.status == "called":
            return "🔔 已叫号！请尽快前往餐厅就座"
        if t.status == "seated":
            return "已入座"
        if t.status == "cancelled":
            return "已取消"
        if t.status == "expired":
            return "已过号"
        # waiting
        if t.ahead <= 0:
            return "马上到号，请就位"
        return f"排队中，前面还有 {t.ahead} 桌"

    def list_queue(self, user_id: str | None = None, include_finished: bool = False) -> dict:
        """列出排队票（可按 user_id 过滤）。调用方需持锁。"""
        tickets = []
        for t in self.queue.values():
            if user_id and t.user_id != user_id:
                continue
            if not include_finished and t.status not in ("waiting", "called"):
                continue
            tickets.append({
                "ticket_id": t.ticket_id,
                "queue_code": t.queue_code,
                "user_id": t.user_id,
                "restaurant_id": t.restaurant_id,
                "restaurant": t.restaurant_name,
                "status": t.status,
                "ahead": t.ahead,
                "eta_min": t.eta_min,
                "people": t.people,
                "customer_name": t.customer_name,
                "taken_at": t.taken_at.replace(microsecond=0).isoformat(),
            })
        return {
            "success": True,
            "user_id": user_id,
            "count": len(tickets),
            "sim_now": self.sim_iso(),
            "tickets": tickets,
        }

    def cancel_queue(self, queue_code: str | None = None, ticket_id: str | None = None,
                     user_id: str | None = None) -> dict:
        """取消排队。调用方需持锁。user_id 传入时做归属校验。"""
        t = self._resolve_ticket(ticket_id=ticket_id, queue_code=queue_code)
        if t is None:
            label = ticket_id or queue_code or ""
            return {"success": False, "error": f"找不到排队票 {label}"}
        if user_id and t.user_id != user_id:
            return {"success": False, "error": f"排队票 {t.queue_code} 不属于用户 {user_id}"}
        if t.status != "waiting":
            label = {"called": "已叫号", "seated": "已入座", "cancelled": "已取消", "expired": "已过号"}.get(t.status, t.status)
            return {"success": False, "error": f"排队号 {t.queue_code} 当前状态「{label}」，无法取消"}
        t.status = "cancelled"
        t.cancelled_at = self.sim_now
        # 该票退出排队，餐厅排队 -1
        r = self.restaurants.get(t.restaurant_id)
        if r is not None and r.queue_waiting > 0:
            r.queue_waiting -= 1
        return {
            "success": True,
            "ticket_id": t.ticket_id,
            "queue_code": t.queue_code,
            "status": "cancelled",
            "message": f"排队号 {t.queue_code} 已取消",
        }

    # ───────────────────── 天气查询 ─────────────────────

    def weather_payload(self, area: str | None = None) -> dict:
        """组装仿 open-meteo 响应。调用方需持锁。area 经别名词表兜底解析。"""
        import os

        resolved, _ = self.resolve_area(area)
        resolved = resolved or "望京"
        a = self.areas.get(resolved)
        lat = a.lat if a else 39.997
        lon = a.lon if a else 116.474
        w = self.weather
        current_time = self.sim_now.replace(second=0, microsecond=0).strftime("%Y-%m-%dT%H:%M")
        daily = w.daily
        mode = os.environ.get("SANDBOX_WEATHER_MODE", config.WEATHER_PROVIDER_MODE).strip().lower()
        return {
            "latitude": lat,
            "longitude": lon,
            "timezone": "Asia/Shanghai",
            "area": resolved,
            "sim_now": self.sim_iso(),
            "source": w.source,
            "provider_mode": mode,
            "provider_error": w.provider_error,
            "current": {
                "time": current_time,
                "temperature_2m": round(w.temperature, 1),
                "apparent_temperature": round(w.apparent_temperature, 1),
                "relative_humidity_2m": int(w.humidity),
                "wind_speed_10m": round(w.wind_speed, 1),
                "weather_code": w.weather_code,
            },
            "daily": {
                "time": [d["date"] for d in daily],
                "temperature_2m_max": [d["max"] for d in daily],
                "temperature_2m_min": [d["min"] for d in daily],
                "weather_code": [d["code"] for d in daily],
            },
            "is_raining": w.is_raining,
        }

    # ───────────────────── 出行 ─────────────────────

    def mobility_config(self) -> dict:
        """GET /mobility/areas —— 区域 + 出行配置。调用方需持锁（taxiConfig.currentSurge 动态）。"""
        taxi = dict(config.TAXI_CONFIG)
        taxi["avgSpeedKmH"] = dict(config.TAXI_CONFIG["avgSpeedKmH"])
        taxi["currentSurge"] = config.RAIN_SURGE if self.weather.is_raining else config.CLEAR_SURGE
        return {
            "areas": {name: a.to_public() for name, a in self.areas.items()},
            "subwayConfig": config.SUBWAY_CONFIG,
            "taxiConfig": taxi,
            "walkConfig": config.WALK_CONFIG,
        }

    @staticmethod
    def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
        """两点球面距离（km）。"""
        r = 6371.0
        p1, p2 = math.radians(lat1), math.radians(lat2)
        dphi = math.radians(lat2 - lat1)
        dl = math.radians(lon2 - lon1)
        h = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
        return 2 * r * math.asin(math.sqrt(h))

    @staticmethod
    def _in_window(hhmm: str, windows: list[str]) -> bool:
        """判定 HH:MM 是否落在任一 'HH:MM-HH:MM' 窗口内（含跨午夜）。"""
        def to_min(s: str) -> int:
            h, m = s.split(":")
            return int(h) * 60 + int(m)
        cur = to_min(hhmm)
        for w in windows:
            a, b = w.split("-")
            am, bm = to_min(a), to_min(b)
            if am <= bm:
                if am <= cur <= bm:
                    return True
            else:  # 跨午夜
                if cur >= am or cur <= bm:
                    return True
        return False

    def plan_route(self, frm: str, to: str, time_str: str | None = None, mode: str = "all") -> dict:
        """出行方案对比（含雨天联动）。调用方需持锁。对齐 api.md §10。

        出发/目的地支持：商圈名、餐厅/场所、别名词表、任意地址（高德 geocode）、经纬度。
        """
        from app.providers.amap import amap_client
        from app.world.places import nearest_area, resolve_place

        origin = resolve_place(self, frm, amap_client=amap_client)
        if origin is None:
            return {
                "success": False,
                "error": f"无法识别出发地「{frm}」",
                "hint": "可填商圈名、餐厅/场所名、地址，或经纬度 lon,lat",
            }
        dest = resolve_place(self, to, amap_client=amap_client)
        if dest is None:
            return {
                "success": False,
                "error": f"无法识别目的地「{to}」",
                "hint": "可填商圈名、餐厅/场所名、地址，或经纬度 lon,lat",
            }

        dist = self._haversine_km(origin.lat, origin.lon, dest.lat, dest.lon)
        dist = max(0.5, dist)

        resolve_notes: list[str] = []
        if origin.note:
            resolve_notes.append(origin.note)
        if dest.note:
            resolve_notes.append(dest.note)

        if dist < 0.3:
            return {
                "success": True,
                "sameArea": True,
                "from": origin.name,
                "to": dest.name,
                "fromResolved": origin.to_public(),
                "toResolved": dest.to_public(),
                "message": f"{origin.name} 与 {dest.name} 距离很近（{dist:.1f} km），步行即可。",
                "distance": f"{dist:.1f} km",
                "plans": [{
                    "mode": "🚶 步行",
                    "duration": "约 5 分钟",
                    "durationMinutes": 5,
                    "cost": "¥0",
                    "costValue": 0,
                }],
                "recommended": "🚶 步行",
                "resolveNote": "；".join(resolve_notes) if resolve_notes else None,
            }

        def _area_for_subway(place) -> Area:
            if place.area and place.area in self.areas:
                return self.areas[place.area]
            nearest = nearest_area(self, place.lat, place.lon)
            if nearest:
                return self.areas[nearest]
            return next(iter(self.areas.values()))

        a, b = _area_for_subway(origin), _area_for_subway(dest)

        # 出发时刻：默认用 sim_now
        if time_str:
            dep_hhmm = time_str
            try:
                hh, mm = [int(x) for x in time_str.split(":")]
                dep = self.sim_now.replace(hour=hh, minute=mm, second=0, microsecond=0)
            except Exception:
                dep = self.sim_now
                dep_hhmm = self.sim_now.strftime("%H:%M")
        else:
            dep = self.sim_now
            dep_hhmm = self.sim_now.strftime("%H:%M")

        raining = self.weather.is_raining
        taxi_cfg = config.TAXI_CONFIG
        sub_cfg = config.SUBWAY_CONFIG
        walk_cfg = config.WALK_CONFIG

        is_peak = self._in_window(dep_hhmm, taxi_cfg["peakHours"])
        is_night = self._in_window(dep_hhmm, taxi_cfg["nightHours"])

        plans: list[dict] = []
        want = lambda m: mode in ("all", m)

        # —— 地铁 ——
        if want("subway"):
            sub_speed = sub_cfg["avgSpeedKmH"]
            ride_min = dist / sub_speed * 60
            transfers = 0 if dist < 5 else (1 if dist < 14 else 2)
            sub_min = round(ride_min + transfers * sub_cfg["transferMinutes"]
                            + sub_cfg["walkToStationMinutes"])
            if raining:
                sub_min = round(sub_min * 1.05)  # 雨天地铁影响小
            # 票价：按距离阈值
            price = sub_cfg["priceRules"]["base"]
            for th in sub_cfg["priceRules"]["thresholds"]:
                if dist <= th["km"]:
                    price = th["price"]
                    break
            else:
                price = sub_cfg["priceRules"]["thresholds"][-1]["price"]
            from_st = a.stations[0]
            to_st = b.stations[0]
            if transfers > 0:
                route = (f"{from_st.name}（{from_st.lines[0]}）→ 换乘 → "
                         f"{to_st.name}（{to_st.lines[0]}）")
            else:
                route = f"{from_st.name}（{from_st.lines[0]}）→ {to_st.name}"
            arr = (dep + timedelta(minutes=sub_min)).strftime("%H:%M")
            cons = ["步行到站约 6 分钟"]
            if transfers > 0:
                cons.insert(0, "需要换乘")
            plans.append({
                "mode": "🚇 地铁",
                "duration": f"约 {sub_min} 分钟",
                "durationMinutes": sub_min,
                "cost": f"¥{price}",
                "costValue": price,
                "route": route,
                "transfers": transfers,
                "arrivalTime": arr,
                "pros": ["准时可控，不受堵车影响", "费用最低"],
                "cons": cons,
            })

        # —— 打车 ——
        if want("taxi"):
            speed = taxi_cfg["avgSpeedKmH"]["peak"] if is_peak else taxi_cfg["avgSpeedKmH"]["normal"]
            base_min = dist / speed * 60
            surge = config.RAIN_SURGE if raining else config.CLEAR_SURGE
            taxi_min = base_min
            if raining:
                taxi_min *= config.RAIN_ETA_MULT
            taxi_min = round(taxi_min)
            # 费用：起步 + 超出里程
            fare = taxi_cfg["baseFare"] + max(0.0, dist - taxi_cfg["baseKm"]) * taxi_cfg["perKm"]
            if is_peak:
                fare *= taxi_cfg["peakMultiplier"]
            if is_night:
                fare *= taxi_cfg["nightMultiplier"]
            fare *= surge
            cost_lo = round(fare * 0.9)
            cost_hi = round(fare * 1.2)
            cost_val = round(fare)
            arr = (dep + timedelta(minutes=taxi_min)).strftime("%H:%M")
            pros = ["门到门，最省力"]
            cons: list[str] = []
            plan = {
                "mode": "🚕 打车",
                "duration": f"约 {round(taxi_min*0.9)}-{round(taxi_min*1.15)} 分钟",
                "durationMinutes": taxi_min,
                "cost": f"¥{cost_lo}-{cost_hi}",
                "costValue": cost_val,
                "distance": f"{dist:.1f} km",
                "arrivalTime": arr,
                "surge": surge,
                "pros": pros,
                "cons": cons,
            }
            if is_peak:
                plan["peakWarning"] = True
                cons.append("⚠️ 高峰时段易堵")
            if raining:
                plan["peakWarning"] = True
                plan["weatherNote"] = f"雨天打车需求大、加价约 {surge}x"
                cons.append("⚠️ 雨天易堵")
                cons.append(f"当前加价 {surge}x")
            if not cons:
                cons.append("受路况影响有不确定性")
            plans.append(plan)

        # —— 步行 ——
        if want("walk") and dist <= walk_cfg["maxRecommendKm"] + 1.5:
            walk_min = round(dist / walk_cfg["speedKmH"] * 60)
            arr = (dep + timedelta(minutes=walk_min)).strftime("%H:%M")
            cons = []
            if dist > walk_cfg["maxRecommendKm"]:
                cons.append("距离略远，步行较累")
            if raining:
                cons.append("☔ 雨天不建议步行")
            if not cons:
                cons.append("纯步行，注意天气")
            plans.append({
                "mode": "🚶 步行",
                "duration": f"约 {walk_min} 分钟",
                "durationMinutes": walk_min,
                "cost": "¥0",
                "costValue": 0,
                "distance": f"{dist:.1f} km",
                "arrivalTime": arr,
                "pros": ["免费", "顺便散步"],
                "cons": cons,
            })

        # —— 推荐：雨天优先地铁，否则按时长 ——
        if plans:
            if raining:
                rec = min(plans, key=lambda p: (0 if "地铁" in p["mode"] else 1, p["durationMinutes"]))
            else:
                rec = min(plans, key=lambda p: p["durationMinutes"])
            recommended = rec["mode"]
        else:
            recommended = ""

        out = {
            "success": True,
            "from": origin.name,
            "to": dest.name,
            "fromResolved": origin.to_public(),
            "toResolved": dest.to_public(),
            "distance": f"{dist:.1f} km",
            "departureTime": dep_hhmm,
            "recommended": recommended,
            "plans": plans,
        }
        if resolve_notes:
            out["resolveNote"] = "；".join(resolve_notes)
        if raining:
            out["weatherNote"] = "雨天打车加价并易堵，地铁更稳"
        return out

    # ───────────────────── 娱乐查询 ─────────────────────

    def search_venues(
        self,
        area: str | None = None,
        type_: str | None = None,
        time_str: str | None = None,
        people: int | None = None,
        budget: int | None = None,
        mood: str | None = None,
        limit: int | None = None,
    ) -> dict:
        """搜索/筛选娱乐场所（含雨天降权）。调用方需持锁。对齐 api.md §11。"""
        items = list(self.venues.values())

        def match(v: Venue) -> bool:
            if area and area not in v.area and area not in v.address:
                return False
            if type_ and type_ != "all" and v.type != type_:
                return False
            if mood:
                mood_map = {
                    "quiet": {"bar", "spa", "massage", "park"},
                    "lively": {"bar", "ktv", "billiards"},
                    "active": {"fitness", "escape_room", "billiards"},
                    "relaxed": {"spa", "massage", "park", "shopping", "movie"},
                }
                allow = mood_map.get(mood)
                if allow and v.type not in allow:
                    return False
            return True

        matched = [v for v in items if match(v)]

        # 排序：营业中优先 → 未被天气降权优先 → 有效评分高优先
        def rank_key(v: Venue):
            eff = v.rating_effective if v.rating_effective else v.rating
            return (0 if v.is_open_now else 1, 1 if v.weather_demoted else 0, -eff)

        matched.sort(key=rank_key)

        if limit:
            matched = matched[: max(1, limit)]

        weather_note = None
        if self.weather.is_raining and any(v.weather_demoted for v in items):
            weather_note = "正在下雨，已为你降低了户外场所的优先级"

        query = {k: v for k, v in {
            "area": area, "type": type_ or "all", "time": time_str,
            "people": people, "budget": budget, "mood": mood, "limit": limit,
        }.items() if v is not None}

        return {
            "query": query,
            "count": len(matched),
            "sim_now": self.sim_iso(),
            "weatherNote": weather_note,
            "venues": [v.to_public() for v in matched],
        }

    def get_venue(self, vid: str) -> Venue | None:
        return self.venues.get(vid)

    # ───────────────────── 事件流 ─────────────────────

    def read_events(self, since: int = 0, limit: int = 100, type_: str | None = None) -> dict:
        """读取 seq > since 的事件（可按 type 逗号分隔过滤）。调用方需持锁。"""
        types = None
        if type_:
            types = {t.strip() for t in type_.split(",") if t.strip()}
        oldest_seq = self.events[0].seq if self.events else 0
        truncated = self.event_seq > len(self.events)
        gap_detected = bool(self.events and since < oldest_seq - 1)
        missed_count = max(0, oldest_seq - 1 - since) if gap_detected else 0
        out: list[dict] = []
        for e in self.events:
            if e.seq <= since:
                continue
            if types and e.type not in types:
                continue
            out.append(e.to_dict())
        latest = self.events[-1].seq if self.events else self.event_seq
        limit = max(1, limit)
        out = out[:limit]
        return {
            "since": since,
            "oldest_seq": oldest_seq,
            "latest_seq": latest,
            "truncated": truncated,
            "gap_detected": gap_detected,
            "missed_count": missed_count,
            "count": len(out),
            "sim_now": self.sim_iso(),
            "events": out,
        }

    # ───────────────────── 快照 ─────────────────────

    def overview(self) -> dict:
        """GET / —— 世界概览。调用方需持锁。"""
        active = [t for t in self.queue.values() if t.status in ("waiting", "called")]
        return {
            "service": "全天候私人管家 · 动态沙盒",
            "version": "1.0",
            "sim_now": self.sim_iso(),
            "time_scale": self.time_scale,
            "tick_seconds": self.tick_seconds,
            "tick_count": self.tick_count,
            "paused": self.paused,
            "counts": {
                "restaurants": len(self.restaurants),
                "venues": len(self.venues),
                "areas": len(self.areas),
                "active_queue": len(active),
            },
            "weather": {
                "weather_code": self.weather.weather_code,
                "is_raining": self.weather.is_raining,
                "temperature": round(self.weather.temperature, 1),
                "source": self.weather.source,
            },
            "latest_event_seq": self.event_seq,
        }

    def snapshot(self) -> dict:
        """GET /admin/state —— 全局快照（debug）。调用方需持锁。"""
        return {
            "sim_now": self.sim_iso(),
            "time_scale": self.time_scale,
            "tick_count": self.tick_count,
            "paused": self.paused,
            "weather": {
                "weather_code": self.weather.weather_code,
                "is_raining": self.weather.is_raining,
                "temperature": round(self.weather.temperature, 1),
                "trend": self.weather.trend,
            },
            "restaurants": [
                {"id": r.id, "name": r.name, "seats_free": r.seats_free,
                 "queue_waiting": r.queue_waiting, "is_full": r.is_full}
                for r in self.restaurants.values()
            ],
            "venues_closed": [v.id for v in self.venues.values() if not v.is_open_now],
            "active_queue": [
                {"ticket_id": t.ticket_id, "queue_code": t.queue_code, "status": t.status,
                 "ahead": t.ahead, "eta_min": t.eta_min, "eta_range": list(t.eta_range)}
                for t in self.queue.values() if t.status in ("waiting", "called")
            ],
            "event_seq": self.event_seq,
            "idempotency_keys": len(self.idempotency_index),
            "scripted_overrides": self.scripted_overrides,
        }


# ════════════════════════ 全局单例 ════════════════════════
# 优先从磁盘快照恢复；失败则 seed.build_world()。放在文件末尾避免循环依赖。
from app.world.seed import build_world  # noqa: E402
from app.world.persist import load_world_or_none  # noqa: E402


def _init_world() -> WorldState:
    loaded = load_world_or_none()
    return loaded if loaded is not None else build_world()


world: WorldState = _init_world()
