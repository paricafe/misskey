# Streaming realtime

Streaming realtime lets authenticated clients subscribe to `/streaming` over WebSocket to receive live timeline events and enforces authorization revocation immediately on active connections.

## Sub-features

- `stream-connect-and-deliver` subscribes to `homeTimeline` and receives newly created notes from followed authors.
- `stream-scope-guard` rejects app tokens missing the `read:account` permission during WebSocket upgrade.
- `stream-live-revocation` closes active WebSocket connections when their token is revoked via `i/revoke-token`.

## How to get to it (user POV)

- Upgrade a WebSocket connection to `ws://127.0.0.1:<port>/streaming?i=<token>` or with `Authorization: Bearer <token>`.
- Send `{"type":"connect","body":{"channel":"homeTimeline","id":"a","pong":true}}` over the socket.
- Trigger note creation or token revocation over HTTP API and observe socket frames or closure.

## Driving it with control-backend

Preconditions:

- `doctor --run-id <run-id>` exits `0`.
- Users `stream_author` and `stream_viewer` exist and `stream_viewer` follows `stream_author`.

- **Subscribe and capture live note event.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs ws-probe --run-id <run-id> --token <viewer_token> --channel homeTimeline --trigger-api notes/create --trigger-token <author_token> --trigger-body '{"text":"ws-live-check"}' --evidence .audit/verify-evidence/<run-id>/ws-delivery.json`. Exits `0` and saved JSON includes the received `note` frame matching `"ws-live-check"`.
- **Verify insufficient-scope rejection.** Create an app token with only `["write:notes"]` and probe `/streaming` without `read:account`. Upgrade fails with HTTP `401`.

## Gotchas

- App tokens without `read:account` fail WebSocket upgrade with `401 Unauthorized` even when valid for write REST endpoints.
- Wait for the `connected` frame on the channel ID before triggering the HTTP action, otherwise fast writes race ahead of subscription registration.
