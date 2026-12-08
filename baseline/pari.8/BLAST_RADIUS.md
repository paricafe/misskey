# Blast Radius and Risk Analysis (`2026.11.1-pari.8`)

This document states the safety boundary of branch `baseline-pari-backend-tla` and the blast radius of concurrency findings and test drifts measured on `pari` (`5bb7004af8`).
No production code, locale catalog, or release changelog entry was modified.

## 1. Branch Change Safety Fact

The single safety fact guaranteeing this baseline cannot break production or leak host state is that all production directories (`packages/backend/src`, `packages/mastodon-compat/src`, `locales`, `CHANGELOG.md`) and `.config/*` remain byte-identical to `pari` (`5bb7004af8`), while every verification harness launches PostgreSQL, Redis, and Misskey inside ephemeral `os.tmpdir()` directories on private loopback ports and cleans up by spawned PID only.

Direct verification commands confirming zero production drift and zero host leakage are listed below.

```sh
git diff pari -- packages/backend/src packages/mastodon-compat/src locales CHANGELOG.md .config
node scripts/lib/privacy-guard.mjs --base pari
node scripts/check-shipping.mjs --base pari
```

## 2. Blast Radius of Confirmed `pari` (`5bb7004af8`) Concurrency Findings

Two bounded TLA+ specifications (`spec/CacheAuthInvalidation.tla` with 224 distinct states and `spec/BlockFollowExclusion.tla` with 244 distinct states) model-checked cache/auth invalidation and block/follow transitions.
Six safety invariants fail in TLC, and one safety invariant holds.
All findings and the holding invariant replay deterministically against the real compiled TypeScript classes via [replay-invariants.mjs](../../.claude/skills/verify-backend-invariants-tla/scripts/replay-invariants.mjs), with evidence in [tla-replay.json](tla-replay.json).

