# App Fusion Test Cases

## Automated Results

Run from `backend/`.

```text
npm test
PASS 3 tests
- stores fusion artifacts under isolated user workspaces
- serializes concurrent patches by user conversation and artifact
- falls back when artifact json is damaged

npm run lint
PASS node --check for server, chat route, fusion route, Fusion services and public/app.js
```

## Manual Regression Checklist

- Two users create plans and produce separate `.fusion` directories.
- Two users reuse the same `artifact_id` without data leakage.
- One user opens multiple browser conversations and receives separate `conversations/<conversation_key>`.
- Complex planning prompts create overview, candidate, route, price, reservation, queue, schedule, progress and risk nodes as applicable.
- Follow-up constraints update the active artifact revision.
- Mock adapters display `demo data` when live providers are not configured.
- `AMAP_API_KEY` or `FUSION_AMAP_API_KEY` enables live navigation attempts.
- Reservation/queue/schedule buttons call `/api/fusion/action` and persist `actions.ndjson`.
- Page refresh restores `/api/fusion/active`.
- Node restart restores from `artifact.json` after a new web session is created.
- Damaged `artifact.json` degrades to an empty restore with `recovery_error`.
- Mobile viewport opens Fusion as a bottom drawer.
- Existing chat, identity, XHAUS selection and Satellite controls still render and pass syntax checks.
