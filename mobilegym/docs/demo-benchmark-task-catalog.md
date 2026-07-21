# MobileGym benchmark task catalog for demos

Snapshot date: 2026-07-15. This note catalogs the concrete task classes discoverable in this checkout. It is intended for choosing live-demo scenarios, not for reporting model accuracy.

## Executive summary

- The current registry exposes **573 concrete task classes across 35 suites**; **466** classes are parameterized. The count is based on the same `TaskRegistry` and listing path used by `python -m bench_env.run --list`, rather than on Python file counts. The registry merges legacy `tasks.py` classes with one-class-per-file `defs/` definitions and excludes imported/abstract classes ([registry discovery](../bench_env/task/registry.py#L4-L13), [class collection](../bench_env/task/registry.py#L184-L243), [listing count](../bench_env/task_listing.py#L254-L335)).
- The canonical leaderboard **test split has 256 tasks**. The **train split has 160 tasks**. The dedicated **payment split has 7 tasks**. These three lists are pairwise disjoint and their union is **423** registered tasks. The README explicitly identifies `--split test` as the canonical leaderboard configuration ([README](../bench_env/README.md#L103-L116), [test whitelist](../bench_env/splits/test.txt#L1-L256), [train whitelist](../bench_env/splits/train.txt#L1-L160), [payment whitelist](../bench_env/splits/payment.txt#L1-L7)).
- The **high-risk split has 14 tasks**: all 7 payment tasks plus 7 destructive/account-sensitive tasks that are also in the test split ([high-risk](../bench_env/splits/high_risk.txt#L1-L14)). Therefore, **`test` does not mean low-risk**. High-risk tasks are poor default choices for a public live demo even though actions affect simulated data only.
- **150 tasks** (10 newer App suites x 15 tasks) are registered but are not in train, test, payment, or high-risk: `baicizhan`, `cainiao`, `china_mobile`, `gmail`, `google_drive`, `meituan_lite`, `play_store`, `taobao`, `telegram`, and `wallet`. They can be run by task ID, but should not be described as canonical leaderboard tasks.
- There is no `bench_env/generated_task/` directory in this checkout, so the generated-suite count is currently zero. The registry and CLI nevertheless support that optional directory through `--include-generated` ([registry roots](../bench_env/task/registry.py#L32-L39), [CLI flag](../bench_env/run.py#L227-L230)).

The 573 tasks break down as follows:

| Axis | Counts |
| --- | --- |
| Difficulty | L1 62; L2 208; L3 177; L4 126 |
| Scope | S1 429; S2 106; S3 38 |
| Objective | operate 379; query 134; hybrid 60 |
| Composition | atomic 76; sequential 323; transfer 74; deep_dive 100 |

These fields are declared on `BaseTask` ([taxonomy fields](../bench_env/task/base.py#L118-L124)). The intended meanings are: S1 single-App, S2 two-App, S3 three-or-more-App; `operate/query/hybrid` describes the goal; and `atomic/sequential/transfer/deep_dive` describes the workflow shape ([authoring taxonomy](../bench_env/docs/task/TASK_AUTHORING_GUIDE.md#L916-L955)).

## Suite catalog

`Param` is the number of classes with a non-empty parameter schema. `Train` and `Test` are whitelist membership counts, not additional tasks.

### App-oriented suites

| Suite | Tasks | Param | Train | Test | Typical tasks |
| --- | ---: | ---: | ---: | ---: | --- |
| `alipay` | 19 | 8 | 10 | 9 | Balance/bill queries, message search, display/payment-order settings |
| `baicizhan` | 15 | 14 | 0 | 0 | Vocabulary search, favorites/notes, exercises, study goals |
| `bilibili` | 20 | 18 | 11 | 9 | Ranking/profile queries, follow/favorite/coin/triple-like actions |
| `cainiao` | 15 | 13 | 0 | 0 | Parcel status, pickup code, ETA, carrier, address and alert settings |
| `calendar` | 21 | 21 | 9 | 12 | Create/edit/delete events, reminders, holiday/date reasoning |
| `china_mobile` | 15 | 9 | 0 | 0 | Balance/data/plan queries, recharge, roaming/autopay/family numbers |
| `clock` | 18 | 15 | 9 | 9 | Alarm CRUD/settings and multi-city time comparisons |
| `ebay` | 8 | 8 | 3 | 5 | Search/filter/sort, price comparison, product counts, theme |
| `file_manager` | 3 | 0 | 0 | 3 | Rename/move/delete multi-file cleanup workflows |
| `gmail` | 15 | 0 | 0 | 0 | Search, label, reply/forward/draft, archive/trash/spam/star |
| `google_drive` | 15 | 15 | 0 | 0 | Search, folders, rename/move/trash, sharing/access and upload |
| `map` | 17 | 15 | 0 | 17 | Nearby/rating/radius searches, route comparison and settings |
| `meituan_lite` | 15 | 15 | 0 | 0 | Restaurant/dish search, cart edits, checkout, order and simulated pay |
| `notes` | 15 | 12 | 10 | 5 | Notes/todos/folders/reminders, search, pin, restore and private notes |
| `play_store` | 15 | 15 | 0 | 0 | Search/report, wishlist, install/update/uninstall, rating/review |
| `railway12306` | 16 | 10 | 4 | 12 | Passenger/account queries, train comparison and simulated booking |
| `redbook` | 17 | 15 | 11 | 6 | Feed/search/profile queries, like/collect/DM/publish/share |
| `reddit` | 16 | 11 | 10 | 6 | Posts/comments/chat, voting, community/profile/privacy settings |
| `sms` | 10 | 8 | 7 | 3 | Open/reply/delete conversations, unread counts, bulk actions/settings |
| `spotify` | 22 | 21 | 5 | 17 | Search/play/queue/like, playlists, library/history and privacy |
| `taobao` | 15 | 15 | 0 | 0 | Product/SKU search, cart/checkout/coupons/orders/logistics/refunds |
| `telegram` | 15 | 15 | 0 | 0 | Search/send/reply/forward/edit/delete, reactions, groups and chat state |
| `tencent_meeting` | 21 | 16 | 12 | 9 | Schedule/join/meeting chat, history analytics and settings |
| `wallet` | 15 | 15 | 0 | 0 | Cards/coupons/memberships/transit cards, recharge/freeze/redeem/reorder |
| `weather` | 22 | 21 | 13 | 9 | Current/detail queries, forecasts/comparisons and notification/unit settings |
| `wechat` | 26 | 18 | 15 | 11 | Profile/contact/settings queries, chats, Moments and privacy controls |
| `wechat_reading` | 22 | 20 | 9 | 13 | Search/shelf/reading progress, statistics, reader/profile/privacy settings |
| `x` | 11 | 8 | 4 | 7 | Search/post/reply/repost/DM plus audience/call/push settings |

### Cross-App suites

Cross-App suites do not own independent state; their tasks compose the individual Apps' data and checks ([cross-App suite rules](../bench_env/docs/task/TASK_AUTHORING_GUIDE.md#L119-L132)).

| Suite | Tasks | Param | Train | Test | Typical composition |
| --- | ---: | ---: | ---: | ---: | --- |
| `crossapp_commerce` | 20 | 15 | 6 | 14 | Alipay/eBay findings handed to WeChat, Notes, or both |
| `crossapp_content` | 30 | 25 | 7 | 23 | Bilibili/Redbook/Spotify/Reading content handed to social or Notes Apps |
| `crossapp_life` | 33 | 31 | 4 | 29 | Map/weather/rail/calendar/clock planning and cross-channel notification |
| `crossapp_work` | 22 | 13 | 1 | 21 | Meetings/calendar/files/reports coordinated through Notes/WeChat/SMS |

### Functional and risk-oriented suites

| Suite | Tasks | Param | Train | Test | Notes |
| --- | ---: | ---: | ---: | ---: | --- |
| `account` | 5 | 4 | 0 | 5 | 12306 login/register/password flows and WeChat cancellation; 4 are high-risk |
| `launcher` | 2 | 0 | 0 | 2 | Wallpaper/widget and desktop-folder organization; visually distinctive |
| `payment` | 7 | 7 | 0 | 0 | Simulated Alipay/WeChat payments and auto-renewal; all are high-risk |

## Representative task shapes

The instructions below are the default rendered instances. Parameters may be sampled from simulator state during setup, so the live wording can differ.

| Task ID | Default task story | Shape and budget | Important parameters / prerequisites |
| --- | --- | --- | --- |
| `wechat.ReadMyWxid` | Read the user's WeChat ID | L1, S1, query, atomic; default 15 steps | No parameters; simplest query smoke test |
| `wechat.PostMomentsText` | Post a text-only Moment containing `Hello World!` | L2, S1, operate, sequential; default 30 steps | `content`; visible persisted result ([definition](../bench_env/task/wechat/tasks.py#L423-L451)) |
| `calendar.CreateTimedEvent` | Create a named event on a specified date and time range | L3, S1, operate, sequential; default 45 steps | `date`, `title`, `start`, `end`; date/time picker interaction |
| `meituan_lite.AddDishToCart` | Add two portions of a named dish from a named shop, without ordering | L2, S1, operate, sequential; explicit 30 steps | shop/product IDs and labels, quantity; setup empties the cart ([definition](../bench_env/task/meituan_lite/tasks.py#L101-L144)) |
| `launcher.ChangeWallpaperAndAddWidget` | Change wallpaper and add the Dajuguan widget | L3, S1, operate, sequential; default 45 steps | No App store or task parameters; OS launcher state only ([definition](../bench_env/task/launcher/defs/ChangeWallpaperAndAddWidget.py#L31-L67)) |
| `crossapp_commerce.AlipayBalanceToWechat` | Read the simulated Alipay balance and send it to a WeChat contact | L2, S2, hybrid, transfer; default 30 steps | sampled `contact`; no money is transferred ([definition](../bench_env/task/crossapp_commerce/tasks.py#L46-L72)) |
| `crossapp_content.BilibiliRankingToWechat` | Read a Bilibili section ranking and send the selected video title through WeChat | L3, S2, hybrid, transfer; explicit 30 steps | `partition`, `rank`, `contact`; short content handoff ([definition](../bench_env/task/crossapp_content/tasks.py#L85-L109)) |
| `crossapp_content.RedbookSearchTitleToWechat` | Search Redbook and send the first result title to a WeChat contact | L3, S2, hybrid, transfer; explicit 30 steps | `keyword`, `contact`; search result handoff ([definition](../bench_env/task/crossapp_content/tasks.py#L112-L135)) |
| `crossapp_life.MapPlaceToWechat` | Search a place's address in Map and send it through WeChat | L3, S2, operate, transfer; explicit 30 steps | `place`, `contact`; bundled place data supports the canonical flow ([definition](../bench_env/task/crossapp_life/tasks.py#L77-L102)) |
| `crossapp_life.WeatherFilterNonRainyDays` | Find non-rainy dates in the next five days and write them into a titled Note | L2, S2, operate, transfer; explicit 45 steps | sampled `city`; requires extracting several dates ([definition](../bench_env/task/crossapp_life/tasks.py#L190-L244)) |
| `crossapp_life.RailwayEarliestGTrainToWechat` | Find the earliest sellable G train and second-class price, then send both through WeChat | L4, S2, operate, transfer; explicit 45 steps | route, future date, contact; includes distractor routes and reasoning ([definition](../bench_env/task/crossapp_life/defs/RailwayEarliestGTrainToWechat.py#L12-L91)) |
| `crossapp_life.TripMemoAndNotify` | Find the fastest train and destination weather, write a trip Note, then notify a WeChat contact with arrival details | L3, S3, operate, transfer; explicit 60 steps | origin, destination, future date, contact; four visible Apps ([definition](../bench_env/task/crossapp_life/tasks.py#L1507-L1607)) |
| `crossapp_work.MeetingFullFlowToWechat` | Schedule tomorrow's meeting, add a Calendar reminder/alarm, and send the meeting ID through WeChat | L4, S3, operate, transfer; default 60 steps | `time`, `contact`; three visible Apps ([definition](../bench_env/task/crossapp_work/tasks.py#L405-L458)) |

If a task omits `max_steps`, the runner uses L1=15, L2=30, L3=45, and L4=60. Grounded tasks with `answer_fields` receive another 15 steps for the AnswerSheet ([reference](../bench_env/docs/REFERENCE.md#L133-L148)).

## Ranked live-demo shortlist

This ranking prioritizes visible UI change, a clear ending, short-to-moderate interaction budgets, deterministic simulator data, and cross-App storytelling. It is a design-based ranking, **not measured success-rate data**. Offline positive/negative judge tests verify expected-state logic (for example, Meituan's cart quantity checks at [tests](../bench_env/tests/meituan_lite/test_tasks.py#L158-L165) and [negative test](../bench_env/tests/meituan_lite/test_tasks.py#L324-L331), and cross-App life cases at [tests](../bench_env/tests/crossapp_life/test_tasks.py#L1169-L1202)); they do not prove that a particular GUI model completes the path reliably.

1. **`wechat.PostMomentsText` — best low-risk visual smoke test.** The audience sees a familiar composition flow and a new Moment. It is in `test`, uses one App, and has a 30-step L2 budget.
2. **`meituan_lite.AddDishToCart` — best project-specific opener.** A recognizable shop -> dish -> quantity -> cart flow, no order submission, explicit 30-step cap. It is not in a canonical split, so label it “new App benchmark task.”
3. **`crossapp_life.MapPlaceToWechat` — best two-App search story.** The task has a concrete place/address result, visible App switching, and a 30-step cap. It is in `test`. Map API keys are optional for canonical tasks because bundled places/routes and the local cache support their normal flow ([Map prerequisites](../bench_env/README.md#L33-L35)).
4. **`crossapp_life.WeatherFilterNonRainyDays` — best lightweight reasoning demo.** It visibly extracts multiple forecast dates and creates a Note; 45-step cap, in `test`.
5. **`crossapp_content.BilibiliRankingToWechat` — best short content handoff.** Ranking navigation, title extraction, and the final WeChat message are easy to follow; explicit 30-step cap, in `test`.
6. **`crossapp_life.TripMemoAndNotify` — best four-App life-assistant centerpiece.** It joins rail search, weather, Notes, and WeChat into one coherent trip story. It is in `test` but has a 60-step cap, so use only after repeated rehearsal.
7. **`crossapp_work.MeetingFullFlowToWechat` — best work-assistant centerpiece.** It creates a Tencent Meeting, a Calendar reminder/alarm, and a WeChat handoff. It is L4/test with a 60-step default budget, so it is visually strong but not a smoke test.
8. **`crossapp_commerce.AlipayBalanceToWechat` — shortest finance-to-chat handoff.** It demonstrates extraction and handoff with no payment mutation. It is in `train` and has a 30-step L2 budget.
9. **`crossapp_content.RedbookSearchTitleToWechat` — alternate content-to-chat handoff.** Search results and the final message are both easy for an audience to verify; 30-step cap, in `test`.
10. **`crossapp_life.RailwayEarliestGTrainToWechat` — compact rail reasoning demo.** Route/date search, train selection, price extraction, and a final message tell a strong story; explicit 45 steps, in `test`.
11. **`launcher.ChangeWallpaperAndAddWidget` — best pure visual transformation.** It changes the desktop itself and avoids App data dependencies. It is in `test`, but launcher gestures can be more model-sensitive, so rehearse it with the exact GUI model.

Suggested show order: run #1 or #2 first to establish responsiveness, #3 or #5 for a short cross-App workflow, then #6 or #7 as the centerpiece. Keep `payment`, account mutation, delete-all, and image-understanding tasks out of the default live sequence; they are longer, riskier, or more model-dependent.

## Prerequisites and parameter behavior

1. Install the Python dependencies and Playwright browser, then make sure the simulator URL returns HTTP 200 ([installation and health check](../bench_env/README.md#L24-L46)). On this server, use the repository virtual environment (`.venv/bin/python`).
2. For the current Agent-facing server, use `http://127.0.0.1:3002` as `--env-url`. The public human-exploration page on 3001 is for observation/manual exploration, not the recommended benchmark runner endpoint.
3. Model-driven runs need the selected Agent adapter plus its model name, base URL, and optional API key. Model-provider credentials are separate from simulator `VITE_*` keys ([README](../bench_env/README.md#L31-L35)). Do not put secrets into this document or a command history that will be shared.
4. A task episode resets the simulator for the involved Apps, warms their stores, runs any `_prepare` hook, then samples parameters from current simulator state before returning the first observation ([task setup lifecycle](../bench_env/task/base.py#L543-L629)). Consequently, the offline `--list` command shows defaults; `--list-online` is the authoritative way to see environment-derived rendered instructions.
5. `--sample-n N` creates up to N different parameter instances; `--repeat-n N` repeats the same instance for stability/pass@k. They are deliberately different ([README](../bench_env/README.md#L150-L181)). For a deterministic live demo, start with one default instance and rehearse the exact rendered prompt.
6. The default evaluation mode is grounded. Query/hybrid tasks may open the AnswerSheet if they define `answer_fields`; 172 of the 573 current classes do. For the simplest stage demo, prefer visible operate/transfer tasks that do not rely on filling a form.

## Two execution modes: benchmark task ID vs current Web GUI

These paths can display the same natural-language instruction, but they do **not** have the same semantics.

### A. Benchmark-aware `--task-id` run

Use this path when reproducibility and a real benchmark result matter. The CLI loads the named class, resets and prepares the involved Apps, samples its parameters, records the episode, and evaluates the final state. A fixed `--sample-seed` makes environment-driven parameter sampling reproducible. This is the path to use when saying that a benchmark task “passed.”

```bash
.venv/bin/python -m bench_env.run \
  --task-id crossapp_life.MapPlaceToWechat \
  --sample-seed 42 \
  --env-url http://127.0.0.1:3002 \
  --model-base-url "$MODEL_BASE_URL" \
  --model-api-key "$MODEL_API_KEY" \
  --model-name autoglm \
  --agent autoglm
```

### B. Current XHUAS Web “Execute GUI” run

The current Web backend accepts an `instruction` string and constructs a MobileGym command with `--exec`, not `--task-id` ([Web command builder](../../meituan/XHUAS_WEBPAGE/backend/src/services/gui/mobileGymRunner.js#L45-L68), [Web route](../../meituan/XHUAS_WEBPAGE/backend/src/routes/gui.js#L73-L88)). MobileGym's `ExecTask` has no App list and explicitly performs no task evaluation ([ExecTask](../bench_env/runner/exec.py#L64-L78)); the CLI also describes `--exec` as “no judging” ([CLI mode](../bench_env/run.py#L18-L26)).

Consequences:

- Paste the **rendered natural-language instruction**, not an ID such as `crossapp_life.MapPlaceToWechat`, into the current Web input.
- The Web path does **not** run the selected benchmark class's `_prepare`, parameter sampling, `check_goals`, side-effect checks, or AnswerSheet judge. App state must already contain the data assumed by the pasted prompt.
- “completed” in the current Web live panel means the Agent returned `COMPLETE` without truncation/error; it is **not a benchmark pass**. Exec live-event success is derived from the stop reason ([live event mapping](../bench_env/runner/exec.py#L35-L55)). Verify the visible final state manually.
- To stage a known prompt, first render it with `--list-online` against the same simulator, then paste that text into Web. If the task relies on `_prepare`/`_post_sample`, prefer the benchmark-aware CLI path or manually seed/reset the required state first.

Example Web-ready prompts from the recommended list:

```text
发一条朋友圈，内容为'Hello World!'
打开美团，进入"老王家常炒饭"，把"招牌蛋炒饭"加入购物车，数量为2，不要下单。
帮我在地图上搜一下故宫的地址，发给微信好友陈静
查北京未来五天天气，把不下雨的日期记在笔记里，标题写'适合出行的日子'
看看B站全站区排行榜第1名是什么视频，把标题微信发给陈静
2026-07-16从北京去上海出差，查最快的高铁和当天天气，在笔记记个出行备忘，发微信通知陈静接站
帮我在腾讯会议预约明天10:00的项目周会，在日历上加个日程提醒，日程设一个提前15分钟的闹钟，最后把会议号微信发给陈静
```

The date in a state-derived prompt is only an example. Use `--list-online` immediately before the demo to obtain wording consistent with the current simulated date and data.

## Exact listing and run commands

Run these from `/home/ubuntu/mobilegym`.

### Inventory

```bash
# All 573 registered tasks
.venv/bin/python -m bench_env.run --list

# One suite
.venv/bin/python -m bench_env.run --list --suite meituan_lite
.venv/bin/python -m bench_env.run --list --suite crossapp_life

# Canonical split and short/demo-friendly filters
.venv/bin/python -m bench_env.run --list --split test
.venv/bin/python -m bench_env.run --list --split test \
  --filter-difficulty L1,L2 --filter-scope S1,S2

# Render parameters against the live simulator state
.venv/bin/python -m bench_env.run --list --suite crossapp_life --list-online \
  --env-url http://127.0.0.1:3002
```

The CLI's supported list/suite/split forms are documented in the repository ([listing](../bench_env/README.md#L64-L77), [split filtering](../bench_env/README.md#L221-L237)). Split files are base-task-ID whitelists; sampled `_iN` suffixes are removed when matching ([split resolver](../bench_env/splits.py#L1-L17), [accepted forms](../bench_env/splits.py#L72-L106)).

### Human rehearsal

```bash
.venv/bin/python -m bench_env.run \
  --task-id wechat.PostMomentsText \
  --agent human \
  --env-url http://127.0.0.1:3002
```

The human adapter is the quickest way to confirm that the task can be completed and judged before involving a model ([README example](../bench_env/README.md#L183-L195)). It opens an interactive browser, so use it from a session with access to the server display.

### One model-driven demo task

```bash
export MODEL_BASE_URL='http://127.0.0.1:YOUR_MODEL_PORT/v1'
export MODEL_API_KEY='set-in-your-shell-only'

.venv/bin/python -m bench_env.run \
  --task-id meituan_lite.AddDishToCart \
  --env-url http://127.0.0.1:3002 \
  --model-base-url "$MODEL_BASE_URL" \
  --model-api-key "$MODEL_API_KEY" \
  --model-name autoglm \
  --agent autoglm
```

Replace `autoglm` with the actual registered GUI Agent adapter/model pairing. The canonical one-task command shape is documented at [README](../bench_env/README.md#L79-L89).

### A fixed multi-task rehearsal set

```bash
.venv/bin/python -m bench_env.run \
  --task-ids wechat.PostMomentsText,crossapp_commerce.AlipayBalanceToWechat,crossapp_life.MapPlaceToWechat \
  --env-url http://127.0.0.1:3002 \
  --model-base-url "$MODEL_BASE_URL" \
  --model-api-key "$MODEL_API_KEY" \
  --model-name autoglm \
  --agent autoglm
```

For a stage demo, run the chosen task individually after rehearsal rather than launching a suite; this keeps timing and the visible narrative predictable.

## Count methodology and uncertainty

- Counts were reproduced with the checkout's `.venv/bin/python -m bench_env.run --list` and split-specific `--list --split ...` commands. The current CLI reports: all `573 / 466 parameterized`, test `256 / 206`, train `160 / 127`, payment `7 / 7`, and high-risk `14 / 11`.
- A “task” here means one concrete registered class (`suite.ClassName`), not every possible sampled parameter instance. Sampling can multiply a parameterized class into several `_iN` instances, subject to finite enums and `sample_max` ([sampling rules](../bench_env/task/registry.py#L300-L386)).
- Offline descriptions use default parameter values. Tasks whose parameters come from App state can render a different valid instruction at episode setup; use `--list-online` against the same simulator build used in the demo.
- No GUI-model success-rate run was performed for this catalog. “Stable” in the shortlist means a bounded, deterministic, locally judged task design with test coverage and few external dependencies—not a measured pass-rate guarantee. Rehearse each finalist 2-3 times with the exact model, endpoint, and simulator build used on stage.
