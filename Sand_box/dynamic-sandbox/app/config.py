# -*- coding: utf-8 -*-
"""全局配置常量 —— 动态沙盒的所有"可调旋钮"集中在此。

设计原则：演化引擎 / 时钟 / 联动里出现的每一个魔法数字都提到这里来，
demo 现场只改这一个文件即可调参（提速、把雨下大、让餐厅更容易满座……）。

时间口径约定：
  - 真实过去 TICK_SECONDS 秒，世界时间前进 TICK_SECONDS * time_scale 秒。
  - 演化算子里凡是"每小时多少"的概率/速率，都要先按"本 tick 推进了多少世界分钟"折算。
"""

# ─────────────────────────── 时钟 ───────────────────────────
PORT = 8787                 # HTTP 服务端口（已确认空闲）
TICK_SECONDS = 5.0          # 真实多少秒推进一个 tick
DEFAULT_TIME_SCALE = 1.0    # 世界倍速；demo 时调到 20~60，让 10 分钟演化在 30 秒内看完 (E7)
WEATHER_TICK_EVERY = 6      # 每多少个 tick 才演化一次天气（天气是慢变量，≈30 真实秒一次）

# 世界时间锚定：默认锚定真实时钟（北京时区），消除"沙盒 6/7 vs 真实 7/6"双时间轴混乱。
# 设为 False 时退回固定初始时刻 SIM_START_ISO（旧行为，适合完全可复现的离线测试）。
SIM_ANCHOR_REAL_CLOCK = True
SIM_TIMEZONE = "Asia/Shanghai"
# 固定初始时刻（仅 SIM_ANCHOR_REAL_CLOCK=False 时使用）：傍晚饭点，方便 demo 直接进入高峰
SIM_START_ISO = "2026-06-07T18:30:00"

# ─────────────────────────── 餐厅演化 ───────────────────────────
# 餐时段（按 world.sim_now 的 HH:MM 判定到店强度，落在窗口内到店强度显著拉高）
MEAL_WINDOWS = ["11:30-14:00", "17:00-21:30"]
MEAL_DEMAND_BOOST = 2.2     # 处于餐时段时，到店强度乘数
OFFPEAK_DEMAND = 0.35       # 非餐时段的基础到店强度系数

# 到店 / 翻台速率（"每世界分钟"口径，演化时按本 tick 的世界分钟折算）
#
# 平衡说明（E3 复现"有位→已满"的关键）：
#   - 翻台释放期望速率 = 占用桌数 / turnover_min（每张占用桌每分钟有 dt/turnover 概率结束用餐）。
#     满载时释放上限 ≈ capacity / turnover（如 cap60/turnover7 ≈ 8.6 桌/分钟）。
#   - 到店强度 λ = ARRIVAL_BASE_PER_MIN × (0.4 + popularity) × 餐时段权重 × 天气系数。
#   - 要让热门店在餐时段"灌满"，峰值 λ 需逼近/超过其释放上限：
#       r004(pop0.92): 峰值 λ ≈ 3.0 × 1.32 × 2.2 ≈ 8.7 桌/分钟 ≳ 释放上限 → 会满座。
#       一般店(pop0.45): 峰值 λ ≈ 3.0 × 0.85 × 2.2 ≈ 5.6 桌/分钟 → 半满波动，不必然满。
#   - 非餐时段权重 OFFPEAK_DEMAND 很小，店会逐步放空（保证"有位"也能复现）。
ARRIVAL_BASE_PER_MIN = 3.0      # 基础到店强度（再乘 base_popularity / 餐时段 / 天气系数）
TURNOVER_RELEASE_RATIO = 1.0    # 翻台释放速率系数（每分钟释放 ≈ 占用桌数 / turnover_min）

P_FULL = 0.12               # 座位处于低位（且热门）时，本 tick 概率性直接涨满 (E4 概率翻满)
P_FULL_LOW_SEATS = 3        # "低位"判定：seats_free <= 该值才有概率涨满
QUEUE_SURGE_THRESHOLD = 12  # 排队桌数跨过该阈值 → restaurant.queue_surge 事件

# 重置时随机化餐厅初始态（排队/空桌/临时打烊），便于演示取号
RANDOMIZE_RESTAURANTS_ON_RESET = True
RESTAURANT_TEMP_CLOSED_P = 0.08       # 临时打烊概率
RESTAURANT_INITIAL_FULL_P_BASE = 0.10 # 初始满座基础概率
RESTAURANT_INITIAL_FULL_P_POP = 0.40  # 热门度加成
RESTAURANT_QUEUE_MAX_MULT = 24      # 满座时排队上限 ≈ 5 + pop * 此值
WANGJING_MIN_QUEUE_RESTAURANTS = 2    # 望京至少 N 家有排队（方便测取号）

