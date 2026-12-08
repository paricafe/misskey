---
name: verify-backend-invariants-tla
description: Use whenever editing `packages/backend/src/core/CacheService.ts`, `packages/backend/src/misc/cache.ts`, `packages/backend/src/server/api/AuthenticateService.ts`, `packages/backend/src/server/api/StreamingApiServerService.ts`, `packages/backend/src/server/api/endpoints/i/regenerate-token.ts`, `packages/backend/src/core/DeleteAccountService.ts`, `packages/backend/src/core/UserBlockingService.ts`, or `packages/backend/src/core/UserFollowingService.ts`. Formally model-checks token/cache invalidation and block/follow exclusion invariants with TLA+ (TLC) and replays traces against live repository code.
---

# Verify Backend Invariants (TLA+)

This skill guards two high-cost concurrency promises in `packages/backend` using bounded TLA+ models checked by TLC and deterministic TypeScript replay scripts against real repository classes. Meilisearch is explicitly excluded.

## Coverage & Sync Commit

- **Sync commit:** `5bb7004af8` (branch `pari`, version `2026.11.1-pari.8`)
- Advance the sync commit only after confirming both the TLA+ specifications and the replay harness match any code changes in the covered files below.

### Covered files and symbols

1. **Model 1 — `spec/CacheAuthInvalidation.tla`** (`spec/CacheAuthInvalidation.cfg`, `spec/CacheAuthInvalidation.view.mjs`)
   - `../../../packages/backend/src/core/CacheService.ts`: `localUserByNativeTokenCache`, `onInternalEvent` (`localUserUpdated`, `userChangeDeletedState`, `userTokenRegenerated`), `deleteNativeTokenCacheByUserId`
   - `../../../packages/backend/src/misc/redis-pubsub-bus.ts`: `subscribeInternalEvent`
   - `../../../packages/backend/src/misc/cache.ts`: `MemoryKVCache`, `RedisKVCache.set`, `RedisKVCache.fetchAndCache`, `casSetRedisVersionedKey`
   - `../../../packages/backend/src/server/api/AuthenticateService.ts`: `authenticate`
   - `../../../packages/backend/src/server/api/endpoints/i/regenerate-token.ts`: token rotation + `userTokenRegenerated`
   - `../../../packages/backend/src/core/DeleteAccountService.ts`: `deleteAccount` + `userChangeDeletedState`
   - `../../../packages/backend/src/server/api/StreamingApiServerService.ts`: `attach` WebSocket `authorization:{userId}` invalidation listeners

2. **Model 2 — `spec/BlockFollowExclusion.tla`** (`spec/BlockFollowExclusion.cfg`, `spec/BlockFollowExclusion.view.mjs`)
   - `../../../packages/backend/src/core/UserBlockingService.ts`: `block`
   - `../../../packages/backend/src/core/UserFollowingService.ts`: `follow`, `insertFollowingDoc`, `unfollow`, `decrementFollowing`

## Check Your Change

If `git diff <sync-commit>..HEAD` touches any file above, run both checks from the repository root:

```bash
node .claude/skills/verify-backend-invariants-tla/scripts/run-tla.mjs
node .claude/skills/verify-backend-invariants-tla/scripts/replay-invariants.mjs
```

Pass `--json <relative-path>` to either script to save a scrubbed, relative-path-only JSON report.

Also read every TLA+ result with the `/statechart` skill to view shortest counterexample paths and state diagrams in plain English.

## Recorded Findings vs Passing Properties (at `5bb7004af8`)

Do not weaken invariants or models to hide current codebase findings:

- **`NoRevokedNativeTokenCached` — FINDING (4 steps):** Concurrent `localUserUpdated` reads the old active token before `userTokenRegenerated` commits and evicts `T1`, then writes stale `T1` back into `localUserByNativeTokenCache`.
- **`NoDeletedUserResurrectedInTokenCache` — FINDING (4 steps):** Concurrent `localUserUpdated` reads `isDeleted: false` before `userChangeDeletedState` fires, then writes the non-deleted user back into `localUserByNativeTokenCache`.
- **`NoStaleRedisOverwrite` — FINDING (3 steps):** On cross-worker misses, `RedisKVCache.set` writes a fresh value without incrementing `versionKey`, allowing an in-flight `fetchAndCache` in another worker to overwrite Redis with a stale value via `casSetRedisVersionedKey`.
- **`BlockExcludesFollowing` — FINDING (4 steps):** `UserBlockingService.block` clears existing follows first, then inserts `blocking` outside a shared lock; a concurrent `UserFollowingService.follow` that passed `checkBlocked` earlier can still insert `following`.
- **`FollowCounterNonNegative` & `FollowCounterExact` — FINDING (4–5 steps):** `UserFollowingService.unfollow` deletes without checking `affected === 1`, so concurrent `unfollow` + `block` or duplicate `unfollow` decrements `followersCount` twice (allowing negative counts).
- **`NoRevokedWsSurvives` — HOLDS (verified & reproduced):** Active WebSocket sessions subscribed via `StreamingApiServerService` close immediately on `userTokenRegenerated` and `userChangeDeletedState`.

## Distinguishing Real Bugs from Modeling Errors

1. When TLC reports a violated invariant, trace the exact steps against the repository files listed above.
2. Execute `node .claude/skills/verify-backend-invariants-tla/scripts/replay-invariants.mjs` to replay the trace against actual TypeScript services.
3. If the counterexample fails to occur in real code (and the test setup did not distort concurrency), treat the TLA+ model step or precondition as inaccurate and refine the model rather than blaming the code.

## Scope, Bounds & Maintenance

- Both models are bounded to single-user / single-pair interactions (`<= 500` distinct states) to keep TLC and `/statechart` fast and exhaustive over those interleavings.
- Multi-hop ActivityPub federation retries, full-text search (Meilisearch is excluded), and storage-level PostgreSQL vacuum behavior are out of scope for these two specs.
- Use `/maintain-formal-verification-skill` to audit and update this skill after changes that touched covered files without re-running the checks.
