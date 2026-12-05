# Misskey

Node: `26.13.1` (`.node-version`). Inspect existing code in `packages/backend` and `packages/frontend` for patterns.

## Guardrails

- Never file security vulnerabilities publicly (use GitHub Security Advisories).
- Never merge/close PRs, force-push protected branches, edit `CHANGELOG.md`, commit secrets, or send externally unless explicitly asked.

## Checks

- `node scripts/check-shipping.mjs`
- `pnpm --filter backend test` / `pnpm --filter frontend test`
- `pnpm --filter i18n generate` (after `locales/ja-JP.yml` changes)
- `pnpm build-misskey-js-with-types` (after backend API changes)
- `pnpm --filter backend check-migrations` (after entity/migration changes)
