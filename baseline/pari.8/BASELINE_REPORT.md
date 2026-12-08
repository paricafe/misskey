# Misskey Pari Backend Verification Baseline Report

- Release version: `2026.11.1-pari.8`
- Tested revision: `pari` (`5bb7004af8`)
- Baseline branch: `baseline-pari-backend-tla`
- Runtime baseline: Node `v26.13.1`, Java `openjdk version "25.0.5.1" 2026-11-17 LTS`, PostgreSQL `18.6` (`pgroonga` enabled), Redis
- Scope exclusions: Meilisearch excluded everywhere; Docker-orchestrated `test:fed` skipped
- Production code modifications: zero (`git diff pari -- packages/backend/src packages/mastodon-compat/src locales CHANGELOG.md` is empty)

## 1. Full Gate Verdict Matrix

| Verification Axis | Verdict | Measured Result | Machine-Readable Artifact |
| --- | --- | --- | --- |
| Backend TypeScript (`src`) | `PASS` | 0 errors (743 ms) | [static-gates.json](static-gates.json) |
| Backend TypeScript (`test`) | `BASELINE` | 0 errors in new tests; 2 pre-existing `pari` errors | [static-gates.json](static-gates.json) |
| Backend TypeScript (`test-federation`) | `PASS` | 0 errors (325 ms) | [static-gates.json](static-gates.json) |
| Backend ESLint & `baseline-contract.ts` ESLint | `PASS` | 0 errors (5,921 ms + 2,766 ms) | [static-gates.json](static-gates.json) |
| Mastodon Compat Typecheck & ESLint | `PASS` | 0 errors (923 ms + 841 ms) | [static-gates.json](static-gates.json) |
| AGPL SPDX Header Gate | `PASS` | `SPDX: OK` across 2,716 files | [static-gates.json](static-gates.json) |
| Database Migrations & Schema Diff | `PASS` | 366 migrations applied cleanly; pending DDL 0 (`pgroongaAvailable: true`) | [migrations-results.json](migrations-results.json) |
| `@pari/mastodon-compat` Suite (Memory & PG) | `PASS` | Memory 179 pass / 11 skip (0 fail); PG 190 / 190 pass | [mastodon-compat-results.json](mastodon-compat-results.json) |
| Backend Unit Tests (excl. Meilisearch) | `BASELINE` | 147 / 152 files pass (1,399 pass, 13 pre-existing fail, 26 pending); `sqlPgroonga` `VERIFIED` | [unit-results.json](unit-results.json) |
| Full Backend E2E Suite (excl. Meilisearch) | `BASELINE` | 32 / 35 files pass (235 describe blocks; 1,333 pass, 72 pre-existing fail, 22 skipped or pending) | [e2e-results.json](e2e-results.json) |
| Behavior Contract E2E (`baseline-contract.ts`) | `PASS` | 5 / 5 real HTTP/WS contracts pass; deterministic MiAuth mutation caught (`exit 1`) | [e2e-results.json](e2e-results.json), [lever-proof.json](lever-proof.json) |
| OpenAPI 3.1.0 Contract Inventory | `PASS` | 443 endpoint paths, 467 operations, 70 schemas (`sha256: bdcf5a9e9e...`) | [openapi-manifest.json](openapi-manifest.json) |
| TLA+ Bounded Model Checking & Real-Code Replay | `FINDING` | 6 concurrency invariants violated and reproduced in real code; `NoRevokedWsSurvives` and both `NoDeadlock` checks hold; WS mutation caught (`exit 1`) | [tla-results.json](tla-results.json), [tla-replay.json](tla-replay.json), [lever-proof.json](lever-proof.json) |
| Live Backend Verification Skill (`verify-misskey-backend`) | `PASS` | Isolated boot, `doctor`, HTTP/WS/PG journeys, Mastodon compat, 24 proof files preserved, clean teardown | [verify-skill-proof.json](verify-skill-proof.json), [verify-evidence](verify-evidence) |
| Streaming & Timeline Microbenchmarks | `PASS` | `benchmark:0` 0.170 ms, `unsubscribed` 0.162 ms, `broadcast` 0.776 ms, `timeline` 14.104 ms | [bench-streaming.json](bench-streaming.json), [bench-timeline.json](bench-timeline.json) |
| Test Suite Behavior vs Mock Audit | `PASS` | 199 files, 2,259 tests (`92` behavior-heavy, `11` mixed, `96` mock-heavy) | [test-audit.json](test-audit.json) |
| Meilisearch Fulltext & Docker Federation (`test:fed`) | `EXCLUDED` / `SKIPPED` | Meilisearch excluded by request; `test:fed` requires `docker compose` | [meta.json](meta.json) |

## 2. Pre-Existing Failing Tests vs Behavior Contract Baseline

