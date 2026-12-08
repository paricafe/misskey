# Misskey backend verification map

This directory is the maintained source for verifying the user-facing behavior of the upstream Misskey backend HTTP and WebSocket interfaces. Read this index before driving the server, then follow the matching feature recipe.

## Baseline preconditions

- Build the backend workspace (`pnpm build-pre && pnpm --filter backend... build`) under the Node version in `.node-version` (`26.13.1`).
- Launch an isolated backend instance with `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs launch --run-id <run-id>`.
- Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs doctor --run-id <run-id>` and verify `ok: true` before driving features.
- Bootstrap the initial admin user via `POST /api/admin/accounts/create` with the isolated `setupPassword` (`misskey-verify-setup-password`) and enable registration (`POST /api/admin/update-meta` with `{"disableRegistration": false}`) when user signups are needed.
- Never drive a shared or pre-existing server instance that was not started by your `--run-id`.

## Driving conventions

- Start every journey from the documented preconditions.
- Treat every command and endpoint path as literal.
- Exercise real HTTP (`api`, `http`) and WebSocket (`ws-probe`) endpoints instead of internal service helpers.
- Save proof artifacts under `.audit/verify-evidence/<run-id>/` using relative `--evidence` paths; `control-backend.mjs` automatically redacts tokens, passwords, and secrets and scrubs host paths before writing JSON evidence.
- Run `cleanup --run-id <run-id>` after every run (including failed runs); cleanup removes the runtime temp directory while preserving `.audit/verify-evidence/<run-id>/`.

## Proof and skip reporting

- Capture both the action trigger and the resulting observable state (status code, response body/headers, or WebSocket frames).
- Confirm state mutations through a second read-only API call (`notes/show`, `i`) or `db-query` PostgreSQL read-back.
- Report an unmet precondition or skipped entry point as `NOT_VERIFIED` with the attempted command and blocker.
- Never weaken assertions or modify product code to make a journey pass.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior, followed by four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user-facing entry point.
3. `Driving it with control-backend.mjs` starts with `Preconditions:` and pairs each user action with an exact command and observable result.
4. `Gotchas` lists real constraints and edge cases that affect verification.

## Features

- [Auth and tokens](./auth-and-tokens.md) covers admin bootstrap, signup, native body and Bearer auth, sequential MiAuth claim, and token revocation.
- [Notes and timelines](./notes-and-timelines.md) covers creating notes with visibility rules, reading back via API and SQL, reactions, and deletion.
- [Streaming realtime](./streaming-realtime.md) covers authenticated WebSocket streaming, live `homeTimeline` note delivery, and invalid/suspended handshake rejections.
- [Relations and moderation](./relations-and-moderation.md) covers following, muting, blocking, and user suspension.
- [Public protocols and OpenAPI](./public-protocols-and-openapi.md) covers `api.json`, `/api/emojis` cache headers, NodeInfo 2.0, and WebFinger.
