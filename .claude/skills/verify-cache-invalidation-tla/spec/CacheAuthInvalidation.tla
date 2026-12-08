---- MODULE CacheAuthInvalidation ----
EXTENDS Naturals

CONSTANTS TokenValues, CacheValues, FetchStates, EvStates

VARIABLES
	dbToken,
	dbSuspended,
	cache1,
	cache2,
	fetchState,
	fetchPendingValid,
	evPc,
	evToken,
	evSuspended,
	evSeq

vars == <<
	dbToken,
	dbSuspended,
	cache1,
	cache2,
	fetchState,
	fetchPendingValid,
	evPc,
	evToken,
	evSuspended,
	evSeq
>>

TypeOK ==
	/\ dbToken \in TokenValues
	/\ dbSuspended \in BOOLEAN
	/\ cache1 \in CacheValues
	/\ cache2 \in CacheValues
	/\ fetchState \in FetchStates
	/\ fetchPendingValid \in BOOLEAN
	/\ evPc \in EvStates
	/\ evToken \in TokenValues
	/\ evSuspended \in BOOLEAN
	/\ evSeq \in {0, 1}

Init ==
	/\ dbToken = "t1"
	/\ dbSuspended = FALSE
	/\ cache1 = "NONE"
	/\ cache2 = "NONE"
	/\ fetchState = "IDLE"
	/\ fetchPendingValid = FALSE
	/\ evPc = "IDLE"
	/\ evToken = "t1"
	/\ evSuspended = FALSE
	/\ evSeq = 0

\* AuthenticateService.authenticate("t1") misses L1 cache and starts DB read via MemoryKVCache.fetchAndCache
AuthFetchReadT1 ==
	/\ fetchState = "IDLE"
	/\ cache1 = "NONE"
	/\ dbToken = "t1"
	/\ fetchState' = IF dbSuspended THEN "READING_T1_SUSPENDED" ELSE "READING_T1_ACTIVE"
	/\ fetchPendingValid' = TRUE
	/\ UNCHANGED <<dbToken, dbSuspended, cache1, cache2, evPc, evToken, evSuspended, evSeq>>

\* MemoryKVCache.fetchAndCache finishes; only writes cache1 if pendingFetches.get("t1") still matches
AuthFetchCommitT1 ==
	/\ fetchState \in {"READING_T1_ACTIVE", "READING_T1_SUSPENDED"}
	/\ cache1' = IF fetchPendingValid
		THEN (IF fetchState = "READING_T1_SUSPENDED" THEN "SUSPENDED" ELSE "ACTIVE")
		ELSE cache1
	/\ fetchState' = "IDLE"
	/\ fetchPendingValid' = FALSE
	/\ UNCHANGED <<dbToken, dbSuspended, cache2, evPc, evToken, evSuspended, evSeq>>

\* CacheService.onInternalEvent("localUserUpdated") awaits usersRepository.findOneBy({ id })
UpdateEventReadSnapshot ==
	/\ evPc = "IDLE"
	/\ evSeq = 0
	/\ evPc' = "SNAPSHOT"
	/\ evToken' = dbToken
	/\ evSuspended' = dbSuspended
	/\ evSeq' = 1
	/\ UNCHANGED <<dbToken, dbSuspended, cache1, cache2, fetchState, fetchPendingValid>>

\* CacheService.onInternalEvent resumes and calls localUserByNativeTokenCache.set(user.token, user)
UpdateEventWriteCache ==
	/\ evPc = "SNAPSHOT"
	/\ evPc' = "DONE"
	/\ IF evToken = "t1"
		THEN
			/\ cache1' = IF evSuspended THEN "SUSPENDED" ELSE "ACTIVE"
			/\ fetchPendingValid' = FALSE
			/\ UNCHANGED cache2
		ELSE
			/\ cache2' = IF evSuspended THEN "SUSPENDED" ELSE "ACTIVE"
			/\ UNCHANGED <<cache1, fetchPendingValid>>
	/\ UNCHANGED <<dbToken, dbSuspended, fetchState, evToken, evSuspended, evSeq>>

\* User regenerates native token: DB becomes t2 and synchronous userTokenRegenerated deletes t1 & clears pendingFetches
RotateToken ==
	/\ dbToken = "t1"
	/\ dbToken' = "t2"
	/\ cache1' = "NONE"
	/\ cache2' = "NONE"
	/\ fetchPendingValid' = FALSE
	/\ UNCHANGED <<dbSuspended, fetchState, evPc, evToken, evSuspended, evSeq>>

\* Admin suspends user: DB becomes suspended and userChangeSuspendedState commits SUSPENDED for current dbToken
\* (Abstracted as an atomic commit step; in CacheService.ts:207-247 it uses the same async branch that can race against prior localUserUpdated reads, verified in replay-auth-race.ts)
SuspendUser ==
	/\ dbSuspended = FALSE
	/\ dbSuspended' = TRUE
	/\ IF dbToken = "t1"
		THEN
			/\ cache1' = "SUSPENDED"
			/\ fetchPendingValid' = FALSE
			/\ UNCHANGED cache2
		ELSE
			/\ cache2' = "SUSPENDED"
			/\ UNCHANGED <<cache1, fetchPendingValid>>
	/\ UNCHANGED <<dbToken, fetchState, evPc, evToken, evSuspended, evSeq>>

\* Quiescent terminal stutter step so valid end states satisfy NoDeadlock
Done ==
	/\ fetchState = "IDLE"
	/\ evPc # "SNAPSHOT"
	/\ (dbToken = "t2" \/ dbSuspended = TRUE)
	/\ UNCHANGED vars

Next ==
	\/ AuthFetchReadT1
	\/ AuthFetchCommitT1
	\/ UpdateEventReadSnapshot
	\/ UpdateEventWriteCache
	\/ RotateToken
	\/ SuspendUser
	\/ Done

Spec == Init /\ [][Next]_vars

\* Property 1 (MemoryKVCache.delete clears pendingFetches): an active fetch of old token t1 cannot stay pending-valid after rotation/suspension
NoStaleFetchCommitAfterSyncDelete ==
	(fetchState = "READING_T1_ACTIVE" /\ (dbToken = "t2" \/ dbSuspended)) => ~fetchPendingValid

\* Property 2 (CacheService auth invalidation promise): once in-flight tasks settle, revoked t1 is absent and suspended users are never cached ACTIVE
NoRevokedOrStaleAuthAfterQuiescence ==
	(fetchState = "IDLE" /\ evPc # "SNAPSHOT") =>
		/\ (dbToken = "t2" => cache1 = "NONE")
		/\ (dbSuspended => (cache1 # "ACTIVE" /\ cache2 # "ACTIVE"))

====