# ─────────────────────────── 排队 ───────────────────────────
# 排队长度上限（修复演化失衡：长时间推进后 queue_waiting/ahead 无限增长到几千桌）。
# 每家店的软上限 = 5 + popularity * RESTAURANT_QUEUE_MAX_MULT，再夹在硬上限内；
# 队列到达上限后，新到顾客"看到队太长就走了"（balking），不再入队。
QUEUE_WAITING_HARD_MAX = 40
QUEUE_THRESHOLD_AHEAD = 5   # 某票 ahead 跨到 <= 该值 → queue.threshold（任务③：盯排队→剩 N 桌→提醒）
P_CANCEL_PER_HOUR = 0.12    # 排队者每小时放弃概率（按 tick 世界分钟折算）
QUEUE_SERVE_BASE_PER_MIN = 0.12  # 每世界分钟基础"叫走桌数"速率（再乘餐厅翻台快慢）
QUEUE_TICKET_TTL_MIN = 90        # 已叫号 / 入座票保留多少世界分钟后从活跃清理
QUEUE_CALL_GRACE_MIN = 8         # 叫号后保留多久，超过后可能过号 / 入座
QUEUE_CONFIDENCE_BASE = 0.72     # ETA 基础置信度；等待越长、雨天/饭点会下调
QUEUE_ETA_SPREAD_MIN = 6         # ETA 区间最小左右浮动（分钟）
QUEUE_TAKE_NETWORK_TIMEOUT_P = 0.0  # 默认不随机制造取号失败；演示用 scenario 精确触发

# 不同桌型的翻台/叫号修正。小桌通常快一点，大桌慢一点。
QUEUE_TABLE_TYPE_MULTIPLIER = {
    "small": 0.88,
    "medium": 1.0,
    "large": 1.25,
}

# 取号流程会返回这些可解释的意外类型，便于前端/管家总结“可能发生什么”。
QUEUE_TAKE_ACCIDENT_CATALOG = [
    "restaurant_closed",
    "queue_paused",
    "duplicate_request",
    "network_timeout_after_success",
    "table_type_unavailable",
    "restaurant_capacity_change",
    "ahead_cancelled",
    "called_no_show",
]

# 桌型映射（按人数判定 table_type）
TABLE_TYPES = [
    # (max_people, type, label)
    (2, "small", "小桌（1-2人）"),
    (4, "medium", "中桌（3-4人）"),
    (99, "large", "大桌（5人以上）"),
]

# ─────────────────────────── 天气联动 (E6) ───────────────────────────
RAIN_DEMAND_MULT = 1.4      # 雨天：餐厅到店/排队需求放大系数
RAIN_PFULL_BOOST = 1.5      # 雨天：热门店概率涨满的 p_full 放大系数
RAIN_SURGE = 1.5            # 雨天：打车加价倍数
CLEAR_SURGE = 1.0           # 晴天：打车无加价
RAIN_ETA_MULT = 1.25       # 雨天：出行 ETA 放大系数（尤其 taxi）

# open-meteo 天气代码里属于"在下雨"的集合（派生 is_raining）
RAINY_CODES = {51, 53, 55, 61, 63, 65, 66, 67, 80, 81, 82, 85, 86, 95, 96, 99}

# 天气随机游走边界
TEMP_MIN, TEMP_MAX = 8.0, 38.0       # 温度合理区间
HUMIDITY_MIN, HUMIDITY_MAX = 20, 98  # 湿度合理区间
WIND_MIN, WIND_MAX = 0.0, 45.0       # 风速合理区间（km/h）
TEMP_STEP_SIGMA = 0.6                # 每次天气演化温度高斯游走标准差
HUMIDITY_STEP_SIGMA = 3.0
WIND_STEP_SIGMA = 2.0

# 天气状态（weather_code）马尔可夫转移：当前码 → [(下一码, 权重), ...]
# 设计成"晴↔多云"日常摆动，偶发转入阵雨/降雨，再有概率收敛回多云。
WEATHER_MARKOV = {
    0:  [(0, 0.70), (1, 0.18), (2, 0.08), (80, 0.04)],          # 晴
    1:  [(1, 0.55), (0, 0.20), (2, 0.18), (80, 0.07)],          # 少云
    2:  [(2, 0.50), (1, 0.22), (3, 0.16), (80, 0.08), (61, 0.04)],  # 多云
    3:  [(3, 0.45), (2, 0.22), (61, 0.18), (80, 0.10), (95, 0.05)], # 阴
    80: [(80, 0.40), (81, 0.20), (2, 0.20), (61, 0.15), (0, 0.05)], # 小阵雨
    81: [(81, 0.35), (82, 0.20), (80, 0.20), (61, 0.15), (3, 0.10)],# 中阵雨
    82: [(82, 0.30), (81, 0.25), (95, 0.15), (3, 0.20), (80, 0.10)],# 大阵雨
    61: [(61, 0.40), (63, 0.18), (3, 0.20), (80, 0.12), (2, 0.10)], # 小雨
    63: [(63, 0.35), (65, 0.18), (61, 0.22), (3, 0.15), (95, 0.10)],# 中雨
    65: [(65, 0.30), (63, 0.25), (95, 0.20), (3, 0.15), (61, 0.10)],# 大雨
    95: [(95, 0.30), (65, 0.25), (63, 0.20), (3, 0.20), (82, 0.05)],# 雷暴
}

