# BlockFollowExclusion

TLC reached 244 states and 554 steps. The chart draws 5 states and 14 arrows.
The chart does not draw 284 steps that stay in one chart state.
The view hides 26 steps, so the chart does not draw them.

## BlockExcludesFollowing breaks
The shortest path has 4 steps:
0. Following active
1. block clears follow: Not following
2. follow passes block check: Not following
3. block saves record: Blocked cleanly
4. follow saves record: Blocked while following

## FollowCounterNonNegative breaks
The shortest path has 4 steps:
0. Following active
1. unfollow sees relation: Following active
2. block clears follow: Not following
3. unfollow deletes relation: Not following
4. unfollow subtracts counter: Negative follower count

## FollowCounterExact breaks
The shortest path has 5 steps:
0. Following active
1. unfollow sees relation: Following active
2. block clears follow: Not following
3. block saves record: Blocked cleanly
4. unfollow deletes relation: Blocked cleanly
5. unfollow subtracts counter: Negative follower count

## Rules that hold
TypeOK, NoDeadlock
