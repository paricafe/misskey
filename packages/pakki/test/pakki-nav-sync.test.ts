/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import './setup-runtime-i18n.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { host } from '@@/js/config.js';
import type { PakkiBridge } from '@/runtime/types.js';
import type { AccountWithToken, InstanceMetaWithEmojis } from '@/runtime/session.js';
import type { PakkiNavLayout } from '@/runtime/preferences.js';
import { createStandalonePakkiBridge } from '@/host/create-pakki-bridge.js';
import { DEFAULT_PAKKI_MORE_NAV_IDS, DEFAULT_PAKKI_PRIMARY_NAV_IDS, buildNavItems } from '@/host/nav-model.js';
import { startPakkiNavSync } from '@/host/nav-sync.js';
import { emitGlobalEvent } from '@/runtime/global-events.js';
import { commitPref, getPakkiPreferencesProfile, getPref, reloadPreferencesFromStorage } from '@/runtime/preferences.js';
import { setAccount, setInstance } from '@/runtime/session.js';

const scope = ['client', 'pakki', 'navigation'];
const account = (id: string, chat = true, isAdmin = false) => ({
	id, username: id, token: 'token-' + id, isAdmin, policies: { chatAvailability: chat ? 'available' : 'unavailable' },
}) as AccountWithToken;
const layout = (
	primary: string[] | null,
	drawer: string[] | null = null,
	more?: string[] | null,
) => ({
	version: 1,
	primary,
	drawer,
	...(more !== undefined ? { more } : {}),
});
const tick = (ms = 1) => vi.advanceTimersByTimeAsync(ms);

