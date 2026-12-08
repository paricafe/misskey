# Relations and moderation

Relations and moderation lets users follow, mute, or block other accounts and lets administrators suspend offending users to block API and WebSocket access.

## Sub-features

- `relations-follow` creates a follow relationship (`following/create`) and surfaces followed notes on `notes/timeline`.
- `relations-mute-block` hides muted/blocked users from timelines (`mute/create`, `blocking/create`) and prevents blocked users from following or replying.
- `moderation-suspend` suspends a target user (`admin/suspend-user`), blocking `notes/create` with `403 YOUR_ACCOUNT_SUSPENDED` while still allowing `i/revoke-token`.

## How to get to it (user POV)

- Call `POST /api/following/create`, `POST /api/mute/create`, and `POST /api/blocking/create`.
- Call `POST /api/admin/suspend-user` as an admin/moderator.

## Driving it with control-backend.mjs

Preconditions:

- `<admin-token>` (`proof_admin`) and `<bob-token>` (`proof_bob`, `<bob-id>`) exist.

- **Create follow relation.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs api --run-id <run-id> following/create --token <bob-token> --body '{"userId":"<admin-id>"}' --evidence .audit/verify-evidence/<run-id>/10-follow.json`. Response status is `200`.
- **Confirm home timeline delivery.** Post a `followers` note from `<admin-token>` and call `notes/timeline` with `<bob-token>`; the created note ID is present.
- **Mute or block and verify isolation.** Call `mute/create` (`204`) or `blocking/create` (`200`) and verify via `notes/local-timeline` that the hidden user's new public notes do not appear.
- **Suspend user (use a throwaway user if keeping bob active).** Call `admin/suspend-user` with `<admin-token>` (`204`), then verify `notes/create` with the suspended user's token fails with `403 YOUR_ACCOUNT_SUSPENDED`.

## Gotchas

- The mute endpoints are `mute/create` and `mute/delete` (not `muting/...`), and they return HTTP `204` whereas `blocking/create` and `following/create` return HTTP `200`.
- `admin/suspend-user` forbids suspending moderator or administrator accounts.
