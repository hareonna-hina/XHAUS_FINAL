"""OPEN_APP aliases for the ten daily-app integration bundle."""

from __future__ import annotations

import pytest

from bench_env.env.mobile_gym import MobileGymEnv


@pytest.mark.parametrize(
    ("app_name", "app_id"),
    [
        ("百词斩", "baicizhan"),
        ("Baicizhan", "baicizhan"),
        ("菜鸟", "cainiao"),
        ("Cainiao", "cainiao"),
        ("Google Drive", "googledrive"),
        ("Drive", "googledrive"),
        ("中国移动", "chinamobile"),
        ("China Mobile", "chinamobile"),
        ("Gmail", "gmail"),
        ("Telegram", "telegram"),
        ("美团", "meituan-lite"),
        ("Meituan Lite", "meituan-lite"),
        ("卡包", "wallet"),
        ("Wallet", "wallet"),
        ("Play 商店", "playstore"),
        ("Play Store", "playstore"),
        ("淘宝", "taobao"),
        ("Taobao", "taobao"),
    ],
)
def test_daily_app_name_resolves_to_manifest_id(app_name: str, app_id: str) -> None:
    assert MobileGymEnv.APP_NAME_MAP.get(app_name) == app_id
    assert app_id in MobileGymEnv._KNOWN_APP_IDS