describe('account sidebar layout sync', () => {
	let bridge: PakkiBridge;
	let stop: () => void;
	let remote: (PakkiNavLayout & { version: number }) | undefined;
	let writes: unknown[];
	let reads: number;
	let offline: boolean;
	let request: (endpoint: string) => Promise<void>;
	const push = () => emitGlobalEvent('registryUpdated', { scope, key: 'layout', value: remote });
	const primary = () => bridge.getSnapshot().navPrimary.map(item => item.id);
	const secondary = () => bridge.getSnapshot().navSecondary.map(item => item.id);
	const drawer = () => bridge.getSnapshot().navMobileDrawer.map(item => item.id);
	const moreSecondary = () => bridge.getSnapshot().navSecondary.find(item => item.id === 'more')?.children?.map(item => item.id) ?? [];
	const moreDrawer = () => bridge.getSnapshot().navMobileDrawer.find(item => item.id === 'more')?.children?.map(item => item.id) ?? [];
	const boot = () => {
		bridge = createStandalonePakkiBridge();
		stop = startPakkiNavSync();
	};

	beforeEach(() => {
		vi.useFakeTimers();
		window.localStorage.clear();
		setAccount(null);
		setInstance({ federation: 'none' } as InstanceMetaWithEmojis);
		setAccount(account('a'));
		reloadPreferencesFromStorage();
		reads = 0;
		offline = false;
		writes = [];
		remote = undefined;
		request = async () => {};
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => !offline);
		vi.spyOn(window, 'fetch').mockImplementation(async (url, init) => {
			const endpoint = String(url).split('/api/').at(-1)!;
			const params = JSON.parse(String(init?.body));
			const original = remote;
			if (endpoint === 'i/registry/get-all') reads++;
			await request(endpoint);
			if (offline) throw new TypeError('Offline');
			if (endpoint === 'i/registry/get-all') return Response.json(original ? { layout: original } : {});
			if (endpoint === 'i/registry/set') {
				writes.push(params);
				remote = params.value;
				push();
				return new Response(null, { status: 204 });
			}
			throw new Error('Unexpected request: ' + endpoint);
		});
		boot();
	});

	afterEach(() => {
		stop();
		bridge.dispose();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('pulls both columns, filters the mobile dock, and listens only to the navigation registry', async () => {
		remote = layout(['settings', 'timeline', 'explore'], ['drive', 'explore', 'settings', 'notifications', 'lists']);
		await tick();
		expect(primary()).toEqual(remote.primary);
		expect(secondary().slice(0, 3)).toEqual(['drive', 'notifications', 'lists']);
		expect(drawer().slice(0, 3)).toEqual(['drive', 'settings', 'lists']);
		expect(drawer()).not.toContain('timeline');
		expect(drawer()).not.toContain('chat');
		emitGlobalEvent('registryUpdated', { scope: ['client', 'pakki', 'timeline'], key: 'layout', value: null });
		emitGlobalEvent('registryUpdated', { scope, key: 'tabs', value: null });
		await tick();
		expect(reads).toBe(1);
		remote = layout(['timeline', 'lists'], ['settings', 'drive']);
		push();
		await tick();
		expect(primary()).toEqual(remote.primary);
		expect(secondary().slice(0, 2)).toEqual(remote.drawer);
		expect(drawer().slice(0, 2)).toEqual(remote.drawer);
		expect(writes).toEqual([]);
	});

	it('makes a single cross-rail update, coalesces subsequent moves and leaves other preferences intact', async () => {
		await tick();
		expect(writes).toEqual([]);
		commitPref('pakkiContrast', 'low');
		const changed = vi.fn();
		bridge.subscribe(changed);
		bridge.actions.removeNavPrimaryItem('settings', 'lists', 'before');
		expect(changed).toHaveBeenCalledTimes(1);
		expect(primary()).not.toContain('settings');
		expect(secondary().slice(0, 2)).toEqual(['settings', 'lists']);
		bridge.actions.addNavPrimaryItem('lists', 'timeline', 'after');
		bridge.actions.reorderNavPrimary('explore', 'timeline', 'before');
		bridge.actions.reorderDrawerNav('about', 'settings', 'before');
		expect(primary().slice(0, 3)).toEqual(['explore', 'timeline', 'lists']);
		expect(secondary().slice(0, 2)).toEqual(['about', 'settings']);
		expect(secondary()).not.toContain('lists');
		await tick(500);
		expect(writes).toEqual([{
			scope,
			key: 'layout',
			i: 'token-a',
			value: layout(primary(), getPref('pakkiMobileDrawerIds'), getPref('pakkiNavMoreIds')),
		}]);
		expect(getPref('pakkiContrast')).toBe('low');
		expect(bridge.getSnapshot().timelineTabs.map(tab => tab.key)).toEqual(['home']);
	});

	it('lets mobile reorder primary entries in the drawer without demoting them on desktop', async () => {
		await tick();
		bridge.actions.reorderDrawerNav('settings', 'announcements', 'before');
		expect(drawer().slice(0, 2)).toEqual(['settings', 'announcements']);
		expect(primary()).toEqual(DEFAULT_PAKKI_PRIMARY_NAV_IDS);
		await tick(200);
		expect(remote?.primary).toBeNull();
		expect(writes).toHaveLength(1);
	});

	it('preserves newer unrelated preferences before the other tab’s broadcast reaches this one', async () => {
		const newer = getPakkiPreferencesProfile();
		newer.modifiedAt++;
		newer.preferences.pakkiContrast = [[{}, 'low', {}]];
		window.localStorage.setItem('preferences:pakki', JSON.stringify(newer));
		remote = layout(['timeline', 'drive']);
		await tick();
		reloadPreferencesFromStorage();
		expect(getPref('pakkiContrast')).toBe('low');
		expect(primary()).toEqual(remote.primary);
	});

	it('keeps unavailable items in the saved order without granting access or removing timeline', async () => {
		setAccount(account('a', false));
		remote = layout(['admin', 'timeline', 'chat', 'explore'], ['admin', 'chat', 'drive', 'settings']);
		await tick();
		expect(primary()).toEqual(['timeline', 'explore']);
		expect(drawer()).not.toContain('admin');
		expect(drawer()).not.toContain('search');
		bridge.actions.removeNavPrimaryItem('timeline');
		bridge.actions.addNavPrimaryItem('admin');
		bridge.actions.reorderNavPrimary('explore', 'timeline', 'before');
		bridge.actions.reorderDrawerNav('settings', 'drive', 'before');
		await tick(200);
		expect(remote.primary).toEqual(['admin', 'explore', 'timeline', 'chat']);
		expect(remote.drawer?.slice(0, 4)).toEqual(['admin', 'chat', 'settings', 'drive']);
		setAccount(account('a', true, true));
		expect(primary()).toEqual(remote.primary);
		expect(drawer()).not.toContain('chat');
		expect(writes).toHaveLength(1);
	});

	it('claims legacy global and server orders for just the first active account', async () => {
		setAccount(null);
		const profile = getPakkiPreferencesProfile();
		profile.preferences.pakkiNavPrimaryIds = [[{}, ['settings', 'timeline'], {}]];
		profile.preferences.pakkiMobileDrawerIds = [[{ server: host }, ['favorites', 'antennas'], {}]];
		window.localStorage.setItem('preferences:pakki', JSON.stringify(profile));
		reloadPreferencesFromStorage();
		await tick();
		expect(reads).toBe(0);
		expect(getPref('pakkiNavPrimaryIds')).toBeNull();
		setAccount(account('a'));
		expect(primary()).toEqual(['settings', 'timeline']);
		await tick();
		expect(remote).toEqual(layout(['settings', 'timeline'], ['favorites', 'antennas']));
		remote = undefined;
		setAccount(account('b'));
		await tick();
		expect(primary()).toEqual(DEFAULT_PAKKI_PRIMARY_NAV_IDS);
		expect(getPref('pakkiMobileDrawerIds')).toBeNull();
		expect(writes).toHaveLength(1);
		setAccount(account('a'));
		expect(primary()).toEqual(['settings', 'timeline']);
	});

	it('replays offline moves after restart without losing independent remote moves', async () => {
		remote = layout(['timeline', 'settings', 'explore'], ['drive', 'lists', 'antennas']);
		await tick();
		offline = true;
		bridge.actions.reorderNavPrimary('settings', 'timeline', 'before');
		bridge.actions.removeNavPrimaryItem('explore', 'antennas', 'after');
		await tick(250);
		stop();
		bridge.dispose();
		reloadPreferencesFromStorage();
		boot();
		await tick();
		expect(primary()).toEqual(['settings', 'timeline']);
		remote = layout(['timeline', 'settings', 'explore', 'clips'], ['lists', 'drive', 'antennas']);
		offline = false;
		window.dispatchEvent(new Event('online'));
		await tick();
		expect(primary()).toEqual(['settings', 'timeline', 'clips']);
		expect(secondary().slice(0, 4)).toEqual(['lists', 'drive', 'antennas', 'explore']);
		expect(writes).toHaveLength(1);
		expect(window.localStorage.getItem('miux:pakki:navPending:a')).toBeNull();
	});

	it('retains changes made while the previous write is in flight', async () => {
		await tick();
		const saving = Promise.withResolvers<void>();
		request = async ep => { if (ep === 'i/registry/set') await saving.promise; };
		bridge.actions.addNavPrimaryItem('lists', 'timeline', 'before');
		await tick(200);
		bridge.actions.removeNavPrimaryItem('lists', 'drive', 'before');
		saving.resolve();
		await tick(200);
		expect(writes).toHaveLength(2);
		expect(primary()).toEqual(DEFAULT_PAKKI_PRIMARY_NAV_IDS);
		expect(remote?.primary).toEqual(primary());
		expect(secondary().indexOf('lists')).toBe(secondary().indexOf('drive') - 1);
	});

	it('retries a failed write and remembers a moved entry while the active role cannot see it', async () => {
		setAccount(account('a', true, true));
		remote = layout(null);
		await tick();
		request = async ep => { if (ep === 'i/registry/set') throw new TypeError('Offline'); };
		bridge.actions.reorderDrawerNav('admin', 'lists', 'before');
		await tick(200);
		expect(writes).toEqual([]);
		setAccount(account('a'));
		request = async () => {};
		await tick(1100);
		expect(writes).toHaveLength(1);
		expect(secondary()).not.toContain('admin');
		setAccount(account('a', true, true));
		expect(secondary().slice(0, 2)).toEqual(['admin', 'lists']);
	});

	it('ignores another session in storage, old responses, guest edits and unsupported records', async () => {
		const delayed = Promise.withResolvers<void>();
		request = async () => delayed.promise;
		remote = layout(['timeline', 'lists']);
		await tick();
		window.localStorage.setItem('account', JSON.stringify(account('b')));
		bridge.actions.addNavPrimaryItem('drive');
		expect(primary()).toEqual(DEFAULT_PAKKI_PRIMARY_NAV_IDS);
		request = async () => {};
		remote = { ...layout(['timeline', 'settings']), version: 2 };
		setAccount(account('b'));
		delayed.resolve();
		await tick();
		expect(primary()).toEqual(DEFAULT_PAKKI_PRIMARY_NAV_IDS);
		bridge.actions.addNavPrimaryItem('drive');
		await tick(200);
		expect(writes).toEqual([]);
		setAccount(null);
		const before = reads;
		bridge.actions.reorderDrawerNav('about', 'settings', 'before');
		emitGlobalEvent('mainStreamConnected');
		await tick(500);
		expect(reads).toBe(before);
		expect(writes).toEqual([]);
	});

	it('places clips, favorites, channels, games and about in the collapsible more folder by default and supports moving items in/out and reordering the folder', async () => {
		await tick();
		expect(moreSecondary()).toEqual([...DEFAULT_PAKKI_MORE_NAV_IDS]);
		expect(moreDrawer()).toEqual([...DEFAULT_PAKKI_MORE_NAV_IDS]);
		expect(secondary()).toContain('more');

		bridge.actions.reorderDrawerNav('more', 'lists', 'before');
		expect(secondary()[0]).toBe('more');

		bridge.actions.moveNavToMore?.('drive', 'channels', 'before');
		expect(moreSecondary()).toEqual(['clips', 'favorites', 'drive', 'channels', 'games', 'about']);
		expect(secondary()).not.toContain('drive');

		bridge.actions.reorderDrawerNav('channels', 'antennas', 'before');
		expect(moreSecondary()).not.toContain('channels');
		expect(secondary().indexOf('channels')).toBe(secondary().indexOf('antennas') - 1);

		bridge.actions.addNavPrimaryItem('games', 'explore', 'after');
		expect(primary().indexOf('games')).toBe(primary().indexOf('explore') + 1);
		expect(moreSecondary()).not.toContain('games');

		bridge.actions.moveNavToMore?.('settings', null, 'after', true);
		expect(primary()).not.toContain('settings');
		expect(moreSecondary().at(-1)).toBe('settings');

		await tick(400);
		expect(writes).toHaveLength(1);
		expect(remote?.more).toEqual(['clips', 'favorites', 'drive', 'about', 'settings']);
	});

	it('targets /timeline for unauthenticated visitor primary timeline nav item', () => {
		const visitorNav = buildNavItems(null);
		const timeline = visitorNav.primary.find((item) => item.id === 'timeline');
		expect(timeline?.to).toBe('/timeline');
	});
});
