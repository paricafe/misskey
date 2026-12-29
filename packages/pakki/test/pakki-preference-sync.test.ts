/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import './setup-runtime-i18n.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountWithToken } from '@/runtime/session.js';
import { setPreferenceSyncEnabled, startPakkiPreferenceSync } from '@/host/preference-sync.js';
import { pakkiToast } from '@/overlays/PakkiOverlayHost.js';
import { emitGlobalEvent } from '@/runtime/global-events.js';
import {
	cloudBackup,
	commitPref,
	getPakkiPreferencesProfile,
	getPref,
	getPrefMeta,
	getStoreVal,
	hydrateLegacyAccountDeviceStore,
	reloadPreferencesFromStorage,
	resetAnyPref,
	restoreCloudBackup,
	setAccountOverride,
	setRememberedPublishState,
	setStoreVal,
	subscribeAnyStore,
	subscribeStoreKey,
} from '@/runtime/preferences.js';
import { setAccount } from '@/runtime/session.js';

const hydrateMocks = vi.hoisted(() => ({
	idbGet: null as null | ((key: string) => Promise<unknown>),
	readLegacyAccountDeviceFields: null as null | ((accountId: string) => Promise<unknown>),
}));

vi.mock('@/runtime/idb.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/runtime/idb.js')>();
	return {
		...actual,
		idbGet: (key: string) => (hydrateMocks.idbGet ? hydrateMocks.idbGet(key) : actual.idbGet(key)),
	};
});

vi.mock('@/runtime/legacy-device-sync.js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@/runtime/legacy-device-sync.js')>();
	return {
		...actual,
		readLegacyAccountDeviceFields: (accountId: string) => (
			hydrateMocks.readLegacyAccountDeviceFields
				? hydrateMocks.readLegacyAccountDeviceFields(accountId)
				: actual.readLegacyAccountDeviceFields(accountId)
		),
	};
});

vi.mock('@/overlays/PakkiOverlayHost.js', () => ({
	pakkiToast: vi.fn(),
	registerOverlayClearListenerForTest: vi.fn(),
}));

const scope = ['client', 'preferences', 'sync'];
const key = 'mutingEmojis';
const name = 'pakki:' + key;
const viewer = (id: string) => ({ id, username: id, token: 'token-' + id }) as AccountWithToken;
const tick = (ms = 5) => vi.advanceTimersByTimeAsync(ms);
const sync = (enabled: boolean) => setPreferenceSyncEnabled(key, enabled);
const enabled = () => getPrefMeta(key).isSyncEnabled;

