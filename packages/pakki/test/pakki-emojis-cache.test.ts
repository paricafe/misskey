/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';

const idbStore = new Map<string, unknown>();
const localStore = new Map<string, string>();

vi.mock('@/runtime/idb.js', () => ({
	closeCachedKeyvalDb: vi.fn(),
	idbGet: vi.fn(async (key: string) => idbStore.get(key)),
	idbSet: vi.fn(async (key: string, val: unknown) => {
		idbStore.set(key, val);
	}),
	idbDel: vi.fn(async (key: string) => {
		idbStore.delete(key);
	}),
	isSigningOut: () => false,
	markSigningOut: vi.fn(),
	postReloadSignal: vi.fn(),
	registerCrossTabHistoryRewind: vi.fn(),
}));

vi.mock('@/runtime/storage.js', () => ({
	pakkiStorage: {
		getItem: (key: string) => localStore.get(key) ?? null,
		setItem: (key: string, val: string) => {
			localStore.set(key, val);
		},
		removeItem: (key: string) => {
			localStore.delete(key);
		},
		getItemAsJson: <T>(key: string): T | null => {
			const raw = localStore.get(key);
			return raw ? (JSON.parse(raw) as T) : null;
		},
		setItemAsJson: (key: string, val: unknown) => {
			localStore.set(key, JSON.stringify(val));
		},
	},
}));

function makeEmoji(name: string): Misskey.entities.EmojiSimple {
	return { name, aliases: [], category: null, url: `https://example.com/${name}.png` };
}

beforeEach(() => {
	vi.resetModules();
	idbStore.clear();
	localStore.clear();
});

