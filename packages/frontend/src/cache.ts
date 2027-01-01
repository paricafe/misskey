/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { Cache } from '@/utility/cache.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { pruneClassicAntennaHighlights } from '@/utility/antenna-highlight.js';

export const clipsCache = new Cache<Misskey.entities.Clip[]>(1000 * 60 * 30, () => misskeyApi('clips/list', { limit: 30 }));
export const rolesCache = new Cache(1000 * 60 * 30, () => misskeyApi('admin/roles/list', { limit: 30 }));
export const userListsCache = new Cache<Misskey.entities.UserList[]>(1000 * 60 * 30, () => misskeyApi('users/lists/list'));
export const antennasCache = new Cache<Misskey.entities.Antenna[]>(1000 * 60 * 30, () => misskeyApi('antennas/list', { limit: 30 }).then((list) => {
	if (Array.isArray(list)) pruneClassicAntennaHighlights(list.map((item) => item.id));
	return list;
}));
export const followedChannelsCache = new Cache<Misskey.entities.Channel[]>(1000 * 60 * 30, () => misskeyApi('channels/followed', { limit: 100 }));
export const favoritedClipsCache = new Cache<Misskey.entities.Clip[]>(1000 * 60 * 30, () => misskeyApi('clips/my-favorites', {}));

const USER_DETAILED_CACHE_MAX = 32;
const USER_DETAILED_CACHE_TTL_MS = 1000 * 60 * 5;
const USER_LITE_CACHE_MAX = 256;
const USER_LITE_CACHE_TTL_MS = 1000 * 60 * 10;
const userDetailedByAcct = new Map<string, { user: Misskey.entities.UserDetailed; expiresAt: number }>();
const userLiteByAcct = new Map<string, { user: Misskey.entities.UserLite; expiresAt: number }>();

function makeUserAcctKey(username: string, host: string | null | undefined): string {
	const normUser = username.toLowerCase();
	const normHost = host ? host.toLowerCase() : '';
	return `${normUser}@${normHost}`;
}

function isUserLiteLike(value: unknown): value is Misskey.entities.UserLite {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
	const obj = value as Record<string, unknown>;
	return typeof obj.id === 'string'
		&& typeof obj.username === 'string'
		&& 'host' in obj
		&& 'avatarUrl' in obj;
}

export function getCachedUserLite(username: string, host: string | null | undefined): Misskey.entities.UserLite | null {
	const key = makeUserAcctKey(username, host);
	const entry = userLiteByAcct.get(key);
	if (!entry) return null;
	if (Date.now() > entry.expiresAt) {
		userLiteByAcct.delete(key);
		return null;
	}
	userLiteByAcct.delete(key);
	userLiteByAcct.set(key, entry);
	return entry.user;
}

export function setCachedUserLite(user: Misskey.entities.UserLite): void {
	const key = makeUserAcctKey(user.username, user.host);
	if (userLiteByAcct.has(key)) {
		userLiteByAcct.delete(key);
	} else if (userLiteByAcct.size >= USER_LITE_CACHE_MAX) {
		const oldest = userLiteByAcct.keys().next().value;
		if (oldest !== undefined) userLiteByAcct.delete(oldest);
	}
	userLiteByAcct.set(key, {
		user,
		expiresAt: Date.now() + USER_LITE_CACHE_TTL_MS,
	});
}

export function deleteCachedUserLite(username: string, host: string | null | undefined): void {
	userLiteByAcct.delete(makeUserAcctKey(username, host));
}

export function ingestClassicUsersFromPayload(payload: unknown): void {
	let visited = 0;
	const walk = (value: unknown, depth: number): void => {
		if (depth > 3 || visited > 512 || !value || typeof value !== 'object') return;
		visited += 1;
		if (Array.isArray(value)) {
			for (let i = 0; i < value.length && visited <= 512; i++) {
				walk(value[i], depth + 1);
			}
			return;
		}
		if (isUserLiteLike(value)) {
			setCachedUserLite(value);
			const maybePinned = (value as { pinnedNotes?: unknown }).pinnedNotes;
			if (Array.isArray(maybePinned)) {
				walk(maybePinned, depth + 1);
			}
			return;
		}
		const obj = value as Record<string, unknown>;
		if ('user' in obj) walk(obj.user, depth + 1);
		if ('reply' in obj) walk(obj.reply, depth + 1);
		if ('renote' in obj) walk(obj.renote, depth + 1);
		if ('notes' in obj) walk(obj.notes, depth + 1);
		if ('mediaNotes' in obj) walk(obj.mediaNotes, depth + 1);
		if ('featuredNotes' in obj) walk(obj.featuredNotes, depth + 1);
		if ('conversation' in obj) walk(obj.conversation, depth + 1);
		if ('children' in obj) walk(obj.children, depth + 1);
		if ('note' in obj) walk(obj.note, depth + 1);
	};
	walk(payload, 0);
}

export function getCachedUserDetailed(username: string, host: string | null | undefined): Misskey.entities.UserDetailed | null {
	const key = makeUserAcctKey(username, host);
	const entry = userDetailedByAcct.get(key);
	if (!entry) return null;
	if (Date.now() > entry.expiresAt) {
		userDetailedByAcct.delete(key);
		return null;
	}
	userDetailedByAcct.delete(key);
	userDetailedByAcct.set(key, entry);
	return entry.user;
}

export function setCachedUserDetailed(user: Misskey.entities.UserDetailed): void {
	const key = makeUserAcctKey(user.username, user.host);
	if (userDetailedByAcct.has(key)) {
		userDetailedByAcct.delete(key);
	} else if (userDetailedByAcct.size >= USER_DETAILED_CACHE_MAX) {
		const oldest = userDetailedByAcct.keys().next().value;
		if (oldest !== undefined) userDetailedByAcct.delete(oldest);
	}
	userDetailedByAcct.set(key, {
		user,
		expiresAt: Date.now() + USER_DETAILED_CACHE_TTL_MS,
	});
	setCachedUserLite(user);
}

export function deleteCachedUserDetailed(username: string, host: string | null | undefined): void {
	const key = makeUserAcctKey(username, host);
	userDetailedByAcct.delete(key);
	userLiteByAcct.delete(key);
}

export function clearCachedUsersForTest(): void {
	userDetailedByAcct.clear();
	userLiteByAcct.clear();
}
