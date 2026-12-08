# Refactor Blast Radius & Verification Guardrails (`2026.11.1-pari.8`)

Measured against commit `5bb7004af8c69d219aea6ecd831453c2b7c2c609` using `scripts/backend-baseline.mjs` from the repository root (`.`).

## 1. Safety Fact: Lever Sensitivity & Specificity (`baseline/pari.8/lever-proof.json`)

To prove the baseline gate rejects real behavioral regressions while remaining invariant under internal-only refactors, two controlled scratch experiments were executed and then cleanly reverted (`git diff 5bb7004af8 -- packages/backend/src packages/mastodon-compat/src` is empty):

| Experiment | Scratch Mutation | Exit Code | Result (`compareBaselines`) | Proven Property |
| :--- | :--- | :---: | :--- | :--- |
| **A: Break observable behavior** | Commented out `export * as "emojis"` in `packages/backend/src/server/api/endpoint-list.ts` | `1` (`ok: false`) | Caught `OpenAPI endpoint removed: /emojis` + `baseline-contract.ts` failure (`8/9`: OpenAPI & `/api/emojis` ETag 304 contract) | Sensitive: behavioral/API breaks fail deterministically |
| **B: Internal-only refactor** | Renamed private `IdService.method` -> `private readonly idAlgorithm` in `packages/backend/src/core/IdService.ts` | `0` (`ok: true`) | `failures: []`, `warnings: []` under `verify --scope contract` | Refactor-resilient: private renames do not trigger false failures |

*Formal check able-to-fail proof (`tla-results.json`):* Removing `this.pendingFetches.delete(key)` in scratch `misc/cache.ts` was caught by `replay-auth-race.mjs` (`syncDeleteGuard.guardHeld` flipped `false`); removing the pending check in scratch `CacheAuthInvalidation.tla` caused TLC to fail `NoStaleFetchCommitAfterSyncDelete`.

## 2. Confirmed Refactor Blast-Radius Risks

1. **Unit-test constructor coupling (`95 / 152` files = `62.5%`)**
   - `scripts/lib/audit-backend-tests.mjs` classifies `152` backend unit test files into **`95` `implementation-coupled`**, **`25` `mixed`**, and **`32` `behavior-focused`**.
   - Reordering or splitting NestJS service constructor dependencies in `packages/backend/src/` will break `implementation-coupled` unit tests with mock-wiring errors even when runtime behavior is unchanged.
   - `scripts/backend-baseline.mjs compare` downgrades *new* failures in `implementation-coupled` files to `warnings` (requiring DI/mock audit) while treating any regression in `mixed`, `behavior-focused`, `baseline-contract.ts`, OpenAPI, migrations, or `@pari/mastodon-compat` as hard `failures`.
2. **Auth L1 Cache Invalidation Race (`CacheService.ts:207-269`, `misc/cache.ts:386-490`, `AuthenticateService.ts:51-58`)**
   - Formal model checking (`CacheAuthInvalidation.tla`) and live replay against `CacheService` + `AuthenticateService` proved **two live failure modes on untouched `pari.8`**:
     - `localUserUpdated` (`CacheService.ts:212` `await findOneBy` -> `:241` `.set()`) resurrects a native token revoked concurrently by `userTokenRegenerated`.
     - The same async race overwrites concurrent `userChangeSuspendedState` updates back to `isSuspended: false`.
   - Any refactor touching `CacheService`, `misc/cache.ts`, or `AuthenticateService` must re-run `verify-cache-invalidation-tla` and preserve `NoStaleFetchCommitAfterSyncDelete`. Do not merge changes that break `pendingFetches` cancellation or worsen quiescence races.
3. **Pre-existing Baseline Failures (Must Diff, Never Mask)**
   - Untouched `pari.8` already has non-zero failures: `tsc -p test` (`2` errors), unit suite (`6` non-pass files / `13` failed tests / `59` skipped across `152` files), and E2E suite (`3` failed files / `72` failed tests / `22` skipped [`2` `test.skip` + `20` `test.todo`] across `35` files including `baseline-contract.ts`).
   - Never run `vitest` and claim "clean"; compare deltas against `baseline/pari.8/` so pre-existing noise neither hides new regressions nor stalls unrelated refactors.
