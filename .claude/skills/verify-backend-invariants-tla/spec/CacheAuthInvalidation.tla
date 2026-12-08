---- MODULE CacheAuthInvalidation ----
\* Faithful bounded concurrency model of Misskey pari auth/cache invalidation and RedisKVCache writes.
\* Source code anchors (sync commit 5bb7004af8):
\*   - CacheService.onInternalEvent (localUserUpdated, userTokenRegenerated, userChangeDeletedState):
\*       packages/backend/src/core/CacheService.ts:76-78, 207-269, 291-301
\*   - redis-pubsub-bus concurrent handler dispatch:
\*       packages/backend/src/misc/redis-pubsub-bus.ts:34-59
\*   - RedisKVCache.set vs fetchAndCache / casSetRedisVersionedKey:
\*       packages/backend/src/misc/cache.ts:9-70, 117-185
\*   - AuthenticateService.authenticate:
\*       packages/backend/src/server/api/AuthenticateService.ts:48-62
\*   - i/regenerate-token:
\*       packages/backend/src/server/api/endpoints/i/regenerate-token.ts:49-66
\*   - DeleteAccountService.deleteAccount:
\*       packages/backend/src/core/DeleteAccountService.ts:98-110
\*   - StreamingApiServerService WS authorization listeners:
\*       packages/backend/src/server/api/StreamingApiServerService.ts:117-197

EXTENDS Naturals

VARIABLES
    dbToken,         \* {"T1", "T2"}: user.token in PostgreSQL
    dbDeleted,       \* BOOLEAN: user.isDeleted in PostgreSQL
    tokenCache,      \* {"none", "T1_active", "T2_active"}: localUserByNativeTokenCache
    updPc,           \* {"idle", "read_t1", "done"}: async CacheService localUserUpdated handler
    regenEv,         \* {"none", "pending", "processed"}: userTokenRegenerated internal event
    delEv,           \* {"none", "pending", "processed"}: userChangeDeletedState internal event
    wsState,         \* {"open_T1", "closed_revoked"}: authenticated Streaming WS connection using T1
    redisVal,        \* {"empty", "v0_stale", "v1_fresh"}: Redis kvcache data key
    redisWriteFresh, \* BOOLEAN: whether RedisKVCache.set("v1_fresh") completed
    fetchPc          \* {"idle", "read_v0", "done"}: RedisKVCache.fetchAndCache

vars == <<dbToken, dbDeleted, tokenCache, updPc, regenEv, delEv, wsState, redisVal, redisWriteFresh, fetchPc>>

TypeOK ==
    /\ dbToken \in {"T1", "T2"}
    /\ dbDeleted \in BOOLEAN
    /\ tokenCache \in {"none", "T1_active", "T2_active"}
    /\ updPc \in {"idle", "read_t1", "done"}
    /\ regenEv \in {"none", "pending", "processed"}
    /\ delEv \in {"none", "pending", "processed"}
    /\ wsState \in {"open_T1", "closed_revoked"}
    /\ redisVal \in {"empty", "v0_stale", "v1_fresh"}
    /\ redisWriteFresh \in BOOLEAN
    /\ fetchPc \in {"idle", "read_v0", "done"}

Init ==
    /\ dbToken = "T1"
    /\ dbDeleted = FALSE
    /\ tokenCache = "T1_active"
    /\ updPc = "idle"
    /\ regenEv = "none"
    /\ delEv = "none"
    /\ wsState = "open_T1"
    /\ redisVal = "empty"
    /\ redisWriteFresh = FALSE
    /\ fetchPc = "idle"

\* CacheService.ts:210-212: localUserUpdated begins and snapshots DB row while token=T1, isDeleted=FALSE
StartLocalUserUpdate ==
    /\ updPc = "idle"
    /\ dbToken = "T1"
    /\ ~dbDeleted
    /\ updPc' = "read_t1"
    /\ UNCHANGED <<dbToken, dbDeleted, tokenCache, regenEv, delEv, wsState, redisVal, redisWriteFresh, fetchPc>>

\* CacheService.ts:238-242: async DB query resolves after yield and writes stale snapshot back to token cache
FinishLocalUserUpdate ==
    /\ updPc = "read_t1"
    /\ updPc' = "done"
    /\ tokenCache' = "T1_active"
    /\ UNCHANGED <<dbToken, dbDeleted, regenEv, delEv, wsState, redisVal, redisWriteFresh, fetchPc>>

