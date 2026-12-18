/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import './setup-runtime-i18n.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { entities } from 'misskey-js';
import type { AccountWithToken } from '@/runtime/session.js';
import type { PakkiTimelineSrc } from '@/runtime/types.js';
import { openAntennasMenu, openListsMenu } from '@/host/note-and-user-menus.js';
import { antennasCache, channelsCache, invalidateHostCache, loadPakkiTimelineSources, togglePakkiPinnedSource, userListsCache } from '@/host/timeline-sources.js';
import * as overlays from '@/overlays/PakkiOverlayHost.js';
import { commitPref, getPref, getStoreVal, reloadPreferencesFromStorage, setStoreVal } from '@/runtime/preferences.js';
import { setAccount } from '@/runtime/session.js';
import { pakkiStorage } from '@/runtime/storage.js';

const account = (id: string) => ({ id, token: id } as AccountWithToken);
const list = { id: 'l', name: 'My list' } as entities.UserList;
const extra = { id: 'other', name: 'Another device' } as entities.UserList;
const antenna = { id: 'a', name: 'My antenna' } as entities.Antenna;
const channel = { id: 'c', name: 'My channel' } as entities.Channel;
const setTimelineSrc = (src: PakkiTimelineSrc) => setStoreVal('tl', { ...getStoreVal('tl'), src });
const load = () => loadPakkiTimelineSources(setTimelineSrc);
const toggle = (prefix: 'list' | 'antenna' | 'channel', targetId: string) => togglePakkiPinnedSource({ prefix, targetId, setTimelineSrc });

