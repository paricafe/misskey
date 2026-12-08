---
name: verify-misskey-backend
description: Launch, verify health, drive live HTTP/WebSocket/Mastodon features, and capture durable evidence against an isolated Misskey backend (`packages/backend/built/entry.js`) with ephemeral PostgreSQL 18 and Redis. Use whenever proving runtime backend behavior, API/WS contracts, migrations, or Mastodon gateway flows end-to-end.
---

# Verify Misskey Backend

Drive the real built Misskey server (`packages/backend/built/entry.js`) from an empty ephemeral PostgreSQL 18 + Redis stack, check readiness, exercise user-facing API/WebSocket/Mastodon flows, verify database persistence, and tear down cleanly while preserving proof artifacts.

Read [features/README.md](./features/README.md) for the maintained feature map index before driving individual user journeys.

## Prerequisites

- Node `26.13.1` (`.node-version`; via `mise exec node@26.13.1 --` or `MISSKEY_NODE_BIN`).
- PostgreSQL 18 with `pgroonga` and Redis (auto-resolved via `MISSKEY_PG_BIN` / `MISSKEY_REDIS_BIN`, `HOMEBREW_PREFIX` / `brew --prefix`, or `PATH`).
- Built workspace artifacts:
  ```sh
  mise exec node@26.13.1 -- \
    pnpm build-pre && pnpm --filter @pari/mastodon-compat build && pnpm --filter backend build
  ```

## Launch

Start a disposable isolated instance (fresh PostgreSQL 18 cluster with `pgroonga`, fresh Redis, TypeORM `migrate` run without `NODE_ENV=test`, and real `packages/backend/built/entry.js` with `MK_DISABLE_CLUSTERING=1` and without `NODE_ENV=test`):

```sh
mise exec node@26.13.1 -- \
  node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs launch --run-id <run-id>
```

Launch waits until both `GET /healthz` returns HTTP `200` and `POST /api/meta` returns HTTP `200` JSON, then writes runtime state (exact PIDs, ports, config path) to `<tmpdir>/misskey-verify-<run-id>/server-state.json` (pass `--evidence <relative-path>` to save a portable sanitized record). Two runs with distinct `--run-id` values run side by side without port or data collisions.

## Doctor

Run this read-only check before driving any feature and whenever behavior looks off. It refuses to drive an instance not launched by `--run-id`:

```sh
mise exec node@26.13.1 -- \
  node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs doctor --run-id <run-id>
```

Expect exit code `0` with `serverAlive: true`, `pgAlive: true`, `redisAlive: true`, `healthzStatus: 200`, `metaStatus: 200`, `versionMatchesPackageJson: true`, `pgSelect1: true`, and `redisPing: true`.

## Drive

Follow the recipes in [features/README.md](./features/README.md):

- [Auth and tokens](./features/auth-and-tokens.md)
- [Notes and timelines](./features/notes-and-timelines.md)
- [Streaming realtime](./features/streaming-realtime.md)
- [Mastodon gateway](./features/mastodon-gateway.md)
- [Relations and moderation](./features/relations-and-moderation.md)

Use `control-backend.mjs` subcommands (`api`, `http`, `ws-probe`, `db-query`) rather than private service helpers or test-only endpoints.

## Evidence

Store durable proof artifacts under `.audit/verify-evidence/<run-id>/` (outside `<tmpdir>/misskey-verify-<run-id>/`). Every proof must follow these standards:

- Drive real HTTP/WebSocket endpoints (`packages/backend/built/entry.js`), not internal setters or test-only backdoors.
- Record both the request/trigger and the resulting observable state (status codes, response bodies/headers, WebSocket frames).
- Confirm mutations through a second read-only API call or `db-query` PostgreSQL read-back.
- Report unmet preconditions or unreachable journeys honestly; never weaken assertions to make a journey pass.

## Cleanup

Always run cleanup after finishing (including after failed verification attempts). It terminates only the recorded Misskey server, Redis, and PostgreSQL PIDs for `--run-id`, deletes `<tmpdir>/misskey-verify-<run-id>/`, and leaves `.audit/verify-evidence/<run-id>/` intact:

```sh
node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs cleanup --run-id <run-id>
```

Never kill processes by process name (`pkill`/`killall`).

## Helpers

Executable helper: `.claude/skills/verify-misskey-backend/scripts/control-backend.mjs` (`chmod +x`):

- `launch --run-id <id>`
- `doctor --run-id <id>`
- `api --run-id <id> <endpoint> [--body <json>] [--token <tok>] [--bearer] [--evidence <path>]`
- `http --run-id <id> <method> <path> [--body <str>] [--header <k:v>]... [--evidence <path>]`
- `ws-probe --run-id <id> --token <tok> --channel <name> --trigger-api <endpoint> [--trigger-token <tok>] [--trigger-body <json>] [--timeout-ms <ms>] [--evidence <path>]`
- `db-query --run-id <id> --sql <query> [--evidence <path>]`
- `cleanup --run-id <id>`

## Local Stand-in vs Production Differences

This verification harness runs locally on macOS with the following differences from a production deployment (anything relying exclusively on the omitted production components remains unverified by this harness):

- Single-process `MK_DISABLE_CLUSTERING=1` (`serverAndQueue`) instead of multi-worker Node cluster supervision.
- Ephemeral local Homebrew PostgreSQL 18 (`fsync=off`, `synchronous_commit=off`) and single-instance Redis instead of tuned persistent database/Redis infrastructure.
- No Meilisearch daemon, no external S3 object storage, no SMTP mail server, and no external ActivityPub federation peers.
