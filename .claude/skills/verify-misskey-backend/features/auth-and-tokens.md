# Auth and tokens

Authentication covers initial admin creation, user signup when registration is open, bearer and body token transports, single-use MiAuth session claiming, and token revocation.

## Sub-features

- `auth-open-registration` enables open signup on a fresh server via admin metadata update.
- `auth-signup` registers standard user accounts and returns working native tokens.
- `auth-miauth-atomic` creates a scoped session token and enforces single-use claiming on `/api/miauth/:session/check`.
- `auth-revoke` revokes an issued access token so subsequent API requests fail with `401`.

## How to get to it (user POV)

- An operator enables public registration or issues invite codes via `POST /api/admin/update-meta`.
- A user creates an account via `POST /api/signup` and fetches their profile via `POST /api/i`.
- A third-party client creates a MiAuth consent session via `POST /api/miauth/gen-token` and exchanges it once via `POST /api/miauth/:session/check`.
- A user revokes a token via `POST /api/i/revoke-token`.

## Driving it with control-backend

Preconditions:

- `control-backend.mjs launch --run-id <run-id>` and `doctor --run-id <run-id>` succeeded.

- **Enable registration.** Update meta as `admin`: run `control-backend.mjs api admin/update-meta --run-id <run-id> --token-alias admin --json '{"disableRegistration":false}' --expect-status 204 --save <dir>/02-open-reg.json`. Observable result is HTTP `204`.
- **Sign up user.** Register `alice`: run `control-backend.mjs api signup --run-id <run-id> --json '{"username":"verify_alice","password":"alice-password-123"}' --save-token alice --expect-status 200 --save <dir>/03-signup-alice.json`. Observable result is HTTP `200` with `username: "verify_alice"`.
- **Verify bearer auth.** Call `i`: run `control-backend.mjs api i --run-id <run-id> --token-alias alice --bearer --expect-status 200 --save <dir>/04-bearer-i.json`. Observable result is HTTP `200` matching `verify_alice`.
- **Generate and claim MiAuth once.** Generate session token: run `control-backend.mjs api miauth/gen-token --run-id <run-id> --token-alias alice --json '{"session":"verify-sess-1","name":"VerifyApp","permission":["read:account"]}' --save-token miauth --expect-status 200 --save <dir>/05-miauth-gen.json`. Claim first time: `control-backend.mjs api miauth/verify-sess-1/check --run-id <run-id> --expect-status 200 --save <dir>/06-miauth-check-1.json` yields `ok: true`. Claim second time: `control-backend.mjs api miauth/verify-sess-1/check --run-id <run-id> --expect-status 200 --save <dir>/07-miauth-check-2.json` yields `ok: false`.
- **Revoke and verify 401.** Revoke token: `control-backend.mjs api i/revoke-token --run-id <run-id> --token-alias alice --json '{"token":"{{token:miauth}}"}' --expect-status 204 --save <dir>/08-revoke.json`. Call `i` after revoke: `control-backend.mjs api i --run-id <run-id> --token-alias miauth --bearer --expect-status 401 --save <dir>/09-post-revoke-i.json` returns `401` (`AUTHENTICATION_FAILED`).

## Gotchas

- Fresh Misskey databases default `disableRegistration` to `true` (`packages/backend/src/models/Meta.ts:56`); `signup` returns `400` until an admin sets `disableRegistration: false`.
- `i/revoke-token` requires either `tokenId` or `token` in the request body; a third-party token may only revoke itself.
