/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { getEntityNewestCursorId } from '@@/js/grouped-notification-cursor.js';
import {
	isTimelineSnapshotScopeCurrent,
	registerTimelineSnapshotPurgeListener,
} from '@@/js/timeline-snapshot-cache.js';
import type { TimelineSnapshotScope } from '@@/js/timeline-snapshot-cache.js';
import { isSigningOut } from '@/signout-state.js';
import { isDirectMessageNote } from '@/utility/unified-chat.js';

const TRENDS_KEY_PREFIX = 'mk_widget_trends_v1:';
const NOTIFS_KEY_PREFIX = 'mk_widget_notifs_v2:';
const LEGACY_NOTIFS_KEY_PREFIX = 'mk_widget_notifs_v1:';
const TRENDS_TTL_MS = 30 * 60 * 1000;
const NOTIFS_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 60_000;
const MAX_TRENDS_ITEMS = 10;
const MAX_NOTIFS_ITEMS = 15;
const MAX_NOTIFS_BYTES = 32 * 1024;
const MAX_NOTIFS_RECORDS_PER_ACCOUNT = 2;

type CachedTrendsRecord = {
	savedAt: number;
	items: Misskey.entities.HashtagsTrendResponse;
};

type CachedNotificationsRecord = {
	storageKey: string;
	accountScope: string;
	savedAt: number;
	visibilityEpoch: number;
	canFetchOlder: boolean;
	rawOldestCursor: string | null;
	notifications: Misskey.entities.Notification[];
};

function getStorage(): Storage | null {
	if (typeof window === 'undefined') return null;
	try {
		return window.localStorage ?? null;
	} catch {
		return null;
	}
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function estimateUtf8Bytes(text: string): number {
	if (typeof TextEncoder === 'function') {
		return new TextEncoder().encode(text).byteLength;
	}
	return text.length * 2;
}

function isValidTrendItem(item: unknown): item is Misskey.entities.HashtagsTrendResponse[number] {
	if (!isPlainRecord(item)) return false;
	if (typeof item.tag !== 'string' || item.tag.length === 0 || item.tag.length > 128) return false;
	if (typeof item.usersCount !== 'number' || !Number.isFinite(item.usersCount) || item.usersCount < 0) return false;
	if (!Array.isArray(item.chart) || item.chart.length < 1 || item.chart.length > 64) return false;
	for (const point of item.chart) {
		if (typeof point !== 'number' || !Number.isFinite(point) || point < 0) return false;
	}
	return true;
}

function isValidTimestamp(savedAt: unknown, ttlMs: number, now: number): savedAt is number {
	return typeof savedAt === 'number'
		&& Number.isFinite(savedAt)
		&& now - savedAt <= ttlMs
		&& savedAt <= now + MAX_FUTURE_SKEW_MS;
}

function normalizeExcludeTypesKey(excludeTypes?: readonly string[] | null): string {
	if (!excludeTypes || excludeTypes.length === 0) return '';
	return [...new Set(excludeTypes)].sort().join(',');
}

function buildNotifsStorageKey(
	accountScope: string,
	grouped: boolean,
	excludeTypes?: readonly string[] | null,
): string {
	return `${NOTIFS_KEY_PREFIX}${accountScope}|${grouped ? 'g' : 'r'}|${normalizeExcludeTypesKey(excludeTypes)}`;
}

function isValidNotificationItem(item: unknown): item is Misskey.entities.Notification {
	if (!isPlainRecord(item)) return false;
	if (typeof item.id !== 'string' || item.id.length === 0) return false;
	if ('newestId' in item && item.newestId !== undefined && (typeof item.newestId !== 'string' || item.newestId.length === 0)) return false;
	if (typeof item.createdAt !== 'string' || item.createdAt.length === 0) return false;
	if (typeof item.type !== 'string' || item.type.length === 0) return false;
	if (item.type === 'reaction:grouped' || item.type === 'renote:grouped') {
		if (typeof item.newestId !== 'string' || item.newestId.length === 0) return false;
	}
	if ('note' in item && item.note != null) {
		if (!isPlainRecord(item.note)) return false;
		if (typeof item.note.id !== 'string' || item.note.id.length === 0) return false;
		if (item.note.visibility === 'specified') return false;
		if (isDirectMessageNote(item.note as unknown as Misskey.entities.Note)) return false;
	}
	return true;
}

function isDescendingNotificationIds(items: readonly { id: string }[]): boolean {
	for (let i = 1; i < items.length; i++) {
		if (getEntityNewestCursorId(items[i]!) > getEntityNewestCursorId(items[i - 1]!)) return false;
	}
	return true;
}

function safeRemove(storage: Storage, key: string): void {
	try {
		storage.removeItem(key);
	} catch {
	}
}

export function readCachedWidgetTrends(
	host: string,
	now = Date.now(),
): Misskey.entities.HashtagsTrendResponse | null {
	const storage = getStorage();
	if (!storage || !host) return null;
	const key = `${TRENDS_KEY_PREFIX}${host}`;
	let raw: string | null = null;
	try {
		raw = storage.getItem(key);
	} catch {
		return null;
	}
	if (!raw) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		safeRemove(storage, key);
		return null;
	}
	if (
		!isPlainRecord(parsed)
		|| !isValidTimestamp(parsed.savedAt, TRENDS_TTL_MS, now)
		|| !Array.isArray(parsed.items)
		|| parsed.items.length > MAX_TRENDS_ITEMS
		|| !parsed.items.every(isValidTrendItem)
	) {
		safeRemove(storage, key);
		return null;
	}
	return parsed.items;
}

