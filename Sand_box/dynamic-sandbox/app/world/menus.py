# -*- coding: utf-8 -*-
"""餐厅菜单生成 —— 由种子餐厅元数据推导，无需硬编码全量菜单 JSON。"""

from __future__ import annotations

from app.world.state import MenuItem, Restaurant

# 菜系通用配菜（每家店都会附带少量）
_CUISINE_STAPLES: dict[str, list[tuple[str, str, int]]] = {
    "火锅": [("主食", "米饭", 3), ("饮品", "酸梅汤", 12), ("小吃", "炸酥肉", 28)],
    "日料": [("主食", "鳗鱼饭", 48), ("饮品", "可尔必思", 12), ("小吃", "炸鸡块", 22)],
    "川菜": [("主食", "米饭", 3), ("饮品", "冰粉", 15), ("小吃", "口水鸡", 32)],
    "北京菜": [("主食", "米饭", 3), ("饮品", "北冰洋", 8), ("小吃", "芥末鸭掌", 38)],
    "杭帮菜": [("主食", "米饭", 3), ("饮品", "桂花藕粉", 18), ("小吃", "开洋冬瓜", 26)],
    "西北菜": [("主食", "莜面", 22), ("饮品", "酸奶", 12), ("小吃", "凉皮", 18)],
    "韩式烤肉": [("主食", "石锅拌饭", 32), ("饮品", "米露", 12), ("小吃", "泡菜饼", 24)],
    "烤肉": [("主食", "米饭", 3), ("饮品", "大麦茶", 0), ("小吃", "烤鸡翅", 26)],
    "淮扬菜": [("主食", "扬州炒饭", 28), ("饮品", "菊花茶", 15), ("小吃", "狮子头", 36)],
    "融合菜": [("主食", "炒饭", 22), ("饮品", "柠檬茶", 12), ("小吃", "薯条", 18)],
    "中式糕点": [("主食", "枣糕", 18), ("饮品", "豆浆", 6), ("小吃", "桃酥", 12)],
    "茶饮甜品": [("甜品", "芝士蛋糕", 32), ("饮品", "多肉葡萄", 28), ("小吃", "蛋挞", 12)],
}

_DEFAULT_STAPLES = [("主食", "米饭", 3), ("饮品", "柠檬水", 10), ("小吃", "小菜", 15)]


def build_menu(restaurant: Restaurant) -> list[MenuItem]:
    """为餐厅生成菜单：招牌菜来自 highlights，再补菜系通用项。"""
    items: list[MenuItem] = []
    base_price = max(12, restaurant.pricePerPerson)

    for idx, name in enumerate(restaurant.highlights[:3]):
        price = max(18, round(base_price * (0.65 + idx * 0.12)))
        items.append(MenuItem(
            id=f"{restaurant.id}-sig-{idx}",
            name=name if len(name) <= 20 else name[:18] + "…",
            category="招牌",
            price=price,
            tags=["招牌", "必点"],
            is_signature=True,
        ))

    staples = _CUISINE_STAPLES.get(restaurant.cuisine, _DEFAULT_STAPLES)
    for idx, (category, name, price) in enumerate(staples):
        items.append(MenuItem(
            id=f"{restaurant.id}-st-{idx}",
            name=name,
            category=category,
            price=price,
            tags=[category],
            is_signature=False,
        ))

    # 一人食套餐（便于 agent 快速下单）
    combo_price = max(38, round(base_price * 0.85))
    items.append(MenuItem(
        id=f"{restaurant.id}-combo",
        name=f"人气套餐（{restaurant.cuisine}）",
        category="套餐",
        price=combo_price,
        tags=["套餐", "省心"],
        is_signature=False,
    ))
    return items


def menu_item_map(restaurant: Restaurant) -> dict[str, MenuItem]:
    return {item.id: item for item in build_menu(restaurant)}
