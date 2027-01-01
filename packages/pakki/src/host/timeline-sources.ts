/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import type { PakkiTimelineSources, PakkiTimelineSrc } from '@/runtime/types.js';
import { pakkiToast } from '@/overlays/PakkiOverlayHost.js';
import { AsyncCache } from '@/runtime/caches.js';
import { pakkiApi, PakkiApiError } from '@/runtime/api.js';
import { i18n } from '@/runtime/i18n.js';
import { getPref, commitPref, getStoreVal } from '@/runtime/preferences.js';
import { getAccount, getInstance, subscribeSession } from '@/runtime/session.js';
import { pakkiStorage } from '@/runtime/storage.js';
import {
	cachePakkiAntennaEntities,
	invalidatePakkiAntennaEntityCache,
	prunePakkiAntennaHighlights,
} from '@/runtime/antenna-highlight.js';

type PinnedSourceItem = Misskey.entities.UserList | Misskey.entities.Antenna | Misskey.entities.Channel;
type SourcePrefix = 'list' | 'antenna' | 'channel';
type SetTimelineSrc = (src: PakkiTimelineSrc) => void;

function hasCurrentAccount() {
	const account = getAccount();
	return account != null && pakkiStorage.getItemAsJson<{ id: string }>('account')?.id === account.id;
}

function canUseOfflineSources(error: unknown) {
	if (error instanceof PakkiApiError) return error.status === 408 || error.status === 429 || error.status >= 500;
	return error instanceof TypeError || (error instanceof DOMException && ['NetworkError', 'TimeoutError'].includes(error.name));
}

function createSourceCache<T extends PinnedSourceItem>(
	prefix: SourcePrefix,
	endpoint: string,
	pinned: () => T[],
	commit: (items: T[]) => void,
	params?: Record<string, unknown>,
) {
	const createCache = () => new AsyncCache<T[]>(60_000, async () => {
		const items = await pakkiApi<T[]>(endpoint, params);
		if (!Array.isArray(items) || !items.every(item => typeof item?.id === 'string' && item.id && typeof item.name === 'string')
			|| new Set(items.map(item => item.id)).size !== items.length) {
			throw new SyntaxError(`Invalid ${endpoint} response`);
		}
		if (prefix === 'antenna') {
			cachePakkiAntennaEntities(items);
			prunePakkiAntennaHighlights(items.map(item => item.id));
		}
		return items;
	});
	let cache = createCache();
	let known: T[] = [];
	const source = {
		delete() {
			cache = createCache();
			known = [];
		},
		async fetch(refresh = false): Promise<T[]> {
			if (!getAccount()) return [];
			const current = cache;
			// Expire the value without starting a second in-flight request.
			if (refresh) current.delete();
			const items = await current.fetch().catch(error => {
				if (current === cache && !canUseOfflineSources(error)) known = [];
				throw error;
			});
			if (current !== cache) throw new DOMException('Source cache invalidated', 'AbortError');
			known = items;
			return items;
		},
		async load(setTimelineSrc: SetTimelineSrc): Promise<T[] | null> {
			if (!hasCurrentAccount()) return null;
			const current = cache;
			let items: T[];
			try {
				if (window.navigator.onLine === false) throw new DOMException('Offline', 'NetworkError');
				items = await source.fetch(true);
			} catch (error) {
				if (current !== cache || !hasCurrentAccount()) return null;
				if (!canUseOfflineSources(error)) {
					console.error(`[pakki] Failed to load ${endpoint}`, error);
					const sourceLabel = prefix === 'list'
						? i18n.ts.lists
						: prefix === 'antenna'
							? i18n.ts.antennas
							: i18n.ts.channel;
					pakkiToast(`${sourceLabel} · ${i18n.ts.somethingHappened}`);
					return null;
				}
				console.warn(`[pakki] Using offline sources for ${endpoint}`, error);
				// A cached directory can predate pins synced from another device.
				const byId = new Map(known.map(item => [item.id, item]));
				for (const item of pinned()) byId.set(item.id, item);
				known = [...byId.values()];
				return known;
			}
			if (current !== cache || !hasCurrentAccount()) return null;
			const limit = typeof params?.limit === 'number' ? params.limit : null;
			const truncated = limit != null && items.length >= limit;
			if (!truncated) {
				syncPinnedSources(pinned(), items, commit);
				const active = getStoreVal('tl').src;
				if (active.startsWith(`${prefix}:`) && !items.some(item => `${prefix}:${item.id}` === active)) {
					setTimelineSrc(getFallbackTimelineSrc());
				}
			} else {
				const byId = new Map(items.map(item => [item.id, item]));
				const cur = pinned();
				const next = cur.map(item => byId.get(item.id) ?? item);
				if (next.some((item, idx) => item.name !== cur[idx]?.name)) {
					commit(next);
				}
			}
			return items;
		},
		async toggle(id: string, setTimelineSrc: SetTimelineSrc): Promise<void> {
			if (!hasCurrentAccount()) return;
			const current = cache;
			const target = pinned().find(item => item.id === id)
				?? known.find(item => item.id === id)
				?? (await source.load(setTimelineSrc))?.find(item => item.id === id);
			if (!target || current !== cache || !hasCurrentAccount()) return;
			const pins = pinned();
			const key: PakkiTimelineSrc = `${prefix}:${id}`;
			if (pins.some(item => item.id === id)) {
				commit(pins.filter(item => item.id !== id));
				if (getStoreVal('tl').src === key) setTimelineSrc(getFallbackTimelineSrc());
			} else {
				commit([...pins, target]);
				setTimelineSrc(key);
			}
		},
	};
	return source;
}