export function writeCachedWidgetTrends(
	host: string,
	stats: Misskey.entities.HashtagsTrendResponse,
	now = Date.now(),
): void {
	const storage = getStorage();
	if (!storage || !host) return;
	const key = `${TRENDS_KEY_PREFIX}${host}`;
	const items = stats.slice(0, MAX_TRENDS_ITEMS);
	if (!items.every(isValidTrendItem)) return;
	const record: CachedTrendsRecord = {
		savedAt: now,
		items,
	};
	try {
		storage.setItem(key, JSON.stringify(record));
	} catch {
	}
}

export function readCachedWidgetNotifications(params: {
	scope: TimelineSnapshotScope;
	grouped: boolean;
	excludeTypes?: readonly string[] | null;
	now?: number;
}): {
	notifications: Misskey.entities.Notification[];
	canFetchOlder: boolean;
	rawOldestCursor: string | null;
} | null {
	const { scope, grouped, excludeTypes } = params;
	if (!isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return null;
	const storage = getStorage();
	if (!storage) return null;
	const storageKey = buildNotifsStorageKey(scope.accountScope, grouped, excludeTypes);
	let raw: string | null = null;
	try {
		raw = storage.getItem(storageKey);
	} catch {
		return null;
	}
	if (!raw) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		safeRemove(storage, storageKey);
		return null;
	}
	const now = params.now ?? Date.now();
	const visibilityEpoch = isPlainRecord(parsed) && typeof parsed.visibilityEpoch === 'number' && Number.isFinite(parsed.visibilityEpoch)
		? parsed.visibilityEpoch
		: -1;
	const invalid = !isPlainRecord(parsed)
		|| parsed.storageKey !== storageKey
		|| parsed.accountScope !== scope.accountScope
		|| visibilityEpoch < scope.visibilityEpoch
		|| !isValidTimestamp(parsed.savedAt, NOTIFS_TTL_MS, now)
		|| !Array.isArray(parsed.notifications)
		|| parsed.notifications.length === 0
		|| parsed.notifications.length > MAX_NOTIFS_ITEMS
		|| !isDescendingNotificationIds(parsed.notifications)
		|| !parsed.notifications.every(isValidNotificationItem);

	if (invalid || !isPlainRecord(parsed)) {
		safeRemove(storage, storageKey);
		return null;
	}
	const notifications = parsed.notifications as Misskey.entities.Notification[];
	return {
		notifications,
		canFetchOlder: Boolean(parsed.canFetchOlder),
		rawOldestCursor: typeof parsed.rawOldestCursor === 'string' && parsed.rawOldestCursor.length > 0
			? parsed.rawOldestCursor
			: (notifications.at(-1)?.id ?? null),
	};
}

function isNotifsCacheKeyForScope(key: string, accountScope: string | null): boolean {
	if (accountScope == null) {
		return key.startsWith(NOTIFS_KEY_PREFIX) || key.startsWith(LEGACY_NOTIFS_KEY_PREFIX);
	}
	return key.startsWith(`${NOTIFS_KEY_PREFIX}${accountScope}|`)
		|| key.startsWith(`${LEGACY_NOTIFS_KEY_PREFIX}${accountScope}|`);
}

