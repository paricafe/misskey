# Relations and moderation

Relations and moderation cover following, blocking, automatic follow teardown upon block, and enforcement against further follow attempts.

## Sub-features

- `rel-follow` creates a follow relation and updates `followersCount` / `followingCount`.
- `rel-block` creates a block relation, clears any existing follow between the pair, and hides `followers` notes from the blocked user.
- `rel-block-reject` prevents a blocked user from re-following (`400`) or reacting.

## How to get to it (user POV)

- A user follows another via `POST /api/following/create`, checks status via `POST /api/users/show`, and blocks via `POST /api/blocking/create`.

## Driving it with control-backend

Preconditions:

- `verify_alice` (ID `<aliceId>`) and `verify_bob` (ID `<bobId>`) exist with token aliases `alice` and `bob`.

- **Follow user.** As `bob`, call `following/create` with `{"userId":"<aliceId>"}` (`--expect-status 200 --save <dir>/09-follow.json`). Observable result is `200` and `users/show` reports `isFollowing: true`.
- **Block user.** As `alice`, call `blocking/create` with `{"userId":"<bobId>"}` (`--expect-status 200 --save <dir>/15-block.json`).
- **Verify exclusion.** As `bob`, call `users/show` for `<aliceId>` (`isFollowing: false`, `isBlocked: true`) and attempt `following/create` (`--expect-status 400`, `--save <dir>/16-follow-after-block.json`).

## Gotchas

- `blocking/create` tears down followings outside a single transaction; under high concurrency, check `blocking` and `following` rows jointly via `db-check`.
