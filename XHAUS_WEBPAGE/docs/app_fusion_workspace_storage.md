# App Fusion Workspace Storage

## Resolver

Production storage resolves through the existing identity user directory:

```text
XHUAS_WEBPAGE/server_runtime/users/u_<uuid>/.fusion
```

Development tests can override the users root:

```env
FUSION_DEV_USERS_ROOT=/tmp/xhuas-fusion-users
```

Optional planner/provider variables:

```env
FUSION_AI_PLANNER_ENABLED=0
FUSION_AI_MODEL=
AMAP_API_KEY=
FUSION_AMAP_API_KEY=
```

Web Chat 会在每次任务开始时创建 `TaskModelContext`。Fusion Planner、关系推断和导航语义解析继承该任务主模型，并使用独立的内部 OpenClaw session。`FUSION_AI_MODEL` 仅在没有任务模型上下文的独立 Fusion 调用中作为兼容 fallback，不会覆盖网页选择器。

## Directory Layout

```text
server_runtime/users/u_<uuid>/
└── .fusion/
    ├── manifest.json
    ├── active-context.md
    ├── conversations/
    │   └── <conversation_key>/
    │       ├── index.json
    │       ├── active.json
    │       └── activations/
    │           └── <UTC>_<artifact_id>/
    │               ├── artifact.json
    │               ├── events.ndjson
    │               ├── component-cache.json
    │               ├── summary.md
    │               └── actions.ndjson
    └── archive/
```

## Safety Rules

- User id is resolved from verified token/session context.
- Conversation, artifact and activation ids are sanitized before becoming path segments.
- JSON writes use temp-file write plus `rename`.
- Events and actions append as NDJSON.
- Single-process concurrency uses an in-memory Promise queue keyed by `user_id + conversation_id + artifact_id`.
- Damaged JSON returns a recovery error instead of crashing the request.

## Cache Keys

All durable state is scoped by:

```text
user_id
conversation_id
artifact_id
revision
```
