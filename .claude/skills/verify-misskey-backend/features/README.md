# Misskey Backend verification map

This directory is the maintained source for verifying user-facing behavior of the `packages/backend` HTTP, WebSocket, and Mastodon compatibility APIs (excluding Meilisearch).

## Baseline preconditions

- Launch an isolated backend instance with `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs launch --run-id <run-id>`.
- Run `doctor --run-id <run-id>` and require `healthy: true`, `metaVersion` equal to `package.json`, `mastodonInstanceStatus: 200`, `postgresOk: true`, `redisOk: true`, and `meilisearchConfigured: false`.
- Never drive a shared or user-owned server instance; always bind to the `<run-id>` started by your run.
- Open registration on fresh instances if testing `/api/signup` by calling `POST /api/admin/update-meta` as `admin` with `{"disableRegistration": false}`.

## Driving conventions

- Pass `--run-id <run-id>` on every `control-backend.mjs` invocation.
- Use `--save-token <alias>` to store issued test tokens inside the disposable `os.tmpdir()` state file instead of writing secrets into committed files.
- Always pass `--save <relative-path>` to persist scrubbed, relative-path JSON proof artifacts.
- Pair every mutating API call with a second read-only check (`notes/show`, `users/show`, `ws`, or `db-check`).

## Proof and skip reporting

- Save evidence for both the request/action and the observable resulting state.
- Report an unreachable endpoint or unmet precondition honestly as a failure with the exact command and status; never weaken an assertion to make it pass.
- Leave proof artifacts untouched during `cleanup`.

## Feature entry contract

Each feature document starts with an H1 title and one summary paragraph, followed by four H2 sections in order (`Sub-features`, `How to get to it (user POV)`, `Driving it with control-backend`, `Gotchas`).

## Features

- [Auth and tokens](./auth-and-tokens.md) covers admin bootstrap, open registration, MiAuth single-use claim, scoped token checks, and token revocation.
- [Notes and timelines](./notes-and-timelines.md) covers posting (`public`/`followers`), readback, reactions, DB readback, and deletion.
- [Relations and moderation](./relations-and-moderation.md) covers follow, follow-approval, block exclusion, and unfollow verification.
- [Streaming realtime](./streaming-realtime.md) covers WebSocket channel subscription, live event delivery, and immediate close on token revocation.
- [Mastodon gateway](./mastodon-gateway.md) covers instance discovery, app registration, OAuth isolation, and `Idempotency-Key` safety.
