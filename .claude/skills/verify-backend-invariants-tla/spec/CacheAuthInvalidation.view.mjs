export const title = 'Misskey backend token cache, WebSocket auth, and Redis KV write paths';

export const colors = {
	Healthy: 'blue',
	StaleBug: 'pink',
};

export function group(v) {
	if (v.wsState === 'open_T1' && (v.regenEv === 'processed' || v.delEv === 'processed')) return 'StaleBug';
	if (v.regenEv === 'processed' && v.tokenCache === 'T1_active') return 'StaleBug';
	if (v.delEv === 'processed' && v.tokenCache !== 'none') return 'StaleBug';
	if (v.redisWriteFresh && v.fetchPc === 'done' && v.redisVal === 'v0_stale') return 'StaleBug';
	return 'Healthy';
}

export function state(v) {
	let auth = 'Token active';
	if (v.delEv === 'processed') {
		auth = v.tokenCache === 'none' ? 'Deleted and evicted' : 'Deleted user cached';
	} else if (v.regenEv === 'processed') {
		auth = v.tokenCache === 'T1_active' ? 'Revoked token cached' : 'Token rotated';
	}

	let kv = 'KV clean';
	if (v.redisWriteFresh && v.fetchPc === 'done' && v.redisVal === 'v0_stale') {
		kv = 'Stale KV overwrite';
	} else if (v.fetchPc === 'read_v0') {
		kv = 'KV fetch pending';
	}

	return {
		Auth: auth,
		RedisKV: kv,
	};
}

export function step(action) {
	switch (action) {
		case 'StartLocalUserUpdate':
			return 'profile update reads old user';
		case 'StartRedisFetch':
			return 'cache miss begins loading';
		case 'Done':
			return null;
		case 'FinishLocalUserUpdate':
			return 'profile update writes cache';
		case 'RegenerateToken':
			return 'user rotates token';
		case 'ProcessRegenerateEvent':
			return 'workers clear old token and close stream';
		case 'DeleteAccount':
			return 'user deletes account';
		case 'ProcessDeleteEvent':
			return 'workers clear deleted user and close stream';
		case 'RedisDirectSet':
			return 'direct write saves new value';
		case 'FinishRedisFetch':
			return 'slow miss commits value';
		default:
			return action;
	}
}