The 8 upstream failing test files on `pari` (`5bb7004af8`) fall into three concrete causes documented in [BLAST_RADIUS.md](BLAST_RADIUS.md).

| File | Suite | Failures | Root Cause on `pari` |
| --- | --- | ---: | --- |
| [DeleteAccountProcessorService.test.ts](../../packages/backend/src/queue/processors/DeleteAccountProcessorService.test.ts) | Unit | 1 | Calls legacy `cache.onMessage`, which `pari` replaced with `subscribeInternalEvent(..., onInternalEvent)`. |
| [test/unit/misc/cache.ts](../../packages/backend/test/unit/misc/cache.ts) | Unit | 4 | Asserts pre-versioned `redisClient.get` call counts, whereas `RedisKVCache` now also reads `versionKey`. |
| [test/unit/UserFollowingService.ts](../../packages/backend/test/unit/UserFollowingService.ts) | Unit | 5 | Mocks `userFollowingsCache.delete` returning `undefined`, failing `.catch(() => {})` calls at lines 260 and 368. |
| [test/unit/entities/UserEntityService.ts](../../packages/backend/test/unit/entities/UserEntityService.ts) | Unit | 1 | Prior `pack()` calls populate `userBlockingCache` with an empty `Set`, then `block()` inserts directly into DB without invalidation and leaves a stale empty cache on line 320. |
| [test/unit/SigninWithPasskeyApiService.ts](../../packages/backend/test/unit/SigninWithPasskeyApiService.ts) | Unit | 2 | Mocked passkey users omit `approved: true`, triggering `pari` approval check (`approved === false` -> 403). |
| [test/e2e/users.ts](../../packages/backend/test/e2e/users.ts) | E2E | 70 | Exact object assertions miss `pendingReceivedFollowRequestsCount: 0` added to `MeDetailed`. |
| [test/e2e/antennas.ts](../../packages/backend/test/e2e/antennas.ts) | E2E | 1 | Deleted-user `post()` calls fail with `YOUR_ACCOUNT_DELETED` (`28d7a96830`), returning `undefined` from `post()` and throwing on `s.id` at line 717. |
| [test/e2e/mastodon-api.ts](../../packages/backend/test/e2e/mastodon-api.ts) | E2E | 1 | `POST /api/v1/statuses/:id/reblog` sets `reblogged: true` on `status.reblog` instead of outer wrapper `boosted.reblogged`. |

In contrast, [packages/backend/test/e2e/baseline-contract.ts](../../packages/backend/test/e2e/baseline-contract.ts) tests 5 observable HTTP and WebSocket contracts end to end and passes `5 / 5`.
To prove the suite cannot pass falsely when behavior breaks, temporarily removing `fetched: true` on MiAuth session claim caused Contract 1 to catch 2 `ok: true` responses (`exitCode = 1`) before reverting cleanly ([lever-proof.json](lever-proof.json)).

## 3. Formal Verification (TLA+) Findings and Statecharts

Model checking ran with `tlc2.TLC` (`-workers 1 -cleanup`) over two bounded specs in [.claude/skills/verify-backend-invariants-tla/spec/](../../.claude/skills/verify-backend-invariants-tla/spec/).

### Model 1 (`CacheAuthInvalidation.tla`, 224 distinct states, 549 generated)

```mermaid
---
title: "Misskey backend token cache, WebSocket auth, and Redis KV write paths"
---
stateDiagram-v2
  direction LR
  state "Legend" as legend {
    lg0: StaleBug
    lg1: Breaks NoDeletedUserResurrectedInTokenCache or NoRevokedNativeTokenCached or NoStaleRedisOverwrite
    lg2: Path to the NoDeletedUserResurrectedInTokenCache or NoRevokedNativeTokenCached or NoStaleRedisOverwrite bug
  }
  class lg0 pink
  class lg1 breaks
  class lg2 bugPath
  state "At the same time" as all {
    state "Auth" as r0 {
      s0: Token active
      s1: Token rotated
      s2: Deleted and evicted
      s3: Revoked token cached
      s4: Deleted user cached
      [*] --> s0
      s0 --> s1: workers clear old token and close stream
      s0 --> s2: workers clear deleted user and close stream
      s1 --> s3: profile update writes cache
      s1 --> s2: workers clear deleted user and close stream
      s2 --> s4: profile update writes cache
      s3 --> s2: workers clear deleted user and close stream
      s4 --> s2: workers clear old token and close stream
    }
    --
    state "RedisKV" as r1 {
      s5: KV clean
      s6: KV fetch pending
      s7: Stale KV overwrite
      [*] --> s5
      s5 --> s6: cache miss begins loading
      s6 --> s5: slow miss commits value
      s6 --> s7: slow miss commits value
    }
  }
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s1 bugPath
  class s2 bugPath
  class s3 pink
  class s3 breaks
  class s3 bugPath
  class s4 pink
  class s4 breaks
  class s4 bugPath
  class s5 bugPath
  class s6 bugPath
  class s7 pink
  class s7 breaks
  class s7 bugPath
```

