---- MODULE CacheAuthInvalidation ----
EXTENDS Naturals

CONSTANTS TokenValues, CacheValues, FetchStates, EvStates, RotStates

VARIABLES
	dbToken,
	dbSuspended,
	dbDeleted,
	cache1,
	cache2,
	fetchState,
	evPc,
	evToken,
	evSuspended,
	rotPc,
	rotSuspended,
	soloRotation

vars == <<
	dbToken,
	dbSuspended,
	dbDeleted,
	cache1,
	cache2,
	fetchState,
	evPc,
	evToken,
	evSuspended,
	rotPc,
	rotSuspended,
	soloRotation
>>

TypeOK ==
	/\ dbToken \in TokenValues
	/\ dbSuspended \in BOOLEAN
	/\ dbDeleted \in BOOLEAN
	/\ cache1 \in CacheValues
	/\ cache2 \in CacheValues
	/\ fetchState \in FetchStates
	/\ evPc \in EvStates
	/\ evToken \in TokenValues
	/\ evSuspended \in BOOLEAN
	/\ rotPc \in RotStates
	/\ rotSuspended \in BOOLEAN
	/\ soloRotation \in BOOLEAN

Init ==
	/\ dbToken = "t1"
	/\ dbSuspended = FALSE
	/\ dbDeleted = FALSE
	/\ cache1 = "NONE"
	/\ cache2 = "NONE"
	/\ fetchState = "IDLE"
	/\ evPc = "IDLE"
	/\ evToken = "t1"
	/\ evSuspended = FALSE
	/\ rotPc = "IDLE"
	/\ rotSuspended = FALSE
	/\ soloRotation = FALSE

\* AuthenticateService.authenticate("t1") misses MemoryKVCache and starts DB read (packages/backend/src/misc/cache.ts:273-291)
AuthFetchReadT1 ==
	/\ fetchState = "IDLE"
	/\ cache1 = "NONE"
	/\ dbToken = "t1"
	/\ ~dbDeleted
	/\ fetchState' = IF dbSuspended THEN "READING_T1_SUSPENDED" ELSE "READING_T1_ACTIVE"
	/\ UNCHANGED <<dbToken, dbSuspended, dbDeleted, cache1, cache2, evPc, evToken, evSuspended, rotPc, rotSuspended, soloRotation>>

\* MemoryKVCache.fetch finishes DB read and writes cache unconditionally (no pendingFetches guard on develop)
AuthFetchCommitT1 ==
	/\ fetchState \in {"READING_T1_ACTIVE", "READING_T1_SUSPENDED"}
	/\ cache1' = IF fetchState = "READING_T1_SUSPENDED" THEN "SUSPENDED" ELSE "ACTIVE"
	/\ fetchState' = "IDLE"
	/\ UNCHANGED <<dbToken, dbSuspended, dbDeleted, cache2, evPc, evToken, evSuspended, rotPc, rotSuspended, soloRotation>>

\* CacheService.onInternalEvent("localUserUpdated") awaits usersRepository.findOneBy({ id }) (CacheService.ts:148-149)
UpdateEventReadSnapshot ==
	/\ evPc = "IDLE"
	/\ ~dbDeleted
	/\ evPc' = "SNAPSHOT"
	/\ evToken' = dbToken
	/\ evSuspended' = dbSuspended
	/\ UNCHANGED <<dbToken, dbSuspended, dbDeleted, cache1, cache2, fetchState, rotPc, rotSuspended, soloRotation>>

\* CacheService.onInternalEvent resumes and unconditionally sets localUserByNativeTokenCache (CacheService.ts:166)
UpdateEventWriteCache ==
	/\ evPc = "SNAPSHOT"
	/\ evPc' = "DONE"
	/\ IF evToken = "t1"
		THEN
			/\ cache1' = IF evSuspended THEN "SUSPENDED" ELSE "ACTIVE"
			/\ UNCHANGED cache2
		ELSE
			/\ cache2' = IF evSuspended THEN "SUSPENDED" ELSE "ACTIVE"
			/\ UNCHANGED cache1
	/\ UNCHANGED <<dbToken, dbSuspended, dbDeleted, fetchState, evToken, evSuspended, rotPc, rotSuspended, soloRotation>>

