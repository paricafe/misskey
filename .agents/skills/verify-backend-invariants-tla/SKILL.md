---
name: verify-backend-invariants-tla
description: Formally model-checks Misskey pari backend token/cache invalidation and block/follow exclusion invariants with TLA+ (TLC) and real-code replay. Use whenever modifying CacheService, cache.ts, AuthenticateService, StreamingApiServerService, regenerate-token, DeleteAccountService, UserBlockingService, or UserFollowingService.
---

# verify-backend-invariants-tla

This is the Codex entrypoint for the canonical Misskey backend formal verification skill.

Read and follow [../../../.claude/skills/verify-backend-invariants-tla/SKILL.md](../../../.claude/skills/verify-backend-invariants-tla/SKILL.md). Treat that directory (`spec/`, `scripts/`, and `SKILL.md`) as the source of truth.
