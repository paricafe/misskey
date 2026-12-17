/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { PakkiBridge, PakkiTimelineSrc } from '@/runtime/types.js';
import { subscribeGlobalEvent } from '@/runtime/global-events.js';
import { commitPref, getPref } from '@/runtime/preferences.js';
import { pakkiStorage } from '@/runtime/storage.js';
import { startPakkiLayoutSync } from './registry-sync.js';
import type { LayoutSession } from './registry-sync.js';
import { antennasCache, channelsCache, userListsCache } from './timeline-sources.js';

const SCOPE = ['client', 'pakki', 'timeline'];
const KEY = 'tabs';
const BASIC = ['home', 'local', 'global'] as const;
type Tabs = PakkiTimelineSrc[];
type Edit = { base: Tabs; next: Tabs };

function isTabs(value: unknown): value is Tabs {
	return Array.isArray(value) && value.includes('home') && new Set(value).size === value.length
		&& value.every(key => typeof key === 'string' && /^(home|local|global|(?:list|antenna|channel):[a-zA-Z0-9_-]+)$/.test(key));
}

function same(a: Tabs, b: Tabs) {
	return a.length === b.length && a.every((key, index) => key === b[index]);
}

function moved(a: Tabs, b: Tabs) {
	return !same(a.filter(key => b.includes(key)), b.filter(key => a.includes(key)));
}

function isPin(key: PakkiTimelineSrc) {
	return key.startsWith('list:') || key.startsWith('antenna:') || key.startsWith('channel:');
}

// Replay only the offline edits. Unrelated pins changed by another device keep their remote state.
function mergeEdits(remote: Tabs, { base, next }: Edit): Tabs {
	const retained = remote.filter(key => !isPin(key) || !base.includes(key) || next.includes(key));
	const added = next.filter(key => !base.includes(key));
	if (moved(base, next)) {
		const members = new Set([...retained, ...added]);
		return [...next.filter(key => members.delete(key)), ...members];
	}
	const result = retained.filter(key => !added.includes(key));
	for (const key of added) {
		const anchor = next.slice(next.indexOf(key) + 1).find(item => result.includes(item));
		result.splice(anchor ? result.indexOf(anchor) : result.length, 0, key);
	}
	return result;
}

async function resolvePins<T extends { id: string; name: string }>(
	keys: Tabs, prefix: 'list:' | 'antenna:' | 'channel:', current: T[], load: () => Promise<T[]>, refresh: boolean,
) {
	const ids = keys.filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length));
	if (!ids.length) return [];
	const source = refresh || ids.some(id => !current.some(item => item.id === id)) ? await load() : current;
	const byId = new Map(source.map(item => [item.id, item]));
	return ids.map(id => byId.get(id)).filter((item): item is T => item != null);
}

function samePins(a: { id: string; name: string }[], b: { id: string; name: string }[]) {
	return a.length === b.length && a.every(item => b.some(pin => pin.id === item.id && pin.name === item.name));
}

type TimelineRecord = { version: number; tabs: Tabs };

function syncAccount(bridge: PakkiBridge, { id, current, stale, schedule, save }: LayoutSession<TimelineRecord>) {
	const pendingKey = `miux:pakki:timelinePending:${id}` as const;
	const stored = pakkiStorage.getItemAsJson<Edit>(pendingKey);
	let pending = isTabs(stored?.base) && isTabs(stored?.next) ? stored : undefined;
	const read = () => bridge.getSnapshot().timelineTabs.map(tab => tab.key);
	let local = read();
	let applying = false;
	let refreshSources = true;

	function remember(edit: Edit | undefined) {
		pending = edit;
		if (edit) pakkiStorage.setItemAsJson(pendingKey, edit);
		else pakkiStorage.removeItem(pendingKey);
	}

	async function reconcile(record: TimelineRecord | undefined) {
		if (record !== undefined && (record?.version !== 1 || !isTabs(record.tabs))) {
			console.warn('[pakki] Ignoring unsupported timeline layout');
			return;
		}
		const edit = pending;
		const remote = record?.tabs;
		const desired = remote ? (edit ? mergeEdits(remote, edit) : remote) : (edit?.next ?? local);
		const [lists, antennas, channels] = await Promise.all([
			resolvePins(desired, 'list:', getPref('pinnedUserLists'), () => userListsCache.fetch(true), refreshSources),
			resolvePins(desired, 'antenna:', getPref('pinnedAntennas'), () => antennasCache.fetch(true), refreshSources),
			resolvePins(desired, 'channel:', getPref('pinnedChannels'), () => channelsCache.fetch(true), refreshSources),
		]);
		if (stale() || pending !== edit) return;
		refreshSources = false;
		const pins = new Set([
			...lists.map(item => 'list:' + item.id),
			...antennas.map(item => 'antenna:' + item.id),
			...channels.map(item => 'channel:' + item.id),
		]);
		const tabs = desired.filter(key => !isPin(key) || pins.has(key));
		if (!isTabs(tabs)) throw new Error('Invalid timeline tab keys');
		const seed = !remote && !same(tabs, BASIC.filter(key => tabs.includes(key)));
		if ((edit || seed) && (!remote || !same(remote, tabs))) {
			await save({ version: 1, tabs });
			if (!current()) return;
			if (pending !== edit) {
				// An edit made during the write now follows the just-acknowledged version.
				if (pending && edit) remember({ base: edit.next, next: pending.next });
				return;
			}
		}
		applying = true;
		try {
			const selected = bridge.getSnapshot().timelineSrc;
			if (!samePins(lists, getPref('pinnedUserLists'))) commitPref('pinnedUserLists', lists);
			if (!samePins(antennas, getPref('pinnedAntennas'))) commitPref('pinnedAntennas', antennas);
			if (!samePins(channels, getPref('pinnedChannels'))) commitPref('pinnedChannels', channels);
			if (!same(read(), tabs)) bridge.actions.setTimelineTabOrder?.(tabs);
			if (isPin(selected) && local.includes(selected) && !pins.has(selected)) bridge.actions.setTimelineSrc('home');
			local = read();
			if (edit) remember(undefined);
		} finally {
			applying = false;
		}
	}

	const unsubscribe = subscribeGlobalEvent('timelineLayoutEdited', () => {
		if (applying || bridge.getSnapshot().user?.id !== id) return;
		const next = read();
		if (same(local, next) || !current()) return;
		if (moved(local, next) || !same(local.filter(isPin), next.filter(isPin))) {
			remember({ base: pending?.base ?? local, next });
		}
		local = next;
		schedule(100);
	});

	return { reconcile, refresh: () => { refreshSources = true; }, dispose: unsubscribe };
}

export function startPakkiTimelineSync(bridge: PakkiBridge) {
	return startPakkiLayoutSync<TimelineRecord>(SCOPE, KEY, session => syncAccount(bridge, session));
}
