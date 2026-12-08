# Misskey Backend Architecture Mental Model (`2026.11.1-pari.8`)

Based strictly on commit `5bb7004af8c69d219aea6ecd831453c2b7c2c609` from repository root `.` (`1,000` non-`.test.ts` tracked files under `packages/backend/src` — `973` `.ts` + `19` `.tsx` = `992` code files plus `8` asset/metadata files (`6` `.png`, `manifest.json`, `README.md`), totaling `114,712` JS-split lines [`114,560` across `.ts`/`.tsx`], `443` OpenAPI API endpoints).

## 1. Entrypoints & Runtime Boot Topology

```
built/entry.js (packages/backend/src/boot/entry.ts)
  ├─ parses env (packages/backend/src/env.ts) + loads config.yml (packages/backend/src/config.ts)
  ├─ primary process (`boot/master.ts`)
  │    ├─ spawns HTTP/WS workers (`boot/worker.ts`) unless `MK_DISABLE_CLUSTERING=1`
  │    └─ sets `readyRef.value = true` (`entry.ts:96`) when cluster workers/single-process ready
  └─ worker / single-process (`boot/common.ts` + NestJS `MainModule`)
       ├─ binds Fastify HTTP + WebSocket server (`ServerService`)
       ├─ connects TypeORM PostgreSQL (`postgres.ts`) + `pgroonga`
       └─ starts BullMQ queues + daemons unless `MK_ONLY_SERVER=1` / `MK_NO_DAEMONS=1`
```

Key environment and boot constraints:

- **`MK_*` flags and `NODE_ENV=test` side effects (`packages/backend/src/env.ts:17-23`)**: When `NODE_ENV=test` is set, Misskey automatically forces `disableClustering = true`, `quiet = true`, and `noDaemons = true`.
- **Database schema side effects (`packages/backend/src/postgres.ts:297-298`, `:315`, and `packages/backend/src/core/chart/entities.ts:38-43`)**: `NODE_ENV === 'test'` binds TypeORM `synchronize` and `dropSchema` (`postgres.ts:297-298`), and conditionally registers test-only chart entities (`__chart__test*` defined in `core/chart/entities.ts:38-43`, imported at `postgres.ts:315`). Therefore `pnpm --filter backend check-migrations` **must** run without `NODE_ENV=test` (matching CI).
- **Empty database startup vs registration (`built/entry.js`)**: Without `NODE_ENV=test`, an empty database boots with `meta.disableRegistration = true`. Automated verification must bootstrap the first admin via `POST /api/admin/accounts/create` (with `setupPassword`) before enabling `disableRegistration: false` via `POST /api/admin/update-meta`.

## 2. NestJS DI, Bundle Order & Endpoint Dispatch

- **Module graph**: `MainModule` imports `GlobalModule`, `CoreModule`, `RepositoryModule`, `ServerModule`, and `QueueProcessorModule`.
- **Dynamic endpoint binding**: `EndpointsModule` registers every endpoint under token `'ep:' + path` with `useClass: endpoint.default` (`packages/backend/src/server/api/EndpointsModule.ts:15`). At runtime, `ApiServerService` resolves handlers dynamically via `this.moduleRef.get('ep:' + endpoint.name, { strict: false })` (`packages/backend/src/server/api/ApiServerService.ts:62`).
- **Endpoint catalog & OpenAPI generation**: Route discovery flows through `packages/backend/src/server/api/endpoints.ts`, `endpoint-list.ts`, and `packages/backend/src/server/api/openapi/gen-spec.ts` (`443` paths, `70` component schemas on `pari.8`).
- **Rolldown bundler sensitivity**: `packages/backend/rolldown.config.ts:14-18` explicitly externalizes `'reflect-metadata'` to preserve NestJS decorator evaluation order across ESM bundles (`rolldown v1.3.2`).

## 3. Request, WebSocket, Queue & Mastodon Gateway Paths

- **Misskey REST (`/api/*`)**: Fastify routes dispatch to `ApiServerService` -> `AuthenticateService.authenticate` (`packages/backend/src/server/api/AuthenticateService.ts:51-58`) -> `ApiCallService` -> handler `'ep:' + endpoint.name`.
  - Native user tokens are distinguished strictly by 16-character length (`isNativeUserToken = token.length === 16`, `packages/backend/src/misc/token.ts:10`).
  - App access tokens (`AuthenticateService.ts:63-95`) query `accessTokensRepository.findOne` directly against PostgreSQL, then still resolve user and app records through L1 `MemoryKVCache` (`this.cacheService.localUserByIdCache.fetch` at `:90`, `this.appCache.fetch` at `:95`) unless `options.fresh` is set.
