---- MODULE BlockFollowExclusion ----
\* Faithful bounded concurrency model of Misskey pari block vs follow/unfollow races.
\* Source code anchors (sync commit 5bb7004af8):
\*   - UserBlockingService.block (unfollow/cancel then non-transactional insert):
\*       packages/backend/src/core/UserBlockingService.ts:64-85
\*   - UserFollowingService.follow (non-atomic checkBlocked then following insert):
\*       packages/backend/src/core/UserFollowingService.ts:122-220
\*   - UserFollowingService.unfollow (findOne -> delete ignoring affected -> decrement):
\*       packages/backend/src/core/UserFollowingService.ts:350-404

EXTENDS Integers

VARIABLES
    dbBlocked,      \* BOOLEAN: blocking(A, B) exists
    dbFollowing,    \* BOOLEAN: following(B, A) exists
    followersCount, \* -2..2: cached user.followersCount on A (DB integer allows concurrent decrements)
    blockPc,        \* {"idle", "unfollowed", "done"}: A blocks B
    followPc,       \* {"idle", "checked_ok", "done"}: B follows A
    unfollow1Pc,    \* {"idle", "found", "deleted", "done"}: concurrent unfollow #1
    unfollow2Pc     \* {"idle", "found", "deleted", "done"}: concurrent unfollow #2

vars == <<dbBlocked, dbFollowing, followersCount, blockPc, followPc, unfollow1Pc, unfollow2Pc>>

TypeOK ==
    /\ dbBlocked \in BOOLEAN
    /\ dbFollowing \in BOOLEAN
    /\ followersCount \in -2..2
    /\ blockPc \in {"idle", "unfollowed", "done"}
    /\ followPc \in {"idle", "checked_ok", "done"}
    /\ unfollow1Pc \in {"idle", "found", "deleted", "done"}
    /\ unfollow2Pc \in {"idle", "found", "deleted", "done"}

Init ==
    /\ dbBlocked = FALSE
    /\ dbFollowing = TRUE
    /\ followersCount = 1
    /\ blockPc = "idle"
    /\ followPc = "idle"
    /\ unfollow1Pc = "idle"
    /\ unfollow2Pc = "idle"

\* UserBlockingService.ts:65-74: block cleans existing following relation first (non-atomic)
BlockUnfollowStep ==
    /\ blockPc = "idle"
    /\ blockPc' = "unfollowed"
    /\ IF dbFollowing
       THEN /\ dbFollowing' = FALSE
            /\ followersCount' = followersCount - 1
       ELSE /\ dbFollowing' = dbFollowing
            /\ followersCount' = followersCount
    /\ UNCHANGED <<dbBlocked, followPc, unfollow1Pc, unfollow2Pc>>

\* UserBlockingService.ts:76-84: inserts blocking row without holding a transaction over follow/unfollow
BlockInsertStep ==
    /\ blockPc = "unfollowed"
    /\ blockPc' = "done"
    /\ dbBlocked' = TRUE
    /\ UNCHANGED <<dbFollowing, followersCount, followPc, unfollow1Pc, unfollow2Pc>>

\* UserFollowingService.ts:122-136: follow checks blocking before block inserts row
FollowCheckNotBlocked ==
    /\ followPc = "idle"
    /\ ~dbBlocked
    /\ ~dbFollowing
    /\ followPc' = "checked_ok"
    /\ UNCHANGED <<dbBlocked, dbFollowing, followersCount, blockPc, unfollow1Pc, unfollow2Pc>>

\* UserFollowingService.ts:190-220: inserts following row even if block completed in between
FollowInsertRow ==
    /\ followPc = "checked_ok"
    /\ followPc' = "done"
    /\ dbFollowing' = TRUE
    /\ followersCount' = followersCount + 1
    /\ UNCHANGED <<dbBlocked, blockPc, unfollow1Pc, unfollow2Pc>>

\* UserFollowingService.ts:350-364: unfollow #1 reads existing following row
Unfollow1Find ==
    /\ unfollow1Pc = "idle"
    /\ dbFollowing
    /\ unfollow1Pc' = "found"
    /\ UNCHANGED <<dbBlocked, dbFollowing, followersCount, blockPc, followPc, unfollow2Pc>>

\* UserFollowingService.ts:366: deletes row without inspecting affected count
Unfollow1Delete ==
    /\ unfollow1Pc = "found"
    /\ unfollow1Pc' = "deleted"
    /\ dbFollowing' = FALSE
    /\ UNCHANGED <<dbBlocked, followersCount, blockPc, followPc, unfollow2Pc>>

\* UserFollowingService.ts:370, 401-402: unconditionally decrements followersCount
Unfollow1Decrement ==
    /\ unfollow1Pc = "deleted"
    /\ unfollow1Pc' = "done"
    /\ followersCount' = followersCount - 1
    /\ UNCHANGED <<dbBlocked, dbFollowing, blockPc, followPc, unfollow2Pc>>

\* UserFollowingService.ts:350-364: concurrent unfollow #2 reads existing following row
Unfollow2Find ==
    /\ unfollow2Pc = "idle"
    /\ dbFollowing
    /\ unfollow2Pc' = "found"
    /\ UNCHANGED <<dbBlocked, dbFollowing, followersCount, blockPc, followPc, unfollow1Pc>>

Unfollow2Delete ==
    /\ unfollow2Pc = "found"
    /\ unfollow2Pc' = "deleted"
    /\ dbFollowing' = FALSE
    /\ UNCHANGED <<dbBlocked, followersCount, blockPc, followPc, unfollow1Pc>>

Unfollow2Decrement ==
    /\ unfollow2Pc = "deleted"
    /\ unfollow2Pc' = "done"
    /\ followersCount' = followersCount - 1
    /\ UNCHANGED <<dbBlocked, dbFollowing, blockPc, followPc, unfollow1Pc>>

Done ==
    /\ blockPc \in {"idle", "done"}
    /\ followPc \in {"idle", "done"}
    /\ unfollow1Pc \in {"idle", "done"}
    /\ unfollow2Pc \in {"idle", "done"}
    /\ UNCHANGED vars

Next ==
    \/ BlockUnfollowStep
    \/ BlockInsertStep
    \/ FollowCheckNotBlocked
    \/ FollowInsertRow
    \/ Unfollow1Find
    \/ Unfollow1Delete
    \/ Unfollow1Decrement
    \/ Unfollow2Find
    \/ Unfollow2Delete
    \/ Unfollow2Decrement
    \/ Done

\* Invariants:
BlockExcludesFollowing ==
    (blockPc = "done") => ~dbFollowing

FollowCounterNonNegative ==
    followersCount >= 0

FollowCounterExact ==
    (followPc \in {"idle", "done"} /\ blockPc \in {"idle", "done"} /\ unfollow1Pc \in {"idle", "done"} /\ unfollow2Pc \in {"idle", "done"})
        => (followersCount = IF dbFollowing THEN 1 ELSE 0)

====
