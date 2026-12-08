export const title = 'Misskey backend block, follow, and unfollow concurrency';

export const colors = {
	Healthy: 'blue',
	InProgress: 'orange',
	Violated: 'pink',
};

export function group(v) {
	if (v.blockPc === 'done' && v.dbFollowing) return 'Violated';
	if (v.followersCount < 0) return 'Violated';
	if (
		['idle', 'done'].includes(v.followPc) &&
		['idle', 'done'].includes(v.blockPc) &&
		['idle', 'done'].includes(v.unfollow1Pc) &&
		['idle', 'done'].includes(v.unfollow2Pc) &&
		v.followersCount !== (v.dbFollowing ? 1 : 0)
	) {
		return 'Violated';
	}
	if (v.blockPc === 'unfollowed' || v.followPc === 'checked_ok' || ['found', 'deleted'].includes(v.unfollow1Pc) || ['found', 'deleted'].includes(v.unfollow2Pc)) {
		return 'InProgress';
	}
	return 'Healthy';
}

export function state(v) {
	if (v.blockPc === 'done' && v.dbFollowing) return 'Blocked while following';
	if (v.followersCount < 0) return 'Negative follower count';
	if (v.dbBlocked) return 'Blocked cleanly';
	return v.dbFollowing ? 'Following active' : 'Not following';
}

export function step(action) {
	switch (action) {
		case 'BlockUnfollowStep':
			return 'block clears follow';
		case 'BlockInsertStep':
			return 'block saves record';
		case 'FollowCheckNotBlocked':
			return 'follow passes block check';
		case 'FollowInsertRow':
			return 'follow saves record';
		case 'Unfollow1Find':
		case 'Unfollow2Find':
			return 'unfollow sees relation';
		case 'Unfollow1Delete':
		case 'Unfollow2Delete':
			return 'unfollow deletes relation';
		case 'Unfollow1Decrement':
		case 'Unfollow2Decrement':
			return 'unfollow subtracts counter';
		case 'Done':
			return null;
		default:
			return action;
	}
}
