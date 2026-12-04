/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import type { PakkiTimelineSources, PakkiTimelineSrc } from '@pakki/core/types.js';
import { availableBasicTimelines } from '@/timelines.js';
import { antennasCache, userListsCache } from '@/cache.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { $i } from '@/i.js';

type PinnedSourceItem = Misskey.entities.UserList | Misskey.entities.Antenna;

export function getFallbackTimelineSrc(): PakkiTimelineSrc {
	return availableBasicTimelines().find((tl) => tl !== 'social') ?? 'home';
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
	if (!$i) {
		return { lists: [], antennas: [] };
	}
	userListsCache.delete();
	antennasCache.delete();
	const [lists, antennas] = await Promise.all([
		userListsCache.fetch(),
		antennasCache.fetch(),
	]);
	syncPinnedSources(prefer.s.pinnedUserLists, lists, (next) => prefer.commit('pinnedUserLists', next));
	syncPinnedSources(prefer.s.pinnedAntennas, antennas, (next) => prefer.commit('pinnedAntennas', next));
	const activeSrc = store.s.tl.src;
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
	if (!$i) return;
	const fullKey = `${opts.prefix}:${opts.targetId}` as PakkiTimelineSrc;
	if (opts.current.some((item) => item.id === opts.targetId)) {
		opts.commit(opts.current.filter((item) => item.id !== opts.targetId));
		if (store.s.tl.src === fullKey) {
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
