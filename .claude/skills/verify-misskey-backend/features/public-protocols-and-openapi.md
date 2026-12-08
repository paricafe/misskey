# Public protocols and OpenAPI

Public protocols and OpenAPI serves the machine-readable OpenAPI specification, instance emojis with public cache headers, NodeInfo discovery documents, and WebFinger user records over unauthenticated HTTP GET endpoints.

## Sub-features

- `public-openapi` serves `GET /api.json` with an OpenAPI `3.1` JSON document covering backend endpoints.
- `public-emojis-cache` serves `GET /api/emojis` with `Cache-Control: public, max-age=3600`.
- `public-nodeinfo` rejects `.well-known/nodeinfo` (`403`) when `federation` is `'none'`, and serves NodeInfo `2.0` (`software.name === "misskey"`) after enabling `federation: "all"`.
- `public-webfinger` resolves `GET /.well-known/webfinger?resource=acct:<username>@<host>` to the local actor profile.

## How to get to it (user POV)

- Fetch `GET /api.json`, `GET /api/emojis`, `GET /.well-known/nodeinfo`, `GET /nodeinfo/2.0`, and `GET /.well-known/webfinger?resource=acct:<username>@<host>`.

## Driving it with control-backend.mjs

Preconditions:

- Isolated backend instance is running and `<admin-token>` exists for updating `federation`.

- **Fetch OpenAPI spec.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs http --run-id <run-id> GET /api.json --evidence .audit/verify-evidence/<run-id>/20-openapi.json`. Status is `200` and `body.openapi` matches `3.1.0` with `>= 430` paths.
- **Check emojis cache headers.** Run `node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs http --run-id <run-id> GET /api/emojis --evidence .audit/verify-evidence/<run-id>/21-emojis.json`. Status is `200`, `headers["cache-control"]` is `"public, max-age=3600"`, and `body.emojis` is an array.
- **Enable federation and verify NodeInfo.** Run `api --run-id <run-id> admin/update-meta --token <admin-token> --body '{"federation":"all"}'`, then `http --run-id <run-id> GET /.well-known/nodeinfo` (`200`) and `http --run-id <run-id> GET /nodeinfo/2.0` (`200`, `body.software.name === "misskey"`).

## Gotchas

- Fresh Misskey databases start with `federation: "none"`, causing `/.well-known/nodeinfo` and `/.well-known/webfinger` to return `403` until `admin/update-meta` enables federation.
- Upstream `develop` `GET /api/emojis` uses `Cache-Control: public, max-age=3600` (`cacheSec: 3600`) without an `ETag` header.
- Do not assert `/api/v1/*` or `/oauth/token` Mastodon gateway routes on upstream Misskey `develop`; those endpoints do not exist in upstream `develop`.