\* endpoints/i/regenerate-token.ts:59-65: commits T2 to PG and publishes userTokenRegenerated
RegenerateToken ==
    /\ dbToken = "T1"
    /\ ~dbDeleted
    /\ regenEv = "none"
    /\ dbToken' = "T2"
    /\ regenEv' = "pending"
    /\ UNCHANGED <<dbDeleted, tokenCache, updPc, delEv, wsState, redisVal, redisWriteFresh, fetchPc>>

\* CacheService.ts:262-269 + StreamingApiServerService.ts:127: evicts T1 cache and terminates WS
ProcessRegenerateEvent ==
    /\ regenEv = "pending"
    /\ regenEv' = "processed"
    /\ tokenCache' = IF tokenCache = "T1_active" THEN "none" ELSE tokenCache
    /\ wsState' = "closed_revoked"
    /\ UNCHANGED <<dbToken, dbDeleted, updPc, delEv, redisVal, redisWriteFresh, fetchPc>>

\* DeleteAccountService.ts:99-109: sets isDeleted=TRUE and publishes userChangeDeletedState
DeleteAccount ==
    /\ ~dbDeleted
    /\ delEv = "none"
    /\ dbDeleted' = TRUE
    /\ delEv' = "pending"
    /\ UNCHANGED <<dbToken, tokenCache, updPc, regenEv, wsState, redisVal, redisWriteFresh, fetchPc>>

\* CacheService.ts:208, 238-244 + StreamingApiServerService.ts:129: evicts native token and closes WS
ProcessDeleteEvent ==
    /\ delEv = "pending"
    /\ delEv' = "processed"
    /\ tokenCache' = "none"
    /\ wsState' = "closed_revoked"
    /\ UNCHANGED <<dbToken, dbDeleted, updPc, regenEv, redisVal, redisWriteFresh, fetchPc>>

\* cache.ts:165-170: RedisKVCache.fetchAndCache finds cache miss, reads startVersion=0, fetches v0_stale from DB
StartRedisFetch ==
    /\ fetchPc = "idle"
    /\ redisVal = "empty"
    /\ fetchPc' = "read_v0"
    /\ UNCHANGED <<dbToken, dbDeleted, tokenCache, updPc, regenEv, delEv, wsState, redisVal, redisWriteFresh>>

\* cache.ts:117-132: Worker B calls RedisKVCache.set, writing v1_fresh directly WITHOUT incrementing versionKey
\* (same-worker set clears local pendingFetches, but cross-worker set leaves Worker A's pendingFetch alive)
RedisDirectSet ==
    /\ ~redisWriteFresh
    /\ redisVal' = "v1_fresh"
    /\ redisWriteFresh' = TRUE
    /\ UNCHANGED <<dbToken, dbDeleted, tokenCache, updPc, regenEv, delEv, wsState, fetchPc>>

\* cache.ts:172-182: casSetRedisVersionedKey sees versionKey still unchanged (0) and overwrites v1_fresh with v0_stale
FinishRedisFetch ==
    /\ fetchPc = "read_v0"
    /\ fetchPc' = "done"
    /\ redisVal' = "v0_stale"
    /\ UNCHANGED <<dbToken, dbDeleted, tokenCache, updPc, regenEv, delEv, wsState, redisWriteFresh>>

Done ==
    /\ regenEv \in {"none", "processed"}
    /\ delEv \in {"none", "processed"}
    /\ updPc \in {"idle", "done"}
    /\ fetchPc \in {"idle", "done"}
    /\ UNCHANGED vars

Next ==
    \/ StartLocalUserUpdate
    \/ FinishLocalUserUpdate
    \/ RegenerateToken
    \/ ProcessRegenerateEvent
    \/ DeleteAccount
    \/ ProcessDeleteEvent
    \/ StartRedisFetch
    \/ RedisDirectSet
    \/ FinishRedisFetch
    \/ Done

\* Invariants (user-observable security & consistency promises):
NoRevokedNativeTokenCached ==
    (regenEv = "processed") => (tokenCache /= "T1_active")

NoDeletedUserResurrectedInTokenCache ==
    (delEv = "processed") => (tokenCache = "none")

NoStaleRedisOverwrite ==
    (redisWriteFresh /\ fetchPc = "done") => (redisVal = "v1_fresh")

NoRevokedWsSurvives ==
    ((regenEv = "processed") \/ (delEv = "processed")) => (wsState /= "open_T1")

====
