# Misskey Backend Pre-Refactor Verification Baseline (`2026.11.1-pari.8`)

- **Target commit:** `5bb7004af8c69d219aea6ecd831453c2b7c2c609` (`pari` branch, version `2026.11.1-pari.8`)
- **Isolated verification branch / worktree:** `baseline-backend-tla` (isolated worktree, `.`)
- **Product source integrity:** `git diff 5bb7004af8 -- packages/backend/src packages/mastodon-compat/src` is **empty** (zero edits to product code; main `pari-dev` checkout untouched)
- **Toolchain & host services:** Node `v26.13.1`, PostgreSQL `18.6 (Homebrew)` with `pgroonga 4.0.8`, Redis `v=8.10.1`, `ffprobe 9.0.2`, `rolldown v1.3.2`, `tla2tools 1.7.4`
- **Codebase inventory (`meta.json`):** `1,000` tracked non-`.test.ts` files under `packages/backend/src` (`973` `.ts` + `19` `.tsx` + `8` asset/doc files), `114,712` JS-split lines, `443` endpoints

## 1. Baseline Gate Matrix (`summary.json`)

| Gate | Status on `pari.8` | Measured Result | Artifact / Notes |
| :--- | :--- | :--- | :--- |
| Build & static (`build-pre`, `@pari/mastodon-compat` build/lint/tsc, `i18n`, `reversi`, `misskey-js`, `backend`, `build:e2e`, `tscProd`, `tscFed`, `eslint`, `spdx`, `api.json`) | **PASS** | All `exitCode: 0`; `check-spdx.mjs` checked `2,715` files (`packages/` + `scripts/`, excluding `.claude/`/`.agents/`; `.claude/skills/` `.mjs`/`.ts` files manually verified for SPDX headers) | [`static-gates.json`](./static-gates.json) |
| `tsc -p test` | **BASELINE_KNOWN_FAIL** | `exitCode: 1`, `2` pre-existing errors | `src/core/CustomEmojiService.catalog.test.ts:111` (`TS2322`), `src/core/entities/UserEntityService.test.ts:346` (`TS2554`) |
| `@pari/mastodon-compat` tests | **PASS** | `179 pass / 0 fail / 11 skipped` (`190` tests) | [`mastodon-compat-results.json`](./mastodon-compat-results.json) |
| OpenAPI contract manifest | **PASS** | `443` paths, `70` schemas | [`openapi-manifest.json`](./openapi-manifest.json) (canonical SHA-256 `4443c47821f494222c7cf13fc3a72d9b9fa288fb11b6949ad4ce1613baae2feb`) |
| DB migrations (`migrate` + `check-migrations` without `NODE_ENV=test`) | **PASS** | `migrate` `exitCode: 0`; `check-migrations` `All migrations are clean.` (`exitCode: 0`) | [`migrations-results.json`](./migrations-results.json) (`pgroongaEnabled: true`) |
| Test coupling audit | **Recorded** | `152` files: `95 implementation-coupled`, `25 mixed`, `32 behavior-focused` | [`test-audit.json`](./test-audit.json) |
| Behavior-only contract suite (`test/e2e/baseline-contract.ts`) | **PASS** | `9 passed / 0 failed / 0 skipped` | [`e2e-results.json`](./e2e-results.json) (`zero` `@/` internal imports) |
| Untouched unit test suite (`vitest.config.unit.ts` + PG 18 + Redis) | **BASELINE_KNOWN_FAIL** | `1,366 passed / 13 failed / 59 pending` (`146/152` files passed, `6` files non-pass) | [`unit-results.json`](./unit-results.json) |
| Full E2E suite (`vitest.config.e2e.ts` incl. `baseline-contract.ts`) | **BASELINE_KNOWN_FAIL** | `1,337 passed / 72 failed / 22 skipped` (`2` `test.skip` + `20` `test.todo`; `1,431` total assertions across `35` files; `32/35` files passed) | [`e2e-results.json`](./e2e-results.json) |
| Streaming & timeline benchmarks | **Recorded** | Streaming medians: `benchmark:0` `1.23ms`, `unsubscribed` `1.27ms`, `broadcast` `42.44ms`; Timeline (`pageSize: 20`): `496.13ms` | [`bench-streaming.json`](./bench-streaming.json), [`bench-timeline.json`](./bench-timeline.json) |
| Live server verification skill (`verify-misskey-backend`) | **PASS** | `doctorOk: true`, `healthzStatus: 200`, `serverVersion: 2026.11.1-pari.8`, `wsReceivedEvents: 1`, clean teardown | [`verify-skill-proof.json`](./verify-skill-proof.json), `.audit/verify-evidence/pari8-proof/` (`21` files) |
| TLA+ formal check (`verify-cache-invalidation-tla`) | **1 PASS / 1 BASELINE_KNOWN_FINDING** | `NoStaleFetchCommitAfterSyncDelete` **PASS** (`139` gen / `66` distinct); `NoRevokedOrStaleAuthAfterQuiescence` **FAIL** (`35` gen / `27` distinct, live replay confirmed) | [`tla-results.json`](./tla-results.json), [`tla/chart.mmd`](./tla/chart.mmd), [`tla/report.md`](./tla/report.md) |
| Federation E2E (`test:fed`) | **NOT_VERIFIED** | `tsc -p test-federation` passed (`0` errors); runtime not executed | Docker daemon unavailable on host |

