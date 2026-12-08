# Relations and moderation

Relations and moderation lets users gate followers behind manual approval, reject or accept requests, block abusive accounts, and mute timelines without losing follow state.

## Sub-features

- `rel-locked-approval` holds follow attempts in pending state until rejected or accepted by a locked account.
- `rel-block-isolation` tears down follow relationships, rejects future follows (`BLOCKED`), and hides blocked users' notes.
- `rel-mute-timeline` removes muted users' notes from home timeline while preserving `isFollowing: true`.

## How to get to it (user POV)

- Toggle lock via `POST /api/i/update` with `{"isLocked": true}`.
- Send follow via `POST /api/following/create`, inspect status via `POST /api/users/show`, and decide via `POST /api/following/requests/accept` or `reject`.
- Block via `POST /api/blocking/create` and mute via `POST /api/mute/create` / `POST /api/mute/delete`.

## Driving it with control-backend

Preconditions:

- `doctor --run-id <run-id>` exits `0`.
- Users `rel_alice` and `rel_carol` are signed up.

- **Lock account and request follow.** Run `api --run-id <run-id> i/update --token <alice_token> --body '{"isLocked":true}'`, then `api --run-id <run-id> following/create --token <carol_token> --body '{"userId":"<alice_id>"}'`, then `api --run-id <run-id> users/show --token <carol_token> --body '{"userId":"<alice_id>"}' --evidence .audit/verify-evidence/<run-id>/rel-pending.json`. Response shows `isFollowing: false` and `hasPendingFollowRequestFromYou: true`.
- **Accept request and unlock followers notes.** Run `api --run-id <run-id> following/requests/accept --token <alice_token> --body '{"userId":"<carol_id>"}'`, then check `users/show` (`isFollowing: true`).
- **Block and verify isolation.** Run `api --run-id <run-id> blocking/create --token <alice_token> --body '{"userId":"<carol_id>"}'`, then `api --run-id <run-id> following/create --token <carol_token> --body '{"userId":"<alice_id>"}' --evidence .audit/verify-evidence/<run-id>/rel-blocked.json` (status `400`, code `BLOCKED`) and `api --run-id <run-id> users/notes --token <carol_token> --body '{"userId":"<alice_id>"}'` (status `200`, `[]`).

## Gotchas

- `POST /api/users/notes` returns HTTP `200` with an empty array `[]` when the requester is blocked by the target user, rather than an error code.
- Check `hasPendingFollowRequestFromYou` (not `FromMe`) on `users/show`.
