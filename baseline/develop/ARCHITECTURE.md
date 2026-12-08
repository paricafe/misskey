# Misskey develop backend architecture mental model

Grounded at commit `a999470c8a56211ab30434a229fa307630a9357b` (`2026.12.0-beta.1`) from repository root `.`: `983` tracked non-test files under `packages/backend/src` (`112,965` total lines) and `438` OpenAPI endpoint paths across `70` schemas.

## 1. Entrypoints and runtime boot topology

```text
packages/backend/built/entry.js (packages/backend/src/boot/entry.ts)
  |-- reads envOption (packages/backend/src/env.ts) and loads YAML config (packages/backend/src/config.ts)
  |-- master process (packages/backend/src/boot/master.ts)
  |     |-- spawns cluster workers unless MK_DISABLE_CLUSTERING=1 (entry.ts:65-81)
  |     |-- calls server() and jobQueue() in single-process mode (master.ts:118-126)
  |     '-- sets readyRef.value = true after startup completes (entry.ts:120)
  '-- worker / single process (packages/backend/src/boot/common.ts)
        |-- server() boots MainModule -> GlobalModule + ServerModule + DaemonModule (MainModule.ts:11-17)
        |-- binds Fastify HTTP, WebSocket streaming, ActivityPub, NodeInfo, WellKnown, OAuth2, and /healthz (ServerService.ts:155-163)
        '-- jobQueue() boots QueueProcessorModule unless MK_ONLY_SERVER=1 (master.ts:118-120)
```

Key environment and boot constraints:

- **Config file override (`packages/backend/src/config.ts:260-264`).** `loadConfig()` resolves `process.env.MISSKEY_CONFIG_YML` relative to `.config` when set (absolute paths also resolve via Node `path.resolve`), falling back to `.config/test.yml` when `NODE_ENV === 'test'` and `.config/default.yml` otherwise.
- **`NODE_ENV=test` side effects (`packages/backend/src/env.ts:21-23`, `packages/backend/src/postgres.ts:296-298`).** Setting `NODE_ENV=test` forces `disableClustering`, `quiet`, and `noDaemons` to `true`, enables TypeORM `synchronize` and `dropSchema`, disables the TypeORM Redis query cache, and registers `__chart__test*` entities (`packages/backend/src/core/chart/entities.ts:38-43`). Run `pnpm --filter backend migrate` and `check-migrations` without `NODE_ENV=test`.
- **Fresh database registration state.** Without `NODE_ENV=test`, a fresh database boots with `disableRegistration: true` and `federation: 'none'`. Live verification bootstraps the root administrator via `POST /api/admin/accounts/create` (using `setupPassword`), then opens registration or enables federation via `POST /api/admin/update-meta`.

## 2. NestJS modules, bundler constraints, and endpoint dispatch

- **Module graph (`packages/backend/src/MainModule.ts`, `GlobalModule.ts`).** `MainModule` imports `GlobalModule` (`DI.config`, `DI.db`, `DI.meta`, `DI.meilisearch`, 5 ioredis clients, and `RepositoryModule`), `ServerModule`, and `DaemonModule`.
- **Dynamic endpoint providers (`packages/backend/src/server/api/EndpointsModule.ts:14-16`).** Every entry in `endpoint-list.ts` binds under token `'ep:' + path`. `ApiServerService` resolves handlers dynamically with `this.moduleRef.get('ep:' + endpoint.name, { strict: false })` (`ApiServerService.ts:76`).
- **Rolldown externalization (`packages/backend/rolldown.config.ts:21`).** `reflect-metadata` is marked external so NestJS decorator metadata evaluation precedes class loading in ESM bundles.
- **Meilisearch optional boundary (`GlobalModule.ts:38-55`, `HealthServerService.ts:51`, `SearchService.ts:187-200`).** When `fulltextSearch.provider` is unset or not `'meilisearch'`, `DI.meilisearch` provides `null`. `/healthz` skips Meilisearch checks and `SearchService.searchNote` uses `searchNoteByLike` (`sqlLike`).

## 3. Auth, caching, and request boundaries

- **Native vs app tokens (`packages/backend/src/misc/token.ts:8-10`, `AuthenticateService.ts:49-91`).** Native user tokens have exact length `16` and hit `CacheService.localUserByNativeTokenCache` (`MemoryKVCache` with a 5-minute TTL). All other tokens query `accessTokensRepository.findOne` in PostgreSQL, update `lastUsedAt` without awaiting, and resolve the user through `CacheService.localUserByIdCache` (5-minute TTL).
- **Suspended accounts and revocation (`ApiCallService.ts:457-473`, `endpoints/i/revoke-token.ts:13-34`).** `ApiCallService.call` blocks `isSuspended` callers with HTTP `403 YOUR_ACCOUNT_SUSPENDED` when an endpoint sets `requireCredential`, `requireModerator`, or `requireAdmin`. `i/revoke-token` intentionally omits `requireCredential` and validates `me` inside `exec` so suspended users can revoke their own app token while `notes/create` fails with `403`.
- **Inaccessible vs deleted notes (`endpoints/notes/show.ts:64-83`, `test/utils.ts:170-182`).** Calling `notes/show` on an existing note that the caller cannot view (`followers` or `specified`) returns HTTP `200` with `isHidden: true` and `text: null`. Only missing or deleted notes return HTTP `400 NO_SUCH_NOTE`.
- **OpenAPI and `/api/emojis` (`endpoints/emojis.ts:16-19`, `ApiCallService.ts:227-229`).** `GET /api/emojis` sets `Cache-Control: public, max-age=3600` without an `ETag` header. `GET /api.json` serves OpenAPI `3.1.0` (`438` paths, `70` schemas).
- **Known concurrency races documented by this baseline:**
  - `CacheService.onMessage` (`CacheService.ts:145-177`) and `MemoryKVCache.fetch` (`misc/cache.ts:273-291`) exhibit L1 native-token resurrection and stale active snapshot overwrites after token rotation, user suspension, and hard account deletion (proven by TLA+ and live replay in `.claude/skills/verify-cache-invalidation-tla/`).
  - `POST /api/miauth/:session/check` (`ApiServerService.ts:172-192`) reads `token.fetched` and calls `this.accessTokensRepository.update(token.id, { fetched: true })` without `await`, leaving a TOCTOU window under simultaneous checks.