describe('Pakki account preference sync', () => {
	let stop: () => void;
	let registry: Record<string, unknown>;
	let writes: string[];
	let reads: number;
	let fail: number;
	const push = (k = name) => emitGlobalEvent('registryUpdated', { scope, key: k, value: registry[k] });
	let beforeResponse: (post: boolean) => Promise<void>;

	beforeEach(() => {
		vi.useFakeTimers();
		window.localStorage.clear();
		setAccount(null);
		setAccount(viewer('a'));
		reloadPreferencesFromStorage();
		writes = [];
		reads = 0;
		fail = 0;
		registry = {};
		beforeResponse = async () => {};
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(window, 'fetch').mockImplementation(async (url, init) => {
			const { scope: requestScope, key: k, value, i } = JSON.parse(String(init?.body));
			expect(requestScope).toEqual(scope);
			const data = { ...registry };
			const post = String(url).endsWith('/i/registry/set');
			if (!post) {
				expect(String(url)).toMatch(/\/i\/registry\/get-all$/);
				reads++;
			}
			await beforeResponse(post);
			if (post && fail) return Response.json({ error: { message: 'Unavailable' } }, { status: fail });
			if (!post) return Response.json(data);
			writes.push(i + '/' + k);
			registry[k] = value;
			push(k);
			return new Response(null, { status: 204 });
		});
		stop = startPakkiPreferenceSync();
	});

	afterEach(() => {
		hydrateMocks.idbGet = null;
		hydrateMocks.readLegacyAccountDeviceFields = null;
		stop();
		setAccount(null);
		vi.clearAllMocks();
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('uploads only the selected preference, coalesces edits and syncs reset without echoing its own push', async () => {
		await tick();
		commitPref(key, ['alpha']);
		expect(await sync(true)).toBe(true);
		commitPref(key, ['beta']);
		commitPref(key, ['gamma']);
		commitPref('nsfw', 'force');
		await tick(500);
		expect(writes).toEqual(['token-a/' + name, 'token-a/' + name]);
		expect(registry[name]).toMatchObject({ value: ['gamma'] });
		resetAnyPref(key);
		await tick(500);
		expect(registry[name]).toMatchObject({ value: [] });
		expect(writes).toHaveLength(3);
	});

	it('restores an existing Pakki record on a fresh device, accepts remote edits and refreshes on reconnect', async () => {
		registry[name] = { value: ['alpha'], updatedAt: 100 };
		await tick();
		expect(enabled()).toBe(true);
		expect(getPref(key)).toEqual(['alpha']);
		registry[name] = { value: ['beta'], updatedAt: 200 };
		push();
		await tick();
		expect(getPref(key)).toEqual(['beta']);
		registry[name] = { value: ['gamma'], updatedAt: 300 };
		emitGlobalEvent('mainStreamConnected');
		await tick();
		reloadPreferencesFromStorage();
		expect(getPref(key)).toEqual(['gamma']);
		expect(writes).toHaveLength(0);
		const count = reads;
		push('default:mutingEmojis');
		emitGlobalEvent('registryUpdated', { scope: ['client/preferences', 'sync'], key: name, value: {} });
		await tick();
		expect(reads).toBe(count);
	});

	it('reports rejected enable and disable operations without persisting a false success', async () => {
		fail = 500;
		expect(await sync(true)).toBe(false);
		reloadPreferencesFromStorage();
		expect(enabled()).toBe(false);
		fail = 0;
		await sync(true);
		fail = 500;
		expect(await sync(false)).toBe(true);
		reloadPreferencesFromStorage();
		expect(enabled()).toBe(true);
		expect(pakkiToast).toHaveBeenCalledTimes(2);
	});

	it('replaces the cloud value on disable and stops pending writes on another device', async () => {
		commitPref(key, ['private']);
		await sync(true);
		await sync(false);
		expect(registry[name]).toMatchObject({ enabled: false });
		expect(registry[name]).not.toHaveProperty('value');
		commitPref(key, ['offline']);
		await tick(500);
		expect(writes).toHaveLength(2);
		await sync(true);
		commitPref(key, ['queued']);
		registry[name] = { enabled: false, updatedAt: Date.now() + 100 };
		push();
		await tick(500);
		expect(enabled()).toBe(false);
		expect(getPref(key)).toEqual(['queued']);
		expect(writes).toHaveLength(3);
	});

	it('keeps dirty edits through a failed save and restart, without exporting a pending upload', async () => {
		await sync(true);
		fail = 500;
		commitPref(key, ['queued']);
		await tick(180);
		expect(pakkiToast).toHaveBeenCalledOnce();
		expect(JSON.stringify(getPakkiPreferencesProfile())).not.toContain('syncPendingAt');
		stop();
		reloadPreferencesFromStorage();
		fail = 0;
		stop = startPakkiPreferenceSync();
		await tick(250);
		expect(registry[name]).toMatchObject({ value: ['queued'] });
		expect(writes).toHaveLength(2);
	});

	it('never replaces a newer local edit with a late pull or the result of a previous write', async () => {
		await sync(true);
		await tick(200);
		let release!: () => void;
		beforeResponse = async () => {
			beforeResponse = async () => {};
			await new Promise<void>(resolve => { release = resolve; });
		};
		push();
		await tick();
		commitPref(key, ['during pull']);
		release();
		await tick(200);
		expect(registry[name]).toMatchObject({ value: ['during pull'] });
		beforeResponse = async post => {
			if (!post) return;
			beforeResponse = async () => {};
			await new Promise<void>(resolve => { release = resolve; });
		};
		commitPref(key, ['older']);
		await tick(150);
		commitPref(key, ['newest']);
		release();
		await tick(500);
		expect(getPref(key)).toEqual(['newest']);
		expect(registry[name]).toMatchObject({ value: ['newest'] });
	});

	it('isolates an account override, stale pulls, and saved values on sign out or account change', async () => {
		commitPref(key, ['device']);
		setAccountOverride(key, true);
		commitPref(key, ['a-only']);
		await sync(true);
		await tick(200);
		let release!: () => void;
		beforeResponse = async () => {
			beforeResponse = async () => {};
			await new Promise<void>(resolve => { release = resolve; });
		};
		push();
		await tick();
		registry = {};
		setAccount(viewer('b'));
		release();
		await tick(200);
		expect(enabled()).toBe(false);
		expect(getPref(key)).toEqual(['device']);
		commitPref(key, ['b-only']);
		await tick(500);
		expect(writes).toEqual(['token-a/' + name]);
		setAccount(viewer('a'));
		expect(getPref(key)).toEqual(['a-only']);
		setAccount(null);
		expect(getPref(key)).toEqual(['b-only']);
		expect(await sync(true)).toBe(false);
	});

	it('keeps another device’s stop when our pending request lands after it', async () => {
		await sync(true);
		await tick(200);
		let release!: () => void;
		beforeResponse = async post => {
			if (!post) return;
			beforeResponse = async () => {};
			await new Promise<void>(resolve => { release = resolve; });
		};
		commitPref(key, ['in flight']);
		await tick(150);
		const disabled = { enabled: false, updatedAt: Date.now() };
		registry[name] = disabled;
		push();
		release();
		await tick(500);
		expect(registry[name]).toEqual(disabled);
		expect(enabled()).toBe(false);
		expect(getPref(key)).toEqual(['in flight']);
		expect(writes).toHaveLength(3);
	});

	it('does not discard edits made in a different tab before its broadcast arrives', async () => {
		await sync(true);
		await tick(200);
		let release!: () => void;
		beforeResponse = async post => {
			if (!post) return;
			beforeResponse = async () => {};
			await new Promise<void>(resolve => { release = resolve; });
		};
		commitPref(key, ['first']);
		await tick(150);
		const stored = JSON.parse(window.localStorage.getItem('preferences:pakki') ?? '{}');
		stored.preferences.nsfw = [[{}, 'force', {}]];
		stored.preferences[key][0][1] = ['later'];
		stored.preferences[key][0][2].syncPendingAt = Date.now();
		window.localStorage.setItem('preferences:pakki', JSON.stringify(stored));
		release();
		await tick(500);
		reloadPreferencesFromStorage();
		expect(getPref('nsfw')).toBe('force');
		expect(getPref(key)).toEqual(['later']);
		expect(registry[name]).toMatchObject({ value: ['later'] });
	});

	it('does not let a stale tab read or write the newly active account', async () => {
		setAccount(viewer('b'));
		setAccountOverride(key, true);
		commitPref(key, ['b-only']);
		setAccount(viewer('a'));
		commitPref(key, ['a-only']);
		window.localStorage.setItem('account', JSON.stringify(viewer('b')));
		expect(getPref(key)).toEqual(['a-only']);
		expect(getPrefMeta(key).isAccountOverrided).toBe(false);
		commitPref(key, ['wrong']);
		setAccountOverride(key, false);
		expect(await sync(true)).toBe(false);
		await expect(cloudBackup()).rejects.toThrow();
		setAccount(viewer('b'));
		reloadPreferencesFromStorage();
		expect(getPref(key)).toEqual(['b-only']);
		expect(writes).toHaveLength(0);
	});

	it('isolates cloud backups and preserves other accounts when restoring one', async () => {
		stop();
		setAccount(viewer('b'));
		setAccountOverride(key, true);
		commitPref(key, ['b-only']);
		setAccount(viewer('a'));
		setAccountOverride(key, true);
		commitPref(key, ['a-only']);
		let backup: ReturnType<typeof getPakkiPreferencesProfile>;
		vi.mocked(window.fetch).mockImplementation(async (_, init) => {
			const { value, i } = JSON.parse(String(init?.body));
			expect(i).toBe('token-a');
			if (!value) return Response.json(backup);
			backup = value;
			expect(JSON.stringify(value)).not.toContain('b-only');
			expect(JSON.stringify(value)).toContain('a-only');
			return new Response(null, { status: 204 });
		});
		await cloudBackup();
		commitPref(key, ['changed']);
		await restoreCloudBackup('pakki');
		expect(getPref(key)).toEqual(['a-only']);
		setAccount(viewer('b'));
		expect(getPref(key)).toEqual(['b-only']);
	});

	it('continues syncing other settings on a rejected item without reloading after each successful write', async () => {
		registry['pakki:showReactionsCount'] = { value: true, updatedAt: 1 };
		registry['pakki:nsfw'] = { value: 'respect', updatedAt: 1 };
		registry[name] = { value: ['initial'], updatedAt: 1 };
		await tick();
		let first = true;
		beforeResponse = async post => {
			if (!post) return;
			fail = first ? 400 : 0;
			first = false;
		};
		commitPref('nsfw', 'force');
		commitPref('showReactionsCount', false);
		commitPref(key, ['second']);
		await tick(300);
		expect(pakkiToast).toHaveBeenCalledOnce();
		expect(registry['pakki:showReactionsCount']).toMatchObject({ value: false });
		expect(registry[name]).toMatchObject({ value: ['second'] });
		expect(reads).toBe(2);
		emitGlobalEvent('mainStreamConnected');
		await tick();
		expect(registry['pakki:nsfw']).toMatchObject({ value: 'force' });
	});

	it('ignores malformed, unexposed, and locked preferences without blocking valid records', async () => {
		registry = {
			[name]: 'invalid',
			'pakki:nsfw': { value: 'unsafe', updatedAt: 1 },
			'pakki:animation': { value: false, updatedAt: 2 },
			'pakki:customCss': { value: 'unexpected', updatedAt: 3 },
			'pakki:defaultWatermarkPresetId': { value: null, updatedAt: 4 },
			'pakki:defaultVideoCompressionLevel': { value: 0, updatedAt: 5 },
			'pakki:showReactionsCount': { value: false, updatedAt: 6 },
		};
		await tick();
		for (const k of [key, 'nsfw', 'animation', 'customCss']) expect(getPrefMeta(k).isSyncEnabled).toBe(false);
		for (const k of ['animation', 'customCss', 'accounts', 'pinnedUserLists', '__proto__']) expect(await setPreferenceSyncEnabled(k, true)).toBe(false);
		for (const k of ['defaultWatermarkPresetId', 'defaultVideoCompressionLevel', 'showReactionsCount']) expect(getPrefMeta(k).isSyncEnabled).toBe(true);
		expect(getPref('showReactionsCount')).toBe(false);
		expect(writes).toHaveLength(0);
	});

	it('settles without reloading in a loop after resetting a default-matching preference or undoing an offline edit', async () => {
		registry = {
			'pakki:animatedMfm': { value: true, updatedAt: Date.now() - 60000 },
			'pakki:keepCw': { value: true, updatedAt: Date.now() - 60000 },
		};
		stop();
		reloadPreferencesFromStorage();
		reads = 0;
		writes = [];
		stop = startPakkiPreferenceSync();
		await tick(150);
		expect(reads).toBe(1);

		resetAnyPref('animatedMfm');
		await tick(1000);
		const readsAfterReset = reads;
		await tick(1000);
		expect(reads).toBe(readsAfterReset);

		Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
		commitPref('animatedMfm', false);
		await tick(1000);
		commitPref('animatedMfm', true);
		Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
		window.dispatchEvent(new Event('online'));
		await tick(1000);
		const readsAfterUndo = reads;
		await tick(1000);
		expect(reads).toBe(readsAfterUndo);

		commitPref('keepCw', false);
		await tick(500);
		expect(registry['pakki:keepCw']).toMatchObject({ value: false });
	});

	it('notifies accountTokens/accountInfos subscribers after async hydration and does not overwrite concurrent local writes', async () => {
		const accountStateDeferred = Promise.withResolvers<{
			accountTokens?: Record<string, string>;
			accountInfos?: Record<string, unknown>;
		} | undefined>();
		const legacyDeferred = Promise.withResolvers<{ visibility?: string; localOnly?: boolean } | null>();
		hydrateMocks.idbGet = () => accountStateDeferred.promise;
		hydrateMocks.readLegacyAccountDeviceFields = () => legacyDeferred.promise;

		const tokenSpy = vi.fn();
		const infoSpy = vi.fn();
		const visSpy = vi.fn();
		const anySpy = vi.fn();
		const unsubs = [
			subscribeStoreKey('accountTokens', tokenSpy),
			subscribeStoreKey('accountInfos', infoSpy),
			subscribeStoreKey('visibility', visSpy),
			subscribeAnyStore(anySpy),
		];
		try {
			const hydratedPromise = hydrateLegacyAccountDeviceStore();
			accountStateDeferred.resolve({
				accountTokens: { a: 'hydrated-token' },
				accountInfos: { a: { id: 'a' } },
			});
			legacyDeferred.resolve({ visibility: 'followers', localOnly: true });
			await hydratedPromise;

			expect(getStoreVal('accountTokens')).toEqual({ a: 'hydrated-token' });
			expect(getStoreVal('accountInfos')).toEqual({ a: { id: 'a' } });
			expect(getStoreVal('visibility')).toBe('followers');
			expect(getStoreVal('localOnly')).toBe(true);
			expect(tokenSpy).toHaveBeenCalledTimes(1);
			expect(infoSpy).toHaveBeenCalledTimes(1);
			expect(visSpy).toHaveBeenCalledTimes(1);
			expect(anySpy).toHaveBeenCalledTimes(1);

			reloadPreferencesFromStorage();
			tokenSpy.mockClear();
			infoSpy.mockClear();
			visSpy.mockClear();
			anySpy.mockClear();

			const accountStateDeferred2 = Promise.withResolvers<{
				accountTokens?: Record<string, string>;
				accountInfos?: Record<string, unknown>;
			} | undefined>();
			const legacyDeferred2 = Promise.withResolvers<{ visibility?: string; localOnly?: boolean } | null>();
			hydrateMocks.idbGet = () => accountStateDeferred2.promise;
			hydrateMocks.readLegacyAccountDeviceFields = () => legacyDeferred2.promise;

			const raceHydratePromise = hydrateLegacyAccountDeviceStore();
			setStoreVal('accountTokens', { a: 'local-new-token' });
			setRememberedPublishState('specified', true);
			accountStateDeferred2.resolve({
				accountTokens: { a: 'stale-idb-token' },
				accountInfos: { a: { id: 'a-idb' } },
			});
			legacyDeferred2.resolve({ visibility: 'home', localOnly: false });
			await raceHydratePromise;

			expect(getStoreVal('accountTokens')).toEqual({ a: 'local-new-token' });
			expect(getStoreVal('accountInfos')).toEqual({ a: { id: 'a-idb' } });
			expect(getStoreVal('visibility')).toBe('specified');
			expect(getStoreVal('localOnly')).toBe(true);
		} finally {
			for (const unsub of unsubs) unsub();
		}
	});
});
