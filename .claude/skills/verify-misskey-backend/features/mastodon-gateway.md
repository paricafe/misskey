# Mastodon gateway

Mastodon gateway lets Mastodon API clients register apps, complete OAuth authorization against native MiAuth sessions, post and read statuses, and remain isolated from native Misskey credentials.

## Sub-features

- `masto-oauth-roundtrip` registers an app via `/api/v1/apps` and exchanges an authorization code at `/oauth/token`.
- `masto-status-roundtrip` posts via `POST /api/v1/statuses` and reads via `GET /api/v1/timelines/home` and native `POST /api/notes/show`.
- `masto-token-isolation` rejects Mastodon OAuth tokens on `/api/i` and rejects native Misskey tokens on `/api/v1/accounts/verify_credentials`.

## How to get to it (user POV)

- Register a client via `POST /api/v1/apps` and start authorization at `GET /oauth/authorize`.
- Approve via `POST /api/miauth/gen-token`, follow the redirect callback, and exchange code at `POST /oauth/token`.
- Call `GET /api/v1/accounts/verify_credentials`, `POST /api/v1/statuses`, and `GET /api/v1/timelines/home` with `Authorization: Bearer <access_token>`.

## Driving it with control-backend

Preconditions:

- `doctor --run-id <run-id>` exits `0` and `enableMastodonApi: true` is active in the generated config.
- User `masto_alice` exists with a native token.

- **Register Mastodon app.** Run `http --run-id <run-id> POST /api/v1/apps --body '{"client_name":"VerifyMasto","redirect_uris":"verify://oauth","scopes":"read write follow"}' --evidence .audit/verify-evidence/<run-id>/masto-app.json`. Status `200` returns `client_id` and `client_secret`.
- **Complete OAuth and verify credentials.** Drive `/oauth/authorize` -> `miauth/gen-token` -> callback -> `POST /oauth/token`, then run `http --run-id <run-id> GET /api/v1/accounts/verify_credentials --header "Authorization: Bearer <masto_token>" --evidence .audit/verify-evidence/<run-id>/masto-creds.json`. Status `200` returns `id` matching `masto_alice`.
- **Check cross-protocol token isolation.** Run `http --run-id <run-id> GET /api/v1/accounts/verify_credentials --header "Authorization: Bearer <native_token>"` (`401`) and `api --run-id <run-id> i --token <masto_token> --bearer` (`401`).

## Gotchas

- `/oauth/token` expects `application/x-www-form-urlencoded` (or JSON/multipart supported by the gateway); send exact `redirect_uri` matching `/oauth/authorize`.
- Native Misskey user tokens are deliberately rejected (`401`) by Mastodon `/api/v1/*` routes, and Mastodon OAuth tokens are rejected (`401`) by Misskey `/api/*` endpoints.