export const userListsCache = createSourceCache<Misskey.entities.UserList>(
	'list', 'users/lists/list', () => getPref('pinnedUserLists'), items => commitPref('pinnedUserLists', items),
);
export const antennasCache = createSourceCache<Misskey.entities.Antenna>(
	'antenna', 'antennas/list', () => getPref('pinnedAntennas'), items => commitPref('pinnedAntennas', items),
);
export const channelsCache = createSourceCache<Misskey.entities.Channel>(
	'channel', 'channels/followed', () => getPref('pinnedChannels'), items => commitPref('pinnedChannels', items), { limit: 100 },
);

let session = getAccount();
subscribeSession(() => {
	const account = getAccount();
	if (session?.id === account?.id && session?.token === account?.token) return;
	session = account;
	userListsCache.delete();
	antennasCache.delete();
	invalidatePakkiAntennaEntityCache();
	channelsCache.delete();
	followedChannelsCache.delete();
	clipsCache.delete();
	favoritedClipsCache.delete();
});

export const clipsCache = new AsyncCache<Misskey.entities.Clip[]>(1000 * 60, async () => {
	if (!getAccount()) return [];
	return await pakkiApi<Misskey.entities.Clip[]>('clips/list');
});

export const favoritedClipsCache = new AsyncCache<Misskey.entities.Clip[]>(1000 * 60, async () => {
	if (!getAccount()) return [];
	return await pakkiApi<Misskey.entities.Clip[]>('clips/my-favorites');
});

export const followedChannelsCache = new AsyncCache<Misskey.entities.Channel[]>(1000 * 60, async () => {
	if (!getAccount()) return [];
	return await pakkiApi<Misskey.entities.Channel[]>('channels/followed', { limit: 100 });
});

export const rolesCache = new AsyncCache<Misskey.entities.Role[]>(1000 * 60 * 5, async () => {
	return await pakkiApi<Misskey.entities.Role[]>('roles/list').catch(() => []);
});

export function invalidateHostCache(
	name: 'userLists' | 'clips' | 'antennas' | 'favoritedClips' | 'followedChannels' | 'roles',
): void {
	switch (name) {
		case 'userLists':
			userListsCache.delete();
			break;
		case 'clips':
			clipsCache.delete();
			break;
		case 'antennas':
			antennasCache.delete();
			invalidatePakkiAntennaEntityCache();
			break;
		case 'favoritedClips':
			favoritedClipsCache.delete();
			break;
		case 'followedChannels':
			followedChannelsCache.delete();
			channelsCache.delete();
			break;
		case 'roles':
			rolesCache.delete();
			break;
	}
}

export function getFallbackTimelineSrc(): PakkiTimelineSrc {
	const account = getAccount();
	const inst = getInstance();
	if (account) return 'home';
	if (inst.policies?.ltlAvailable) return 'local';
	if (inst.policies?.gtlAvailable) return 'global';
	return 'home';
}

export function resolvePakkiTimelineSrc(rawSrc: PakkiTimelineSrc): PakkiTimelineSrc {
	if (rawSrc !== 'social') return rawSrc;
	return getFallbackTimelineSrc();
}

function syncPinnedSources<T extends PinnedSourceItem>(
	current: readonly T[],
	latest: readonly T[],
	commit: (next: T[]) => void,
): void {
	if (current.length === 0) return;
	const byId = new Map(latest.map((item) => [item.id, item]));
	const next = current
		.map((item) => byId.get(item.id))
		.filter((item): item is T => item != null);
	const changed = next.length !== current.length || next.some((item, idx) => item.name !== current[idx]?.name);
	if (changed) {
		commit(next);
	}
}

export async function loadPakkiTimelineSources(setTimelineSrc: SetTimelineSrc): Promise<PakkiTimelineSources> {
	const owner = session;
	const [lists, antennas, channels] = await Promise.all([
		userListsCache.load(setTimelineSrc),
		antennasCache.load(setTimelineSrc),
		channelsCache.load(setTimelineSrc),
	]);
	if (owner !== session || !hasCurrentAccount()) return { lists: [], antennas: [], channels: [] };
	return {
		lists: lists?.map((list) => ({ id: list.id, name: list.name })) ?? [],
		antennas: antennas?.map((antenna) => ({ id: antenna.id, name: antenna.name })) ?? [],
		channels: channels?.map((channel) => ({ id: channel.id, name: channel.name })) ?? [],
	};
}

export function togglePakkiPinnedSource(opts: {
	prefix: SourcePrefix;
	targetId: string;
	setTimelineSrc: SetTimelineSrc;
}): Promise<void> {
	const source = opts.prefix === 'list'
		? userListsCache
		: opts.prefix === 'antenna'
			? antennasCache
			: channelsCache;
	return source.toggle(opts.targetId, opts.setTimelineSrc);
}
