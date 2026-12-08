# Misskey Pari Backend Architecture Baseline

This guide maps the runtime architecture of `packages/backend` and `packages/mastodon-compat` on branch `pari` (`2026.11.1-pari.8`, revision `5bb7004af8`).
It focuses on verified components active in this baseline and excludes Meilisearch.

## 1. Boot, Cluster Topology, and Graceful Shutdown

Every backend process enters through [packages/backend/src/boot/entry.ts](../../packages/backend/src/boot/entry.ts).
Depending on `envOption.disableClustering` and Node cluster role, it delegates to `masterMain` or `workerMain`.

| Role | Source Entry | Responsibility |
| --- | --- | --- |
| Primary / Standalone | [packages/backend/src/boot/master.ts](../../packages/backend/src/boot/master.ts#L59-L126) | Loads configuration, initializes `slacc` thread pool and telemetry, registers signal handlers, and either runs combined server/queue or spawns workers via `superviseWorker`. |
| Cluster Worker | [packages/backend/src/boot/worker.ts](../../packages/backend/src/boot/worker.ts#L20-L58) | Initializes logging and telemetry, registers a 7,000 ms shutdown timeout handler, and starts `server()` (`--onlyServer`) or `jobQueue()`. |
| NestJS Host Lifecycle | [packages/backend/src/boot/common.ts](../../packages/backend/src/boot/common.ts#L28-L85) | Boots a NestJS application context for `MainModule`, `QueueProcessorModule`, or both merged, starts `ServerService` and `QueueProcessorService`, and exposes two-phase `drain()` then `close()`. |
| Application Coordinator | [packages/backend/src/boot/application-lifecycle.ts](../../packages/backend/src/boot/application-lifecycle.ts#L16-L36) | Tracks initialized applications and ensures idempotent ordered drain before `app.close()`. |

At the NestJS DI root, [packages/backend/src/GlobalModule.ts](../../packages/backend/src/GlobalModule.ts#L150-L179) provides and disconnects the shared PostgreSQL `DataSource` and five Redis clients (`redis`, `redisForPub`, `redisForSub`, `redisForTimelines`, `redisForReactions`) during `OnApplicationShutdown`.
Domain services live in [packages/backend/src/core/CoreModule.ts](../../packages/backend/src/core/CoreModule.ts).

## 2. HTTP Edge, Misskey API, and Mastodon Gateway

[packages/backend/src/server/ServerService.ts](../../packages/backend/src/server/ServerService.ts#L81-L198) creates a single Fastify 5 instance (`trustProxy` from config) and mounts all sub-servers in one process.

1. Access logging and optional HSTS / Cross-Origin-Isolation hooks run on incoming requests.
2. External ActivityPub lookup redirects receive a 406 guard unless `meta.allowExternalApRedirect` is enabled.
3. Misskey RPC endpoints mount at `/api` via [packages/backend/src/server/api/ApiServerService.ts](../../packages/backend/src/server/api/ApiServerService.ts#L46-L194), exposing 443 endpoint paths (467 operations) in the generated OpenAPI 3.1.0 schema.
4. OpenAPI docs, drive files, ActivityPub routes, NodeInfo, `.well-known`, OAuth 2.0 (`/oauth`, `/oauth/token`), WebSocket streaming, and `/healthz` mount on the same Fastify instance.
5. When `config.enableMastodonApi` is true, [packages/backend/src/server/ServerService.ts](../../packages/backend/src/server/ServerService.ts#L153-L194) opens a dedicated `pg` pool (`createPostgresStore`, max 5 connections) and calls `installGateway` from `packages/mastodon-compat`.

The Mastodon compatibility layer translates REST requests, SSE streams, and OAuth/MiAuth state directly against PostgreSQL and forwards authenticated native operations in-process through `fastify.inject`.
Direct Fastify injection keeps native headers, abort signals, and multipart uploads intact without loopback TCP overhead.

## 3. Authentication, Caching, Redis Pub/Sub, and Streaming

Token resolution runs in [packages/backend/src/server/api/AuthenticateService.ts](../../packages/backend/src/server/api/AuthenticateService.ts#L48-L105).

- Native user tokens (`isNativeUserToken(token)` is true) bypass database lookups on warm hits by reading `localUserByNativeTokenCache` (`MemoryKVCache`, 5 min TTL, 10,000 cap).
- App and MiAuth access tokens query `accessTokensRepository` by `hash` or `token`, throttle `lastUsedAt` writes via `lastUsedAtCache`, fetch the local user from `localUserByIdCache`, and resolve `MiApp` from `appCache`.
- In [packages/backend/src/server/api/ApiServerService.ts](../../packages/backend/src/server/api/ApiServerService.ts#L168-L193), `/api/miauth/:session/check` claims sessions atomically using an SQL `UPDATE ... WHERE id = :id AND fetched = false` check on `updated.affected === 1`.

Cross-worker state synchronization relies on [packages/backend/src/misc/redis-pubsub-bus.ts](../../packages/backend/src/misc/redis-pubsub-bus.ts#L27-L65) and [packages/backend/src/core/CacheService.ts](../../packages/backend/src/core/CacheService.ts#L190-L276).
Every worker subscribes via `subscribeInternalEvent` on `redisForSub`.
When `localUserUpdated`, `userChangeDeletedState`, `userTokenRegenerated`, `follow`, or `block` fire, each worker updates or evicts its local `MemoryKVCache` instances and Redis-backed caches.

Shared multi-worker entities use `RedisKVCache` in [packages/backend/src/misc/cache.ts](../../packages/backend/src/misc/cache.ts#L48-L190).
Reads (`fetchAndCache`) record a version key before calling `fetcher` and commit via Lua `casSetRedisVersionedKey` so a concurrent `delete()` invalidation aborts stale writes.
As shown in [BLAST_RADIUS.md](BLAST_RADIUS.md), direct `set()` does not bump `versionKey`, and async `localUserUpdated` listeners can re-populate evicted in-memory token caches after `userTokenRegenerated` or `userChangeDeletedState`.

Live WebSocket clients connect through [packages/backend/src/server/api/StreamingApiServerService.ts](../../packages/backend/src/server/api/StreamingApiServerService.ts#L117-L145).
Each authenticated socket subscribes to `authorization:<user.id>` on the Redis bus and immediately calls `invalidate()` (`connection.terminate()` or `socket.destroy()`) when `userTokenRegenerated`, `accessTokenRevoked`, `userChangeSuspendedState`, or `userChangeDeletedState` arrives.

## 4. Persistence, Search, and Background Queues

PostgreSQL schemas use TypeORM entities and 366 sequential CommonJS migration files in `packages/backend/migration/`.
Isolated validation on PostgreSQL 18.6 applied all 366 migrations cleanly with `check-migrations` reporting zero pending DDL changes.

Full-text note search routes through [packages/backend/src/core/SearchService.ts](../../packages/backend/src/core/SearchService.ts#L196-L260).
Because Meilisearch is excluded from this baseline, only two branches apply.

- `sqlLike` matches `LOWER(note_search_text(note.text, note.replyId)) LIKE :q`.
- `sqlPgroonga` matches `note_search_text(note.text, note.replyId) &@~ (:q, NULL, '"IDX_note_search_text"')::pgroonga_full_text_search_condition`.

In isolated `NODE_ENV=test` E2E runs (`synchronize: true`), TypeORM creates entity tables automatically, whereas custom PostgreSQL SQL functions such as `note_search_text` require running migration `1789191974803-NoteSearchText.js` explicitly when testing note search.

Asynchronous jobs use 10 BullMQ queues defined in [packages/backend/src/queue/const.ts](../../packages/backend/src/queue/const.ts#L10-L21) and processed in [packages/backend/src/queue/QueueProcessorService.ts](../../packages/backend/src/queue/QueueProcessorService.ts#L81-L120).
The queues cover `deliver`, `inbox`, `system`, `endedPollNotification`, `postScheduledNote`, `db`, `relationship`, `objectStorage`, `userWebhookDeliver`, and `systemWebhookDeliver`.

## 5. ActivityPub Federation Boundary

Federation HTTP endpoints (`/inbox`, `/users/:user/inbox`, `/users/:user`, `/@:acct`, `/notes/:note`, and follow/like lookups) register in [packages/backend/src/server/ActivityPubServerService.ts](../../packages/backend/src/server/ActivityPubServerService.ts#L606-L837) using custom `application/activity+json` and `application/ld+json` parsers plus raw-body HTTP signature verification.

Cross-instance federation tests in [packages/backend/test-federation/README.md](../../packages/backend/test-federation/README.md) orchestrate two communicating instances (`a.test` and `b.test`) via `docker compose`.
Those container-orchestrated tests are skipped in this non-Docker isolated baseline (`backendTscFederation` typechecking passes).

## 6. Test Suite Topology

Running [scripts/lib/audit-backend-tests.mjs](../../scripts/lib/audit-backend-tests.mjs) across the repository indexes 199 test files containing 2,259 test cases (excluding `SearchService` Meilisearch assertions at execution time).

| Suite Root | Files | Tests | Behavior-Heavy | Mixed | Mock-Heavy | Notes |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `src-colocated` (`packages/backend/src/**/*.test.ts`) | 68 | 355 | 6 | 5 | 57 | Dominated by `vi.mock` / `vi.spyOn` white-box tests. |
| `unit` (`packages/backend/test/unit/**/*.ts`) | 84 | 901 | 40 | 5 | 39 | Split between Nest/PG service specs and mocked repository specs. |
| `e2e` (`packages/backend/test/e2e/**/*.ts`) | 35 | 813 | 34 | 1 | 0 | Drives live HTTP and WebSocket APIs including `baseline-contract.ts`. |
| `mastodon-compat` (`packages/mastodon-compat/test/**/*.ts`) | 12 | 190 | 12 | 0 | 0 | Node `node:test` suites verified in both memory and Postgres modes. |
| Total | 199 | 2259 | 92 | 11 | 96 | Recorded in `baseline/pari.8/test-audit.json`. |
