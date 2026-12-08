# CacheAuthInvalidation

TLC reached 380 states and 784 steps. The chart draws 138 states and 375 arrows.
The view hides 96 steps, so the chart does not draw them.

## NoRevokedOrStaleAuthAfterQuiescence breaks
The shortest path has 2 steps:
0. DB t1 active / old token uncached, new token uncached
1. admin suspends user: DB t1 suspended / old token cached suspended, new token uncached
2. account hard-deleted (token cache untouched): Account hard-deleted / old token cached suspended, new token uncached

## NoStaleFetchResurrectionAfterInvalidation breaks
The shortest path has 4 steps:
0. DB t1 active / old token uncached, new token uncached
1. auth reads old token from DB: DB t1 active / old token uncached, new token uncached while auth lookup active snapshot
2. token rotates to new token: DB t2 active / old token uncached, new token uncached while auth lookup active snapshot; rotation awaiting DB read
3. rotation evicts old token and caches new token: DB t2 active / old token uncached, new token cached active while auth lookup active snapshot
4. in-flight auth writes old token to cache: DB t2 active / old token cached active, new token cached active

## Rules that hold
TypeOK, NoOldTokenAfterSoloRotation, NoDeadlock
