---
name: verify-misskey-backend
description: Drive and verify the real Misskey backend HTTP, PostgreSQL, Redis, WebSocket streaming, and Mastodon compatibility APIs on the pari branch without Docker or Meilisearch. Use whenever proving live backend API behavior, checking end-to-end persistence, or running repeatable smoke journeys against an isolated instance.
---

# Verify Misskey Backend

This skill launches an isolated Misskey backend (`packages/backend` plus the `@pari/mastodon-compat` gateway) with dedicated PostgreSQL and Redis instances in a disposable temp directory, exercises real HTTP/WebSocket APIs, verifies database persistence, and cleans up spawned PIDs without deleting proof artifacts.

- **Sync commit:** `5bb7004af8` (branch `pari`, version `2026.11.1-pari.8`)
- **Primary surface:** Misskey REST API (`/api/*`), WebSocket Streaming (`/streaming`), OAuth2 (`/oauth/*`), and Mastodon-compatible REST/Streaming gateway (`/api/v1/*`, `/api/v2/*`).
- **Exclusions:** Meilisearch is omitted from the isolated config (`fulltextSearch.provider` defaults to `sqlLike`); Docker-based `test:fed` is out of scope.
- **Isolation:** Each `--run-id` allocates collision-free ephemeral ports (`pgPort`, `redisPort`, `httpPort`), initializes a fresh PostgreSQL `test-misskey` database, uses `MISSKEY_CONFIG_YML` (never modifying `.config/*`), and stores ephemeral state in `os.tmpdir()`. Do not share a `--run-id` across concurrent runs or drive a user's existing server.

## Launch

Prerequisite: build backend artifacts once if missing (`pnpm build-pre && pnpm --filter backend... build`).

```bash
node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs launch \
  --run-id <run-id> \
  --save <evidence-dir>/00-launch.json
```

`launch` initializes an empty PostgreSQL cluster, starts Redis, runs `pnpm --filter backend migrate`, boots `node packages/backend/built/entry.js` with `MK_DISABLE_CLUSTERING=1`, waits until both `GET /healthz` and `POST /api/meta` return `200`, and bootstraps the initial root administrator via `POST /api/admin/accounts/create` (saving its token under the ephemeral alias `admin`).

## Doctor

Run this read-only health gate before driving features or whenever behavior looks unexpected:

```bash
node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs doctor \
  --run-id <run-id> \
  --save <evidence-dir>/01-doctor.json
```

`doctor` confirms spawned server/PostgreSQL/Redis PIDs are alive, `/healthz` is `200`, `/api/meta` matches `package.json` version, `/api/v1/instance` responds `200`, PostgreSQL `SELECT 1` succeeds, Redis responds `PONG`, and Meilisearch is absent.

## Drive

Follow the feature recipes in [features/README.md](features/README.md) using `control-backend`:

- **REST calls:** `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs api <endpoint-or-path> --run-id <run-id> [--method POST|GET|PUT|DELETE] [--json '<json>'] [--token-alias <alias>] [--bearer] [--headers '<json>'] [--save-token <alias[:jsonPath]>] [--expect-status 200] [--save <file>]`
- **WebSocket checks:** `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs ws --run-id <run-id> --token-alias <alias> --channel <channel> [--trigger-api <endpoint>] [--trigger-json '<json>'] [--trigger-token-alias <alias>] [--expect-close] [--save <file>]`
- **Read-only DB readback:** `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs db-check --run-id <run-id> --sql '<SELECT ...>' [--save <file>]`

## Evidence

- Always capture both the mutating action and a second read-only view (HTTP readback, WebSocket event, or `db-check` query).
- `--save <file>` redacts secrets (`token`, `access_token`, `client_secret`, `password`, `setupPassword`) and scrubs absolute host paths before writing JSON.
- Proof artifacts survive `cleanup` at the path passed to `--save` (for example `baseline/pari.8/verify-evidence/`).

## Cleanup

Tear down ONLY the processes spawned for `<run-id>` and remove its disposable `os.tmpdir()` runtime directory (never touches saved proof artifacts):

```bash
node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs cleanup --run-id <run-id>
```

## Helpers

- `scripts/control-backend.mjs` (executable): single-entry CLI implementing `launch`, `doctor`, `api`, `ws`, `db-check`, and `cleanup` on top of `../../../scripts/lib/isolated-services.mjs`.

## Maintenance

Use `/maintain-verification-skill` to keep the feature map and commands in sync when Misskey backend endpoints or startup prerequisites change.