describe('Pakki custom emojis caching', () => {
	test('uses GET with If-None-Match and skips json parse on 304 Not Modified', async () => {
		const cached = [makeEmoji('cat')];
		idbStore.set('emojis', cached);
		idbStore.set('lastEmojisFetchedAt', Date.now() - 1000 * 60 * 60 * 7);
		idbStore.set('emojisEtag', 'W/"etag-v1"');

		const jsonSpy = vi.fn();
		const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue({
			ok: false,
			status: 304,
			headers: new Headers({ etag: 'W/"etag-v1"' }),
			json: jsonSpy,
		} as unknown as Response);

		const { fetchCustomEmojisIfNeeded, getCustomEmojis } = await import('../src/runtime/session.js');
		const list = await fetchCustomEmojisIfNeeded();

		expect(list).toEqual(cached);
		expect(getCustomEmojis()).toEqual(cached);
		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
		expect(init.method).toBe('GET');
		expect((init.headers as Record<string, string>)['If-None-Match']).toBe('W/"etag-v1"');
		expect(jsonSpy).not.toHaveBeenCalled();
		fetchSpy.mockRestore();
	});

	test('migrates legacy localStorage emojis into IndexedDB and stores ETag on 200', async () => {
		localStore.set('emojis', JSON.stringify([makeEmoji('legacy')]));
		localStore.set('lastEmojisFetchedAt', String(Date.now() - 1000 * 60 * 60 * 7));

		const fresh = [makeEmoji('fresh')];
		const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue({
			ok: true,
			status: 200,
			headers: new Headers({ etag: 'W/"etag-v2"' }),
			json: async () => ({ emojis: fresh }),
		} as unknown as Response);

		const { fetchCustomEmojisIfNeeded } = await import('../src/runtime/session.js');
		const list = await fetchCustomEmojisIfNeeded();

		expect(list).toEqual(fresh);
		expect(localStore.has('emojis')).toBe(false);
		expect(idbStore.get('emojis')).toEqual(fresh);
		expect(idbStore.get('emojisEtag')).toBe('W/"etag-v2"');
		fetchSpy.mockRestore();
	});

	test('does not extend full-catalog TTL on realtime mutations and replays mutations arriving mid-fetch', async () => {
		const staleAt = Date.now() - 1000 * 60 * 60 * 7;
		idbStore.set('emojis', [makeEmoji('old')]);
		idbStore.set('lastEmojisFetchedAt', staleAt);

		let resolveFetch!: (value: Response) => void;
		const fetchSpy = vi.spyOn(window, 'fetch').mockImplementation(() => new Promise((resolve) => {
			resolveFetch = resolve;
		}));

		const { addCustomEmoji, fetchCustomEmojisIfNeeded, getCustomEmojis } = await import('../src/runtime/session.js');
		const pending = fetchCustomEmojisIfNeeded();
		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
		addCustomEmoji(makeEmoji('realtime'));
		// Incremental mutation must not bump the full-catalog lastEmojisFetchedAt timestamp
		expect(idbStore.get('lastEmojisFetchedAt')).toBe(staleAt);

		resolveFetch({
			ok: true,
			status: 200,
			headers: new Headers({ etag: 'W/"etag-v3"' }),
			json: async () => ({ emojis: [makeEmoji('snapshot')] }),
		} as unknown as Response);
		const finalList = await pending;
		expect(finalList.map((e) => e.name)).toEqual(['realtime', 'snapshot']);
		expect(getCustomEmojis().map((e) => e.name)).toEqual(['realtime', 'snapshot']);
		fetchSpy.mockRestore();
	});

	test('preserves full cached catalog when a realtime mutation arrives before initial IDB hydration completes', async () => {
		const freshAt = Date.now() - 1000 * 60 * 5;
		idbStore.set('emojis', [makeEmoji('base')]);
		idbStore.set('lastEmojisFetchedAt', freshAt);

		const idbMod = await import('@/runtime/idb.js');
		let releaseIdb!: () => void;
		let blocked = false;
		const origImpl = vi.mocked(idbMod.idbGet).getMockImplementation();
		vi.mocked(idbMod.idbGet).mockImplementation(async (key: IDBValidKey) => {
			if (key === 'emojis' && !blocked) {
				blocked = true;
				await new Promise<void>((resolve) => {
					releaseIdb = resolve;
				});
			}
			return idbStore.get(String(key));
		});

		const fetchSpy = vi.spyOn(window, 'fetch');
		const { addCustomEmoji, fetchCustomEmojisIfNeeded, getCustomEmojis } = await import('../src/runtime/session.js');
		const pending = fetchCustomEmojisIfNeeded();
		addCustomEmoji(makeEmoji('early'));
		// Pre-hydration add must not clobber the persisted full catalog in IDB
		expect((idbStore.get('emojis') as Misskey.entities.EmojiSimple[]).map((e) => e.name)).toEqual(['base']);

		releaseIdb();
		const finalList = await pending;
		expect(finalList.map((e) => e.name)).toEqual(['early', 'base']);
		expect(getCustomEmojis().map((e) => e.name)).toEqual(['early', 'base']);
		expect((idbStore.get('emojis') as Misskey.entities.EmojiSimple[]).map((e) => e.name)).toEqual(['early', 'base']);
		expect(fetchSpy).not.toHaveBeenCalled();

		if (origImpl) vi.mocked(idbMod.idbGet).mockImplementation(origImpl);
		fetchSpy.mockRestore();
	});

	test('preserves ETag on realtime mutations and invalidates it when writing the catalog to IDB fails or list empties', async () => {
		idbStore.set('emojis', [makeEmoji('v1')]);
		idbStore.set('emojisEtag', 'W/"etag-v1"');
		idbStore.set('lastEmojisFetchedAt', Date.now() - 1000 * 60 * 60 * 7);

		const idbMod = await import('@/runtime/idb.js');
		const origSet = vi.mocked(idbMod.idbSet).getMockImplementation();
		vi.mocked(idbMod.idbSet).mockImplementation(async (key: IDBValidKey, val: unknown) => {
			if (key === 'emojis') throw new Error('QuotaExceededError');
			idbStore.set(String(key), val);
		});

		const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue({
			ok: true,
			status: 200,
			headers: new Headers({ etag: 'W/"etag-v2"' }),
			json: async () => ({ emojis: [makeEmoji('v2')] }),
		} as unknown as Response);

		const { addCustomEmoji, updateCustomEmojis, removeCustomEmojis, fetchCustomEmojisIfNeeded, getCustomEmojis } = await import('../src/runtime/session.js');
		await fetchCustomEmojisIfNeeded();
		await vi.waitFor(() => expect(idbStore.has('emojisEtag')).toBe(false));

		if (origSet) vi.mocked(idbMod.idbSet).mockImplementation(origSet);
		idbStore.set('emojisEtag', 'W/"etag-v2"');
		addCustomEmoji(makeEmoji('mutated'));
		updateCustomEmojis([{ ...makeEmoji('mutated'), aliases: ['m'] }]);
		removeCustomEmojis([makeEmoji('v2')]);
		await Promise.resolve();
		await Promise.resolve();
		expect(getCustomEmojis().map((e) => e.name)).toEqual(['mutated']);
		expect(idbStore.get('emojisEtag')).toBe('W/"etag-v2"');

		removeCustomEmojis([makeEmoji('mutated')]);
		await vi.waitFor(() => expect(idbStore.has('emojisEtag')).toBe(false));

		idbStore.set('emojisEtag', 'W/"etag-v3"');
		fetchSpy.mockResolvedValueOnce({
			ok: true,
			status: 200,
			headers: new Headers({ etag: 'W/"etag-v4"' }),
			json: async () => ({ emojis: [makeEmoji('forced')] }),
		} as unknown as Response);
		await fetchCustomEmojisIfNeeded(true);
		const [, forceInit] = fetchSpy.mock.calls[fetchSpy.mock.calls.length - 1] as [string, RequestInit];
		expect(forceInit.cache).toBe('reload');
		expect((forceInit.headers as Record<string, string> | undefined)?.['If-None-Match']).toBeUndefined();
		fetchSpy.mockRestore();
	});

	test('uses auto priority for foreground catalog fetch instead of low background priority', async () => {
		const fresh = [makeEmoji('fg')];
		const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue({
			ok: true,
			status: 200,
			headers: new Headers({ etag: 'W/"etag-fg"' }),
			json: async () => ({ emojis: fresh }),
		} as unknown as Response);

		const { fetchCustomEmojisIfNeeded } = await import('../src/runtime/session.js');
		const list = await fetchCustomEmojisIfNeeded(false, { foreground: true });

		expect(list).toEqual(fresh);
		const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
		expect((init as RequestInit & { priority?: string }).priority).toBe('auto');
		fetchSpy.mockRestore();
	});

	test('skips repeated foreground catalog fetches after an authoritative empty catalog response within TTL', async () => {
		const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue({
			ok: true,
			status: 200,
			headers: new Headers({ etag: 'W/"empty-fg"' }),
			json: async () => ({ emojis: [] }),
		} as unknown as Response);

		const { fetchCustomEmojisIfNeeded } = await import('../src/runtime/session.js');
		await fetchCustomEmojisIfNeeded(false, { foreground: true });
		expect(fetchSpy).toHaveBeenCalledTimes(1);

		await fetchCustomEmojisIfNeeded(false, { foreground: true });
		expect(fetchSpy).toHaveBeenCalledTimes(1);
		fetchSpy.mockRestore();
	});
});