describe('Pakki timeline sources', () => {
	beforeEach(() => {
		window.localStorage.clear();
		setAccount(account('a'));
		reloadPreferencesFromStorage();
		setTimelineSrc('home');
	});

	afterEach(() => {
		setAccount(null);
		vi.restoreAllMocks();
	});

	it('allows offline edits with the last directory and newer pins, without persisting the directory', async () => {
		const unpinned = { id: 'unused', name: 'Only in memory' };
		const request = vi.spyOn(window, 'fetch').mockImplementation(async url => {
			const target = String(url);
			if (target.endsWith('antennas/list')) return Response.json([antenna]);
			if (target.endsWith('channels/followed')) return Response.json([channel]);
			return Response.json([list, unpinned]);
		});
		await load();
		commitPref('pinnedUserLists', [extra]);
		setTimelineSrc('list:other');
		const diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
		expect(await load()).toEqual({ lists: [list, unpinned, extra], antennas: [antenna], channels: [channel] });
		expect(diagnostic).toHaveBeenCalledTimes(3);
		expect(getStoreVal('tl').src).toBe('list:other');
		await toggle('list', 'other');
		expect(getStoreVal('tl').src).toBe('home');
		await toggle('list', 'l');
		await toggle('antenna', 'a');
		await toggle('channel', 'c');
		expect(getPref('pinnedUserLists')).toEqual([list]);
		expect(getPref('pinnedAntennas')).toEqual([antenna]);
		expect(getPref('pinnedChannels')).toEqual([channel]);
		expect(getStoreVal('tl').src).toBe('channel:c');
		expect(request).toHaveBeenCalledTimes(3);
		expect(window.localStorage.getItem('preferences:pakki')).not.toContain(unpinned.name);
	});

	it('only reconciles the successful directory and retries unavailable sources on the next load', async () => {
		commitPref('pinnedUserLists', [list]);
		commitPref('pinnedAntennas', [antenna]);
		commitPref('pinnedChannels', [channel]);
		setTimelineSrc('list:l');
		const renamed = { ...antenna, name: 'Renamed' };
		const diagnostic = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const request = vi.spyOn(window, 'fetch').mockImplementation(async url => {
			if (String(url).endsWith('antennas/list')) return Response.json([renamed]);
			throw new TypeError('Network offline');
		});
		expect(await load()).toEqual({ lists: [list], antennas: [renamed], channels: [channel] });
		expect(getPref('pinnedAntennas')).toEqual([renamed]);
		expect(getPref('pinnedChannels')).toEqual([channel]);
		request.mockImplementation(async () => Response.json({}, { status: 503 }));
		expect(await load()).toEqual({ lists: [list], antennas: [renamed], channels: [channel] });
		expect(diagnostic).toHaveBeenCalledTimes(5);
		expect(getPref('pinnedUserLists')).toEqual([list]);
		expect(getStoreVal('tl').src).toBe('list:l');
		request.mockImplementation(async () => Response.json([]));
		expect(await load()).toEqual({ lists: [], antennas: [], channels: [] });
		expect(getPref('pinnedUserLists')).toEqual([]);
		expect(getPref('pinnedAntennas')).toEqual([]);
		expect(getPref('pinnedChannels')).toEqual([]);
		expect(getStoreVal('tl').src).toBe('home');
	});

	it('reports permission failures and malformed directories without offering stale items or removing pins', async () => {
		commitPref('pinnedUserLists', [list]);
		commitPref('pinnedAntennas', [antenna]);
		commitPref('pinnedChannels', [channel]);
		const toast = vi.spyOn(overlays, 'pakkiToast').mockImplementation(() => {});
		const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
		const request = vi.spyOn(window, 'fetch').mockImplementation(async () => Response.json([extra]));
		await userListsCache.fetch();
		request.mockImplementation(async url => String(url).endsWith('antennas/list')
			? Response.json([{ name: 'Missing id' }])
			: Response.json({}, { status: 403 }));
		expect(await load()).toEqual({ lists: [], antennas: [], channels: [] });
		expect(toast).toHaveBeenCalledTimes(3);
		expect(diagnostic).toHaveBeenCalledTimes(3);
		await toggle('list', extra.id);
		expect(getPref('pinnedUserLists')).toEqual([list]);
		expect(getPref('pinnedAntennas')).toEqual([antenna]);
		expect(getPref('pinnedChannels')).toEqual([channel]);
	});

	it('preserves both rapid additions after a shared fetch and toggles a known item synchronously', async () => {
		const request = vi.spyOn(window, 'fetch').mockImplementation(async () => Response.json([list, extra]));
		await Promise.all([toggle('list', list.id), toggle('list', extra.id)]);
		expect(request).toHaveBeenCalledOnce();
		expect(getPref('pinnedUserLists')).toEqual([list, extra]);
		expect(getStoreVal('tl').src).toBe('list:other');
		const remove = toggle('list', list.id);
		expect(getPref('pinnedUserLists')).toEqual([extra]);
		await remove;
	});

	it('discards stale directories, pending additions and pending menus when switching accounts', async () => {
		const response = Promise.withResolvers<void>();
		const request = vi.spyOn(window, 'fetch').mockImplementation(async () => {
			await response.promise;
			return Response.json([list]);
		});
		const menu = vi.spyOn(overlays, 'pakkiPopupMenu').mockResolvedValue();
		const previous = load();
		const addition = toggle('list', list.id);
		const popup = openListsMenu(window.document.createElement('button'), setTimelineSrc);
		setAccount(account('b'));
		commitPref('pinnedUserLists', [extra]);
		setTimelineSrc('list:other');
		request.mockImplementation(async () => Response.json([extra]));
		expect(await userListsCache.fetch()).toEqual([extra]);
		response.resolve();
		expect(await previous).toEqual({ lists: [], antennas: [], channels: [] });
		await Promise.all([addition, popup]);
		expect(menu).not.toHaveBeenCalled();
		expect(getPref('pinnedUserLists')).toEqual([extra]);
		expect(getStoreVal('tl').src).toBe('list:other');
		expect(await userListsCache.fetch()).toEqual([extra]);
	});

	it('lets an offline menu undo existing pins immediately and ignores callbacks after an account switch', async () => {
		commitPref('pinnedUserLists', [list]);
		commitPref('pinnedAntennas', [antenna]);
		const menu = vi.spyOn(overlays, 'pakkiPopupMenu').mockResolvedValue();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(window, 'fetch').mockRejectedValue(new TypeError('Offline'));
		const anchor = window.document.createElement('button');
		await openListsMenu(anchor, setTimelineSrc);
		await openAntennasMenu(anchor, setTimelineSrc);
		const [lists, antennas] = await Promise.all(menu.mock.calls.map(([items]) => items[0]));
		if (lists?.type !== 'switch' || antennas?.type !== 'switch') throw new Error('Expected two pin switches');
		lists.onChange(false);
		antennas.onChange(false);
		expect(getPref('pinnedUserLists')).toEqual([]);
		expect(getPref('pinnedAntennas')).toEqual([]);
		setAccount(account('b'));
		lists.onChange(true);
		antennas.onChange(true);
		expect(getStoreVal('tl').src).toBe('home');
		expect(await load()).toEqual({ lists: [], antennas: [], channels: [] });
		await expect(antennasCache.fetch(true)).rejects.toThrow('Offline');
	});

	it('invalidates the pinned channel directory cache when followedChannels is invalidated', async () => {
		const request = vi.spyOn(window, 'fetch').mockImplementation(async () => Response.json([channel]));
		expect(await channelsCache.fetch()).toEqual([channel]);
		expect(request).toHaveBeenCalledOnce();
		invalidateHostCache('followedChannels');
		expect(await channelsCache.fetch()).toEqual([channel]);
		expect(request).toHaveBeenCalledTimes(2);
	});

	it('does not commit into a different stored account or reuse a response after token replacement', async () => {
		vi.spyOn(window, 'fetch').mockImplementation(async () => Response.json([list]));
		const pending = toggle('list', list.id);
		setAccount({ ...account('a'), token: 'renewed' });
		await pending;
		expect(getPref('pinnedUserLists')).toEqual([]);
		const other = toggle('list', list.id);
		pakkiStorage.setItemAsJson('account', account('b'));
		await other;
		expect(getPref('pinnedUserLists')).toEqual([]);
		expect(getStoreVal('tl').src).toBe('home');
	});

	it('preserves pinned channels and active timeline when followed channels are truncated at the page limit', async () => {
		const follows = [{ id: 'c0001', name: 'First' } as entities.Channel];
		vi.spyOn(window, 'fetch').mockImplementation(async (url, init) => {
			if (!String(url).endsWith('/channels/followed')) return Response.json([]);
			const { limit = 5, untilId } = JSON.parse(String(init?.body));
			return Response.json(follows.filter(c => !untilId || c.id < untilId).slice(0, limit));
		});
		await load();
		await toggle('channel', 'c0001');
		expect(getPref('pinnedChannels').map(c => c.id)).toEqual(['c0001']);
		expect(getStoreVal('tl').src).toBe('channel:c0001');

		for (let i = 2; i <= 101; i++) {
			follows.unshift({ id: `c${String(i).padStart(4, '0')}`, name: `Channel ${i}` } as entities.Channel);
		}
		await load();
		reloadPreferencesFromStorage();
		expect(getPref('pinnedChannels').map(c => c.id)).toEqual(['c0001']);
		expect(getStoreVal('tl').src).toBe('channel:c0001');
	});
});
