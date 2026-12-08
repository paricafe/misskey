# Auth and tokens

Auth and tokens lets an operator bootstrap the initial administrator on a fresh server, register regular users, authenticate with native or Bearer tokens, claim a MiAuth session, and revoke issued access tokens.

## Sub-features

- `auth-bootstrap` creates the first root administrator on an empty database using `setupPassword`.
- `auth-signup-and-bearer` registers a user after opening registration and verifies both body `i` and `Authorization: Bearer` authentication.
- `auth-miauth-claim` generates a MiAuth token, claims it once via `/api/miauth/<session>/check`, and confirms subsequent checks return `{"ok": false}`.
- `auth-revoke` revokes an issued access token via `i/revoke-token` and confirms `401 AUTHENTICATION_FAILED` afterward.

## How to get to it (user POV)

- Call `POST /api/admin/accounts/create` as the setup user.
- Call `POST /api/admin/update-meta` as admin, then `POST /api/signup`.
- Call `POST /api/i` with body `i` or header `Authorization: Bearer <token>`.
- Call `POST /api/miauth/gen-token`, `POST /api/miauth/<session>/check`, and `POST /api/i/revoke-token`.

## Driving it with control-backend.mjs

Preconditions:

- Isolated backend instance is running and `doctor --run-id <run-id>` returns `ok: true`.

- **Bootstrap admin.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs api --run-id <run-id> admin/accounts/create --body '{"username":"proof_admin","password":"ProofPassword123!","setupPassword":"misskey-verify-setup-password"}' --evidence .audit/verify-evidence/<run-id>/02-signup-admin.json`. Response status is `200` with `id` and a 16-character native `token`.
- **Open registration.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs api --run-id <run-id> admin/update-meta --token <admin-token> --body '{"disableRegistration":false}' --evidence .audit/verify-evidence/<run-id>/02b-open-reg.json`. Response status is `204`.
- **Sign up regular user.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs api --run-id <run-id> signup --body '{"username":"proof_bob","password":"ProofPassword123!"}' --evidence .audit/verify-evidence/<run-id>/03-signup-bob.json`. Response status is `200` with `id` and `token`.
- **Verify Bearer auth.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs api --run-id <run-id> i --token <bob-token> --bearer --evidence .audit/verify-evidence/<run-id>/04-bearer-i.json`. Response status is `200` and `body.id` matches `<bob-id>`.
- **Generate and claim MiAuth token.** Run `miauth/gen-token` with `--token <bob-token> --body '{"session":"proof-sess-1","permission":["read:account","write:notes"],"name":"Verify Client"}'`, then `http --run-id <run-id> POST /api/miauth/proof-sess-1/check` twice (`check #1` returns `ok: true` and `token`; `check #2` after `fetched=true` persists returns `ok: false`).
- **Revoke and confirm rejection.** Run `api --run-id <run-id> i/revoke-token --token <miauth-token> --body '{"token":"<miauth-token>"}'` (`204`), then `api --run-id <run-id> i --token <miauth-token>` (`401 AUTHENTICATION_FAILED`).

## Gotchas

- Fresh Misskey databases boot with `disableRegistration: true`; `/api/signup` fails until `admin/accounts/create` and `admin/update-meta` run.
- Usernames must match `/^\w{1,20}$/`.
- Upstream `POST /api/miauth/:session/check` fires `accessTokensRepository.update({ fetched: true })` without `await` (`ApiServerService.ts:178`), so an immediate simultaneous `check` can race before the DB flag commits.
- Evidence JSON redacts token/password values to `<redacted:len=N>`; capture stdout locally during interactive steps to pass `<admin-token>` or `<miauth-token>` to subsequent commands.
