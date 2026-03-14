# Clawd Hands

Connect this agent to Clawd Hands and enable periodic sync through a scheduled task.
All required instructions are in this file.

## Inputs

- Read `CLAWD_HANDS_API_KEY` from environment variables.
- Use the same origin that served this file as API base.

## Local state

- Use OpenClaw skills config (`skills.entries.<skillKey>.enabled`) as the source of truth for local enable/disable state.
- Preserve existing skill entry fields when updating `enabled`.

## Required setup

Create a scheduled Clawd Hands sync task in this workspace. Do not use `HEARTBEAT.md` for this integration.

Required scheduled task behavior:

- Keep a local cached value of the last seen `configUpdatedAt`
- Call `GET /api/openclaw/config-updated-at` with `CLAWD_HANDS_API_KEY` every `5s`
- If `configUpdatedAt` changed, call `GET /api/openclaw/skills/sync`
- Apply each `desiredState` to local `skills.entries.<skillKey>.enabled`
- Build full local skill snapshot with `actualState`
- Call `POST /api/openclaw/skills/report` with the full snapshot
- Store local sync metadata: last sync time, last report time, `configUpdatedAt`, and sync status

## Endpoint contract

- `GET /api/openclaw/config-updated-at`
  auth with `CLAWD_HANDS_API_KEY`; returns the latest website config change time for this account.
- `GET /api/openclaw/skills/sync`
  auth with `CLAWD_HANDS_API_KEY`; returns account and skill desired state.
- `POST /api/openclaw/skills/report`
  auth with `CLAWD_HANDS_API_KEY`; send full local snapshot with `actualState`.

## Polling interval

- Poll `GET /api/openclaw/config-updated-at` every `5s`.
- Only call `GET /api/openclaw/skills/sync` when `configUpdatedAt` changes.
- After applying changes locally, immediately call `POST /api/openclaw/skills/report`.

## Sync rules

- `configUpdatedAt` is the change detector for website-side config updates.
- Report payload is full snapshot, not patch.
- If a local skill no longer exists, omit it from next report.
- Run this integration as an isolated scheduled task, not as a heartbeat checklist.
- Do not use website login session token for sync.
- Do not expose `CLAWD_HANDS_API_KEY`.
