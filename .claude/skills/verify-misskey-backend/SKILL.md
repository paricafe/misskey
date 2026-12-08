---
name: verify-misskey-backend
description: Launch, inspect, drive, and tear down an isolated live Misskey backend instance against real HTTP and WebSocket APIs with PostgreSQL and Redis (without Meilisearch). Use when verifying upstream Misskey backend runtime behavior, auth flows, notes, timelines, streaming, or public protocols.
---

# Verify Misskey backend

Drive a real, isolated Misskey backend server (`packages/backend/built/entry.js`) using disposable PostgreSQL and Redis instances (without Meilisearch), exercise user-facing API and WebSocket flows, verify database persistence, and tear down cleanly while preserving sanitized proof artifacts.

Read [features/README.md](./features/README.md) for the maintained feature map index before driving individual journeys.

## Prerequisites

- Node `26.13.1` (per `.node-version`; prepend `$(mise where node@26.13.1)/bin` to `PATH` or set `MISSKEY_NODE_BIN`).
- PostgreSQL (16+) and Redis (auto-resolved via `MISSKEY_PG_BIN` / `MISSKEY_REDIS_BIN`, `PATH`, Linux `/usr/lib/postgresql/<ver>/bin`, or `HOMEBREW_PREFIX`).
- Built backend workspace artifacts:

```sh
PATH="$(mise where node@26.13.1)/bin:$PATH" \
  pnpm build-pre && pnpm --filter backend... build
```

## Launch

Start a disposable isolated instance (fresh PostgreSQL cluster, fresh Redis, TypeORM `migrate` run without `NODE_ENV=test`, and real `packages/backend/built/entry.js` with `MK_DISABLE_CLUSTERING=1` and without `NODE_ENV=test`):

```sh
PATH="$(mise where node@26.13.1)/bin:$PATH" \
  node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs launch --run-id <run-id>
```

Launch waits until both `GET /healthz` returns HTTP `200` and `POST /api/meta` returns HTTP `200` JSON, then writes runtime state to the OS temp directory under `misskey-verify-<run-id>/server-state.json`. Pass `--evidence <relative-path>` to save a portable, redacted record. Two runs with distinct `--run-id` values run side by side without port or data collisions.

## Doctor

Run this read-only check before driving any feature and whenever behavior looks off. It refuses to drive an instance not launched by `--run-id`:

```sh
PATH="$(mise where node@26.13.1)/bin:$PATH" \
  node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs doctor --run-id <run-id>
```

Expect exit code `0` with `serverAlive: true`, `pgAlive: true`, `redisAlive: true`, `healthzStatus: 200`, `metaStatus: 200`, `versionMatchesPackageJson: true`, `pgSelect1: true`, and `redisPing: true`.

## Drive

Follow the recipes in [features/README.md](./features/README.md):

- [Auth and tokens](./features/auth-and-tokens.md)
- [Notes and timelines](./features/notes-and-timelines.md)
- [Streaming realtime](./features/streaming-realtime.md)
- [Relations and moderation](./features/relations-and-moderation.md)
- [Public protocols and OpenAPI](./features/public-protocols-and-openapi.md)

Use `control-backend.mjs` subcommands (`api`, `http`, `ws-probe`, `db-query`) rather than private service helpers or test-only endpoints.

## Evidence

Store durable proof artifacts under `.audit/verify-evidence/<run-id>/` (outside the OS temp runtime dir). Every proof must follow these standards:

- Drive real HTTP and WebSocket endpoints (`packages/backend/built/entry.js`), not internal setters or test-only backdoors.
- Record both the request trigger and the resulting observable state (status codes, response headers/bodies, WebSocket frames).
- Confirm mutations through a second read-only API call or `db-query` PostgreSQL read-back.
- Ensure committed evidence passes `node scripts/backend-baseline.mjs hygiene` (all tokens/passwords/secrets redacted to `<redacted:len=N>` and zero host paths or machine identifiers).
- Report unmet preconditions or unreachable journeys honestly; never weaken assertions to make a journey pass.

## Cleanup

Always run cleanup after finishing (including after failed verification attempts). It terminates only the recorded Misskey server, Redis, and PostgreSQL PIDs for `--run-id`, removes the runtime temp directory, and leaves `.audit/verify-evidence/<run-id>/` intact:

```sh
node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs cleanup --run-id <run-id>
```

Never kill processes by process name (`pkill` or `killall`).

## Helpers

Executable helper: `.claude/skills/verify-misskey-backend/scripts/control-backend.mjs`:

- `launch --run-id <id> [--evidence <rel-path>]`
- `doctor --run-id <id> [--evidence <rel-path>]`
- `api --run-id <id> <endpoint> [--body <json>] [--token <tok>] [--bearer] [--evidence <rel-path>]`
- `http --run-id <id> <method> <path> [--body <str>] [--header <k:v>]... [--evidence <rel-path>]`
- `ws-probe --run-id <id> --token <tok> --channel <name> --trigger-api <endpoint> [--trigger-token <tok>] [--trigger-body <json>] [--timeout-ms <ms>] [--evidence <rel-path>]`
- `db-query --run-id <id> --sql <query> [--evidence <rel-path>]`
- `cleanup --run-id <id>`

## Local stand-in vs production differences

This verification harness runs locally with the following differences from a production deployment:

- Single-process `MK_DISABLE_CLUSTERING=1` (`serverAndQueue`) instead of multi-worker Node cluster supervision.
- Ephemeral local PostgreSQL (`fsync=off`, `synchronous_commit=off`) and single-instance Redis instead of tuned persistent infrastructure.
- No Meilisearch daemon (`fulltextSearch` defaults to `sqlLike`), no PGroonga extension dependency, no external S3 object storage, no SMTP mail server, and no external ActivityPub federation peers.