# ─────────────────────────── 事件流 ───────────────────────────
EVENT_LOG_MAX = 500         # 环形事件日志上限（超出丢最旧）

# ─────────────────────────── 区域名单（15 个） ───────────────────────────
AREAS = ["798", "望京", "三里屯", "朝阳大悦城", "国贸", "中关村", "五道口",
         "朝阳公园", "簋街", "前门", "西单", "王府井", "交通大学",
         "国际会议中心", "国家会议中心"]

# 地理词表兜底：常见小区/地标/口语叫法 → 最近的已收录商圈。
# resolve_area() 先精确匹配 AREAS，再查这里，最后做包含式模糊匹配。
AREA_ALIASES = {
    # 望京周边
    "光熙家园": "望京", "太阳宫": "望京", "芍药居": "望京", "望京SOHO": "望京",
    "望京西": "望京", "阜通": "望京", "大山子": "798", "酒仙桥": "798",
    "将台": "798", "东风北桥": "798",
    # 三里屯 / 朝阳公园周边
    "工体": "三里屯", "工人体育场": "三里屯", "团结湖": "三里屯", "亮马桥": "三里屯",
    "燕莎": "三里屯", "农展馆": "朝阳公园", "枣营": "朝阳公园",
    # 国贸周边
    "大望路": "国贸", "双井": "国贸", "建外SOHO": "国贸", "CBD": "国贸",
    "呼家楼": "国贸", "金台夕照": "国贸",
    # 中关村 / 五道口周边
    "海淀黄庄": "中关村", "知春路": "五道口", "清华": "五道口", "北大": "中关村",
    "苏州街": "中关村", "学院路": "五道口", "西二旗": "中关村",
    # 城中心
    "东直门": "簋街", "北新桥": "簋街", "雍和宫": "簋街", "东单": "王府井",
    "崇文门": "前门", "大栅栏": "前门", "金融街": "西单", "复兴门": "西单",
    # 会议中心 / 奥体
    "奥林匹克公园": "国家会议中心", "奥体": "国家会议中心", "鸟巢": "国家会议中心",
    "水立方": "国家会议中心", "北土城": "国家会议中心",
    # 交通枢纽
    "西直门": "交通大学", "北京北站": "交通大学", "国家图书馆": "交通大学",
    # 商圈别名
    "青年路": "朝阳大悦城", "常营": "朝阳大悦城",
}

# ─────────────────────────── 出行配置（原样取自 mock-areas.json） ───────────────────────────
SUBWAY_CONFIG = {
    "avgSpeedKmH": 35,
    "transferMinutes": 5,
    "walkToStationMinutes": 6,
    "priceRules": {
        "base": 3,
        "thresholds": [
            {"km": 6, "price": 3},
            {"km": 12, "price": 4},
            {"km": 22, "price": 5},
            {"km": 32, "price": 6},
        ],
    },
}

TAXI_CONFIG = {
    "baseFare": 13,
    "baseKm": 3,
    "perKm": 2.3,
    "peakMultiplier": 1.3,
    "nightMultiplier": 1.2,
    "peakHours": ["07:00-09:30", "17:00-20:00"],
    "nightHours": ["23:00-05:00"],
    "avgSpeedKmH": {"normal": 28, "peak": 18},
    "rainSurge": RAIN_SURGE,      # 雨天加价基准（静态展示用）
    "currentSurge": CLEAR_SURGE,  # 动态字段：当前实时加价（晴 1.0 / 雨 1.5），由联动刷新
}

WALK_CONFIG = {
    "speedKmH": 5,
    "maxRecommendKm": 3,
}

# ─────────────────────────── admin 鉴权 ───────────────────────────
# /admin/* 全部要求请求头 X-Admin-Token 与之匹配。
# 优先读环境变量 SANDBOX_ADMIN_TOKEN；未设置时用本地默认值（沙盒仅本机演示用）。
import os as _os
ADMIN_TOKEN = _os.environ.get("SANDBOX_ADMIN_TOKEN", "sandbox-local-admin")

