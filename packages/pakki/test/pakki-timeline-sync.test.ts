/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import './setup-runtime-i18n.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PakkiBridge, PakkiTimelineSrc } from '@/runtime/types.js';
import type { AccountWithToken, InstanceMetaWithEmojis } from '@/runtime/session.js';
import { createStandalonePakkiBridge } from '@/host/create-pakki-bridge.js';
import { startPakkiTimelineSync } from '@/host/timeline-sync.js';
import { PakkiApiError } from '@/runtime/api.js';
import { emitGlobalEvent } from '@/runtime/global-events.js';
import { commitPref, getPakkiPreferencesProfile, getPref, reloadPreferencesFromStorage } from '@/runtime/preferences.js';
import { setAccount, setInstance } from '@/runtime/session.js';

const scope = ['client', 'pakki', 'timeline'];
const defaults: PakkiTimelineSrc[] = ['home', 'local', 'global'];
const account = (id: string) => ({ id, username: id, token: 'token-' + id, policies: { ltlAvailable: true, gtlAvailable: true } }) as AccountWithToken;

describe('account timeline layout sync', () => {
	let bridge: PakkiBridge;
	let stop: () => void;
	let remote: { version: number; tabs: string[] } | undefined;
	let writes: unknown[];
	let offline: boolean;
	let navigatorOnline: boolean;
	let request: (endpoint: string) => Promise<void>;
	let reads: number;
	const keys = () => bridge.getSnapshot().timelineTabs.map(tab => tab.key);
	const tick = (ms = 1) => vi.advanceTimersByTimeAsync(ms);
	const push = () => emitGlobalEvent('registryUpdated', { scope, key: 'tabs', value: remote });
	const boot = () => {
		bridge = createStandalonePakkiBridge();
		stop = startPakkiTimelineSync(bridge);
	};
	const restart = () => {
		stop();
		bridge.dispose();
		reloadPreferencesFromStorage();
		boot();
	};

	beforeEach(() => {
		vi.useFakeTimers();
		window.localStorage.clear();
		setAccount(null);
		setInstance({ policies: { gtlAvailable: true, ltlAvailable: true } } as InstanceMetaWithEmojis);
		setAccount(account('a'));
		reloadPreferencesFromStorage();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => navigatorOnline);
		reads = 0;
		remote = undefined;
		writes = [];
		offline = false;
		navigatorOnline = true;
		request = async () => {};
		vi.spyOn(window, 'fetch').mockImplementation(async (url, init) => {
			const endpoint = String(url).split('/api/').at(-1)!;
			const params = JSON.parse(String(init?.body));
			const original = remote;
			if (endpoint === 'i/registry/get-all') reads++;
			await request(endpoint);
			if (offline) throw new TypeError('Offline');
			if (endpoint === 'users/lists/list') return Response.json([{ id: 'l1', name: 'Art', userIds: ['private'] }]);
			if (endpoint === 'antennas/list') return Response.json([{ id: 'a1', name: 'Weather', keywords: [['private']] }]);
			if (endpoint === 'channels/followed') return Response.json([{ id: 'c1', name: 'Music' }]);
			if (endpoint === 'i/registry/get-all') return Response.json(original ? { tabs: original } : {});
			if (endpoint === 'i/registry/set') {
				writes.push(params);
				remote = params.value;
				push();
				return new Response(null, { status: 204 });
			}
			throw Error('Unexpected endpoint: ' + endpoint);
		});
		boot();
	});

	afterEach(() => {
		stop();
		bridge.dispose();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('hydrates and removes pins without publishing remote changes or replacing a usable selected feed', async () => {
		bridge.actions.setTimelineSrc('local');
		remote = { version: 1, tabs: ['antenna:a1', 'list:l1', 'home', 'global', 'local'] };
		await tick();
		expect(keys()).toEqual(remote.tabs);
		expect(bridge.getSnapshot().timelineSrc).toBe('local');
		expect(bridge.getSnapshot().timelineTabs.map(t => t.label).slice(0, 2)).toEqual(['Weather', 'Art']);
		bridge.actions.setTimelineSrc('list:l1');
		remote = { version: 1, tabs: ['global', 'local', 'home', 'list:missing'] };
		push();
		await tick();
		expect(keys()).toEqual(['global', 'local', 'home']);
		expect(bridge.getSnapshot().timelineSrc).toBe('home');
		expect(writes).toEqual([]);
	});

	it('coalesces add, remove and sort into one write containing only tab keys, and ignores its echo', async () => {
		await tick();
		expect(writes).toEqual([]);
		await bridge.actions.togglePinnedList('l1');
		await bridge.actions.togglePinnedAntenna('a1');
		bridge.actions.setTimelineTabOrder!(['antenna:a1', 'local', 'list:l1', 'home', 'global']);
		await bridge.actions.togglePinnedList('l1');
		await tick(500);
		expect(writes).toEqual([{
			scope, key: 'tabs', i: 'token-a',
			value: { version: 1, tabs: ['antenna:a1', 'local', 'home', 'global'] },
		}]);
		bridge.actions.setTimelineSrc('home');
		bridge.actions.toggleTimelineFilter('onlyFiles');
		await tick(1000);
		expect(writes).toHaveLength(1);
	});

	it('keeps the chosen position of a newly pinned tab across a failed save and restart', async () => {
		remote = { version: 1, tabs: defaults };
		await tick();
		await bridge.actions.togglePinnedList('l1');
		offline = true;
		bridge.actions.setTimelineTabOrder!(['home', 'list:l1', 'local', 'global']);
		await tick(200);
		restart();
		offline = false;
		await tick();
		expect(remote.tabs).toEqual(['home', 'list:l1', 'local', 'global']);
		expect(keys()).toEqual(remote.tabs);
	});

	it('does not publish a partial preference update from another browser tab', async () => {
		remote = { version: 1, tabs: [...defaults, 'list:l1'] };
		await tick();
		const profile = getPakkiPreferencesProfile();
		profile.preferences.pinnedUserLists = [];
		window.localStorage.setItem('preferences:pakki', JSON.stringify(profile));
		reloadPreferencesFromStorage();
		expect(keys()).toEqual(defaults);
		await tick(200);
		expect(writes).toEqual([]);
		push();
		await tick();
		expect(keys()).toEqual(remote.tabs);
	});

	it('restores an offline edit after reload and keeps unrelated remote additions and removals', async () => {
		remote = { version: 1, tabs: [...defaults, 'list:l1'] };
		await tick();
		offline = true;
		navigatorOnline = false;
		bridge.actions.setTimelineTabOrder!(['local', 'home', 'global', 'list:l1']);
		await tick(200);
		restart();
		await tick();
		expect(keys()).toEqual(['local', 'home', 'global', 'list:l1']);
		remote = { version: 1, tabs: [...defaults, 'antenna:a1'] };
		offline = false;
		navigatorOnline = true;
		window.dispatchEvent(new Event('online'));
		await tick();
		expect(keys()).toEqual(['local', 'home', 'global', 'antenna:a1']);
		expect(remote.tabs).toEqual(keys());
		expect(writes).toHaveLength(1);
	});

	it('does not resurrect a pin removed during the previous in-flight write', async () => {
		await tick();
		const sent = Promise.withResolvers<void>();
		request = async ep => { if (ep === 'i/registry/set') await sent.promise; };
		await bridge.actions.togglePinnedList('l1');
		await tick(200);
		await bridge.actions.togglePinnedList('l1');
		sent.resolve();
		await tick(100);
		expect(writes).toHaveLength(2);
		expect(remote?.tabs).toEqual(defaults);
		expect(keys()).toEqual(defaults);
	});

	it('keeps the local layout until both remote directories load, then retries without writing', async () => {
		remote = { version: 1, tabs: ['list:l1', ...defaults, 'antenna:a1'] };
		request = async ep => { if (ep === 'antennas/list') throw new PakkiApiError(503, {}); };
		await tick();
		expect(keys()).toEqual(defaults);
		request = async () => {};
		await tick(1100);
		expect(keys()).toEqual(remote.tabs);
		expect(writes).toEqual([]);
	});

	it('stops automatic retries on permission errors but keeps unsent edits for reconnect', async () => {
		request = async () => { throw new PakkiApiError(403, {}); };
		bridge.actions.setTimelineTabOrder!(['global', 'local', 'home']);
		await tick(65000);
		expect(reads).toBe(1);
		request = async () => {};
		emitGlobalEvent('mainStreamConnected');
		await tick();
		expect(remote?.tabs).toEqual(['global', 'local', 'home']);
		expect(writes).toHaveLength(1);
	});

	it('does not read or write the new account pins while a tab is waiting for the session to switch', async () => {
		remote = { version: 1, tabs: [...defaults, 'list:l1'] };
		await tick();
		window.localStorage.setItem('account', JSON.stringify(account('b')));
		reloadPreferencesFromStorage();
		expect(keys()).toEqual(remote.tabs);
		commitPref('pinnedUserLists', getPref('pinnedUserLists'));
		setAccount(account('b'));
		remote = undefined;
		await tick();
		expect(getPref('pinnedUserLists')).toEqual([]);
		expect(writes).toEqual([]);
	});

	it('keeps account records isolated and discards responses from the previous session', async () => {
		remote = { version: 1, tabs: [...defaults, 'list:l1'] };
		await tick();
		expect(getPref('pinnedUserLists')).toHaveLength(1);
		const delay = Promise.withResolvers<void>();
		request = async () => delay.promise;
		remote = { version: 1, tabs: ['global', 'home', 'local', 'antenna:a1'] };
		push();
		await tick();
		request = async () => {};
		remote = undefined;
		setAccount(account('b'));
		await tick();
		delay.resolve();
		await tick();
		expect(keys()).toEqual(defaults);
		expect(getPref('pinnedUserLists')).toEqual([]);
		expect(getPref('pinnedAntennas')).toEqual([]);
		setAccount(null);
		const before = reads;
		bridge.actions.setTimelineTabOrder!(['global', 'local']);
		push();
		await tick(500);
		expect(reads).toBe(before);
		expect(writes).toEqual([]);
	});

	it('imports the pre-sync device layout only into an empty registry and reconciles on reconnect', async () => {
		stop();
		bridge.actions.setTimelineTabOrder!(['local', 'global', 'home']);
		restart();
		await tick();
		expect(remote?.tabs).toEqual(['local', 'global', 'home']);
		remote = { version: 1, tabs: ['global', 'home', 'local'] };
		emitGlobalEvent('mainStreamConnected');
		await tick();
		expect(keys()).toEqual(remote.tabs);
		expect(writes).toHaveLength(1);
	});

	it('does not overwrite an unknown schema or react to unrelated registry notifications', async () => {
		remote = { version: 2, tabs: ['other'] };
		await tick();
		expect(reads).toBe(1);
		emitGlobalEvent('registryUpdated', { scope: ['client', 'preferences'], key: 'tabs', value: remote });
		await tick();
		expect(reads).toBe(1);
		expect(keys()).toEqual(defaults);
		expect(writes).toEqual([]);
	});

	it('hydrates, pins, reorders and syncs channel timeline tabs alongside lists and antennas', async () => {
		await tick();
		await bridge.actions.togglePinnedChannel?.('c1');
		expect(bridge.getSnapshot().pinnedChannelIds).toEqual(['c1']);
		expect(bridge.getSnapshot().timelineSrc).toBe('channel:c1');
		bridge.actions.setTimelineTabOrder?.(['channel:c1', 'home', 'local', 'global']);
		await tick(300);
		expect(remote?.tabs).toEqual(['channel:c1', 'home', 'local', 'global']);
		expect(bridge.getSnapshot().timelineTabs[0]).toMatchObject({
			key: 'channel:c1',
			label: 'Music',
			icon: 'ti ti-device-tv',
		});
		remote = { version: 1, tabs: ['home', 'local', 'global'] };
		push();
		await tick();
		expect(bridge.getSnapshot().pinnedChannelIds).toEqual([]);
		expect(bridge.getSnapshot().timelineSrc).toBe('home');
	});
});
