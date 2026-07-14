# Daily 10 App Integration Baseline

This document records the app bundle integrated for the XHUAS demo. The runtime code, manifests, state stores, navigation declarations, and benchmark suites remain authoritative.

## Provenance

| Field | Value |
|---|---|
| Source repository | `5sweetpig55/mobilegym-further-work` |
| Source branch | `daily-10-apps` |
| Source revision integrated | `02e245d` |
| Common MobileGym base | `093a3292d13fc4186e279af4ef1b005ac8e4d2b7` |
| Local integration branch | `integration/daily-10-apps` |

The source repository's `main` branch is unrelated to this bundle and must not be merged. Update the bundle by fetching and merging or cherry-picking from `daily-10-apps` only after confirming the common base.

## Installed bundle

| App directory | `manifest.id` | Display name | Benchmark suite |
|---|---|---|---|
| `Baicizhan` | `baicizhan` | 百词斩 | `baicizhan` |
| `Cainiao` | `cainiao` | 菜鸟 | `cainiao` |
| `GoogleDrive` | `googledrive` | Google Drive | `google_drive` |
| `ChinaMobile` | `chinamobile` | 中国移动 | `china_mobile` |
| `Gmail` | `gmail` | Gmail | `gmail` |
| `Telegram` | `telegram` | Telegram | `telegram` |
| `MeituanLite` | `meituan-lite` | 美团 | `meituan_lite` |
| `Wallet` | `wallet` | 卡包 | `wallet` |
| `PlayStore` | `playstore` | Play 商店 | `play_store` |
| `Taobao` | `taobao` | 淘宝 | `taobao` |

All ten apps use manifest auto-discovery. Do not add them to a central registry.

## Load-bearing integration contract

The benchmark opens apps through `MobileGymEnv.APP_NAME_MAP`, not through the launcher manifest aliases. Every manifest ID in this bundle must therefore appear in:

- `bench_env/env/mobile_gym.py`
- `bench_env/tests/common/test_daily_apps_open_app_mapping.py`

If a new app is visible on the launcher but an episode logs `OPEN_APP: '<name>' not recognized, skipping`, check this mapping first.

## Meituan showcase path

The primary demo flow is:

```text
美团首页
  -> 搜索或精选商家
  -> 商家菜单
  -> 加购与 URL 驱动购物车
  -> 确认订单（备注、餐具）
  -> 选择支付方式
  -> 模拟支付成功
  -> 订单进度与订单详情
```

This is a synthetic, repeatable flow. It does not create a real order, charge a payment method, or request real delivery. The UI labels the checkout and payment stages accordingly.

Meituan's benchmark-facing state paths and fee calculations were intentionally preserved while its visual layer was refined. Its declaration should remain clean:

```bash
node scripts/build_nav_artifacts.mjs MeituanLite
```

Expected baseline: all declared transitions/actions used, no schema errors or warnings, and all generated action targets reachable.

## Validation

From the repository root:

```bash
npm run lint
npx tsc --noEmit
npm run build

python -m pytest -q \
  bench_env/tests/baicizhan \
  bench_env/tests/cainiao \
  bench_env/tests/china_mobile \
  bench_env/tests/gmail \
  bench_env/tests/google_drive \
  bench_env/tests/meituan_lite \
  bench_env/tests/play_store \
  bench_env/tests/taobao \
  bench_env/tests/telegram \
  bench_env/tests/wallet \
  bench_env/tests/common/test_daily_apps_open_app_mapping.py
```

For a manual smoke test, run `npm run dev`, open the launcher, and complete the Meituan showcase path above. A successful run ends with an order whose state is `商家已接单`.

## Known follow-up boundary

The bundle is demo-capable, but the upstream branch is not yet a full production-quality authoring baseline:

- Some non-Meituan business pages still use direct router navigation or React-local state for discrete overlays instead of the app navigation helpers and URL state.
- Several apps still contain inline user-facing Chinese rather than complete resource/i18n coverage.
- The focused pytest run proves that the checked cases pass; it does **not** prove a complete positive/negative judge matrix for every imported task. In particular, PlayStore, Cainiao, and Taobao need broader judge-matrix coverage and a follow-up pass against `TASK_CODE_SPEC.md`'s no-defensive-coding rule.

These are explicit post-demo quality items. They do not block manifest discovery, production bundling, state injection, the tested benchmark cases, or the XHUAS Meituan showcase, but they must be closed before describing the entire ten-app bundle as authoring-standard complete.
