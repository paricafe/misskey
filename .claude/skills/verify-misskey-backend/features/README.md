# Misskey backend verification map

This directory is the maintained source for verifying the observable behavior of the Misskey backend (`packages/backend` + `@pari/mastodon-compat`). Read this index before driving an instance, then follow the matching feature recipe.

## Baseline preconditions

- Build the backend and workspace dependencies first under Node `26.13.1` (`pnpm build-pre && pnpm --filter @pari/mastodon-compat build && pnpm --filter backend build`).
- Launch a dedicated isolated instance with `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs launch --run-id <run-id>`.
- Do not drive an instance that was not started by the current verification run; per-run runtime directories (`<tmpdir>/misskey-verify-<run-id>/`) and ephemeral TCP ports allow concurrent runs without sharing Postgres or Redis state.
- Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs doctor --run-id <run-id>` before driving any feature and require `healthz === 200`, matching `package.json` version, Postgres `SELECT 1`, and Redis `PONG`.

## Driving conventions

- Start from an isolated freshly migrated instance (`migrate` without `NODE_ENV=test`, then real `packages/backend/built/entry.js` with `MK_DISABLE_CLUSTERING=1`).
- Bootstrap the first admin account on a fresh empty database via `POST /api/admin/accounts/create` with `setupPassword` (`example_password_please_change_this_or_you_will_get_hacked`), then open public signup (`POST /api/admin/update-meta` with `{"disableRegistration":false}`) when testing `/api/signup`.
- Use exact `control-backend.mjs` subcommands (`api`, `http`, `ws-probe`, `db-query`) rather than importing backend services or mutating test endpoints directly.
- Capture durable evidence under `.audit/verify-evidence/<run-id>/`; never store proof files inside `<tmpdir>/misskey-verify-<run-id>/` because cleanup deletes the runtime directory.
- Run `cleanup --run-id <run-id>` after every run (pass or fail) to stop recorded PIDs cleanly without touching evidence artifacts.

## Proof and skip reporting

- Capture both the driving action (command, HTTP method/path, payload) and the resulting observable state (status code, response JSON/headers, WebSocket frames, and database read-back).
- For mutations (account signup, note creation, reactions, polls, follow/block/mute), verify persistence through a second read-only API call or `db-query` read-back.
- Record the feature ID and entry point alongside every saved artifact.
- Report an unreachable path with the attempted command and the unmet precondition; never claim a skipped path passed through a different route.

## Feature entry contract

Each feature file starts with an H1 title and one summary paragraph, followed by exactly four H2 sections in order:

1. `Sub-features` lists short IDs with one line for each observable behavior.
2. `How to get to it (user POV)` lists every user-facing entry point.
3. `Driving it with control-backend` starts with `Preconditions:` and pairs each action with an exact command and observable result.
4. `Gotchas` lists real constraints and edge cases observed on this codebase.

## Features

- [Auth and tokens](./auth-and-tokens.md) covers signup, native/Bearer auth, MiAuth single-use atomicity, suspension rules, and token revocation.
- [Notes and timelines](./notes-and-timelines.md) covers note creation, visibility isolation, reactions, polls, deletion, and timeline persistence.
- [Streaming realtime](./streaming-realtime.md) covers WebSocket `/streaming` delivery, scope checks, and live disconnection on token revocation.
- [Mastodon gateway](./mastodon-gateway.md) covers `/api/v1/apps`, `/oauth/authorize` -> `/oauth/token`, status publishing, and token isolation.
- [Relations and moderation](./relations-and-moderation.md) covers locked follow approvals, rejecting requests, blocking, and muting isolation.