function evictOverflowNotificationKeys(storage: Storage, accountScope: string, incomingKey: string): void {
	const sameAccount: Array<{ key: string; savedAt: number }> = [];
	try {
		for (let i = 0; i < storage.length; i++) {
			const key = storage.key(i);
			if (!key || !isNotifsCacheKeyForScope(key, accountScope) || key === incomingKey) continue;
			let savedAt = 0;
			try {
				const parsed = JSON.parse(storage.getItem(key) ?? 'null') as unknown;
				if (isPlainRecord(parsed) && typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt)) {
					savedAt = parsed.savedAt;
				}
			} catch {
			}
			sameAccount.push({ key, savedAt });
		}
	} catch {
		return;
	}
	sameAccount.sort((a, b) => a.savedAt - b.savedAt);
	while (sameAccount.length >= MAX_NOTIFS_RECORDS_PER_ACCOUNT) {
		const evicted = sameAccount.shift();
		if (evicted) safeRemove(storage, evicted.key);
	}
}

export function writeCachedWidgetNotifications(params: {
	scope: TimelineSnapshotScope;
	grouped: boolean;
	excludeTypes?: readonly string[] | null;
	notifications: readonly Misskey.entities.Notification[];
	canFetchOlder: boolean;
	rawOldestCursor: string | null;
	now?: number;
}): void {
	const { scope, grouped, excludeTypes } = params;
	if (!isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return;
	const storage = getStorage();
	if (!storage) return;

	const storageKey = buildNotifsStorageKey(scope.accountScope, grouped, excludeTypes);
	const filtered: Misskey.entities.Notification[] = [];
	let truncated = false;
	for (const item of params.notifications) {
		if (!isValidNotificationItem(item)) continue;
		if (filtered.length >= MAX_NOTIFS_ITEMS) {
			truncated = true;
			break;
		}
		filtered.push(item);
	}
	if (filtered.length === 0 || !isDescendingNotificationIds(filtered)) {
		safeRemove(storage, storageKey);
		return;
	}

	const now = params.now ?? Date.now();
	let notifications = filtered;
	let canFetchOlder = params.canFetchOlder || truncated;
	let rawOldestCursor = truncated
		? (notifications.at(-1)?.id ?? null)
		: (params.rawOldestCursor ?? notifications.at(-1)?.id ?? null);

	let serialized = '';
	while (notifications.length > 0) {
		const record: CachedNotificationsRecord = {
			storageKey,
			accountScope: scope.accountScope,
			savedAt: now,
			visibilityEpoch: scope.visibilityEpoch,
			canFetchOlder,
			rawOldestCursor,
			notifications,
		};
		try {
			serialized = JSON.stringify(record);
		} catch {
			return;
		}
		if (estimateUtf8Bytes(serialized) <= MAX_NOTIFS_BYTES) break;
		notifications = notifications.slice(0, notifications.length - 1);
		canFetchOlder = true;
		rawOldestCursor = notifications.at(-1)?.id ?? null;
	}
	if (notifications.length === 0 || !serialized) {
		safeRemove(storage, storageKey);
		return;
	}

	if (!isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return;
	evictOverflowNotificationKeys(storage, scope.accountScope, storageKey);
	try {
		storage.setItem(storageKey, serialized);
	} catch {
	}
}

export function deleteCachedWidgetNotifications(params: {
	scope: TimelineSnapshotScope;
	grouped: boolean;
	excludeTypes?: readonly string[] | null;
}): void {
	const storage = getStorage();
	if (!storage) return;
	const storageKey = buildNotifsStorageKey(params.scope.accountScope, params.grouped, params.excludeTypes);
	safeRemove(storage, storageKey);
}

export function purgeWidgetNotificationsForAccountScope(accountScope: string | null): void {
	const storage = getStorage();
	if (!storage) return;
	const toRemove: string[] = [];
	try {
		for (let i = 0; i < storage.length; i++) {
			const key = storage.key(i);
			if (key && isNotifsCacheKeyForScope(key, accountScope)) {
				toRemove.push(key);
			}
		}
	} catch {
		return;
	}
	for (const key of toRemove) {
		safeRemove(storage, key);
	}
}

export function clearAllWidgetSwrCaches(): void {
	const storage = getStorage();
	if (!storage) return;
	const toRemove: string[] = [];
	try {
		for (let i = 0; i < storage.length; i++) {
			const key = storage.key(i);
			if (key && (key.startsWith(TRENDS_KEY_PREFIX) || isNotifsCacheKeyForScope(key, null))) {
				toRemove.push(key);
			}
		}
	} catch {
		return;
	}
	for (const key of toRemove) {
		safeRemove(storage, key);
	}
}

registerTimelineSnapshotPurgeListener((accountScope) => {
	purgeWidgetNotificationsForAccountScope(accountScope);
});
