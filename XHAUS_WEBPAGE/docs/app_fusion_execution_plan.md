# App Fusion Execution Plan

## Completed Scope

App Fusion is now implemented as a server-persisted canvas beside chat. Chat text remains natural; structured plan state is emitted as `fusion.patch` task events and rendered by the trusted frontend renderer.

## Runtime Flow

```text
web message
-> /api/chat verifies token and session
-> loads active .fusion context for the user and conversation
-> fusionOrchestratorService gates create/update/close/ignore
-> optional AI planner validates JSON, otherwise heuristic planner is used
-> adapters add live or mock component data
-> fusionArtifactService writes artifact revision and cache
-> taskService streams fusion.patch beside text deltas
-> public/app.js renders the pale-yellow Fusion Canvas
-> /api/fusion/action confirms operations and writes actions.ndjson
```

## Key Files

- `backend/src/fusion/*`: contracts, node types, validators, storage constants.
- `backend/src/services/fusionWorkspaceService.js`: user workspace resolver and atomic JSON/NDJSON helpers.
- `backend/src/services/fusionArtifactService.js`: revisioned artifact writes, action execution, recovery reads.
- `backend/src/services/fusionContextService.js`: compact `active-context.md` summaries for chat context.
- `backend/src/services/fusionOrchestratorService.js`: gate plus component planner with heuristic fallback.
- `backend/src/services/adapters/*Adapter.js`: navigation, price, reservation, queue and schedule adapters.
- `backend/src/routes/fusion.js`: active artifact restore and action confirmation APIs.
- `backend/public/app.js` and `backend/public/fusion.css`: Fusion Canvas state, renderers, arrows, actions and mobile drawer.

## Deployment Steps

1. Back up the existing server `XHUAS_WEBPAGE`.
2. Sync this modified project only.
3. Run `cd backend && npm install`.
4. Fill `backend/.env`, especially `JWT_SECRET`; optionally set `AMAP_API_KEY`.
5. Restart the Node.js backend service.
6. Log in as two users and verify separate `server_runtime/users/u_<uuid>/.fusion`.
7. Refresh the page and restart Node to verify artifact recovery.

## Rollback

Stop Node, restore the previous `XHUAS_WEBPAGE` backup, keep `server_runtime/` untouched, then restart Node.
