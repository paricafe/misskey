# @pari/mastodon-compat

An independent Mastodon HTTP/WebSocket gateway for the public Misskey API.

Implemented modules live in `src/` with unit and PostgreSQL integration tests in `test/`:

- `pnpm build` compiles the gateway.
- `pnpm test` runs protocol and transport regression tests (`MASTODON_TEST_DATABASE_URL` enables PostgreSQL integration suites).
- The embedded gateway uses Misskey's existing PostgreSQL configuration. Run native migrations before starting it; no compatibility file volume is required.

No backend internals, ORM, or native service imports are permitted in this package.