### Pre-Existing Test Failures Recorded on Untouched `pari.8`

- **Unit (`unit-results.json`, `6` non-pass files across `152`):**
  - `src/queue/processors/DeleteAccountProcessorService.test.ts` (`1 failed`, `1 passed`, `implementation-coupled`): `completed account deletion invalidates the cached actor after removing its database row`
  - `test/unit/SigninWithPasskeyApiService.ts` (`2 failed`, `4 passed`, `implementation-coupled`): `Should Success`, `Should return 403 When The user not Enabled Passwordless login`
  - `test/unit/UserFollowingService.ts` (`5 failed`, `7 passed`, `implementation-coupled`): all 5 tests under `Undo / Reject が元の Follow アクティビティの ID を参照する`
  - `test/unit/entities/UserEntityService.ts` (`1 failed`, `5 passed`, `mixed`): `packManyによるpreloadがある時、preloadが無い時とpackの結果が同じになるか見たい no-preload`
  - `test/unit/misc/cache.ts` (`4 failed`, `50 passed`, `mixed`): 3 `RedisKVCache` tests + 1 `RedisSingleCache` test
  - `test/unit/SearchService.ts` (`0 failed`, `23 passed`, `49 skipped`, `implementation-coupled`): `sqlLike` `23/23` passed; `sqlPgroonga` skipped (`MISSKEY_TEST_PGROONGA !== '1'`); file failed in `meilisearch` `beforeAll` hook (no local Meilisearch instance)
- **E2E (`e2e-results.json`, `3` failed files across `35`, including `baseline-contract.ts`):**
  - `test/e2e/antennas.ts` (`1 failed`, `87 passed`, `5 skipped`): `アンテナ のノート が取得できること（削除ユーザーのノートも含まれる）`
  - `test/e2e/mastodon-api.ts` (`1 failed`, `13 passed`): `follows, bookmarks and favourites use native state without replacing an emoji`
  - `test/e2e/users.ts` (`70 failed`, `110 passed`, `11 skipped`): read/write/lookup/hashtag deletion cases (`ユーザー を読み取ることができること...`, `ユーザー を書き換えることができる($#)`, etc.)

## 2. Live Verification Proof (`verify-misskey-backend`)

Exercised the real built server (`packages/backend/built/entry.js`, `MK_DISABLE_CLUSTERING=1`, without `NODE_ENV=test`) via `.claude/skills/verify-misskey-backend/scripts/control-backend.mjs` with `--run-id pari8-proof`:

- `launch` + `doctor`: `serverAlive: true`, `pgAlive: true`, `redisAlive: true`, `healthzStatus: 200`, `serverVersion: "2026.11.1-pari.8"`.
- Bootstrap & auth: `admin/accounts/create` (`200`) -> `admin/update-meta` (`disableRegistration: false`, `204`) -> `signup` (`200`) -> `Bearer` `/api/i` (`200`) -> MiAuth `gen-token` + two `/check` calls (`true`, then replay `false`) -> `i/revoke-token` (`204`, subsequent `/api/i` `401`).
- Core behavior, DB & WebSocket: `proof_bob` follows `proof_admin` (`POST /api/following/create`), public & followers notes created (`POST /api/notes/create`; public `aui8famc0ajo0009`, followers-only `aui8fanp0ajo000a`), emoji reaction (`❤️` -> key `\u2764: 1`), `psql` read-back (`aui8famc0ajo0009|live-proof-public|public`), `ws-probe` `homeTimeline` (`wsReceivedEvents: 1`), and `notes/delete` followed by `notes/show` (`400 NO_SUCH_NOTE`) on the public note.
- Cleanup: terminated recorded Misskey, Redis, and PG PIDs only, deleted temporary runtime directory (`misskey-verify-pari8-proof`), preserved `21` proof files in `.audit/verify-evidence/pari8-proof/`.

## 3. Formal Verification Results (`verify-cache-invalidation-tla`)

Spec `.claude/skills/verify-cache-invalidation-tla/spec/CacheAuthInvalidation.tla` (`tla2tools 1.7.4`, bounded single user / `t1 -> t2` / `evSeq <= 1`) rendered via `/statechart`:

