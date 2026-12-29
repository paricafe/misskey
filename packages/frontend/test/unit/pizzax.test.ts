/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { isReactive, isShallow, watch } from 'vue';
import { Pizzax } from '@/lib/pizzax.js';

type Message = { where: 'device' | 'deviceAccount'; key: string; value: unknown; userId?: string };
const mocks = vi.hoisted(() => ({
	account: { id: 'account-A' } as { id: string } | null,
	listeners: [] as ((message: Message) => void)[],
}));

vi.mock('@/utility/typed-broadcast-channel.js', () => ({
	TypedBroadcastChannel: class {
		addEventListener(_event: string, listener: (event: { data: Message }) => void) {
			mocks.listeners.push(message => listener({ data: message }));
		}
		postMessage() {}
	},
}));
vi.mock('@/i.js', () => ({ get $i() { return mocks.account; } }));
vi.mock('@/store.js', () => ({ store: { ready: Promise.resolve() } }));
vi.mock('@/utility/idb-proxy.js', () => ({ get: vi.fn(), set: vi.fn() }));
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn().mockResolvedValue({}) }));

async function createStore() {
	const state = new Pizzax('test', {
		visibility: { where: 'deviceAccount', default: 'public' },
		darkMode: { where: 'device', default: false },
	});
	await state.ready;
	await vi.runAllTimersAsync();
	await state.loaded;
	return state;
}

beforeEach(() => {
	vi.useFakeTimers();
	mocks.account = { id: 'account-A' };
	mocks.listeners.length = 0;
});

afterEach(() => vi.useRealTimers());

describe('Pizzax cross-tab synchronization', () => {
	test('accepts device-account updates from the same account', async () => {
		const state = await createStore();
		mocks.listeners[0]({ where: 'deviceAccount', key: 'visibility', value: 'followers', userId: 'account-A' });
		expect(state.s.visibility).toBe('followers');
		expect(state.r.visibility.value).toBe('followers');
	});

	test.each(['account-B', undefined])('ignores device-account updates from %s', async (userId) => {
		const state = await createStore();
		mocks.listeners[0]({ where: 'deviceAccount', key: 'visibility', value: 'specified', userId });
		expect(state.s.visibility).toBe('public');
		expect(state.r.visibility.value).toBe('public');
	});

	test('ignores device-account updates when signed out', async () => {
		mocks.account = null;
		const state = await createStore();
		mocks.listeners[0]({ where: 'deviceAccount', key: 'visibility', value: 'specified', userId: 'account-A' });
		expect(state.s.visibility).toBe('public');
	});

	test('continues to synchronize device-wide state', async () => {
		const state = await createStore();
		mocks.listeners[0]({ where: 'device', key: 'darkMode', value: true });
		expect(state.s.darkMode).toBe(true);
		expect(state.r.darkMode.value).toBe(true);
	});

	test('reads device, device-account, and registry cache keys in parallel during init', async () => {
		const { get } = await import('@/utility/idb-proxy.js');
		const getMock = vi.mocked(get);
		const pending: Array<() => void> = [];
		getMock.mockImplementation(() => new Promise(resolve => {
			pending.push(() => resolve({}));
		}));
		const state = new Pizzax('parallel', {
			visibility: { where: 'deviceAccount', default: 'public' },
			darkMode: { where: 'device', default: false },
		});
		await Promise.resolve();
		await Promise.resolve();
		expect(pending).toHaveLength(3);
		pending.forEach(fn => fn());
		await state.ready;
		getMock.mockReset();
	});

	test('persists partitions from memory without calling idb.get after init and preserves unknown keys', async () => {
		const { get, set } = await import('@/utility/idb-proxy.js');
		const getMock = vi.mocked(get);
		const setMock = vi.mocked(set);
		getMock.mockReset().mockImplementation(async (key) => {
			if (key === 'pizzax::direct') return { darkMode: false, legacyDeviceKey: 'keep-me' };
			if (key === 'pizzax::direct::account-A') return { visibility: 'public', legacyAccountKey: 42 };
			if (key === 'pizzax::direct::cache::account-A') return { cachedMemo: 'cached' };
			return null;
		});
		setMock.mockReset().mockResolvedValue(undefined);

		const state = new Pizzax('direct', {
			darkMode: { where: 'device', default: false },
			visibility: { where: 'deviceAccount', default: 'public' },
			cachedMemo: { where: 'account', default: '' },
			coldMemo: { where: 'account', default: 'cold-default' },
		});
		await state.ready;
		getMock.mockClear();
		setMock.mockClear();

		await state.set('darkMode', true);
		await state.set('visibility', 'followers');
		await state.set('cachedMemo', 'updated');

		expect(getMock).not.toHaveBeenCalled();
		expect(setMock).toHaveBeenCalledWith('pizzax::direct', {
			legacyDeviceKey: 'keep-me',
			darkMode: true,
		});
		expect(setMock).toHaveBeenCalledWith('pizzax::direct::account-A', {
			legacyAccountKey: 42,
			visibility: 'followers',
		});
		expect(setMock).toHaveBeenCalledWith('pizzax::direct::cache::account-A', {
			cachedMemo: 'updated',
		});
	});

	test('P1-5: uses shallowRef for Pizzax.r while preserving watch and model reactivity on set', async () => {
		const state = new Pizzax('shallow', {
			nested: { where: 'device', default: { items: [{ id: 'a' }] } },
		});
		await state.ready;
		expect(isShallow(state.r.nested)).toBe(true);
		expect(isReactive(state.r.nested.value)).toBe(false);
		expect(isReactive(state.r.nested.value.items)).toBe(false);

		const observed: string[] = [];
		const model = state.model('nested');
		const stop = watch(state.r.nested, (v) => observed.push(v.items[0]!.id), { flush: 'sync' });
		await state.set('nested', { items: [{ id: 'b' }] });
		stop();

		expect(observed).toEqual(['b']);
		expect(model.value.items[0]!.id).toBe('b');
		expect(isReactive(state.r.nested.value)).toBe(false);
	});
});