- `TypeOK` (`224` states) and `NoDeadlock` hold.
- `NoRevokedWsSurvives` holds (`224` states). When `userTokenRegenerated` or `userChangeDeletedState` fires, `StreamingApiServerService` terminates the open WebSocket (`closed = true`, `readyState = 3`). Temporarily removing the `userTokenRegenerated` check caused [replay-invariants.mjs](../../.claude/skills/verify-backend-invariants-tla/scripts/replay-invariants.mjs) to fail with exit code `1` ([lever-proof.json](lever-proof.json)).
- `NoRevokedNativeTokenCached` (`VIOLATED`, 4 steps). Step 1 opens with `tokenCache = T1_active` and `dbToken = T1`. Step 2 runs `StartLocalUserUpdate` reading `T1`. Step 3 runs `RegenerateToken` setting `dbToken = T2`. Step 4 runs `ProcessRegenerateEvent` clearing `tokenCache = none` and closing the socket. Step 5 runs `FinishLocalUserUpdate`, writing stale `T1_active` back into `tokenCache`.
- `NoDeletedUserResurrectedInTokenCache` (`VIOLATED`, 4 steps). Step 2 runs `StartLocalUserUpdate` reading `dbDeleted = FALSE`. Step 3 sets `dbDeleted = TRUE` via `DeleteAccount`. Step 4 evicts caches via `ProcessDeleteEvent`. Step 5 finishes `FinishLocalUserUpdate`, putting the pre-delete snapshot back into `localUserByNativeTokenCache`.
- `NoStaleRedisOverwrite` (`VIOLATED`, 3 steps). Step 2 (`StartRedisFetch`) reads missing `versionKey` (`'0'`). Step 3 (`RedisDirectSet`) writes `v1_fresh` to `dataKey` without updating `versionKey`. Step 4 (`FinishRedisFetch`) runs `casSetRedisVersionedKey` with expected `'0'` and overwrites `dataKey` with `v0_stale`.

### Model 2 (`BlockFollowExclusion.tla`, 244 distinct states, 555 generated)

```mermaid
---
title: "Misskey backend block, follow, and unfollow concurrency"
---
stateDiagram-v2
  state "Legend" as legend {
    lg0: Violated
    lg1: Breaks BlockExcludesFollowing or FollowCounterExact or FollowCounterNonNegative
    lg2: Breaks FollowCounterExact in some cases
    lg3: Path to the BlockExcludesFollowing or FollowCounterExact or FollowCounterNonNegative bug
  }
  class lg0 pink
  class lg1 breaks
  class lg2 mayBreak
  class lg3 bugPath
  s0: Following active
  s1: Not following
  s2: Blocked cleanly
  s3: Blocked while following
  s4: Negative follower count
  [*] --> s0
  s0 --> s0: unfollow sees relation
  s0 --> s1: block clears follow or unfollow deletes relation
  s1 --> s1: follow passes block check or unfollow deletes relation
  s1 --> s2: block saves record
  s1 --> s0: follow saves record
  s2 --> s3: follow saves record
  s0 --> s3: block saves record
  s1 --> s4: unfollow subtracts counter
  s2 --> s2: unfollow deletes relation
  s2 --> s4: unfollow subtracts counter
  s4 --> s0: follow saves record
  s3 --> s2: unfollow deletes relation
  s4 --> s3: follow saves record or block saves record
  s0 --> s4: unfollow subtracts counter or block clears follow
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  classDef mayBreak fill:#fff3e6,stroke:#e8730c,stroke-width:2.5px,color:#b85a06
  class s0 mayBreak
  class s0 bugPath
  class s1 bugPath
  class s2 bugPath
  class s3 pink
  class s3 breaks
  class s3 bugPath
  class s4 pink
  class s4 breaks
  class s4 bugPath
```

- `TypeOK` (`244` states) and `NoDeadlock` hold.
- `BlockExcludesFollowing` (`VIOLATED`, 4 steps). Step 2 runs `BlockUnfollowStep` clearing the follow (`followersCount = 0`). Step 3 runs `FollowCheckNotBlocked` while `dbBlocked = FALSE`. Step 4 commits `BlockInsertStep` (`dbBlocked = TRUE`). Step 5 commits `FollowInsertRow`, leaving `dbBlocked = TRUE` and `dbFollowing = TRUE`.
- `FollowCounterNonNegative` (`VIOLATED`, 4 steps) and `FollowCounterExact` (`VIOLATED`, 5 steps). Step 2 (`Unfollow1Find`) reads the follow row. Step 3 (`BlockUnfollowStep`) deletes the follow and sets `followersCount = 0`. Steps 4 and 5 execute `Unfollow1Delete` and `Unfollow1Decrement` unconditionally without checking deleted row count, driving `followersCount` to `-1`.