\* i/regenerate-token updates DB to t2 and publishes userTokenRegenerated; CacheService awaits findOneByOrFail before delete (CacheService.ts:172-173)
RotateTokenStart ==
	/\ rotPc = "IDLE"
	/\ dbToken = "t1"
	/\ ~dbDeleted
	/\ dbToken' = "t2"
	/\ rotPc' = "READING_DB"
	/\ rotSuspended' = dbSuspended
	/\ soloRotation' = (fetchState = "IDLE" /\ evPc = "IDLE")
	/\ UNCHANGED <<dbSuspended, dbDeleted, cache1, cache2, fetchState, evPc, evToken, evSuspended>>

\* CacheService.onInternalEvent("userTokenRegenerated") finishes findOneByOrFail and runs delete(oldToken) + set(newToken) (CacheService.ts:174-175)
RotateTokenCommit ==
	/\ rotPc = "READING_DB"
	/\ rotPc' = "DONE"
	/\ cache1' = "NONE"
	/\ cache2' = IF rotSuspended THEN "SUSPENDED" ELSE "ACTIVE"
	/\ UNCHANGED <<dbToken, dbSuspended, dbDeleted, fetchState, evPc, evToken, evSuspended, rotSuspended, soloRotation>>

\* UserSuspendService updates DB and publishes userChangeSuspendedState (modeled as immediate cache write when no stale event races)
SuspendUser ==
	/\ ~dbSuspended
	/\ ~dbDeleted
	/\ dbSuspended' = TRUE
	/\ IF dbToken = "t1"
		THEN
			/\ cache1' = "SUSPENDED"
			/\ UNCHANGED cache2
		ELSE
			/\ cache2' = "SUSPENDED"
			/\ UNCHANGED cache1
	/\ UNCHANGED <<dbToken, dbDeleted, fetchState, evPc, evToken, evSuspended, rotPc, rotSuspended, soloRotation>>

\* Hard account deletion causes findOneBy to return null; CacheService.ts:150-158 deletes userByIdCache/localUserByIdCache but omits localUserByNativeTokenCache
DeleteUserHard ==
	/\ ~dbDeleted
	/\ (cache1 # "NONE" \/ cache2 # "NONE")
	/\ dbDeleted' = TRUE
	/\ UNCHANGED <<dbToken, dbSuspended, cache1, cache2, fetchState, evPc, evToken, evSuspended, rotPc, rotSuspended, soloRotation>>

\* Quiescent terminal stutter step so valid end states satisfy NoDeadlock
Done ==
	/\ fetchState = "IDLE"
	/\ evPc # "SNAPSHOT"
	/\ rotPc # "READING_DB"
	/\ (dbToken = "t2" \/ dbSuspended \/ dbDeleted)
	/\ UNCHANGED vars

Next ==
	\/ AuthFetchReadT1
	\/ AuthFetchCommitT1
	\/ UpdateEventReadSnapshot
	\/ UpdateEventWriteCache
	\/ RotateTokenStart
	\/ RotateTokenCommit
	\/ SuspendUser
	\/ DeleteUserHard
	\/ Done

Spec == Init /\ [][Next]_vars

\* Property 1 (sanity guard): solo token rotation without overlapping concurrent events/fetches evicts t1
NoOldTokenAfterSoloRotation ==
	(rotPc = "DONE" /\ soloRotation /\ ~dbDeleted) => (cache1 = "NONE")

\* Property 2 (MemoryKVCache.fetch missing pendingFetches): an in-flight fetch of t1 cannot resurrect t1 after rotation finishes
NoStaleFetchResurrectionAfterInvalidation ==
	(fetchState = "IDLE" /\ rotPc = "DONE" /\ evPc = "IDLE" /\ ~dbDeleted) => (cache1 = "NONE")

\* Property 3 (CacheService auth invalidation promise): after quiescence, revoked t1 is absent, suspended users are not ACTIVE, and deleted users have no cached tokens
NoRevokedOrStaleAuthAfterQuiescence ==
	(fetchState = "IDLE" /\ evPc # "SNAPSHOT" /\ rotPc # "READING_DB") =>
		/\ (dbToken = "t2" => cache1 = "NONE")
		/\ (dbSuspended => (cache1 # "ACTIVE" /\ cache2 # "ACTIVE"))
		/\ (dbDeleted => (cache1 = "NONE" /\ cache2 = "NONE"))

====
