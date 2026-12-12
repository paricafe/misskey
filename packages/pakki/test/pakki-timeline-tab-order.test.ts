/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import './setup-runtime-i18n.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PakkiBridge } from '@/runtime/types.js';
import type { AccountWithToken, InstanceMetaWithEmojis } from '@/runtime/session.js';
import { createStandalonePakkiBridge } from '@/host/create-pakki-bridge.js';
import { antennasCache, userListsCache } from '@/host/timeline-sources.js';
import { commitPref, reloadPreferencesFromStorage } from '@/runtime/preferences.js';
import { setAccount, setInstance } from '@/runtime/session.js';
import { pakkiStorage } from '@/runtime/storage.js';

function account(id: string, gtlAvailable = true): AccountWithToken {
	return { id, username: id, token: id, policies: { ltlAvailable: true, gtlAvailable } } as AccountWithToken;
}

describe('Pakki timeline tab order', () => {
	let bridge: PakkiBridge;
	const keys = () => bridge.getSnapshot().timelineTabs.map(tab => tab.key);

	beforeEach(() => {
		window.localStorage.clear();
		setAccount(null);
		setInstance({ policies: { ltlAvailable: true, gtlAvailable: true } } as InstanceMetaWithEmojis);
		reloadPreferencesFromStorage();
		bridge = createStandalonePakkiBridge();
	});

	afterEach(() => {
		bridge.dispose();
		vi.restoreAllMocks();
	});

	it('publishes a reordered snapshot synchronously and restores the order without changing source or filters', () => {
		setAccount(account('a'));
		expect(keys()).toEqual(['home', 'local', 'global']);
		bridge.actions.setTimelineSrc('local');
		const before = bridge.getSnapshot();
		const listener = vi.fn(keys);
		bridge.subscribe(listener);
		bridge.actions.setTimelineTabOrder?.(['global', 'local', 'home']);
		expect(listener).toHaveBeenCalledTimes(1);
		expect(listener).toHaveReturnedWith(['global', 'local', 'home']);
		expect(bridge.getSnapshot().timelineSrc).toBe('local');
		expect(bridge.getSnapshot().timelineFilter).toEqual(before.timelineFilter);
		expect(before.timelineTabs.map(tab => tab.key)).toEqual(['home', 'local', 'global']);
		bridge.dispose();
		bridge = createStandalonePakkiBridge();
		expect(keys()).toEqual(['global', 'local', 'home']);
	});

	it('isolates guests and accounts and respects changed availability', () => {
		expect(keys()).toEqual(['local', 'global']);
		bridge.actions.setTimelineTabOrder?.(['global', 'local']);
		setAccount(account('a'));
		expect(keys()).toEqual(['home', 'local', 'global']);
		bridge.actions.setTimelineTabOrder?.(['local', 'global', 'home']);
		setAccount(account('b'));
		expect(keys()).toEqual(['home', 'local', 'global']);
		bridge.actions.setTimelineTabOrder?.(['global', 'home', 'local']);
		setAccount(account('a', false));
		expect(keys()).toEqual(['local', 'home']);
		setAccount(account('a'));
		expect(keys()).toEqual(['local', 'global', 'home']);
		setAccount(null);
		expect(keys()).toEqual(['global', 'local']);
		setAccount(account('b'));
		expect(keys()).toEqual(['global', 'home', 'local']);
	});

	it('keeps list and antenna pins distinct, up to date, and removable after reordering', async () => {
		setAccount(account('a'));
		vi.spyOn(userListsCache, 'fetch').mockResolvedValue([{ id: '1', name: 'List' }, { id: '2', name: 'Second' }] as never);
		vi.spyOn(antennasCache, 'fetch').mockResolvedValue([{ id: '1', name: 'Antenna' }] as never);
		await bridge.actions.togglePinnedList('1');
		await bridge.actions.togglePinnedAntenna('1');
		expect(keys()).toEqual(['home', 'local', 'global', 'list:1', 'antenna:1']);
		bridge.actions.setTimelineTabOrder?.(['antenna:1', 'home', 'global', 'list:1', 'local']);
		commitPref('pinnedAntennas', [{ id: '1', name: 'Renamed' }] as never);
		expect(bridge.getSnapshot().timelineTabs[0].label).toBe('Renamed');
		expect(bridge.getSnapshot().timelineSrc).toBe('antenna:1');
		await bridge.actions.togglePinnedAntenna('1');
		expect(bridge.getSnapshot().timelineSrc).toBe('home');
		expect(keys()).toEqual(['home', 'global', 'list:1', 'local']);
		await bridge.actions.togglePinnedList('2');
		expect(keys()).toEqual(['home', 'global', 'list:1', 'local', 'list:2']);
		await bridge.actions.togglePinnedList('1');
		expect(keys()).toEqual(['home', 'global', 'local', 'list:2']);
	});

	it('ignores malformed, duplicate and unavailable stored keys and appends missing tabs', () => {
		pakkiStorage.setItemAsJson('miux:pakki:timelineTabOrder:a', { global: true });
		pakkiStorage.setItemAsJson('miux:pakki:timelineTabOrder:b', ['social', null, 'global', 'global', 'list:gone']);
		setAccount(account('a'));
		expect(keys()).toEqual(['home', 'local', 'global']);
		setAccount(account('b'));
		expect(keys()).toEqual(['global', 'home', 'local']);
		bridge.actions.setTimelineTabOrder?.(['antenna:gone', 'local', 'local', 'social']);
		expect(pakkiStorage.getItemAsJson('miux:pakki:timelineTabOrder:b')).toEqual(['local', 'home', 'global']);
	});

	it('keeps the current session order across snapshot changes when storage cannot be written', () => {
		const write = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
			throw new DOMException('Storage full', 'QuotaExceededError');
		});
		bridge.actions.setTimelineTabOrder?.(['global', 'local']);
		expect(write).toHaveBeenCalledWith('miux:pakki:timelineTabOrder', '["global","local"]');
		bridge.actions.setPageMetadata?.({ title: 'Timeline' });
		expect(keys()).toEqual(['global', 'local']);
	});
});
