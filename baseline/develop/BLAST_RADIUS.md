# Blast radius of `baseline-develop-backend-tla`

## What changed

This branch adds a verification harness, behavior-only E2E contract tests, live server and TLA+ verification skills, and recorded baseline artifacts on upstream Misskey `develop` (`a999470c8a56211ab30434a229fa307630a9357b`). No production code, database migrations, or locale YAML files changed.

Added or updated artifact groups:

- Portable baseline scripts and test audit: `scripts/lib/isolated-services.mjs`, `scripts/lib/audit-backend-tests.mjs`, `scripts/backend-baseline.mjs`.
- Behavior-only E2E contract suite: `packages/backend/test/e2e/baseline-contract.ts`.
- Live verification skill and sanitized proof artifacts: `.claude/skills/verify-misskey-backend/`, `.agents/skills/verify-misskey-backend/`, `.audit/verify-evidence/develop-proof/`.
- TLA+ formal verification skill and `/statechart` outputs: `.claude/skills/verify-cache-invalidation-tla/`, `.agents/skills/verify-cache-invalidation-tla/`, `baseline/develop/tla/`.
- Baseline measurements, audit trail, and docs: `baseline/develop/*`, `.audit/develop-backend-baseline.tsv`.

## The one fact it is safe because of

**Safety fact:** All additions run only as explicit developer verification commands or as one new E2E file (`packages/backend/test/e2e/baseline-contract.ts`), leaving production runtime code, database schemas, and existing test configs completely untouched while passing all build, typecheck, lint, SPDX, migration, and contract gates without Meilisearch.

**Verification level reached:** Step 4 (ran real code and full gate checks against isolated PostgreSQL 18 and Redis 8).

Proof observed on `baseline-develop-backend-tla`:

- `git diff develop -- packages/backend/src packages/backend/migration locales` produced empty output.
- `node scripts/backend-baseline.mjs capture --out baseline/develop --scope full` passed `buildAndStatic`, `tscTest`, `migrations`, `baselineContract` (`8/8`), and `e2e` (`1,379/1,379`, `0` failed across `32` files including `baseline-contract.ts`).
- `node scripts/backend-baseline.mjs verify --baseline baseline/develop --scope contract --skip-tla` exited `0` (`ok: true`, `failures: []`, `warnings: []`).
- `node scripts/backend-baseline.mjs hygiene` exited `0` (`ok: true`, `scannedFiles: 65`, `violations: []`).

## Risks

1. **Test file count and runtime addition in `vitest.config.e2e.ts`.** `packages/backend/test/e2e/baseline-contract.ts` matches `./test/e2e/**/*.ts` (`packages/backend/vitest.config.e2e.ts:8`), so default `pnpm --filter backend test:e2e` runs it alongside existing E2E specs. Likelihood: certain. Cost: low (`1.24s` runtime in isolated run, `0` failures in full `32`-file E2E suite). Check: `pnpm --filter backend exec tsc -p test --noEmit` and `vitest run --config vitest.config.e2e.ts test/e2e/baseline-contract.ts`.
2. **Pre-existing unit test failure and Meilisearch exclusion.** `test/unit/queue/processors/CleanRemoteNotesProcessorService.ts` failed 1 timing-sensitive test (`maxDuration`) in untouched `develop` unit runs (`unit-results.json`), and `test/unit/SearchService.ts` `describe('meilisearch')` (`SearchService.ts:542-607`) is excluded in `scripts/backend-baseline.mjs` because no Meilisearch daemon is started. Likelihood: low. Cost: low (excluded suite is explicit in `meta.json`, `unit-results.json`, and `summary.json`). Check: `git diff develop -- packages/backend/test/unit/`.
3. **Host tool resolution assumptions.** `scripts/lib/isolated-services.mjs` expects local `postgres` / `initdb` / `pg_ctl` / `redis-server` binaries and `tla2tools.jar` (`mise` or env overrides `MISSKEY_PG_BIN`, `MISSKEY_REDIS_BIN`, `TLA2TOOLS_JAR`). On CI or containers missing these binaries, `capture` / `launch` fails fast at startup without modifying host files.

## Cleared

- **Production source, migrations, and locales.** `git diff develop -- packages/backend/src packages/backend/migration locales` is empty, and `pnpm --filter backend check-migrations` reports `All migrations are clean.`
- **Shared dev database or `.config/default.yml` mutation.** Both `scripts/backend-baseline.mjs` and `control-backend.mjs` allocate ephemeral loopback ports, initialize disposable temp data dirs, pass `MISSKEY_CONFIG_YML` explicitly, and delete only recorded PIDs and temp dirs on teardown.
- **Secret and host environment leaks.** `control-backend.mjs` redacts `token`, `secret`, `password`, `setupPassword`, `session`, and `authorization` headers to `<redacted:len=N>` and strips host paths before saving `.audit/verify-evidence/` JSON files. Verified via `node scripts/backend-baseline.mjs hygiene` (`0` violations across `65` files).

## Before you merge

Run the portable verification gate and hygiene check from repo root:

```sh
PATH="$(mise where node@26.13.1)/bin:$PATH" node scripts/backend-baseline.mjs verify --baseline baseline/develop --scope contract --skip-tla
node scripts/backend-baseline.mjs hygiene
node scripts/check-shipping.mjs --base develop
```
