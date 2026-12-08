/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const title = 'Misskey Native Auth L1 Cache Invalidation';

export const colors = {
	setup: 'blue',
	inflight: 'yellow',
	safe: 'teal',
	broken: 'orange',
};

function isRevokedCached(v) {
	return v.dbToken === 't2' && v.cache1 !== 'NONE';
}

function isSuspendedCachedActive(v) {
	return v.dbSuspended && (v.cache1 === 'ACTIVE' || v.cache2 === 'ACTIVE');
}

export function group(v) {
	if (v.dbToken === 't1' && !v.dbSuspended && v.evPc === 'IDLE' && v.fetchState === 'IDLE') {
		return 'setup';
	}
	if (v.fetchState === 'IDLE' && v.evPc !== 'SNAPSHOT' && (isRevokedCached(v) || isSuspendedCachedActive(v))) {
		return 'broken';
	}
	if (v.evPc === 'SNAPSHOT') {
		return 'inflight';
	}
	return 'safe';
}

export function state(v) {
	const settled = v.fetchState === 'IDLE' && v.evPc !== 'SNAPSHOT';
	if (settled && isRevokedCached(v)) {
		return 'Revoked token resurrected in cache';
	}
	if (settled && isSuspendedCachedActive(v)) {
		return 'Suspended account cached active';
	}
	if (v.evPc === 'SNAPSHOT') {
		if (v.dbToken === 't2' && v.dbSuspended) {
			return 'Suspended after rotation while update snapshot pending';
		}
		if (v.dbToken === 't2') {
			return 'Token rotated while update snapshot pending';
		}
		if (v.dbSuspended) {
			return 'Suspended while update snapshot pending';
		}
		return 'Update event holds active snapshot';
	}
	if (v.dbToken === 't2' && v.dbSuspended) {
		return 'Rotated and suspended, cache safe';
	}
	if (v.dbToken === 't2') {
		return 'Token rotated, old token cleared';
	}
	if (v.dbSuspended) {
		return 'Account suspended, cache marked suspended';
	}
	return 'Active account, normal operation';
}

export function step(action, from, to) {
	if (state(from) === state(to)) return null;
	switch (action) {
		case 'UpdateEventReadSnapshot':
			return 'update event reads active snapshot';
		case 'UpdateEventWriteCache':
			return 'update event writes stale cache entry';
		case 'RotateToken':
			return 'user rotates token and clears old cache';
		case 'SuspendUser':
			return 'admin suspends account';
		case 'AuthFetchReadT1':
		case 'AuthFetchCommitT1':
		case 'Done':
			return null;
		default:
			return action;
	}
}