# ─────────────────────────── 地图 / 高德 Provider ───────────────────────────
# mode:
#   mock   只用本地沙盒坐标和估算，永不访问外网
#   hybrid 有 Key 时优先高德，失败则自动本地降级
#   real   强依赖高德，失败会在响应里暴露 provider_error，但仍尽量给 fallback
MAP_PROVIDER_MODE = "hybrid"
AMAP_BASE_URL = "https://restapi.amap.com"
AMAP_KEY_ENV_NAMES = ["AMAP_KEY", "GAODE_API_KEY", "AMAP_WEB_SERVICE_KEY"]
AMAP_CITY = "北京"
AMAP_TIMEOUT_SECONDS = 4.0
MAP_CACHE_TTL_SECONDS = 300

# ─────────────────────────── 持久化（Phase 0）───────────────────────────
import os as _os2
SNAPSHOT_ENABLED = _os2.environ.get("SANDBOX_SNAPSHOT", "1").strip().lower() not in ("0", "false", "no")
SNAPSHOT_DIR = _os2.path.expanduser(_os2.environ.get("SANDBOX_SNAPSHOT_DIR", "~/.openclaw/sandbox"))
SNAPSHOT_PATH = _os2.path.join(SNAPSHOT_DIR, "world.snapshot.json")
SNAPSHOT_BACKUP_PATH = _os2.path.join(SNAPSHOT_DIR, "world.snapshot.bak.json")
SNAPSHOT_INTERVAL_SECONDS = float(_os2.environ.get("SANDBOX_SNAPSHOT_INTERVAL", "60"))

AMAP_RATE_WARN_PER_HOUR = int(_os2.environ.get("SANDBOX_AMAP_RATE_WARN", "800"))

# ─────────────────────────── POI 导入（Phase C）───────────────────────────
POI_IMPORT_AREAS = ["望京", "三里屯", "国贸", "中关村", "簋街", "五道口"]
POI_RESTAURANT_KEYWORDS = ["美食", "火锅", "日料", "烤肉", "川菜", "烤鸭"]
POI_VENUE_KEYWORDS = ["电影院", "KTV", "酒吧"]
POI_MIN_RESTAURANTS = 10
POI_MAX_PER_QUERY = 8
POI_DEFAULT_OPEN_HOURS = "11:00-14:00, 17:00-22:00"
POI_DEFAULT_PRICE = 88
POI_IMPORT_QUERY_DELAY_SECONDS = 0.15
POI_RESET_IMPORT_POI = _os2.environ.get("SANDBOX_RESET_IMPORT_POI", "0").strip().lower() in ("1", "true", "yes")

# ─────────────────────────── 导航会话 + 上下文（Phase E）───────────────────────────
NAV_PROGRESS_EVENT_EVERY_MIN = 3.0   # 每推进多少世界分钟 push 一次 nav.progress
NAV_SESSION_TTL_MIN = 180
ACTIVE_CONTEXT_PATH = _os2.path.expanduser(
    _os2.environ.get("SANDBOX_ACTIVE_CONTEXT_PATH", "~/.openclaw/workspace/active-context.json")
)
SNAPSHOT_SCHEMA_VERSION = 3

# ─────────────────────────── 点单 / 支付（Phase 2）───────────────────────────
ORDER_PREP_BASE_MIN = 10          # 基础出餐分钟
ORDER_PREP_PER_ITEM_MIN = 3       # 每道菜额外分钟
ORDER_SERVICE_FEE_RATE = 0.0      # 服务费比例（沙盒默认 0）
ORDER_MAX_LINES = 20
ORDER_PAY_GRACE_SEC = 2           # 模拟支付处理耗时（仅展示）
ORDER_PAY_FAIL_SCENARIO = "pay_failed"
ORDER_PAY_TIMEOUT_SCENARIO = "pay_timeout"
ORDER_PAY_ACCIDENT_CATALOG = [
    "pay_failed",
    "pay_timeout",
    "pay_insufficient_balance",
    "kitchen_delay",
    "item_sold_out",
]

# ─────────────────────────── 天气 Provider（Phase A）───────────────────────────
# mode: mock=本地马尔可夫 | hybrid=Open-Meteo 优先、失败降级 | real=强依赖 API
WEATHER_PROVIDER_MODE = "hybrid"
OPEN_METEO_BASE_URL = "https://api.open-meteo.com/v1/forecast"
OPEN_METEO_TIMEOUT_SECONDS = 5.0
WEATHER_CACHE_TTL_SECONDS = float(_os2.environ.get("SANDBOX_WEATHER_CACHE_TTL", "600"))
WEATHER_DEFAULT_AREA = "望京"
WEATHER_FORECAST_DAYS = 3
