---
name: verify-cache-invalidation-tla
description: Formally model-check `CacheService`, `MemoryKVCache`, and `AuthenticateService` native-token and suspension cache invalidation in TLA+ (TLC) and replay counterexamples against real backend code. Use whenever editing `CacheService.ts`, `misc/cache.ts`, `AuthenticateService.ts`, or token revocation / account suspension cache logic.
---

# Verify Auth Cache Invalidation (TLA+)

Model-check the interaction between concurrent native-token auth lookups, internal user-update events, token rotation, and account suspension in `packages/backend/src/`.

## Property and Harm

- **Promise:** After a user's native token rotates or their account is suspended, and all in-flight auth lookups and internal cache events settle, no worker's L1 auth cache retains the revoked token or a stale active snapshot of that suspended user.
- **Harm:** A revoked native token keeps authenticating API/WebSocket requests, or a suspended user bypasses suspension checks for up to the 5-minute L1 `MemoryKVCache` TTL.

## Coverage Record & Sync Commit

- **Last confirmed in sync at commit:** `5bb7004af8c69d219aea6ecd831453c2b7c2c609` (`2026.11.1-pari.8`)
- **Covered files and functions:**
  - `packages/backend/src/core/CacheService.ts`: `onInternalEvent` (`localUserUpdated`, `userChangeSuspendedState`, `userChangeDeletedState`, `remoteUserUpdated`, `userTokenRegenerated`), `localUserByNativeTokenCache`, `localUserByIdCache`, `deleteNativeTokenCacheByUserId`
  - `packages/backend/src/misc/cache.ts`: `MemoryKVCache.set`, `MemoryKVCache.get`, `MemoryKVCache.delete`, `MemoryKVCache.fetch`, `MemoryKVCache.fetchAndCache`
  - `packages/backend/src/server/api/AuthenticateService.ts`: `authenticate` (native token lookup via `localUserByNativeTokenCache.fetch`)

Check whether a pending change touches covered code:

```sh
git diff --stat 5bb7004af8c69d219aea6ecd831453c2b7c2c609 -- \
  packages/backend/src/core/CacheService.ts \
  packages/backend/src/misc/cache.ts \
  packages/backend/src/server/api/AuthenticateService.ts
```

## Running the Check

1. Run the TLA+ model checker (`tla2tools 1.7.4` via `mise` / Java):

```sh
mise exec node@26.13.1 -- \
  node .claude/skills/verify-cache-invalidation-tla/scripts/run-tla.mjs
```

2. Visualize and inspect every invariant check and shortest bug path using the `/statechart` skill on `.claude/skills/verify-cache-invalidation-tla/spec/CacheAuthInvalidation.tla`, `.claude/skills/verify-cache-invalidation-tla/spec/CacheAuthInvalidation.cfg`, and `.claude/skills/verify-cache-invalidation-tla/spec/CacheAuthInvalidation.view.mjs` into an output directory outside the repo.

3. Replay the counterexample against the real TypeScript code (`CacheService` + `AuthenticateService`):

```sh
mise exec node@26.13.1 -- \
  node .claude/skills/verify-cache-invalidation-tla/scripts/replay-auth-race.mjs
```

## Interpreting Results (Bug vs Modeling Error)

- **`NoStaleFetchCommitAfterSyncDelete`:** Expected **PASS** on `pari.8`. Verifies that synchronous `MemoryKVCache.delete` (`this.pendingFetches.delete(key)`) blocks an in-flight `AuthenticateService.authenticate` DB read from writing a revoked or suspended token back into L1 cache. If this invariant fails, check whether `MemoryKVCache.delete` or `fetchAndCache` lost its `pendingFetches` identity check.
- **`NoRevokedOrStaleAuthAfterQuiescence`:** Currently **FAILS** on `pari.8` (`5bb7004af8`) and exposes a real race in `CacheService.onInternalEvent`:
  1. `localUserUpdated` arrives and calls `await this.userProfileCache.delete(body.id)` + `await this.usersRepository.findOneBy({ id })` (`CacheService.ts:211-212`), capturing the active `oldToken` snapshot.
  2. `userTokenRegenerated` synchronously deletes `oldToken` (`CacheService.ts:262-269`), or `userChangeSuspendedState` (sharing the same `async` branch at `CacheService.ts:207-247`) writes `isSuspended: true`.
  3. The earlier `findOneBy` resolves and runs `this.localUserByNativeTokenCache.set(user.token!, user)` (`CacheService.ts:241`), resurrecting the revoked token (or overwriting the suspended status back to active).
- **Distinguishing bugs from model errors:** Never trust a TLC counterexample on its own. Run `replay-auth-race.mjs` (one step per action against real `CacheService` and `AuthenticateService`). If a counterexample reproduces in real code, it is a confirmed bug. If it does not occur in real code, the TLA+ spec modeled an impossible transition or missed an existing guard; fix the model before reporting.

## Updating the Verification After Code Changes

When an intended refactor changes how `CacheService`, `MemoryKVCache`, or `AuthenticateService` synchronize cache writes and invalidations:

1. Update `.claude/skills/verify-cache-invalidation-tla/spec/CacheAuthInvalidation.tla` (and `.view.mjs` if actions/states changed) so every atomic step in the spec still maps 1:1 to an indivisible step in the real code.
2. Re-run `run-tla.mjs`, inspect via `/statechart`, and re-run `replay-auth-race.mjs`.
3. Only after confirming the model accurately reflects the updated code, update the **Last confirmed in sync at commit** SHA above to the new commit.

## Scope, Bounds, and Follow-Up Targets

- **Verified scope & bounds:** Single local user, two tokens (`t1 -> t2`), at most one async `localUserUpdated` event (`evSeq <= 1`), bounded `MemoryKVCache` L1 invalidation on a single worker process.
- **Left out:** Multi-worker Redis Pub/Sub ordering across hosts, `RedisKVCache` / `RedisSingleCache` Lua CAS writes (`CAS_SET_SCRIPT`), TTL expiration (`5m`), and `accessTokenRevoked` for third-party app tokens (`AuthenticateService` queries DB directly for app tokens).
- **Recommended second formal target:** `RedisKVCache.refresh()` / `set()` vs `CAS_SET_SCRIPT` in `packages/backend/src/misc/cache.ts` across two concurrent workers (`UserBlockingService.block` calls `.refresh()` without going through `casSetRedisVersionedKey` on `.set()`).