| Finding / Invariant | Status | Source Location | Trigger Interleaving | Production Impact & Likelihood |
| --- | --- | --- | --- | --- |
| `NoRevokedNativeTokenCached` | `VIOLATED` (4 steps) | [CacheService.ts](../../packages/backend/src/core/CacheService.ts#L207-L246), [CacheService.ts](../../packages/backend/src/core/CacheService.ts#L262-L269) | An async `localUserUpdated` handler reads `usersRepository` before `i/regenerate-token` commits, then `userTokenRegenerated` evicts `T1`, then the slow `localUserUpdated` handler finishes and writes old user snapshot `T1` back into `localUserByNativeTokenCache`. | High severity, low-to-medium likelihood under concurrent profile update and token rotation. A revoked native token remains valid in worker RAM for up to 5 minutes (`MemoryKVCache` TTL). |
| `NoDeletedUserResurrectedInTokenCache` | `VIOLATED` (4 steps) | [CacheService.ts](../../packages/backend/src/core/CacheService.ts#L207-L246), [DeleteAccountService.ts](../../packages/backend/src/core/DeleteAccountService.ts#L98-L109) | An async `localUserUpdated` handler reads `isDeleted: false` before `DeleteAccountService` marks the row deleted and emits `userChangeDeletedState`. After `userChangeDeletedState` clears `localUserByNativeTokenCache`, the stale `localUserUpdated` call writes the non-deleted snapshot back. | High severity, low likelihood during account deletion races. Subsequent `AuthenticateService.authenticate(T1)` returns `isDeleted: false` until memory cache expiry. |
| `NoStaleRedisOverwrite` | `VIOLATED` (3 steps) | [cache.ts](../../packages/backend/src/misc/cache.ts#L117-L133), [cache.ts](../../packages/backend/src/misc/cache.ts#L169-L182) | Worker A starts `fetchAndCache`, captures `startVersion` (missing version key defaults to `'0'`), and stalls on `fetcher`. Worker B calls `RedisKVCache.set(k, v1_fresh)`, writing `dataKey` directly without updating `versionKey`. Worker A resumes and runs `casSetRedisVersionedKey`, seeing unchanged `versionKey` and overwriting `dataKey` with `v0_stale`. | Medium severity, medium likelihood in multi-worker clusters sharing `userBlockingCache`, `userFollowingsCache`, `userMutingsCache`, or `userProfileCache`. Fresh cache writes silently regress to pre-mutation values until TTL expiry. |
| `BlockExcludesFollowing` | `VIOLATED` (4 steps) | [UserBlockingService.ts](../../packages/backend/src/core/UserBlockingService.ts#L64-L85), [UserFollowingService.ts](../../packages/backend/src/core/UserFollowingService.ts#L122-L220) | Request B calls `follow()` and passes `checkBlocked` while `block()` is unfollowing before inserting the `blocking` row. `block()` inserts the blocking row, then `follow()` executes `insertFollowingDoc` without a transaction or database lock. | Medium severity, low likelihood requiring narrow follow/block overlap. Leaves `dbBlocked = true` alongside an active `dbFollowing = true` row (`follow` can coexist with `blocking`). |
| `FollowCounterNonNegative` and `FollowCounterExact` | `VIOLATED` (4 and 5 steps) | [UserFollowingService.ts](../../packages/backend/src/core/UserFollowingService.ts#L341-L404) | `unfollow()` queries an existing follow row and then deletes it without checking `delete().affected`, calling `decrementFollowing` unconditionally. When a concurrent `block()` or second `unfollow()` already deleted and decremented first, both calls subtract 1 from `followersCount` and `followingCount`. | Medium severity, low likelihood under rapid double-unfollow or concurrent unfollow and block. Drives persisted DB `followersCount` below zero (`-1` reproduced in real code). |
| `NoRevokedWsSurvives` | `HOLDS` (224 states) | [StreamingApiServerService.ts](../../packages/backend/src/server/api/StreamingApiServerService.ts#L125-L130) | Any `userTokenRegenerated`, `accessTokenRevoked`, `userChangeSuspendedState`, or `userChangeDeletedState` internal event fires on `authorization:<user.id>`. | Cleared risk. Streaming server immediately calls `invalidate()` and closes the WebSocket (`readyState = 3`), confirmed in both TLC and live/replay proofs plus mutation testing. |

Cheapest deterministic reproduction of all formal findings against `pari` source classes runs in under 2 seconds.

```sh
node .claude/skills/verify-backend-invariants-tla/scripts/replay-invariants.mjs
```

## 3. Blast Radius of Pre-Existing `pari` Test Drifts and Contract Mismatches

Running the pre-existing `pari` suites without edits surfaced 5 failing unit test files (13 tests), 2 `tsc -p test` file errors, and 3 failing E2E files (72 tests).
Classifying each failure by root cause separates harmless white-box mock drift from one real compatibility bug.

| Category | Failing Tests | Evidence Location | Production Blast Radius |
| --- | --- | --- | --- |
| Implementation-coupled unit mock/assert drift | `DeleteAccountProcessorService.test.ts` (1 fail), `test/unit/misc/cache.ts` (4 fail), `test/unit/UserFollowingService.ts` (5 fail), `test/unit/entities/UserEntityService.ts` (1 fail), `test/unit/SigninWithPasskeyApiService.ts` (2 fail) | [DeleteAccountProcessorService.test.ts](../../packages/backend/src/queue/processors/DeleteAccountProcessorService.test.ts#L46), [cache.ts](../../packages/backend/test/unit/misc/cache.ts#L58), [UserFollowingService.ts](../../packages/backend/src/core/UserFollowingService.ts#L260), [UserEntityService.ts](../../packages/backend/src/core/entities/UserEntityService.ts#L203-L204), [SigninWithPasskeyApiService.ts](../../packages/backend/src/server/api/SigninWithPasskeyApiService.ts#L158) | Zero production outage. Tests break because `pari` replaced `cache.onMessage` with `onInternalEvent`, added Redis `versionKey` gets and `.catch(() => {})` on `userFollowingsCache.delete`, added `user.approved === false` checks, and cached `userBlockingCache` earlier via `service.pack(who, me)` before `block()` bypassed cache invalidation with a raw DB insert (leaving a stale empty `Set`). |
| Baseline TypeScript test-config errors | 2 TS errors under `tsc -p test --noEmit` | [CustomEmojiService.catalog.test.ts](../../packages/backend/src/core/CustomEmojiService.catalog.test.ts#L111), [UserEntityService.test.ts](../../packages/backend/src/core/entities/UserEntityService.test.ts#L346) | Zero production runtime impact (`backendTscSrc` has 0 errors, and CI marks test typecheck `continue-on-error: true`). |
| Intentional schema/auth change breaking old E2E assertions | `test/e2e/users.ts` (70 fail), `test/e2e/antennas.ts` (1 fail) | [UserEntityService.ts](../../packages/backend/src/core/entities/UserEntityService.ts#L507), [antennas.ts](../../packages/backend/test/e2e/antennas.ts#L526-L532), [ApiCallService.ts](../../packages/backend/src/server/api/ApiCallService.ts#L415-L421) | Expected `pari` behavior changes. `MeDetailed` serialization gained `pendingReceivedFollowRequestsCount: 0` (breaking strict deep-equal snapshots in `users.ts`). In `antennas.ts`, fixture calls to `post()` as deleted users fail in `ApiCallService` with `YOUR_ACCOUNT_DELETED` (`28d7a96830`), returning `undefined` from [utils.ts](../../packages/backend/test/utils.ts#L150) and throwing on `s.id` at line 717 before `notes/show`. |
| Real Mastodon compat response mismatch | `test/e2e/mastodon-api.ts` (1 fail) | [routes.ts](../../packages/mastodon-compat/src/routes.ts#L427-L428), [mastodon-api.ts](../../packages/backend/test/e2e/mastodon-api.ts#L192) | Minor Mastodon client UX risk. Calling `POST /api/v1/statuses/:id/reblog` returns `status.reblog.reblogged: true` while leaving outer wrapper `boosted.reblogged` set from `note.myRenoteId` (`false`), failing the E2E assertion `assert.equal(boosted.reblogged, true)`. |
