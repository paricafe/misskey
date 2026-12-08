---
name: verify-cache-invalidation-tla
description: Formally model-check `CacheService`, `MemoryKVCache`, and `AuthenticateService` native-token and suspension cache invalidation in TLA+ (TLC) and replay counterexamples against real backend code. Use whenever editing `CacheService.ts`, `misc/cache.ts`, `AuthenticateService.ts`, or token revocation, suspension, or account deletion cache logic.
---

# Verify auth cache invalidation (TLA+)

Model-check the interaction between concurrent native-token auth lookups, `MemoryKVCache.fetch` writes, internal user-update events, token rotation, account suspension, and hard account deletion in `packages/backend/src/`.

## Property and harm

- **Promise:** After a user's native token rotates, their account is suspended, or their account is deleted, and all in-flight auth lookups and internal cache events settle, no worker's L1 auth cache retains the revoked token, a stale active snapshot of that suspended user, or any cached token for the deleted user.
- **Harm:** A revoked native token keeps authenticating API and WebSocket requests, a suspended user bypasses suspension checks, or a deleted user keeps authenticating for up to the 5-minute L1 `MemoryKVCache` TTL.

## Coverage record and sync commit

- **Last confirmed in sync at commit:** `a999470c8a56211ab30434a229fa307630a9357b` (`2026.12.0-beta.1` on `develop`)
- **Covered files and functions:**
  - `packages/backend/src/core/CacheService.ts`: `onMessage` (`userChangeSuspendedState`, `userChangeDeletedState`, `remoteUserUpdated`, `localUserUpdated`, `userTokenRegenerated`), `localUserByNativeTokenCache`, `localUserByIdCache`
  - `packages/backend/src/misc/cache.ts`: `MemoryKVCache.set`, `MemoryKVCache.get`, `MemoryKVCache.delete`, `MemoryKVCache.fetch`
  - `packages/backend/src/server/api/AuthenticateService.ts`: `authenticate` (native token lookup via `localUserByNativeTokenCache.fetch`)

Check whether a pending change touches covered code:

```sh
git diff --stat a999470c8a56211ab30434a229fa307630a9357b -- \
  packages/backend/src/core/CacheService.ts \
  packages/backend/src/misc/cache.ts \
  packages/backend/src/server/api/AuthenticateService.ts
```

## Tool choice and scope

- **Tool:** TLA+ with the TLC model checker (`tla2tools 1.7.4` via `mise` / Java), paired with a live TypeScript counterexample replay (`replay-auth-race.ts`) bundled via `rolldown` against real `CacheService` and `AuthenticateService`. Event interleavings between async DB reads and synchronous Redis pubsub handlers are small finite state spaces where TLC exhaustively checks every step order at low cost.
- **Bounds and assumptions:** Models one local user with two native tokens (`"t1"`, `"t2"`), at most one concurrent `AuthenticateService.authenticate("t1")` DB lookup, one `localUserUpdated` event, one `userTokenRegenerated` event, one `SuspendUser` transition, and one `DeleteUserHard` transition, single worker L1 cache, and no 5-minute TTL expiration timer. Does not cover app access tokens (`accessTokensRepository.findOne`), multi-worker Redis L2 `RedisKVCache` races, or `POST /api/miauth/:session/check` TOCTOU races.

## Running the check

1. Run the TLA+ model checker and live TypeScript replay:

```sh
PATH="$(mise where node@26.13.1)/bin:$PATH" \
  node .claude/skills/verify-cache-invalidation-tla/scripts/run-tla.mjs --with-replay
```

2. Visualize and inspect every invariant result and shortest bug path using the `/statechart` skill on `.claude/skills/verify-cache-invalidation-tla/spec/CacheAuthInvalidation.tla`, `.claude/skills/verify-cache-invalidation-tla/spec/CacheAuthInvalidation.cfg`, and `.claude/skills/verify-cache-invalidation-tla/spec/CacheAuthInvalidation.view.mjs`, writing `--out` to a scratch directory outside the repo.

3. Replay the counterexamples directly against real `CacheService` and `AuthenticateService`:

```sh
PATH="$(mise where node@26.13.1)/bin:$PATH" \
  node .claude/skills/verify-cache-invalidation-tla/scripts/replay-auth-race.mjs
```

## Interpreting results (bug vs modeling error)

- **`NoOldTokenAfterSoloRotation`:** Expected **PASS** on `develop`. Verifies that a solo `userTokenRegenerated` event without overlapping concurrent reads/events deletes `oldToken` and populates `newToken`. If this fails, check `CacheService.ts:172-177`.
- **`NoStaleFetchResurrectionAfterInvalidation`:** Currently **FAILS** on `develop` (`AuthFetchReadT1 -> RotateTokenStart -> RotateTokenCommit -> AuthFetchCommitT1`). Exposes the missing in-flight fetch cancellation/epoch check in `MemoryKVCache.fetch` (`packages/backend/src/misc/cache.ts:273-291`): `MemoryKVCache.delete` only deletes the map entry, so an in-flight `authenticate(oldToken)` DB lookup resolves afterward and writes `oldToken` back into L1 cache.
- **`NoRevokedOrStaleAuthAfterQuiescence`:** Currently **FAILS** on `develop` via three distinct real bugs:
  1. In-flight `AuthFetch` resurrection described above (`misc/cache.ts:273-291`).
  2. Stale `localUserUpdated` write-back (`CacheService.ts:149,166`): `localUserUpdated` awaits `findOneBy({ id })` and later unconditionally runs `localUserByNativeTokenCache.set(user.token!, user)`, resurrecting a revoked token or overwriting `isSuspended: true` back to `false`.
  3. Hard deletion omission (`CacheService.ts:150-158`): when `findOneBy` returns `null` after physical account deletion (`userChangeDeletedState`), `CacheService` deletes `userByIdCache` and `localUserByIdCache`, but never deletes `localUserByNativeTokenCache`.
- **Distinguishing bugs from modeling errors:** Never trust a TLC counterexample without replaying it. Run `replay-auth-race.mjs` against real `CacheService` and `AuthenticateService`. If a scenario reproduces in real code, it is a confirmed bug. If it does not reproduce, the TLA+ model omitted a guard or allowed an unreachable transition; fix the model before reporting.

## Updating the verification after code changes

When an intended change modifies how `CacheService`, `MemoryKVCache`, or `AuthenticateService` synchronize cache reads, writes, or invalidations:

1. Update `.claude/skills/verify-cache-invalidation-tla/spec/CacheAuthInvalidation.tla`, `.cfg`, and `.view.mjs` so every action and guard stays true to the TypeScript code.
2. Re-run `run-tla.mjs --with-replay` and `/statechart` (to an external scratch `--out` directory) and update `replay-auth-race.ts` if constructor or method contracts changed.
3. Confirm every updated invariant can fail against a scratch broken variant before trusting a pass.
4. Only after confirming the model and code agree, update **Last confirmed in sync at commit** above to the new commit SHA.

## Recommended next formal verification targets

1. **`POST /api/miauth/:session/check` TOCTOU (`ApiServerService.ts:172-192`):** Concurrent requests can read `token.fetched === false` before the un-awaited `accessTokensRepository.update(token.id, { fetched: true })` completes, allowing multiple clients to claim the same session token.
2. **`RedisKVCache.set` vs `fetch` / `refresh` (`misc/cache.ts:35-100`):** Two concurrent workers refreshing and writing `userProfileCache` or `userFollowingsCache` can interleave reads and non-atomic `redisClient.set` writes so an older DB snapshot overwrites a newer update.
