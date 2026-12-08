# Misskey develop backend verification baseline (`2026.12.0-beta.1`)

- **Target commit:** `a999470c8a56211ab30434a229fa307630a9357b` (`develop` branch, version `2026.12.0-beta.1`)
- **Baseline branch:** `baseline-develop-backend-tla`
- **Product source integrity:** `git diff develop -- packages/backend/src packages/backend/migration locales` is empty (`0` edits to product code, migrations, or locales)
- **Toolchain (`meta.json`):** Node `v26.13.1` (per `.node-version`), PostgreSQL `18.6`, Redis `8.10.1`, `ffprobe 9.0.2`, `tla2tools 1.7.4`
- **Codebase inventory (`meta.json`):** `983` tracked non-test files under `packages/backend/src`, `112,965` lines, `438` OpenAPI paths, `70` component schemas
- **Meilisearch policy:** Explicitly excluded (`meilisearchEnabled: false` in isolated configs; `test/unit/SearchService.ts` `describe('meilisearch')` excluded from unit runs)

## 1. Baseline gate matrix (`summary.json`)

| Gate | Status on `develop` | Measured result | Artifact or notes |
| :--- | :--- | :--- | :--- |
| Build and static (`build-pre`, `i18n`, `misskey-reversi`, `misskey-js`, `backend`, `build:e2e`, `tsc --noEmit`, `tsc -p test`, `tsc -p test-federation`, `eslint`, `contract eslint`, `check-spdx.mjs`, `generate-api-json`) | **PASS** | All `exitCode: 0`; `check-spdx.mjs` passed `2,517` files | [`static-gates.json`](./static-gates.json) |
| OpenAPI contract manifest | **PASS** | `438` paths, `70` schemas, canonical SHA-256 `0f01098f0bb2b024da38ae7f3b4489c59255549aed1df7498a1c11d60cb5910d` | [`openapi-manifest.json`](./openapi-manifest.json) |
| DB migrations (`migrate` + `check-migrations` without `NODE_ENV=test`) | **PASS** | `migrate` `exitCode: 0`; `check-migrations` `All migrations are clean.` (`exitCode: 0`, `pgroongaEnabled: false`) | [`migrations-results.json`](./migrations-results.json) |
| Unit test coupling audit | **Recorded** | `85` files: `35` implementation-coupled, `25` mixed, `25` behavior-focused, `1` usesMeilisearch | [`test-audit.json`](./test-audit.json) |
| Behavior contract E2E suite (`packages/backend/test/e2e/baseline-contract.ts`) | **PASS** | `8 passed / 0 failed / 0 skipped`, zero `@/` internal imports | [`e2e-results.json`](./e2e-results.json) |
| Unit test suite (`vitest.config.unit.ts`, Meilisearch excluded) | **BASELINE_KNOWN_FAIL** | `987 passed / 1 failed / 18 skipped` across `85` files (`84/85` files passed; `test/unit/SearchService.ts#meilisearch` excluded via two-pass run) | [`unit-results.json`](./unit-results.json) |
| Full E2E suite (`vitest.config.e2e.ts`, incl. `baseline-contract.ts`) | **PASS** | `1,379 passed / 0 failed / 22 skipped` (`2` pending, `20` todo) across all `32` E2E files | [`e2e-results.json`](./e2e-results.json) |
| Live server verification skill (`verify-misskey-backend`) | **PASS** | `doctorOk: true`, `healthzStatus: 200`, `metaStatus: 200`, `wsReceivedEvents: 1`, `apiJsonPathCount: 438`, `nodeinfoStatus: 200`, clean PID teardown | [`verify-skill-proof.json`](./verify-skill-proof.json), `.audit/verify-evidence/develop-proof/` (`25` redacted files) |
| TLA+ formal verification (`verify-cache-invalidation-tla`) | **1 PASS / 2 BASELINE_KNOWN_FINDING** | `NoOldTokenAfterSoloRotation` **PASS** (`380` distinct states, broken spec caught); `NoStaleFetchResurrectionAfterInvalidation` **FAIL** (`76` distinct states); `NoRevokedOrStaleAuthAfterQuiescence` **FAIL** (`18` distinct states); all `5` live replay cases confirmed, real-code scratch break caught | [`tla-results.json`](./tla-results.json), [`tla-able-to-fail-proof.json`](./tla-able-to-fail-proof.json), [`tla/report.md`](./tla/report.md), [`tla/chart.mmd`](./tla/chart.mmd) |
| Self-compare, contract verify, and hygiene levers | **PASS** | `compare` exit `0`, `verify --scope contract --skip-tla` exit `0`, `hygiene` `0` violations across `65` files | [`lever-proof.json`](./lever-proof.json) |
| Federation E2E (`pnpm --filter backend test:fed`) | **NOT_VERIFIED** | `tsc -p test-federation` passed (`0` errors); runtime not executed (Docker daemon excluded/unavailable) | [`summary.json`](./summary.json) |

### Pre-existing unit failure on untouched `develop`

- `packages/backend/test/unit/queue/processors/CleanRemoteNotesProcessorService.ts` (`41 passed`, `1 failed`, `mixed`): `CleanRemoteNotesProcessorService advanced - maxDuration should stop processing when maxDuration is reached`.
- Excluded Meilisearch branch: `packages/backend/test/unit/SearchService.ts` (`describe('meilisearch', ...)`, `16` tests). `scripts/backend-baseline.mjs` runs all other `84` unit files cleanly and runs `SearchService.ts` with `--testNamePattern sqlLike` (`16 passed / 16 skipped`) so `meilisearch` tests never attempt to connect to a Meilisearch daemon.

