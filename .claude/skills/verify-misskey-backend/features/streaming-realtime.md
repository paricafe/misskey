# Streaming realtime

WebSocket streaming at `/streaming` delivers live channel events (`localTimeline`, `homeTimeline`, `main`) and terminates connections immediately when the underlying token is revoked.

## Sub-features

- `stream-connect` establishes an authenticated WebSocket and acknowledges channel subscription with `connected`.
- `stream-deliver` pushes newly created notes to subscribed timeline channels.
- `stream-revoke-close` closes open connections when `i/revoke-token` or `i/regenerate-token` fires.

## How to get to it (user POV)

- A client opens `ws://127.0.0.1:<port>/streaming?i=<token>`, sends `{"type":"connect","body":{"channel":"localTimeline","id":"verify-ch"}}`, and receives `channel` frames for matching notes.

## Driving it with control-backend

Preconditions:

- Running instance with valid `alice` token alias.

- **Subscribe and capture live note.** Run `control-backend.mjs ws --run-id <run-id> --token-alias alice --channel localTimeline --trigger-api notes/create --trigger-token-alias alice --trigger-json '{"text":"live ws note","visibility":"public"}' --save <dir>/13-ws-live.json`. Observable result contains `connected` followed by a `channel` event with `text: "live ws note"`.
- **Verify disconnect on revocation.** Open a WebSocket with an app token, trigger `i/revoke-token`, and pass `--expect-close` so `control-backend.mjs ws` verifies the socket closed before exiting `0`.

## Gotchas

- `control-backend.mjs ws` waits up to `3000ms` after sending `--trigger-api`; pass `--expect-close` when verifying revocation teardown so a still-open socket fails loudly.
- Native `/streaming` and Mastodon `/api/v1/streaming` share one HTTP server via path-filtered `upgrade` handlers; keep `--path /streaming` for native checks.
