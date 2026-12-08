# Auth and tokens

Auth and tokens lets clients register users, authenticate via native tokens or Bearer headers, claim single-use MiAuth sessions, revoke tokens, and enforce suspension rules without dropping self-revocation.

## Sub-features

- `auth-signup-and-login` creates a user with a native token and verifies identity via `POST /api/i`.
- `auth-miauth-atomic` issues a MiAuth session token at most once across concurrent `POST /api/miauth/:session/check` calls.
- `auth-revoke-token` invalidates an app token immediately via `POST /api/i/revoke-token`.
- `auth-suspend-enforcement` blocks note writes for suspended accounts while still permitting `i/revoke-token`.

## How to get to it (user POV)

- Call `POST /api/signup` and pass the returned native token as body field `i` or `Authorization: Bearer <token>`.
- Create a MiAuth session via `POST /api/miauth/gen-token` and claim it once via `POST /api/miauth/:session/check`.
- Revoke an app token via `POST /api/i/revoke-token` with `{ "token": "<token>" }`.
- Suspend a user via admin `POST /api/admin/suspend-user` and confirm blocked writes vs permitted token revocation.

## Driving it with control-backend

Preconditions:

- `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs doctor --run-id <run-id>` exits `0`.
- Users `auth_admin` (first user, admin) and `auth_bob` do not exist yet in the disposable database.

- **Bootstrap admin and open registration.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs api --run-id <run-id> admin/accounts/create --body '{"username":"auth_admin","password":"pw1","setupPassword":"example_password_please_change_this_or_you_will_get_hacked"}' --evidence .audit/verify-evidence/<run-id>/auth-signup-admin.json` (status `200`, returns admin `id` and `token`), then open public signup with `api --run-id <run-id> admin/update-meta --token <admin_token> --body '{"disableRegistration":false}'` (`204`), and sign up `auth_bob` via `api --run-id <run-id> signup --body '{"username":"auth_bob","password":"pw2"}' --evidence .audit/verify-evidence/<run-id>/auth-signup-bob.json` (`200`).
- **Verify Bearer and body auth.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs api --run-id <run-id> i --token <bob_token> --bearer --evidence .audit/verify-evidence/<run-id>/auth-bearer.json`. Status `200` returns `id` matching `auth_bob`.
- **Generate and claim MiAuth session.** Run `POST /api/miauth/gen-token` (`api --run-id <run-id> miauth/gen-token --token <bob_token> --body '{"session":"proof-sess-1","permission":["read:account","write:notes"],"name":"Verify"}'`), then check twice via `http --run-id <run-id> POST /api/miauth/proof-sess-1/check`. First response returns `{"ok":true,"token":"..."}`; second returns `{"ok":false}`.
- **Revoke app token and confirm rejection.** Run `api --run-id <run-id> i/revoke-token --token <app_token> --body '{"token":"<app_token>"}'` (status `204`), then `api --run-id <run-id> i --token <app_token>` (status `401`, code `AUTHENTICATION_FAILED`).
- **Confirm persistence in DB.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs db-query --run-id <run-id> --sql "SELECT username, \"isSuspended\" FROM \"user\" WHERE username = 'auth_bob';" --evidence .audit/verify-evidence/<run-id>/auth-db.json`. Row matches created state.

## Gotchas

- On a fresh database without `NODE_ENV=test`, `meta.disableRegistration` starts as `true`, so `POST /api/signup` returns `400` until the admin bootstraps via `POST /api/admin/accounts/create` with `setupPassword` and sets `disableRegistration: false`.
- `POST /api/i/revoke-token` requires `{"token":"..."}` or `{"tokenId":"..."}` in the JSON body; an empty `{}` payload fails schema validation with `400`.
- An already-created third-party app token can still call `i/revoke-token` when the owner is suspended (`allowWhenSuspended: true`), whereas `notes/create` fails with `403 YOUR_ACCOUNT_SUSPENDED`.
- Re-running `signup` with the same `username` fails with `400`; pick fresh usernames or launch a clean isolated instance.