4. **Cross-Package Mastodon Compatibility Boundary (`packages/mastodon-compat/`)**
   - `ServerService.ts:164-193` wires `@pari/mastodon-compat` using `fastify.inject({ method: 'POST', url: '/api/...' })` plus a separate `pg.Pool` (`postgres-store.ts:61-118`).
   - Renaming Misskey endpoints, altering error codes (`error.id` / `error.code`), or altering response shapes breaks `@pari/mastodon-compat` silently at TypeScript compile time unless `openapi-manifest.json` + `@pari/mastodon-compat` tests (`179` pass) + `baseline-contract.ts` are run.
5. **NestJS Dynamic DI & Rolldown Bundler Boundary**
   - Endpoints use runtime container keys `'ep:' + path` (`EndpointsModule.ts:15`, `ApiServerService.ts:62`), bypassing static import-graph checks for endpoint invocation, and `rolldown.config.ts:14-18` externalizes `'reflect-metadata'` to keep decorator metadata order valid.
   - Always include `pnpm --filter backend build`, `build:e2e`, and `generate-api-json --no-build` in refactor gates; `tsc --noEmit` alone cannot catch decorator/bundle ordering bugs.
6. **`NODE_ENV=test` & `test-server` Traps**
   - Running `check-migrations` with `NODE_ENV=test` leaks `__chart__test*` entities (`packages/backend/src/core/chart/entities.ts:38-43`, imported at `postgres.ts:315`). Always unset `NODE_ENV` for migrations and live boots (`backend-baseline.mjs` deletes `NODE_ENV` explicitly for `migrate`/`check-migrations`).
   - `test-server/server.ts` leaves `/healthz` at `503` (only `boot/entry.ts:96` sets `readyRef.value = true`). Use `verify-misskey-backend` against `built/entry.js` to verify live startup, `/healthz`, WS, and shutdown.

## 3. Cleared / Verified Invariants on `pari.8`

- **Synchronous delete vs in-flight `MemoryKVCache.fetch`**: `NoStaleFetchCommitAfterSyncDelete` **PASSES** across `139` generated / `66` distinct states in TLC and holds in live `CacheService` + `AuthenticateService` replay (`syncDeleteGuard.guardHeld: true`).
- **Behavior-only HTTP/WS/Mastodon contract baseline**: All `9/9` tests in `packages/backend/test/e2e/baseline-contract.ts` avoid `@/` internal imports completely and pass deterministically against fresh PG 18 + Redis.
- **OpenAPI public contract**: `443` paths and `70` schemas captured canonically (`SHA-256: 4443c47821f494222c7cf13fc3a72d9b9fa288fb11b6949ad4ce1613baae2feb`) with diff checks on endpoint existence, HTTP methods, auth requirement, request/response hashes, and error codes/IDs.

## 4. Mandatory Refactor Verification Protocol

Execute from the repository root (`.`) with Node `26.13.1` on `PATH` (`.node-version` / `mise exec node@26.13.1 --`):

1. **Per-slice fast contract gate (minutes):**
   ```sh
   mise exec node@26.13.1 -- \
     node scripts/backend-baseline.mjs verify --baseline baseline/pari.8 --scope contract --skip-bench --skip-tla
   ```
2. **Pre-merge full gate (unit + E2E + benchmarks + TLA+ + static + OpenAPI + migrations):**
   ```sh
   mise exec node@26.13.1 -- \
     node scripts/backend-baseline.mjs verify --baseline baseline/pari.8 --scope full
   ```
3. **Runtime black-box verification (after boot/HTTP/WS/auth/DB edits):** run the `.claude/skills/verify-misskey-backend` workflow (`launch` -> `doctor` -> feature journeys -> `db-query` -> `cleanup`).
4. **Formal auth-cache check (mandatory if `CacheService.ts`, `misc/cache.ts`, or `AuthenticateService.ts` change):** run `run-tla.mjs` + `/statechart` + `replay-auth-race.mjs` per `.claude/skills/verify-cache-invalidation-tla/SKILL.md`.
5. **Diff hygiene before commit/merge:** confirm `node scripts/check-spdx.mjs` passes and no `Built`/tmp artifacts or orphan PG/Redis processes remain.
