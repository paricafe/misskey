/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shouldSkipBackgroundNetworkWarmup } from './warmup-scheduler.js';

export type IntentPrefetchTarget =
	| {
		kind: 'note';
		noteId: string;
		forceClips: boolean;
	}
	| {
		kind: 'user';
		rawAcct: string;
		username: string;
		host: string | null;
		tab: 'home' | 'overview' | 'notes';
	};

const NOTE_DETAIL_PATH_RE = /^\/notes\/([a-zA-Z0-9]+)(?:\/(replies|reactions|renotes|clips))?\/?$/;
const USER_PROFILE_PATH_RE = /^\/@([^/?#]+)(?:\/(home|overview|notes))?\/?$/;

export function stripPathQueryAndHash(rawPath: string): string {
	const hashIdx = rawPath.indexOf('#');
	const withoutHash = hashIdx >= 0 ? rawPath.slice(0, hashIdx) : rawPath;
	const queryIdx = withoutHash.indexOf('?');
	return queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
}

export function isSameIntentPathname(rawPath: string): boolean {
	if (typeof window === 'undefined' || !window.location) return false;
	const target = stripPathQueryAndHash(rawPath).replace(/\/+$/, '') || '/';
	const current = stripPathQueryAndHash(window.location.pathname).replace(/\/+$/, '') || '/';
	return target === current;
}

export function parseIntentPrefetchTarget(rawPath: string): IntentPrefetchTarget | null {
	if (!rawPath || !rawPath.startsWith('/') || rawPath.startsWith('//')) return null;
	const pathname = stripPathQueryAndHash(rawPath);

	const noteMatch = NOTE_DETAIL_PATH_RE.exec(pathname);
	if (noteMatch) {
		return {
			kind: 'note',
			noteId: noteMatch[1],
			forceClips: noteMatch[2] === 'clips',
		};
	}

	const userMatch = USER_PROFILE_PATH_RE.exec(pathname);
	if (userMatch) {
		let decoded: string;
		try {
			decoded = decodeURIComponent(userMatch[1]);
		} catch {
			return null;
		}
		if (!decoded || /\s/.test(decoded) || decoded.startsWith('@') || decoded.includes('/') || decoded.includes('\\') || decoded.includes('?') || decoded.includes('#')) {
			return null;
		}
		const atIdx = decoded.indexOf('@');
		const username = atIdx >= 0 ? decoded.slice(0, atIdx) : decoded;
		const host = atIdx >= 0 ? decoded.slice(atIdx + 1) : '';
		if (!username || !/^[a-zA-Z0-9._-]+$/.test(username)) return null;
		if (atIdx >= 0 && (!host || host.includes('@') || host.startsWith('.') || host.endsWith('.'))) return null;
		const rawTab = userMatch[2];
		const tab: 'home' | 'overview' | 'notes' = rawTab === 'notes'
			? 'notes'
			: rawTab === 'home'
				? 'home'
				: 'overview';
		return {
			kind: 'user',
			rawAcct: decoded,
			username,
			host: host.length > 0 ? host : null,
			tab,
		};
	}

	return null;
}

export function canRunIntentDataPrefetch(): boolean {
	if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
	return !shouldSkipBackgroundNetworkWarmup();
}

export function buildNoteIntentCacheKey(accountId: string | null | undefined, noteId: string, forceClips: boolean): string {
	return `${accountId ?? 'guest'}\0notes/detail\0${noteId}\0${forceClips ? '1' : '0'}`;
}

export function buildUserIntentCacheKey(
	accountId: string | null | undefined,
	username: string,
	host: string | null | undefined,
	notesLimit: number,
	filesLimit: number,
): string {
	const normUser = username.toLowerCase();
	const normHost = host ? host.toLowerCase() : '';
	return `${accountId ?? 'guest'}\0users/detail\0${normUser}@${normHost}\0${notesLimit}:${filesLimit}`;
}

type IntentEntry = {
	promise: Promise<unknown>;
	settled: boolean;
	consumed: boolean;
	expiresAt: number;
};

export type IntentDataPrefetchStore = {
	prefetch: <T>(key: string, fetcher: () => Promise<T>) => Promise<T>;
	consumeOrFetch: <T>(
		key: string,
		fetcher: () => Promise<T>,
		options?: { bypassCache?: boolean; onPrefetchConsumed?: (value: T) => void },
	) => Promise<T>;
	has: (key: string) => boolean;
	delete: (key: string) => void;
	clear: () => void;
	readonly size: number;
};

export function createIntentDataPrefetchStore(options: {
	ttlMs?: number;
	maxEntries?: number;
	now?: () => number;
} = {}): IntentDataPrefetchStore {
	const ttlMs = options.ttlMs ?? 20_000;
	const maxEntries = options.maxEntries ?? 16;
	const now = options.now ?? (() => Date.now());
	const entries = new Map<string, IntentEntry>();
	let expiryTimer: ReturnType<typeof setTimeout> | null = null;

	const clearExpiryTimer = () => {
		if (expiryTimer != null) {
			globalThis.clearTimeout(expiryTimer);
			expiryTimer = null;
		}
	};

	const scheduleExpiryTimer = () => {
		clearExpiryTimer();
		if (entries.size === 0) return;
		let earliest = Infinity;
		for (const entry of entries.values()) {
			if (entry.expiresAt < earliest) earliest = entry.expiresAt;
		}
		if (!Number.isFinite(earliest)) return;
		const delay = Math.max(1, earliest - now());
		expiryTimer = globalThis.setTimeout(() => {
			expiryTimer = null;
			pruneExpired(now());
			scheduleExpiryTimer();
		}, delay);
	};

	const pruneExpired = (ts: number) => {
		for (const [key, entry] of entries) {
			if (ts > entry.expiresAt) {
				entries.delete(key);
			}
		}
	};

	const touch = (key: string, entry: IntentEntry) => {
		entries.delete(key);
		entries.set(key, entry);
	};

	return {
		prefetch<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
			const ts = now();
			pruneExpired(ts);
			const existing = entries.get(key);
			if (existing) {
				touch(key, existing);
				scheduleExpiryTimer();
				return existing.promise as Promise<T>;
			}
			const promise = fetcher();
			const entry: IntentEntry = {
				promise,
				settled: false,
				consumed: false,
				expiresAt: ts + ttlMs,
			};
			entries.set(key, entry);
			while (entries.size > maxEntries) {
				const oldest = entries.keys().next().value;
				if (oldest === undefined) break;
				entries.delete(oldest);
			}
			scheduleExpiryTimer();
			void promise.then(
				() => {
					if (entries.get(key) === entry) {
						entry.settled = true;
						if (entry.consumed) {
							entries.delete(key);
							scheduleExpiryTimer();
						}
					}
				},
				() => {
					if (entries.get(key) === entry) {
						entries.delete(key);
						scheduleExpiryTimer();
					}
				},
			);
			return promise;
		},

		consumeOrFetch<T>(
			key: string,
			fetcher: () => Promise<T>,
			consumeOptions?: { bypassCache?: boolean; onPrefetchConsumed?: (value: T) => void },
		): Promise<T> {
			const ts = now();
			pruneExpired(ts);
			if (!consumeOptions?.bypassCache) {
				const existing = entries.get(key);
				if (existing) {
					if (existing.settled) {
						entries.delete(key);
					} else {
						existing.consumed = true;
						touch(key, existing);
					}
					scheduleExpiryTimer();
					const shared = existing.promise as Promise<T>;
					if (consumeOptions?.onPrefetchConsumed) {
						const cb = consumeOptions.onPrefetchConsumed;
						void shared.then(cb, () => {});
					}
					return shared;
				}
			}
			scheduleExpiryTimer();
			return fetcher();
		},

		has(key: string): boolean {
			const entry = entries.get(key);
			if (!entry) return false;
			if (now() > entry.expiresAt) {
				entries.delete(key);
				scheduleExpiryTimer();
				return false;
			}
			return true;
		},

		delete(key: string): void {
			entries.delete(key);
			scheduleExpiryTimer();
		},

		clear(): void {
			entries.clear();
			clearExpiryTimer();
		},

		get size(): number {
			pruneExpired(now());
			scheduleExpiryTimer();
			return entries.size;
		},
	};
}
