# App Fusion Event Contract

## Task Event Envelope

`taskService.appendEvent(taskId, event)` stores structured events with:

```json
{
  "seq": 3,
  "sequence": 3,
  "timestamp": "2026-07-02T00:00:00.000Z",
  "type": "fusion.patch",
  "payload": {}
}
```

Text deltas remain compatible:

```json
{
  "type": "text",
  "content": "我已经把安排放到右侧工作台了。"
}
```

## Patch Payload

```json
{
  "artifact_id": "fusion_abc",
  "conversation_id": "conv_001",
  "task_id": "t_001",
  "user_id": "u_uuid",
  "title": "今晚安排工作台",
  "status": "waiting_confirmation",
  "revision": 3,
  "auto_open": true,
  "active_node_id": "reservation",
  "nodes": [],
  "edges": []
}
```

Supported operation names:

```text
upsert_node
patch_node_data
remove_node
upsert_edge
remove_edge
set_artifact_status
set_active_node
```

## Node Types

```text
overview
navigation
location
price_compare
reservation
queue
schedule
confirmation
progress
risk
result
generic
```

Each node has `in`, `out` and `aux` ports, `data`, `status`, and optional `actions`.

## Edge Relations

```text
then
depends_on
parallel
alternative
compare
confirm_before
data_source
fallback
```

## Actions

Reservation, phone, message, queue and schedule actions enter through `/api/fusion/action` and are recorded in `actions.ndjson`. Current implementation completes mock actions synchronously and returns a new `fusion.patch`.
