/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import type { PakkiTimelineSources, PakkiTimelineSrc } from '@/runtime/types.js';
import { AsyncCache } from '@/runtime/caches.js';
import { pakkiApi } from '@/runtime/api.js';
import { getPref, commitPref, getStoreVal } from '@/runtime/preferences.js';
import { getAccount, getInstance } from '@/runtime/session.js';

type PinnedSourceItem = Misskey.entities.UserList | Misskey.entities.Antenna;

export const userListsCache = new AsyncCache<Misskey.entities.UserList[]>(1000 * 60, async () => {
	if (!getAccount()) return [];
	return await pakkiApi<Misskey.entities.UserList[]>('users/lists/list');
});

export const antennasCache = new AsyncCache<Misskey.entities.Antenna[]>(1000 * 60, async () => {
	if (!getAccount()) return [];
	return await pakkiApi<Misskey.entities.Antenna[]>('antennas/list');
});

export const clipsCache = new AsyncCache<Misskey.entities.Clip[]>(1000 * 60, async () => {
	if (!getAccount()) return [];
	return await pakkiApi<Misskey.entities.Clip[]>('clips/list');
});

export const favoritedClipsCache = new AsyncCache<Misskey.entities.Clip[]>(1000 * 60, async () => {
	if (!getAccount()) return [];
	return await pakkiApi<Misskey.entities.Clip[]>('clips/my-favorites');
});

export const favoritedChannelsCache = new AsyncCache<Misskey.entities.Channel[]>(1000 * 60, async () => {
	if (!getAccount()) return [];
	return await pakkiApi<Misskey.entities.Channel[]>('channels/my-favorites');
});

export const rolesCache = new AsyncCache<Misskey.entities.Role[]>(1000 * 60 * 5, async () => {
	return await pakkiApi<Misskey.entities.Role[]>('roles/list').catch(() => []);
});

export function invalidateHostCache(
	name: 'userLists' | 'clips' | 'antennas' | 'favoritedClips' | 'favoritedChannels' | 'roles',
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
			break;
		case 'favoritedClips':
			favoritedClipsCache.delete();
			break;
		case 'favoritedChannels':
			favoritedChannelsCache.delete();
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

export async function loadPakkiTimelineSources(
	setTimelineSrc: (src: PakkiTimelineSrc) => void,
): Promise<PakkiTimelineSources> {
	if (!getAccount()) {
		return { lists: [], antennas: [] };
	}
	userListsCache.delete();
	antennasCache.delete();
	const [lists, antennas] = await Promise.all([
		userListsCache.fetch(),
		antennasCache.fetch(),
	]);
	syncPinnedSources(getPref('pinnedUserLists'), lists, (next) => commitPref('pinnedUserLists', next));
	syncPinnedSources(getPref('pinnedAntennas'), antennas, (next) => commitPref('pinnedAntennas', next));
	const activeSrc = getStoreVal('tl').src;
	if (activeSrc.startsWith('list:') && !lists.some((item) => item.id === activeSrc.slice('list:'.length))) {
		setTimelineSrc(getFallbackTimelineSrc());
	} else if (activeSrc.startsWith('antenna:') && !antennas.some((item) => item.id === activeSrc.slice('antenna:'.length))) {
		setTimelineSrc(getFallbackTimelineSrc());
	}
	return {
		lists: lists.map((list) => ({ id: list.id, name: list.name })),
		antennas: antennas.map((antenna) => ({ id: antenna.id, name: antenna.name })),
	};
}

export async function togglePakkiPinnedSource<T extends PinnedSourceItem>(opts: {
	current: readonly T[];
	prefix: 'list' | 'antenna';
	targetId: string;
	fetchAll: () => Promise<T[]>;
	commit: (next: T[]) => void;
	setTimelineSrc: (src: PakkiTimelineSrc) => void;
}): Promise<void> {
	if (!getAccount()) return;
	const fullKey = `${opts.prefix}:${opts.targetId}` as PakkiTimelineSrc;
	if (opts.current.some((item) => item.id === opts.targetId)) {
		opts.commit(opts.current.filter((item) => item.id !== opts.targetId));
		if (getStoreVal('tl').src === fullKey) {
			opts.setTimelineSrc(getFallbackTimelineSrc());
		}
		return;
	}
	const allItems = await opts.fetchAll();
	const target = allItems.find((item) => item.id === opts.targetId);
	if (!target) return;
	opts.commit([...opts.current, target]);
	opts.setTimelineSrc(fullKey);
}
