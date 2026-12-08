/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const title = 'Misskey develop native-token L1 cache invalidation';

function describeCacheEntry(label, value) {
	if (value === 'NONE') return `${label} uncached`;
	if (value === 'ACTIVE') return `${label} cached active`;
	return `${label} cached suspended`;
}

export const state = (v) => {
	const dbState = v.dbDeleted
		? 'Account hard-deleted'
		: v.dbSuspended
			? `DB ${v.dbToken} suspended`
			: `DB ${v.dbToken} active`;
	const cacheDesc = `${describeCacheEntry('old token', v.cache1)}, ${describeCacheEntry('new token', v.cache2)}`;
	const pending = [
		v.fetchState === 'IDLE' ? null : (v.fetchState === 'READING_T1_SUSPENDED' ? 'auth lookup suspended snapshot' : 'auth lookup active snapshot'),
		v.evPc === 'SNAPSHOT' ? `update event holds ${v.evToken === 't1' ? 'old token' : 'new token'} snapshot` : null,
		v.rotPc === 'READING_DB' ? 'rotation awaiting DB read' : null,
	].filter(Boolean);
	return [dbState, pending.length > 0 ? `${cacheDesc} while ${pending.join('; ')}` : cacheDesc];
};

export const group = (v) => {
	if (v.dbDeleted) return 'Deleted';
	if (v.dbSuspended) return 'Suspended';
	if (v.dbToken === 't2') return 'Rotated';
	return 'Active';
};

export const colors = {
	Active: 'blue',
	Rotated: 'purple',
	Suspended: 'orange',
	Deleted: 'pink',
};

export const step = (action, from, to) => {
	switch (action) {
		case 'AuthFetchReadT1':
			return 'auth reads old token from DB';
		case 'AuthFetchCommitT1':
			return 'in-flight auth writes old token to cache';
		case 'UpdateEventReadSnapshot':
			return `user update reads ${to.evToken === 't1' ? 'old' : 'new'} token snapshot`;
		case 'UpdateEventWriteCache':
			return `user update writes ${to.evToken === 't1' ? 'old' : 'new'} token to cache`;
		case 'RotateTokenStart':
			return 'token rotates to new token';
		case 'RotateTokenCommit':
			return 'rotation evicts old token and caches new token';
		case 'SuspendUser':
			return 'admin suspends user';
		case 'DeleteUserHard':
			return 'account hard-deleted (token cache untouched)';
		case 'Done':
			return null;
		default:
			return action;
	}
};
