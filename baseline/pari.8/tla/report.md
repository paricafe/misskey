# CacheAuthInvalidation

TLC reached 66 states and 127 steps. The chart draws 10 states and 21 arrows.
The view hides 54 steps, so the chart does not draw them.

## NoRevokedOrStaleAuthAfterQuiescence breaks
The shortest path has 3 steps:
0. Active account, normal operation
1. update event reads active snapshot: Update event holds active snapshot
2. user rotates token and clears old cache: Token rotated while update snapshot pending
3. update event writes stale cache entry: Revoked token resurrected in cache

## Rules that hold
TypeOK, NoStaleFetchCommitAfterSyncDelete, NoDeadlock
