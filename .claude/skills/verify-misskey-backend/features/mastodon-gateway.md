# Mastodon gateway

The embedded `@pari/mastodon-compat` gateway translates Mastodon REST and OAuth endpoints into native Misskey operations backed by `mastodon_compat_entry`.

## Sub-features

- `masto-instance` serves `/api/v1/instance` and `/api/v2/instance` metadata.
- `masto-apps` registers compatibility OAuth applications (`mc_` client IDs) on `POST /api/v1/apps`.
- `masto-token-isolation` enforces strict separation between `mc_` tokens and native Misskey tokens.
- `masto-idempotency` prevents duplicate status creation when `Idempotency-Key` is replayed.

## How to get to it (user POV)

- A Mastodon client fetches `GET /api/v1/instance`, registers an app via `POST /api/v1/apps`, authenticates via `/oauth/authorize` + `/oauth/token`, and posts statuses via `POST /api/v1/statuses`.

## Driving it with control-backend

Preconditions:

- Running instance started with `enableMastodonApi: true` (default in `control-backend.mjs launch`).

- **Check instance metadata.** Run `control-backend.mjs api /api/v1/instance --run-id <run-id> --method GET --expect-status 200 --save <dir>/17-masto-instance.json`. Observable result is `200` with non-empty `version` and `configuration`.
- **Register Mastodon app.** Run `control-backend.mjs api /api/v1/apps --run-id <run-id> --method POST --json '{"client_name":"VerifyCompat","redirect_uris":"urn:ietf:wg:oauth:2.0:oob","scopes":"read write"}' --expect-status 200 --save <dir>/18-masto-app.json`. Observable result is `200` with `client_id` starting with `mc_`.
- **Verify token isolation.** Call `control-backend.mjs api /api/v1/accounts/verify_credentials --run-id <run-id> --method GET --token-alias alice --bearer --expect-status 401 --save <dir>/19-masto-native-reject.json`. Native tokens must be rejected on Mastodon endpoints.

## Gotchas

- Native Misskey tokens must return `401` on `/api/v1/*` and `mc_` Mastodon tokens must return `401` on `/api/*`.
- OAuth state and authorization codes expire quickly (`10m` / `5m`) and single-use consume `oauth_state`.