Real-code replay ([tla-replay.json](tla-replay.json)) reproduced all four finding groups (`authenticate(T1)` returning revoked `T1`, `authenticate(T1)` returning `isDeleted = false`, cross-worker Redis `v0_stale` overwrite, `dbBlocked = true && dbFollowing = true`, and `followersCount = -1`) and passed `NoRevokedWsSurvives`.

## 4. Live Backend Verification Skill Proof

[verify-misskey-backend](../../.claude/skills/verify-misskey-backend/SKILL.md) drives a real isolated backend server via [control-backend.mjs](../../.claude/skills/verify-misskey-backend/scripts/control-backend.mjs) across ephemeral PostgreSQL, Redis, HTTP APIs, WebSocket streaming, Mastodon endpoints, and direct PG row inspection.
Execution proof in [verify-skill-proof.json](verify-skill-proof.json) preserved 24 scrubbed artifacts under [verify-evidence](verify-evidence) (`launchedAndDrainedCleanly: true`, `evidenceSurvivesCleanup: true`, zero process leaks after cleanup).

## 5. Microbenchmark Readings (Explain the Number)

Microbenchmarks ran with Node `v26.13.1` (`--expose-gc`) on isolated local services using [packages/backend/test/performance/benchmark.ts](../../packages/backend/test/performance/benchmark.ts).

- **Streaming router benchmark (`samples=3`, `size=100`, `iterations=200`)** measured three isolated synthetic dispatch paths. `benchmark:0` completed 200 iterations at a `0.170 ms` median, `unsubscribed` completed at `0.162 ms`, and `broadcast` completed at `0.776 ms`. All three samples recorded `0` GC events and `1.0` event loop utilization inside a synchronous JS dispatch loop, meaning cost scales with channel fan-out listener count rather than network I/O.
- **Timeline query benchmark (`samples=3`, `size=1000`, `iterations=50`, `pageSize=20`)** pushed 1,000 generated note IDs into local Redis (`list:localTimeline`) and exercised `FanoutTimelineEndpointService.getMiNotes` with `useDbFallback: false` and an in-memory `Map` stub (`packages/backend/test/performance/benchmark.ts#L154-L194`), measuring Redis slicing, timeline ordering, and entity lookup overhead without PostgreSQL SQL queries. Median duration across the three runs was `14.104 ms` (`14.104 ms`, `13.932 ms`, `14.196 ms`), with CPU time around `11.1 ms`, event loop utilization `~0.77`, `0` GC pauses, and `+13.22 MB` heap growth on sample 1 (`67.22 MB` to `80.45 MB`).

Absolute numbers depend on local laptop hardware and single-process Redis loopback timing.
Use these readings only for relative before/after comparisons on the same machine, never as production SLA targets.

## 6. Bounds, Exclusions, and Maintenance Pointers

- **Meilisearch excluded:** Search unit runs filtered out `meilisearch` tests and only verified `sqlLike` and `sqlPgroonga`. Isolated runtime configs omit Meilisearch settings.
- **Docker federation skipped:** `test:fed` requires multi-container `docker compose` orchestration and was skipped. Typechecking (`backendTscFederation`) passed.
- **Zero production edits:** Formal findings remain documented findings on `pari` until fixed intentionally on a dedicated fix branch.

Run these relative commands from the repository root to reproduce any check.

```sh
# 1. Run full backend baseline (static, migrations, compat, unit excl. Meilisearch, e2e, openapi, bench, audit, TLA+)
node scripts/backend-baseline.mjs --mode all --out baseline/pari.8

# 2. Run behavior-only E2E contracts against isolated PG/Redis
node scripts/backend-baseline.mjs --mode contract

# 3. Run TLC model checker and real-code concurrency replay
node .claude/skills/verify-backend-invariants-tla/scripts/run-tla.mjs --json baseline/pari.8/tla-results.json
node .claude/skills/verify-backend-invariants-tla/scripts/replay-invariants.mjs --json baseline/pari.8/tla-replay.json

# 4. Run privacy and shipping gates against pari
node scripts/lib/privacy-guard.mjs --base pari
node scripts/check-shipping.mjs --base pari
```

Use external maintainer commands `/maintain-formal-verification-skill` and `/maintain-verification-skill` (user-scoped maintenance workflows outside this repository) along with `/statechart` when updating `.claude/skills/verify-backend-invariants-tla/` or `.claude/skills/verify-misskey-backend/` after changes to covered backend services, API routes, or Mastodon gateway behavior.
