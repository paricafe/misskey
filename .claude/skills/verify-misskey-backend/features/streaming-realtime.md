# Streaming realtime

Streaming realtime lets an authenticated user connect to `/streaming`, subscribe to `homeTimeline`, and receive live `note` channel events immediately when a followed author publishes a note.

## Sub-features

- `streaming-connect` completes the WebSocket handshake on `/streaming?i=<token>` and receives a `connected` control frame.
- `streaming-home-event` delivers a `channel` frame (`type: "note"`) to a follower's `homeTimeline` socket when the followed author calls `notes/create`.
- `streaming-rejects-unauth` rejects invalid WebSocket tokens with HTTP `401` during upgrade.

## How to get to it (user POV)

- Connect a WebSocket client to `ws://127.0.0.1:<httpPort>/streaming?i=<token>` and send `{"type":"connect","body":{"channel":"homeTimeline","id":"<id>","pong":true}}`.
- Trigger `POST /api/notes/create` from a followed user.

## Driving it with control-backend.mjs

Preconditions:

- `<bob-token>` follows `<admin-id>` so `proof_admin`'s notes appear on `proof_bob`'s `homeTimeline`.

- **Subscribe and trigger live note event.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs ws-probe --run-id <run-id> --token <bob-token> --channel homeTimeline --trigger-api notes/create --trigger-token <admin-token> --trigger-body '{"text":"verify-ws-live-note","visibility":"public"}' --evidence .audit/verify-evidence/<run-id>/17-ws-probe.json`.
- **Confirm observable result.** `triggerResponse.status` is `200`, `frames` contains a `connected` frame followed by a `channel` frame whose `body.body.text` equals `"verify-ws-live-note"`, and `receivedChannelEvents >= 1`.

## Gotchas

- `ws-probe` sends `pong: true` in the `connect` payload so the server replies with `connected` before triggering `notes/create`; without waiting for `connected`, early `notes/create` events can be missed.
- App tokens lacking the `read:account` permission are rejected on `/streaming` upgrade with HTTP `401`.