- **Mastodon-compatible REST & Streaming (`/api/v1/*`, `/api/v2/*`, `/oauth/*`)**: `ServerService.ts:164-193` mounts `@pari/mastodon-compat` via `installGateway`. Notice two cross-package boundaries:
  1. Gateway handlers invoke Misskey API endpoints in-process using `fastify.inject({ method: 'POST', url: ... })`, meaning endpoint URL/request/response schema or error-code changes break `@pari/mastodon-compat` without compile-time TypeScript errors unless API contracts stay intact.
  2. `@pari/mastodon-compat` maintains its own `pg.Pool` (`packages/mastodon-compat/src/postgres-store.ts:61-118`) writing `"mastodon_compat_entry"` inside explicit `pg_advisory_xact_lock` transactions.
- **HTTP Server sub-services**: `ActivityPubServerService`, `HealthServerService`, `NodeinfoServerService`, and `WellKnownServerService` run alongside `ApiServerService` and `StreamingApiServerService`. When `meta.federation === 'none'`, `WellKnownServerService.ts:70-123` returns `403` on federation metadata routes (`/.well-known/host-meta`, `/.well-known/host-meta.json`, `/.well-known/nodeinfo`, and WebFinger), while `/.well-known/oauth-authorization-server` (`:109-111`) and `/.well-known/change-password` (`:113-116`) keep responding normally.
- **BullMQ Queues**: `QueueProcessorModule` / `QueueProcessorService` back async jobs (federation delivery, inbox, account deletion such as `DeleteAccountProcessorService`).

## 4. Cache & Invalidation Boundaries

- **`CacheService` L1/L2 design (`packages/backend/src/core/CacheService.ts`)**: Native-token auth relies on `localUserByNativeTokenCache` (`MemoryKVCache`, 5-minute TTL) populated on read miss by `AuthenticateService.ts:51-58` (`localUserByNativeTokenCache.fetch`) and updated/invalidated asynchronously via `CacheService.onInternalEvent` (`CacheService.ts:207-269`).
- **Two distinct invalidation paths in `misc/cache.ts:386-490`**:
  - **`MemoryKVCache.delete`**: Synchronously deletes both the cached entry and `pendingFetches`, preventing an already in-flight DB fetch (`fetchAndCache`) from committing a stale snapshot after synchronous deletion (`NoStaleFetchCommitAfterSyncDelete` holds).
  - **`CacheService.onInternalEvent` race**: `localUserUpdated`, `userChangeSuspendedState`, `userChangeDeletedState`, and `remoteUserUpdated` share the same `async` branch (`CacheService.ts:207-247`), calling `await this.userProfileCache.delete(body.id)` and `await this.usersRepository.findOneBy({ id: body.id })` (`:211-212`) before updating `this.localUserByNativeTokenCache.set(user.token!, user)` (`:241`). If synchronous `userTokenRegenerated` (`CacheService.ts:262-269`) or another `userChangeSuspendedState` settles while `findOneBy` is suspended on `await`, the resumed event writes the stale `oldToken` or stale `isSuspended: false` snapshot into L1 cache.
- **`RedisKVCache` boundary**: `RedisKVCache` uses Lua `CAS_SET_SCRIPT` for conditional writes, while `.refresh()` paths (e.g., `UserBlockingService`) interact directly with cache entries (identified as recommended TLA+ target #2).

## 5. Production vs Test Harness Divergences

Refactors verified solely under Vitest can pass in `test-server` while failing in real runtime unless developers account for these `pari.8` divergences:

| Area | Production (`packages/backend/built/entry.js`) | Vitest / `test-server/server.ts` | Consequence |
| :--- | :--- | :--- | :--- |
| Health readiness | `entry.ts:96` sets `readyRef.value = true` (`GET /healthz` -> `200`) | `test-server/server.ts` does not set `readyRef.value = true` (`GET /healthz` -> `503`) | Live health verification must boot `built/entry.js`, not `test-server` |
| TypeORM config | Runs `migrate`; `NODE_ENV` unset -> `synchronize=false`, normal entities | `NODE_ENV=test` enables `synchronize`/`dropSchema` + `__chart__test*` | Running `check-migrations` under `NODE_ENV=test` fails spuriously |
| Unit tests | Real PG/Redis or full DI | `95/152` unit test files mock positional constructor args | Constructor parameter reordering breaks `implementation-coupled` unit tests |
| Reaction normalization | `ReactionService.ts:471` strips `\uFE0F` on non-ZWJ emoji (`❤️` -> `\u2764`) | Contract assertions must expect `\u2764` | Hardcoding `❤️` in assertions fails falsely |
| Note visibility | Unauthorized `notes/show` on `followers` returns `200` with `{ isHidden: true, text: null }` | Must assert `isHidden: true` / `text: null`, not HTTP `404` | Misinterpreting Misskey's existing redaction contract causes false alarms |