## 2. Live verification harness (`verify-misskey-backend`)

Location: `.claude/skills/verify-misskey-backend/SKILL.md` (with `.agents/skills/verify-misskey-backend/SKILL.md` wrapper) and `.claude/skills/verify-misskey-backend/scripts/control-backend.mjs`.

- Verified `packages/backend/built/entry.js` end-to-end with `MK_DISABLE_CLUSTERING=1` against isolated PostgreSQL `18.6` and Redis `8.10.1` (without Meilisearch).
- Exercised `admin/accounts/create`, `admin/update-meta`, `signup`, Bearer `/api/i`, sequential `miauth/gen-token` -> `miauth/<session>/check` -> `i/revoke-token` (`401` afterward), `following/create`, `notes/create` (`public` + `followers`), `notes/show`, `notes/reactions/create`, SQL `db-query` read-back, live WebSocket `ws-probe` on `homeTimeline` (`1` event), `notes/delete` (`400 NO_SUCH_NOTE`), `GET /api.json` (`438` paths), `GET /api/emojis` (`cache-control: public, max-age=3600`), and `GET /nodeinfo/2.0`.
- Cleanup verified `serverPidAlive: false`, `pgPidAlive: false`, `redisPidAlive: false`, `runtimeDirExists: false`, and `25` redacted JSON proof files retained under `.audit/verify-evidence/develop-proof/`.

## 3. TLA+ formal verification (`verify-cache-invalidation-tla`)

Location: `.claude/skills/verify-cache-invalidation-tla/SKILL.md` (sync commit `a999470c8a56211ab30434a229fa307630a9357b`).

- **Covered code:** `packages/backend/src/core/CacheService.ts:139-190`, `packages/backend/src/misc/cache.ts:207-291`, `packages/backend/src/server/api/AuthenticateService.ts:44-57`.
- **Findings confirmed on real `develop` code (`replay-auth-race.ts`):**
  1. `NoOldTokenAfterSoloRotation` **PASS** (`380` distinct states). Real-code `soloRotationEviction.guardHeld: true`. Breaking `CacheService.ts:174` flipped `guardHeld` to `false` (`tla-able-to-fail-proof.json`), and removing `cache1' = "NONE"` in `BrokenSpec.tla` caused TLC to reject it.
  2. `NoStaleFetchResurrectionAfterInvalidation` **FAIL** (`AuthFetchReadT1 -> RotateTokenStart -> RotateTokenCommit -> AuthFetchCommitT1`): `MemoryKVCache.fetch` (`misc/cache.ts:288-290`) lacks `pendingFetches` tracking, so an in-flight `authenticate(oldToken)` DB lookup resurrects the revoked token after `userTokenRegenerated` deletes it (`inFlightFetchResurrection.reproduced: true`).
  3. `NoRevokedOrStaleAuthAfterQuiescence` **FAIL** (`SuspendUser -> DeleteUserHard` in `18` distinct states, plus concurrent update races):
     - `localUserUpdated` (`CacheService.ts:149,166`) awaits `findOneBy({ id })` and unconditionally calls `localUserByNativeTokenCache.set`, resurrecting a rotated token (`staleUpdateTokenResurrection.reproduced: true`) or overwriting `isSuspended: true` back to `false` (`staleUpdateSuspensionOverwrite.reproduced: true`).
     - Physical deletion (`userChangeDeletedState`, `CacheService.ts:150-158`) deletes `userByIdCache` and `localUserByIdCache` when `findOneBy` returns `null`, omitting `localUserByNativeTokenCache` (`hardDeleteMissingTokenEviction.reproduced: true`).
- **Recommended next formal verification targets:** `POST /api/miauth/:session/check` TOCTOU (`ApiServerService.ts:172-192`) and `RedisKVCache.set` vs `fetch` / `refresh` (`misc/cache.ts:35-100`).

## 4. Explicitly `NOT_VERIFIED` on host environment

- **Federation E2E (`pnpm --filter backend test:fed`):** Runtime skipped (Docker daemon excluded/unavailable; `tsc -p test-federation --noEmit` passed with `0` errors).
- **Meilisearch full-text search integration:** Intentionally excluded (`test/unit/SearchService.ts` `describe('meilisearch')`).
- **External services and multi-worker clustering:** External S3 uploads, SMTP mail delivery, and multi-worker Node cluster IPC beyond `MK_DISABLE_CLUSTERING=1`.

## 5. Portable rerun commands

Run from repository root `.` with Node `26.13.1` on `PATH` (for example `PATH="$(mise where node@26.13.1)/bin:$PATH"` or `MISSKEY_NODE_BIN`):

```sh
# 1. Fast behavior contract + static + migration verification (~30s, zero Meilisearch)
node scripts/backend-baseline.mjs verify --baseline baseline/develop --scope contract --skip-tla

# 2. Full baseline capture and comparison against baseline/develop
node scripts/backend-baseline.mjs verify --baseline baseline/develop --scope full

# 3. Hygiene and privacy leak scan across baseline, audit, and skill artifacts
node scripts/backend-baseline.mjs hygiene

# 4. Live backend verification lifecycle
node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs launch --run-id verify-run
node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs doctor --run-id verify-run
node .claude/skills/verify-misskey-backend/scripts/control-backend.mjs cleanup --run-id verify-run

# 5. Formal auth-cache TLA+ model check and live TypeScript replay
node .claude/skills/verify-cache-invalidation-tla/scripts/run-tla.mjs --with-replay
```