```mermaid
---
title: "Misskey Native Auth L1 Cache Invalidation"
---
stateDiagram-v2
  state "Legend" as legend {
    lg0: inflight
    lg1: safe
    lg2: broken
    lg3: Breaks NoRevokedOrStaleAuthAfterQuiescence
    lg4: Path to the NoRevokedOrStaleAuthAfterQuiescence bug
  }
  class lg0 yellow
  class lg1 teal
  class lg2 orange
  class lg3 breaks
  class lg4 bugPath
  s0: Active account, normal operation
  s1: Token rotated, old token cleared
  s2: Update event holds active snapshot
  s3: Account suspended, cache marked suspended
  s4: Token rotated while update snapshot pending
  s5: Rotated and suspended, cache safe
  s6: Suspended while update snapshot pending
  s7: Revoked token resurrected in cache
  s8: Suspended account cached active
  s9: Suspended after rotation while update snapshot pending
  [*] --> s0
  s0 --> s1: user rotates token and clears old cache
  s0 --> s2: update event reads active snapshot
  s0 --> s3: admin suspends account
  s1 --> s4: update event reads active snapshot
  s1 --> s5: admin suspends account
  s2 --> s0: update event writes stale cache entry
  s2 --> s4: user rotates token and clears old cache
  s2 --> s6: admin suspends account
  s3 --> s5: user rotates token and clears old cache
  s3 --> s6: update event reads active snapshot
  s4 --> s7: update event writes stale cache entry
  s4 --> s9: admin suspends account
  s4 --> s1: update event writes stale cache entry
  s5 --> s9: update event reads active snapshot
  s6 --> s8: update event writes stale cache entry
  s6 --> s9: user rotates token and clears old cache
  s6 --> s3: update event writes stale cache entry
  s8 --> s5: user rotates token and clears old cache
  s9 --> s7: update event writes stale cache entry
  s9 --> s5: update event writes stale cache entry
  s9 --> s8: update event writes stale cache entry
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s1 teal
  class s2 yellow
  class s2 bugPath
  class s3 teal
  class s4 yellow
  class s4 bugPath
  class s5 teal
  class s6 yellow
  class s7 orange
  class s7 breaks
  class s7 bugPath
  class s8 orange
  class s8 breaks
  class s9 yellow
```

- **Verified invariants & live replay (`tla-results.json`):**
  - `NoStaleFetchCommitAfterSyncDelete`: **PASS** (`139` generated / `66` distinct states); `syncDeleteGuard.guardHeld: true`.
  - `NoRevokedOrStaleAuthAfterQuiescence`: **FAIL** (`35` generated / `27` distinct states; 3-step counterexample `UpdateEventReadSnapshot -> RotateToken -> UpdateEventWriteCache`). Live replay against real `CacheService` + `AuthenticateService` reproduced both `revokedTokenResurrection.reproducedRevokedTokenAuth: true` (`authedUserId: "u1"`) and `suspensionOverwrite.reproducedStaleActiveAfterUpdate: true` (`finalCachedIsSuspended: false`).
  - Left unfixed intentionally in this baseline commit ("findings stay findings"; zero product-code changes).
- **Recommended #2 formal verification target:** Model `RedisKVCache.set()` vs `refresh()` / `CAS_SET_SCRIPT` in `packages/backend/src/misc/cache.ts:117-202` across two concurrent workers (`.refresh()` commits via `casSetRedisVersionedKey` inside `fetchAndCache`, whereas `.set()` calls `redisClient.set` directly without CAS version checking).

## 4. Explicitly `NOT_VERIFIED` on Host Environment

- **Federation E2E (`pnpm --filter backend test:fed`)**: Docker daemon unavailable on host (`tsc -p test-federation` compiled with `0` errors only).
- **Meilisearch & optional PGroonga search test branch**: No Meilisearch service running locally (`SearchService.ts` `sqlPgroonga` skipped without `MISSKEY_TEST_PGROONGA=1`, `meilisearch` `beforeAll` failed).
- **External integrations & cluster IPC**: S3 object storage uploads, SMTP email delivery, and multi-worker Redis cluster propagation beyond single-process `MK_DISABLE_CLUSTERING=1`.

## 5. Rerun & Comparison Commands

Run from the repository root (`.`) with Node `26.13.1` (`.node-version` / `mise exec node@26.13.1 --`):

```sh
# 1. Fast contract gate (~minutes, zero implementation-coupled failure noise)
mise exec node@26.13.1 -- \
  node scripts/backend-baseline.mjs verify --baseline baseline/pari.8 --scope contract --skip-bench --skip-tla

# 2. Full baseline capture & comparison against golden pari.8
mise exec node@26.13.1 -- \
  node scripts/backend-baseline.mjs verify --baseline baseline/pari.8 --scope full

# 3. Offline golden-to-golden or saved-capture comparison
mise exec node@26.13.1 -- \
  node scripts/backend-baseline.mjs compare --baseline baseline/pari.8 --current <dir>

# 4. Live backend verification lifecycle
mise exec node@26.13.1 -- \
  node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs launch --run-id <run-id>
mise exec node@26.13.1 -- \
  node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs doctor --run-id <run-id>
# ... drive feature journeys via api / http / ws-probe / db-query ...
node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs cleanup --run-id <run-id>

# 5. Formal auth-cache TLA+ check & live TypeScript counterexample replay
mise exec node@26.13.1 -- \
  node .claude/skills/verify-cache-invalidation-tla/scripts/run-tla.mjs
mise exec node@26.13.1 -- \
  node .claude/skills/verify-cache-invalidation-tla/scripts/replay-auth-race.mjs
```
