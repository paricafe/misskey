# CacheAuthInvalidation

TLC reached 224 states and 548 steps. The chart draws 8 states and 10 arrows.
The chart does not draw 243 steps that stay in one chart state.
The view hides 55 steps, so the chart does not draw them.

## NoStaleRedisOverwrite breaks
The shortest path has 3 steps:
0. Auth Token active, RedisKV KV clean
1. cache miss begins loading: Auth Token active, RedisKV KV fetch pending
2. direct write saves new value: Auth Token active, RedisKV KV fetch pending
3. slow miss commits value: Auth Token active, RedisKV Stale KV overwrite

## NoDeletedUserResurrectedInTokenCache breaks
The shortest path has 4 steps:
0. Auth Token active, RedisKV KV clean
1. profile update reads old user: Auth Token active, RedisKV KV clean
2. user deletes account: Auth Token active, RedisKV KV clean
3. workers clear deleted user and close stream: Auth Deleted and evicted, RedisKV KV clean
4. profile update writes cache: Auth Deleted user cached, RedisKV KV clean

## NoRevokedNativeTokenCached breaks
The shortest path has 4 steps:
0. Auth Token active, RedisKV KV clean
1. profile update reads old user: Auth Token active, RedisKV KV clean
2. user rotates token: Auth Token active, RedisKV KV clean
3. workers clear old token and close stream: Auth Token rotated, RedisKV KV clean
4. profile update writes cache: Auth Revoked token cached, RedisKV KV clean

## Rules that hold
TypeOK, NoRevokedWsSurvives, NoDeadlock
