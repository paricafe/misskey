/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as mfm from 'mfm-js';
import type * as Misskey from 'misskey-js';
import {
	TIMELINE_SNAPSHOT_MFM_VERSION,
	TIMELINE_SNAPSHOT_MAX_FEEDS_PER_ACCOUNT,
	TIMELINE_SNAPSHOT_SCHEMA_VERSION,
	TIMELINE_SNAPSHOT_STORE_NAME,
	TIMELINE_SNAPSHOT_TTL_MS,
	buildTimelineSnapshotStorageKey,
	captureTimelineSnapshotScope,
	closeTimelineSnapshotDbForTest,
	deleteTimelineSnapshotKey,
	flushPendingTimelineSnapshots,
	isEligibleTimelineSnapshotFeed,
	isTimelineSnapshotScopeCurrent,
	isTimelineVisibilityMutatingEndpoint,
	prepareNotesForTimelineSnapshot,
	purgeAccountTimelineSnapshots,
	readTimelineSnapshot,
	reconcileTimelineSnapshotCatchUp,
	recordRawServerNotesForSnapshot,
	scheduleTimelineSnapshotSave,
	validatePersistedMfmAst,
	writeTimelineSnapshot,
} from '@@/js/timeline-snapshot-cache.js';
import {
	clearMfmAstCachesForTest,
	collectClassicMfmAstEntriesForNotes,
	parseMfmCached,
	seedClassicMfmAstCache,
} from '@@/js/mfm-renderer.js';
import * as telemetryMod from '@@/js/telemetry/index.js';
import { createWarmupScheduler } from '@@/js/warmup-scheduler.js';
import {
	MAX_BOOT_TIMELINE_PREFETCH_AGE_MS,
	buildBootTimelinePrefetchKey,
	createBootTimelinePrefetchController,
} from '@@/js/boot-timeline-prefetch.js';
import {
	clearClassicBootTimelinePrefetch,
	startClassicBootTimelinePrefetch,
} from '@/utility/boot-timeline-prefetch.js';
import { Paginator } from '@/utility/paginator.js';
import { host } from '@@/js/config.js';
import { globalEvents } from '@/events.js';
import { TimelineCachePool } from '@/utility/timeline-cache.js';
import type { TimelineStreamLike } from '@/utility/timeline-cache.js';
import { misskeyApi } from '@/utility/misskey-api.js';

vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: vi.fn(), pendingApiRequestsCount: { value: 0 } }));
vi.mock('@/i.js', () => ({ $i: { id: 'acc-a', token: 'tok-a' } }));
vi.mock('mfm-js', async (importOriginal) => {
	const actual = await importOriginal<typeof import('mfm-js')>();
	return {
		...actual,
		parse: vi.fn(actual.parse),
		parseSimple: vi.fn(actual.parseSimple),
	};
});

function createMemoryIdbFactory() {
	const stores = new Map<string, Map<string, unknown>>();
	const getStore = (name: string) => {
		let map = stores.get(name);
		if (!map) {
			map = new Map();
			stores.set(name, map);
		}
		return map;
	};
	const makeReq = <T,>(run: () => T) => {
		const req: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null };
		queueMicrotask(() => {
			try {
				req.result = run();
				(req.onsuccess as (() => void) | null)?.();
			} catch (err) {
				req.error = err;
				(req.onerror as (() => void) | null)?.();
			}
		});
		return req;
	};
	const factory = {
		open: (_name: string, _version?: number) => {
			const db = {
				objectStoreNames: { contains: (s: string) => stores.has(s) },
				createObjectStore: (s: string) => {
					getStore(s);
					return {};
				},
				close: () => {},
				onversionchange: null,
				transaction: (storeName: string) => {
					const map = getStore(storeName);
					const snapshot = new Map(map);
					const tx: Record<string, unknown> = { oncomplete: null, onerror: null, onabort: null };
					let scheduled = false;
					let aborted = false;
					tx.abort = () => {
						if (aborted) return;
						aborted = true;
						stores.set(storeName, snapshot);
						queueMicrotask(() => (tx.onabort as (() => void) | null)?.());
					};
					const scheduleComplete = () => {
						if (scheduled || aborted) return;
						scheduled = true;
						queueMicrotask(() => queueMicrotask(() => {
							if (!aborted) (tx.oncomplete as (() => void) | null)?.();
						}));
					};
					tx.objectStore = () => ({
						get: (key: string) => {
							const req = makeReq(() => structuredClone(map.get(key)));
							scheduleComplete();
							return req;
						},
						getAll: () => {
							const req = makeReq(() => [...map.values()].map((v) => structuredClone(v)));
							scheduleComplete();
							return req;
						},
						put: (value: { storageKey: string }) => {
							if (!aborted) map.set(value.storageKey, structuredClone(value));
							scheduleComplete();
						},
						delete: (key: string) => {
							if (!aborted) map.delete(key);
							scheduleComplete();
						},
						clear: () => {
							if (!aborted) map.clear();
							scheduleComplete();
						},
					});
					return tx;
				},
			};
			const req: Record<string, unknown> = {
				result: db,
				onsuccess: null,
				onerror: null,
				onupgradeneeded: null,
				onblocked: null,
			};
			queueMicrotask(() => {
				if (!stores.has(TIMELINE_SNAPSHOT_STORE_NAME)) {
					(req.onupgradeneeded as (() => void) | null)?.();
				}
				(req.onsuccess as (() => void) | null)?.();
			});
			return req;
		},
		deleteDatabase: () => {
			stores.clear();
			return makeReq(() => undefined);
		},
	} as unknown as IDBFactory;
	return { factory, stores };
}

function makeNote(id: string, overrides: Partial<Misskey.entities.Note> = {}): Misskey.entities.Note {
	return {
		id,
		createdAt: '2026-03-15T10:00:00.000Z',
		text: `Note ${id}`,
		userId: 'u1',
		user: {
			id: 'u1',
			username: 'alice',
			name: 'Alice',
			host: null,
			avatarUrl: '',
			avatarBlurhash: null,
			avatarDecorations: [],
			emojis: {},
			onlineStatus: 'online',
		},
		visibility: 'public',
		reactionAcceptance: null,
		reactions: { '👍': 1 },
		reactionEmojis: {},
		reactionCount: 1,
		renoteCount: 0,
		repliesCount: 0,
		myReaction: null,
		...overrides,
	};
}

const originalIndexedDb = window.indexedDB;

let lastMemoryStores: Map<string, Map<string, unknown>> | null = null;

beforeEach(() => {
	vi.useFakeTimers();
	window.localStorage.clear();
	window.localStorage.setItem('account', JSON.stringify({ id: 'acc-a' }));
	const { factory, stores } = createMemoryIdbFactory();
	lastMemoryStores = stores;
	Object.defineProperty(window, 'indexedDB', { configurable: true, value: factory });
	clearMfmAstCachesForTest();
	vi.mocked(misskeyApi).mockReset();
});

afterEach(() => {
	closeTimelineSnapshotDbForTest();
	Object.defineProperty(window, 'indexedDB', { configurable: true, value: originalIndexedDb });
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('timeline-snapshot-cache persistence, security, and fencing', () => {
	test('enforces eligible feed rules and shared visibility mutation list', () => {
		expect(isEligibleTimelineSnapshotFeed('home', true)).toBe(true);
		expect(isEligibleTimelineSnapshotFeed('list:abc_1', true)).toBe(true);
		expect(isEligibleTimelineSnapshotFeed('global', true)).toBe(false);
		expect(isEligibleTimelineSnapshotFeed('directs', true)).toBe(false);
		expect(isEligibleTimelineSnapshotFeed('home', false)).toBe(false);
		expect(isEligibleTimelineSnapshotFeed('local', false)).toBe(true);
		expect(isTimelineVisibilityMutatingEndpoint('blocking/create')).toBe(true);
		expect(isTimelineVisibilityMutatingEndpoint('i/update', { hardMutedWords: ['spam'] })).toBe(true);
		expect(isTimelineVisibilityMutatingEndpoint('i/update', { name: 'Alice' })).toBe(false);
	});

	test('blocks Account A debounced/pagehide writes after switching to Account B', async () => {
		const scopeA = captureTimelineSnapshotScope('example.com', 'acc-a');
		scheduleTimelineSnapshotSave({
			scope: scopeA,
			feedKey: 'home',
			filterSig: '1|1|0',
			notes: [makeNote('n10', { visibility: 'followers', text: 'Secret A' })],
			canFetchOlder: true,
			rawOldestCursor: 'n10',
			mfmAsts: [],
		});

		window.localStorage.setItem('account', JSON.stringify({ id: 'acc-b' }));
		await purgeAccountTimelineSnapshots('example.com', 'acc-a');
		flushPendingTimelineSnapshots();

		const scopeB = captureTimelineSnapshotScope('example.com', 'acc-b');
		const leakedB = await readTimelineSnapshot({ scope: scopeB, feedKey: 'home', filterSig: '1|1|0' });
		expect(leakedB).toBeNull();
		window.localStorage.setItem('account', JSON.stringify({ id: 'acc-a' }));
		const leakedA = await readTimelineSnapshot({ scope: captureTimelineSnapshotScope('example.com', 'acc-a'), feedKey: 'home', filterSig: '1|1|0' });
		expect(leakedA).toBeNull();
	});

	test('drops expired snapshots and invalid MFM AST links while preserving valid notes', async () => {
		const scope = captureTimelineSnapshotScope('example.com', 'acc-a');
		expect(validatePersistedMfmAst([{ type: 'url', props: { url: 'javascript:alert(1)' } }])).toBe(false);
		expect(validatePersistedMfmAst([{ type: 'link', props: { url: 'data:text/html,hi' }, children: [] }])).toBe(false);
		expect(validatePersistedMfmAst([{ type: 'url', props: { url: 'https://example.com' } }])).toBe(true);

		await writeTimelineSnapshot({
			scope,
			feedKey: 'home',
			filterSig: '1|1|0',
			notes: [makeNote('n20', { text: 'ok' }), makeNote('n19', { text: 'bad' })],
			canFetchOlder: true,
			rawOldestCursor: 'n19',
			mfmAsts: [
				{ mode: 'full', text: 'bad', ast: [{ type: 'url', props: { url: 'javascript:alert(1)' } }] as mfm.MfmNode[] },
				{ mode: 'full', text: 'ok', ast: [{ type: 'text', props: { text: 'ok' } }] as mfm.MfmNode[] },
			],
		});
		const loaded = await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|1|0' });
		expect(loaded?.notes.map((n) => n.id)).toEqual(['n20', 'n19']);
		expect(loaded?.mfmAsts).toHaveLength(1);
		expect(loaded?.mfmAsts[0]?.text).toBe('ok');

		const expired = await readTimelineSnapshot({
			scope,
			feedKey: 'home',
			filterSig: '1|1|0',
			now: Date.now() + TIMELINE_SNAPSHOT_TTL_MS + 10_000,
		});
		expect(expired).toBeNull();
	});

	test('preserves raw un-overlaid server reaction baseline on snapshot serialization', () => {
		const accountScope = 'example.com/acc-a';
		const serverNote = makeNote('n5', { myReaction: null, reactions: { '👍': 1 }, reactionCount: 1 });
		recordRawServerNotesForSnapshot(accountScope, [serverNote]);
		const optimistic = { ...serverNote, myReaction: '❤️', reactions: { '👍': 1, '❤️': 1 }, reactionCount: 2, _shouldInsertAd_: true };
		const [prepared] = prepareNotesForTimelineSnapshot(accountScope, [optimistic]);
		expect(prepared?.myReaction).toBeNull();
		expect(prepared?.reactions).toEqual({ '👍': 1 });
		expect('_shouldInsertAd_' in (prepared ?? {})).toBe(false);
	});

	test('enforces byte, per-account, and total LRU record caps', async () => {
		const scope = captureTimelineSnapshotScope('example.com', 'acc-a');
		const hugeNotes = Array.from({ length: 15 }, (_, i) => makeNote(`n${String(100 - i).padStart(3, '0')}`, { text: 'x'.repeat(12_000) }));
		await writeTimelineSnapshot({
			scope,
			feedKey: 'home',
			filterSig: '1|1|0',
			notes: hugeNotes,
			canFetchOlder: false,
			rawOldestCursor: hugeNotes.at(-1)!.id,
			mfmAsts: [],
		});
		const trimmed = await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|1|0' });
		expect(trimmed).not.toBeNull();
		expect(trimmed!.notes.length).toBeLessThan(15);
		expect(trimmed!.canFetchOlder).toBe(true);
		expect(trimmed!.schemaVersion).toBe(TIMELINE_SNAPSHOT_SCHEMA_VERSION);
		expect(trimmed!.mfmVersion).toBe(TIMELINE_SNAPSHOT_MFM_VERSION);
		expect(trimmed!.storageKey).toBe(buildTimelineSnapshotStorageKey(scope.accountScope, 'home', '1|1|0'));
	});

	test('reconciles overlap with covered-span deletion purge and preserves live WS notes', () => {
		const result = reconcileTimelineSnapshotCatchUp({
			items: [makeNote('n10'), makeNote('n09'), makeNote('n08')],
			aheadQueue: [makeNote('n12'), makeNote('n07')],
			hydratedCeilingId: 'n10',
			serverItems: [
				makeNote('n11', { text: 'new' }),
				makeNote('n10', { text: 'edited' }),
				makeNote('n08', { text: 'kept' }),
			],
			rawServerCount: 3,
			catchUpLimit: 3,
			atTopAtCommit: true,
		});
		expect(result.kind).toBe('overlap');
		expect(result.items.map((n) => n.id)).toEqual(['n10', 'n08']);
		expect(result.items[0]?.text).toBe('edited');
		expect(result.aheadQueue.map((n) => n.id)).toEqual(['n12', 'n11', 'n07']);
	});

	test('keeps all 16 items on full gap at top and stages zero-jump gap page when scrolled', () => {
		const fresh = Array.from({ length: 16 }, (_, i) => makeNote(`n${String(50 - i).padStart(2, '0')}`));
		const atTop = reconcileTimelineSnapshotCatchUp({
			items: [makeNote('n10'), makeNote('n09')],
			aheadQueue: [],
			hydratedCeilingId: 'n10',
			serverItems: fresh,
			rawServerCount: 16,
			atTopAtCommit: true,
		});
		expect(atTop.kind).toBe('gap');
		expect(atTop.items).toHaveLength(16);
		expect(atTop.rawOldestCursor).toBe('n35');
		expect(atTop.resetCursor).toBe(true);

		const scrolled = reconcileTimelineSnapshotCatchUp({
			items: [makeNote('n10'), makeNote('n09')],
			aheadQueue: [makeNote('n60')],
			hydratedCeilingId: 'n10',
			serverItems: fresh,
			rawServerCount: 16,
			atTopAtCommit: false,
		});
		expect(scrolled.kind).toBe('gap');
		expect(scrolled.items.map((n) => n.id)).toEqual(['n10', 'n09']);
		expect(scrolled.stagedGapPage?.items).toHaveLength(16);
		expect(scrolled.stagedGapPage?.rawOldestCursor).toBe('n35');
		expect(scrolled.aheadQueue[0]?.id).toBe('n60');
	});

	test('seeds Classic MFM cache so parseMfmCached performs zero mfm.parse calls', () => {
		const note = makeNote('n1', { text: 'Hello **world**' });
		const preParsed = mfm.parse(note.text!);
		vi.mocked(mfm.parse).mockClear();
		seedClassicMfmAstCache([{ mode: 'full', text: note.text!, ast: preParsed }]);
		const hit = parseMfmCached(note.text!);
		expect(hit).toBe(preParsed);
		expect(mfm.parse).not.toHaveBeenCalled();
		expect(collectClassicMfmAstEntriesForNotes([note])).toHaveLength(1);
	});

	test('holds WarmupScheduler boot gate until catch-up hold releases or fallback expires', async () => {
		const scheduler = createWarmupScheduler({ initialDelayMs: 1500 });
		let ran = false;
		scheduler.armBootGate(3000);
		const release = scheduler.holdBootGate('timeline:snapshot-catchup');
		scheduler.enqueue({
			id: 'bg-task',
			lane: 'idle',
			priority: 1,
			mode: 'once',
			resource: 'network',
			run: async () => {
				ran = true;
			},
		});
		scheduler.markBootSettled();
		expect(scheduler.isBootSettled()).toBe(false);
		await vi.advanceTimersByTimeAsync(500);
		expect(ran).toBe(false);

		release();
		expect(scheduler.isBootSettled()).toBe(true);
		await vi.advanceTimersByTimeAsync(300);
		expect(ran).toBe(true);
		scheduler.dispose();
	});

	test('Classic Paginator mutates aheadQueue on removeItem/updateItem and purges on 401/403 catch-up', async () => {
		const paginator = new Paginator('notes/timeline', { limit: 15, useShallowRef: true });
		paginator.hydrateFromSnapshot([makeNote('n10'), makeNote('n09')], { canFetchOlder: true, rawOldestCursor: 'n09' });
		paginator.enqueue(makeNote('n12', { text: 'orig' }));
		paginator.updateItem('n12', (n) => ({ ...n, text: 'updated' }));
		paginator.removeItem('n12');
		expect(paginator.queuedAheadItemsCount.value).toBe(0);

		const authErr = Object.assign(new Error('Unauthorized'), { httpStatus: 401 });
		vi.mocked(misskeyApi).mockRejectedValueOnce(authErr);
		const onAuthError = vi.fn();
		const ok = await paginator.catchUpFromSnapshot({ atTopAtCommit: () => true, onAuthError });
		expect(ok).toBe(false);
		expect(onAuthError).toHaveBeenCalledWith(401);
		expect(paginator.items.value).toHaveLength(0);
		expect(paginator.error.value).toBe(true);
	});

	test('P1-1: visibility purge invalidates Classic TimelineCacheEntry scope so WS notes cannot write back stale muted notes', async () => {
		const stream = {
			useChannel: () => ({ on: () => {}, dispose: () => {} }),
			on: () => {},
			off: () => {},
		} as unknown as TimelineStreamLike;
		const pool = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});
		pool.setViewActive(true);
		vi.mocked(misskeyApi).mockResolvedValueOnce([makeNote('n10', { userId: 'muted-user' })] as never);
		const entry = pool.setActive('home');
		await entry.ensureInitialized();
		await vi.advanceTimersByTimeAsync(2600);
		const scopeBefore = captureTimelineSnapshotScope(host, 'acc-a');
		expect(scopeBefore.visibilityEpoch).toBe(0);

		const priorLoaded = await readTimelineSnapshot({
			scope: scopeBefore,
			feedKey: 'home',
			filterSig: '1|0|0',
		});
		expect(priorLoaded?.notes.map((n) => n.id)).toEqual(['n10']);

		vi.mocked(misskeyApi).mockImplementation(() => new Promise(() => {}));
		await purgeAccountTimelineSnapshots(host, 'acc-a');
		expect(isTimelineSnapshotScopeCurrent(scopeBefore)).toBe(false);

		entry.enqueueIncomingNote(makeNote('n11', { userId: 'other-user' }));
		entry.flushPendingPrepends();
		await vi.advanceTimersByTimeAsync(2600);

		const afterPurge = await readTimelineSnapshot({
			scope: captureTimelineSnapshotScope(host, 'acc-a'),
			feedKey: 'home',
			filterSig: '1|0|0',
		});
		expect(afterPurge).toBeNull();
		pool.disposeAll();
	});

	test('P1-2 & P2-12: drops deleted snapshot ceiling note while keeping live WS arrival and ignores older backfill for queue', () => {
		const deletedCeiling = reconcileTimelineSnapshotCatchUp({
			items: [makeNote('n20'), makeNote('n19'), makeNote('n06')],
			aheadQueue: [],
			hydratedIds: new Set(['n20', 'n19', 'n06']),
			hydratedCeilingId: 'n20',
			hadCanFetchOlder: true,
			serverItems: [makeNote('n19'), makeNote('n06')],
			rawServerCount: 2,
			atTopAtCommit: true,
		});
		expect(deletedCeiling.items.map((n) => n.id)).toEqual(['n19', 'n06']);

		const liveKept = reconcileTimelineSnapshotCatchUp({
			items: [makeNote('n21'), makeNote('n20'), makeNote('n19')],
			aheadQueue: [],
			hydratedIds: new Set(['n20', 'n19']),
			hydratedCeilingId: 'n20',
			hadCanFetchOlder: true,
			serverItems: [makeNote('n19')],
			rawServerCount: 1,
			atTopAtCommit: true,
		});
		expect(liveKept.items.map((n) => n.id)).toEqual(['n21', 'n19']);

		const backfill = reconcileTimelineSnapshotCatchUp({
			items: [makeNote('n20'), makeNote('n06')],
			aheadQueue: [],
			hydratedIds: new Set(['n20', 'n06']),
			hydratedCeilingId: 'n20',
			hadCanFetchOlder: false,
			serverItems: [makeNote('n20'), makeNote('n06'), makeNote('n05')],
			rawServerCount: 3,
			atTopAtCommit: false,
		});
		expect(backfill.aheadQueue).toHaveLength(0);
		expect(backfill.canFetchOlder).toBe(true);
		expect(backfill.rawOldestCursor).toBe('n06');
	});

	test('P1-3 & P1-6: confirmed empty catch-up preserves only live arrivals and deletes disk snapshot', async () => {
		const scope = captureTimelineSnapshotScope('example.com', 'acc-a');
		await writeTimelineSnapshot({
			scope,
			feedKey: 'home',
			filterSig: '1|0|0',
			notes: [makeNote('n10')],
			canFetchOlder: false,
			rawOldestCursor: 'n10',
			mfmAsts: [],
		});
		const emptyWithLive = reconcileTimelineSnapshotCatchUp({
			items: [makeNote('n11'), makeNote('n10')],
			aheadQueue: [makeNote('n12')],
			hydratedIds: new Set(['n10']),
			hydratedCeilingId: 'n10',
			serverItems: [],
			rawServerCount: 0,
			atTopAtCommit: true,
		});
		expect(emptyWithLive.items.map((n) => n.id)).toEqual(['n11']);
		expect(emptyWithLive.aheadQueue.map((n) => n.id)).toEqual(['n12']);

		await deleteTimelineSnapshotKey({ scope, feedKey: 'home', filterSig: '1|0|0' });
		expect(await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|0|0' })).toBeNull();
	});

	test('P1-4 & P1-6: Classic releaseQueue preserves visible live WS note and resets fetchingOlder after staged gap commit', async () => {
		const paginator = new Paginator('notes/timeline', { limit: 15, useShallowRef: true });
		paginator.hydrateFromSnapshot([makeNote('n10'), makeNote('n09')], { canFetchOlder: true, rawOldestCursor: 'n09' });
		paginator.prepend(makeNote('n51'));

		const fresh = Array.from({ length: 16 }, (_, i) => makeNote(`n${String(50 - i).padStart(2, '0')}`));
		vi.mocked(misskeyApi).mockResolvedValueOnce(fresh as never);
		await paginator.catchUpFromSnapshot({ atTopAtCommit: () => false });

		let resolveStaleOlder!: (v: Misskey.entities.Note[]) => void;
		vi.mocked(misskeyApi).mockImplementationOnce(() => new Promise((resolve) => {
			resolveStaleOlder = resolve as (v: Misskey.entities.Note[]) => void;
		}) as never);
		const staleOlderPromise = paginator.fetchOlder();
		expect(paginator.fetchingOlder.value).toBe(true);

		paginator.releaseQueue();
		expect(paginator.fetchingOlder.value).toBe(false);
		expect(paginator.items.value[0]?.id).toBe('n51');
		expect(paginator.items.value[1]?.id).toBe('n50');

		resolveStaleOlder([makeNote('n08')]);
		await staleOlderPromise;
		expect(paginator.fetchingOlder.value).toBe(false);

		vi.mocked(misskeyApi).mockResolvedValueOnce([makeNote('n34')] as never);
		await paginator.fetchOlder();
		expect(paginator.items.value.at(-1)?.id).toBe('n34');
	});

	test('P1-5: truncating 30 notes to 15 updates rawOldestCursor to 16 and forces canFetchOlder', async () => {
		const scope = captureTimelineSnapshotScope('example.com', 'acc-a');
		const notes = Array.from({ length: 30 }, (_, i) => makeNote(`n${String(30 - i).padStart(2, '0')}`));
		scheduleTimelineSnapshotSave({
			scope,
			feedKey: 'home',
			filterSig: '1|1|0',
			notes,
			canFetchOlder: false,
			rawOldestCursor: 'n01',
			mfmAsts: [],
		});
		flushPendingTimelineSnapshots();
		await vi.advanceTimersByTimeAsync(10);

		const saved = await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|1|0' });
		expect(saved?.notes).toHaveLength(15);
		expect(saved?.notes.at(-1)?.id).toBe('n16');
		expect(saved?.rawOldestCursor).toBe('n16');
		expect(saved?.canFetchOlder).toBe(true);
	});

	test('P2-9 & P2-10: excludes filtered specified note ASTs and enforces per-account cap under concurrent writes', async () => {
		const scope = captureTimelineSnapshotScope('example.com', 'acc-a');
		await writeTimelineSnapshot({
			scope,
			feedKey: 'home',
			filterSig: '1|1|0',
			notes: [
				makeNote('n20', { text: 'public-ok' }),
				makeNote('n19', { visibility: 'specified', text: 'secret-dm' }),
			],
			canFetchOlder: false,
			rawOldestCursor: 'n19',
			mfmAsts: [
				{ mode: 'full', text: 'public-ok', ast: [{ type: 'text', props: { text: 'public-ok' } }] as mfm.MfmNode[] },
				{ mode: 'full', text: 'secret-dm', ast: [{ type: 'text', props: { text: 'secret-dm' } }] as mfm.MfmNode[] },
			],
		});
		const loaded = await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|1|0' });
		expect(loaded?.notes.map((n) => n.id)).toEqual(['n20']);
		expect(loaded?.mfmAsts.map((a) => a.text)).toEqual(['public-ok']);

		await Promise.all([
			writeTimelineSnapshot({ scope, feedKey: 'local', filterSig: '1|1|0', notes: [makeNote('n30')], canFetchOlder: false, rawOldestCursor: 'n30', mfmAsts: [], now: 1000 }),
			writeTimelineSnapshot({ scope, feedKey: 'social', filterSig: '1|1|0', notes: [makeNote('n31')], canFetchOlder: false, rawOldestCursor: 'n31', mfmAsts: [], now: 2000 }),
			writeTimelineSnapshot({ scope, feedKey: 'hybrid', filterSig: '1|1|0', notes: [makeNote('n32')], canFetchOlder: false, rawOldestCursor: 'n32', mfmAsts: [], now: 3000 }),
		]);
		const existingKeys = (await Promise.all(['home', 'local', 'social', 'hybrid'].map((feedKey) =>
			readTimelineSnapshot({ scope, feedKey, filterSig: '1|1|0', now: 3500 }).then((r) => (r ? feedKey : null)),
		))).filter(Boolean);
		expect(existingKeys.length).toBeLessThanOrEqual(TIMELINE_SNAPSHOT_MAX_FEEDS_PER_ACCOUNT);
	});

	test('P2-11: Classic background prewarm does not persist inactive tabs or evict active home snapshot', async () => {
		const stream = {
			useChannel: () => ({ on: () => {}, dispose: () => {} }),
			on: () => {},
			off: () => {},
		} as unknown as TimelineStreamLike;
		const pool = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});
		pool.setViewActive(true);
		vi.mocked(misskeyApi).mockResolvedValueOnce([makeNote('n10')] as never);
		const home = pool.setActive('home');
		await home.ensureInitialized();

		vi.mocked(misskeyApi).mockResolvedValueOnce([makeNote('n20')] as never);
		const local = pool.getEntry('local');
		await local.ensureInitialized({ background: true });
		vi.mocked(misskeyApi).mockResolvedValueOnce([makeNote('n30')] as never);
		const social = pool.getEntry('social');
		await social.ensureInitialized({ background: true });
		await vi.advanceTimersByTimeAsync(2600);

		const scope = captureTimelineSnapshotScope(host, 'acc-a');
		expect(await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|0|0' })).not.toBeNull();
		expect(await readTimelineSnapshot({ scope, feedKey: 'local', filterSig: '1|1|0' })).toBeNull();
		expect(await readTimelineSnapshot({ scope, feedKey: 'social', filterSig: '1|1|0' })).toBeNull();
		pool.disposeAll();
	});

	test('R2-1: failed softRefresh after visibility purge keeps snapshot empty and does not promote scope', async () => {
		const stream = {
			useChannel: () => ({ on: () => {}, dispose: () => {} }),
			on: () => {},
			off: () => {},
		} as unknown as TimelineStreamLike;
		const pool = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});
		pool.setViewActive(true);
		vi.mocked(misskeyApi).mockResolvedValueOnce([makeNote('n20', { userId: 'muted-user' })] as never);
		const entry = pool.setActive('home');
		await entry.ensureInitialized();
		await vi.advanceTimersByTimeAsync(2600);

		vi.mocked(misskeyApi).mockRejectedValueOnce(new Error('network down'));
		await purgeAccountTimelineSnapshots(host, 'acc-a');
		await vi.advanceTimersByTimeAsync(2600);
		flushPendingTimelineSnapshots();
		await vi.advanceTimersByTimeAsync(50);

		expect(await readTimelineSnapshot({ scope: captureTimelineSnapshotScope(host, 'acc-a'), feedKey: 'home', filterSig: '1|0|0' })).toBeNull();
		pool.disposeAll();
	});

	test('R2-3, R2-5, R2-6, R2-9, R2-10, R2-11: empty inactive delete, short-response tail purge, staged continuous persist, all-dropped adopt, account-scoped purge, and visibilityEpoch read fence', async () => {
		const shortRes = reconcileTimelineSnapshotCatchUp({
			items: [makeNote('n20'), makeNote('n19')],
			aheadQueue: [],
			hydratedIds: new Set(['n20', 'n19']),
			hydratedCeilingId: 'n20',
			hadCanFetchOlder: true,
			serverItems: [makeNote('n20')],
			rawServerCount: 1,
			atTopAtCommit: true,
		});
		expect(shortRes.items.map((n) => n.id)).toEqual(['n20']);
		expect(shortRes.canFetchOlder).toBe(false);

		const allDropped = reconcileTimelineSnapshotCatchUp({
			items: [makeNote('n20'), makeNote('n06')],
			aheadQueue: [],
			hydratedIds: new Set(['n20', 'n06']),
			hydratedCeilingId: 'n20',
			hadCanFetchOlder: true,
			serverItems: [makeNote('n05'), makeNote('n01')],
			rawServerCount: 2,
			atTopAtCommit: false,
		});
		expect(allDropped.items.map((n) => n.id)).toEqual(['n05', 'n01']);
		expect(allDropped.resetCursor).toBe(true);

		const stream = {
			useChannel: () => ({ on: () => {}, dispose: () => {} }),
			on: () => {},
			off: () => {},
		} as unknown as TimelineStreamLike;
		const pool = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});
		pool.setViewActive(true);
		const scopeA = captureTimelineSnapshotScope(host, 'acc-a');
		await writeTimelineSnapshot({
			scope: scopeA,
			feedKey: 'home',
			filterSig: '1|0|0',
			notes: [makeNote('n20')],
			canFetchOlder: false,
			rawOldestCursor: 'n20',
			mfmAsts: [],
		});

		let resolveEmpty!: (v: Misskey.entities.Note[]) => void;
		vi.mocked(misskeyApi).mockImplementationOnce(() => new Promise((r) => {
			resolveEmpty = r as (v: Misskey.entities.Note[]) => void;
		}) as never);
		const home = pool.setActive('home');
		const initPromise = home.ensureInitialized();
		await vi.advanceTimersByTimeAsync(20);
		pool.setViewActive(false);
		resolveEmpty([]);
		await initPromise;
		await vi.advanceTimersByTimeAsync(2600);
		expect(await readTimelineSnapshot({ scope: captureTimelineSnapshotScope(host, 'acc-a'), feedKey: 'home', filterSig: '1|0|0' })).toBeNull();

		pool.setViewActive(true);
		vi.mocked(misskeyApi).mockResolvedValueOnce([makeNote('n20'), makeNote('n19')] as never);
		const home2 = pool.setActive('home');
		await home2.softRefresh();
		const callCountBeforePurgeB = vi.mocked(misskeyApi).mock.calls.length;
		await purgeAccountTimelineSnapshots(host, 'acc-b');
		expect(vi.mocked(misskeyApi).mock.calls.length).toBe(callCountBeforePurgeB);
		pool.disposeAll();

		const oldScope = captureTimelineSnapshotScope(host, 'acc-a');
		await writeTimelineSnapshot({
			scope: oldScope,
			feedKey: 'local',
			filterSig: '1|1|0',
			notes: [makeNote('n99')],
			canFetchOlder: false,
			rawOldestCursor: 'n99',
			mfmAsts: [],
		});
		const purgePromise = purgeAccountTimelineSnapshots(host, 'acc-a');
		const immediateRead = await readTimelineSnapshot({
			scope: captureTimelineSnapshotScope(host, 'acc-a'),
			feedKey: 'local',
			filterSig: '1|1|0',
		});
		expect(immediateRead).toBeNull();
		await purgePromise;

		const gapPag = new Paginator('notes/timeline', { limit: 15, useShallowRef: true });
		gapPag.hydrateFromSnapshot(
			Array.from({ length: 15 }, (_, i) => makeNote(`n${String(20 - i).padStart(2, '0')}`)),
			{ canFetchOlder: true, rawOldestCursor: 'n06' },
		);
		gapPag.prepend(makeNote('n51'));
		const freshGap = Array.from({ length: 16 }, (_, i) => makeNote(`n${String(50 - i).padStart(2, '0')}`));
		vi.mocked(misskeyApi).mockResolvedValueOnce(freshGap as never);
		let persistedGapIds: string[] = [];
		let persistedCursor: string | null = null;
		await gapPag.catchUpFromSnapshot({
			atTopAtCommit: () => false,
			onReconciled: (items, _canOlder, cursor) => {
				persistedGapIds = items.map((n) => n.id);
				persistedCursor = cursor;
			},
		});
		expect(gapPag.hasStagedGapPage()).toBe(true);
		expect(persistedGapIds[0]).toBe('n51');
		expect(persistedGapIds[1]).toBe('n50');
		expect(persistedGapIds.at(-1)).toBe('n35');
		expect(persistedCursor).toBe('n35');
	});

	test('R3 final: overlap queue persists continuous window, Classic miss preserves early WS note, and all-invalidated visible with queued live keeps server page', async () => {
		const overlapRes = reconcileTimelineSnapshotCatchUp({
			items: Array.from({ length: 15 }, (_, i) => makeNote(`n${String(20 - i).padStart(2, '0')}`)),
			aheadQueue: [makeNote('n36')],
			hydratedIds: new Set(Array.from({ length: 15 }, (_, i) => `n${String(20 - i).padStart(2, '0')}`)),
			hydratedCeilingId: 'n20',
			hadCanFetchOlder: true,
			serverItems: Array.from({ length: 16 }, (_, i) => makeNote(`n${String(35 - i).padStart(2, '0')}`)),
			rawServerCount: 16,
			atTopAtCommit: false,
		});
		expect(overlapRes.snapshotWindow?.items[0]?.id).toBe('n36');
		expect(overlapRes.snapshotWindow?.items[1]?.id).toBe('n35');
		expect(overlapRes.snapshotWindow?.items.some((n) => n.id === 'n21')).toBe(true);
		expect(overlapRes.snapshotWindow?.items.some((n) => n.id === 'n20')).toBe(true);

		const invalidatedWithQueue = reconcileTimelineSnapshotCatchUp({
			items: [makeNote('n20'), makeNote('n06')],
			aheadQueue: [makeNote('n21')],
			hydratedIds: new Set(['n20', 'n06']),
			hydratedCeilingId: 'n20',
			hadCanFetchOlder: true,
			serverItems: [makeNote('n05'), makeNote('n01')],
			rawServerCount: 2,
			atTopAtCommit: false,
		});
		expect(invalidatedWithQueue.items.map((n) => n.id)).toEqual(['n05', 'n01']);
		expect(invalidatedWithQueue.aheadQueue.map((n) => n.id)).toEqual(['n21']);
		expect(invalidatedWithQueue.rawOldestCursor).toBe('n01');
		expect(invalidatedWithQueue.resetCursor).toBe(true);

		const classicPag = new Paginator('notes/timeline', { limit: 15, useShallowRef: true });
		classicPag.prepend(makeNote('n21'));
		vi.mocked(misskeyApi).mockResolvedValueOnce([makeNote('n20'), makeNote('n19')] as never);
		await classicPag.init({ preserveLiveItems: true });
		expect(classicPag.items.value.map((n) => n.id)).toEqual(['n21', 'n20', 'n19']);
	});

	test('coalesces repeated saves without postponing deadline and flushes synchronously once DB is open', async () => {
		const scope = captureTimelineSnapshotScope('example.com', 'acc-a');
		const storageKey = buildTimelineSnapshotStorageKey(scope.accountScope, 'home', '1|1|0');

		scheduleTimelineSnapshotSave({
			scope,
			feedKey: 'home',
			filterSig: '1|1|0',
			notes: [makeNote('n10', { text: 'initial' })],
			canFetchOlder: true,
			rawOldestCursor: 'n10',
			mfmAsts: [],
		});
		await vi.advanceTimersByTimeAsync(2000);
		scheduleTimelineSnapshotSave({
			scope,
			feedKey: 'home',
			filterSig: '1|1|0',
			notes: [makeNote('n11', { text: 'coalesced' })],
			canFetchOlder: true,
			rawOldestCursor: 'n11',
			mfmAsts: [],
		});
		await vi.advanceTimersByTimeAsync(500);
		const afterDeadline = lastMemoryStores?.get(TIMELINE_SNAPSHOT_STORE_NAME)?.get(storageKey) as { notes?: Array<{ id: string; text: string }> } | undefined;
		expect(afterDeadline?.notes?.[0]?.id).toBe('n11');
		expect(afterDeadline?.notes?.[0]?.text).toBe('coalesced');

		scheduleTimelineSnapshotSave({
			scope,
			feedKey: 'home',
			filterSig: '1|1|0',
			notes: [makeNote('n12', { text: 'flushed-sync' })],
			canFetchOlder: true,
			rawOldestCursor: 'n12',
			mfmAsts: [],
		});
		flushPendingTimelineSnapshots();
		const afterSyncFlush = lastMemoryStores?.get(TIMELINE_SNAPSHOT_STORE_NAME)?.get(storageKey) as { notes?: Array<{ id: string; text: string }> } | undefined;
		expect(afterSyncFlush?.notes?.[0]?.id).toBe('n12');
		expect(afterSyncFlush?.notes?.[0]?.text).toBe('flushed-sync');
	});

	test('setActive immediately hydrates 0-RTT snapshot and cancels in-flight background prewarm, and joins when no snapshot exists', async () => {
		const stream = {
			useChannel: () => ({ on: () => {}, dispose: () => {} }),
			on: () => {},
			off: () => {},
		} as unknown as TimelineStreamLike;
		const cancelPrewarmTask = vi.fn();
		const pool = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
			cancelPrewarmTask,
		});
		const scope = captureTimelineSnapshotScope(host, 'acc-a');
		await writeTimelineSnapshot({
			scope,
			feedKey: 'local',
			filterSig: '1|1|0',
			notes: [makeNote('l10', { text: 'cached-local' })],
			canFetchOlder: false,
			rawOldestCursor: 'l10',
			mfmAsts: [],
		});

		const bgLocal = Promise.withResolvers<Misskey.entities.Note[]>();
		const catchUpLocal = Promise.withResolvers<Misskey.entities.Note[]>();
		const bgSocial = Promise.withResolvers<Misskey.entities.Note[]>();
		let bgLocalAborted = false;
		let localCalls = 0;
		let socialCalls = 0;
		vi.mocked(misskeyApi).mockImplementation((endpoint, _data, _token, signal, options) => {
			if (endpoint === 'notes/local-timeline') {
				localCalls += 1;
				if (options?.priority === 'low') {
					return new Promise((resolve, reject) => {
						signal?.addEventListener('abort', () => {
							bgLocalAborted = true;
							reject(new DOMException('Aborted', 'AbortError'));
						}, { once: true });
						void bgLocal.promise.then(resolve);
					}) as never;
				}
				return catchUpLocal.promise as never;
			}
			if (endpoint === 'notes/hybrid-timeline') {
				socialCalls += 1;
				return bgSocial.promise as never;
			}
			return Promise.resolve([]) as never;
		});

		pool.setViewActive(true);
		const localEntry = pool.getEntry('local');
		const localBgPromise = localEntry.ensureInitialized({ background: true });
		await Promise.resolve();
		expect(localCalls).toBe(1);

		pool.setActive('local');
		await vi.waitFor(() => {
			expect(localEntry.paginator.items.value.map((n) => n.id)).toEqual(['l10']);
		});
		expect(cancelPrewarmTask).toHaveBeenCalledWith('timeline:tab:local');
		expect(bgLocalAborted).toBe(true);

		catchUpLocal.resolve([makeNote('l11', { text: 'fresh-local' }), makeNote('l10', { text: 'cached-local' })]);
		await vi.waitFor(() => {
			expect(localEntry.paginator.items.value.map((n) => n.id)).toEqual(['l11', 'l10']);
		});
		await localBgPromise;

		const socialEntry = pool.getEntry('social');
		const socialBgPromise = socialEntry.ensureInitialized({ background: true });
		await Promise.resolve();
		pool.setActive('social');
		await Promise.resolve();
		await Promise.resolve();
		expect(socialCalls).toBe(1);
		bgSocial.resolve([makeNote('s10', { text: 'social-in-flight' })]);
		await socialBgPromise;
		await vi.waitFor(() => {
			expect(socialEntry.paginator.items.value.map((n) => n.id)).toEqual(['s10']);
		});
		pool.disposeAll();
	});

	test('records tl_snapshot_hit on valid read, tl_snapshot_err on corrupt record, and skips err on TTL expiry', async () => {
		const counterSpy = vi.spyOn(telemetryMod, 'recordTelemetryCounter');
		const scope = captureTimelineSnapshotScope(host, 'acc-a');
		const key = buildTimelineSnapshotStorageKey(scope.accountScope, 'home', '1|0|0');
		await writeTimelineSnapshot({
			scope,
			feedKey: 'home',
			filterSig: '1|0|0',
			notes: [makeNote('n10', { text: 'valid' })],
			canFetchOlder: false,
			rawOldestCursor: 'n10',
			mfmAsts: [],
			now: 1000,
		});
		expect(await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|0|0', now: 2000 })).not.toBeNull();
		expect(counterSpy).toHaveBeenCalledWith('tl_snapshot_hit', 'global', 1);

		counterSpy.mockClear();
		expect(await readTimelineSnapshot({
			scope,
			feedKey: 'home',
			filterSig: '1|0|0',
			now: 1000 + TIMELINE_SNAPSHOT_TTL_MS + 1,
		})).toBeNull();
		expect(counterSpy).not.toHaveBeenCalledWith('tl_snapshot_err', 'global', 1);

		lastMemoryStores?.get(TIMELINE_SNAPSHOT_STORE_NAME)?.set(key, {
			storageKey: key,
			schemaVersion: TIMELINE_SNAPSHOT_SCHEMA_VERSION,
			mfmVersion: TIMELINE_SNAPSHOT_MFM_VERSION,
			accountScope: scope.accountScope,
			feedKey: 'home',
			filterSig: '1|0|0',
			savedAt: 2000,
			notes: 'corrupted-payload',
		});
		expect(await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|0|0', now: 2000 })).toBeNull();
		expect(counterSpy).toHaveBeenCalledWith('tl_snapshot_err', 'global', 1);

		counterSpy.mockClear();
		const prevIdb = Object.getOwnPropertyDescriptor(window, 'indexedDB');
		closeTimelineSnapshotDbForTest();
		Object.defineProperty(window, 'indexedDB', {
			configurable: true,
			value: {
				open: () => {
					const db = {
						objectStoreNames: { contains: () => true },
						createObjectStore: () => ({}),
						close: () => {},
						onversionchange: null,
						transaction: () => {
							const tx: Record<string, unknown> = { oncomplete: null, onerror: null, onabort: null, abort: () => {} };
							tx.objectStore = () => ({
								getAll: () => {
									const req: Record<string, unknown> = { result: [], onsuccess: null, onerror: null };
									queueMicrotask(() => {
										(tx.onerror as (() => void) | null)?.();
										(tx.onabort as (() => void) | null)?.();
									});
									return req;
								},
								put: () => {},
								delete: () => {},
							});
							return tx;
						},
					};
					const req: Record<string, unknown> = { result: db, onsuccess: null, onupgradeneeded: null, onerror: null, onblocked: null };
					queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
					return req;
				},
			} as unknown as IDBFactory,
		});
		try {
			await writeTimelineSnapshot({
				scope: captureTimelineSnapshotScope(host, 'acc-a'),
				feedKey: 'home',
				filterSig: '1|0|0',
				notes: [makeNote('n20', { text: 'err-abort' })],
				canFetchOlder: false,
				rawOldestCursor: 'n20',
				mfmAsts: [],
			});
			const errCalls = counterSpy.mock.calls.filter(([name]) => name === 'tl_snapshot_err');
			expect(errCalls).toHaveLength(1);
		} finally {
			closeTimelineSnapshotDbForTest();
			if (prevIdb) Object.defineProperty(window, 'indexedDB', prevIdb);
		}
		counterSpy.mockRestore();
	});

	test('boot timeline prefetch controller enforces canonical key, single-use consume, no unhandled rejection, abort propagation, age limit, and boot gate release', async () => {
		const keyA = buildBootTimelinePrefetchKey('classic', 'acc-a', 'notes/timeline', {
			withFiles: undefined,
			withRenotes: true,
			limit: 15,
		});
		const keyB = buildBootTimelinePrefetchKey('classic', 'acc-a', 'notes/timeline', {
			limit: 15,
			withRenotes: true,
		});
		expect(keyA).toBe(keyB);

		const controller = createBootTimelinePrefetchController<Misskey.entities.Note>();
		const releaseSpy = vi.fn();
		const runDeferred = Promise.withResolvers<Misskey.entities.Note[]>();
		controller.start({
			key: keyA,
			accountId: 'acc-a',
			now: 1000,
			holdBootGate: () => releaseSpy,
			run: () => runDeferred.promise,
		});
		const consumed = controller.consume({ key: keyB, accountId: 'acc-a', now: 2000 });
		expect(consumed).not.toBeNull();
		expect(controller.consume({ key: keyB, accountId: 'acc-a', now: 2000 })).toBeNull();
		runDeferred.resolve([makeNote('p1', { text: 'prefetched' })]);
		expect((await consumed)!.map((n) => n.id)).toEqual(['p1']);
		expect(releaseSpy).toHaveBeenCalledTimes(1);

		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => unhandled.push(reason);
		process.on('unhandledRejection', onUnhandled);
		try {
			const releaseFail = vi.fn();
			controller.start({
				key: keyA,
				accountId: 'acc-a',
				now: 1000,
				holdBootGate: () => releaseFail,
				run: async () => {
					throw new Error('early boom');
				},
			});
			await vi.advanceTimersByTimeAsync(10);
			expect(releaseFail).toHaveBeenCalledTimes(1);
			expect(unhandled).toHaveLength(0);
			await expect(controller.consume({ key: keyA, accountId: 'acc-a', now: 1010 })).rejects.toThrow('early boom');
		} finally {
			process.off('unhandledRejection', onUnhandled);
		}

		let innerAborted = false;
		const releaseAbort = vi.fn();
		controller.start({
			key: keyA,
			accountId: 'acc-a',
			now: 1000,
			holdBootGate: () => releaseAbort,
			run: (signal) => new Promise((_resolve, reject) => {
				signal.addEventListener('abort', () => {
					innerAborted = true;
					reject(new DOMException('Aborted', 'AbortError'));
				}, { once: true });
			}),
		});
		const consumerAc = new AbortController();
		const abortPromise = controller.consume({ key: keyA, accountId: 'acc-a', signal: consumerAc.signal, now: 1500 });
		consumerAc.abort();
		await expect(abortPromise).rejects.toThrow();
		expect(innerAborted).toBe(true);
		expect(releaseAbort).toHaveBeenCalledTimes(1);

		let mismatchAborted = false;
		const releaseMismatch = vi.fn();
		controller.start({
			key: keyA,
			accountId: 'acc-a',
			now: 1000,
			holdBootGate: () => releaseMismatch,
			run: (signal) => new Promise(() => {
				signal.addEventListener('abort', () => {
					mismatchAborted = true;
				}, { once: true });
			}),
		});
		expect(controller.consume({ key: keyA, accountId: 'acc-b', now: 1500 })).toBeNull();
		expect(mismatchAborted).toBe(true);
		expect(releaseMismatch).toHaveBeenCalledTimes(1);

		let staleAborted = false;
		const releaseStale = vi.fn();
		controller.start({
			key: keyA,
			accountId: 'acc-a',
			now: 1000,
			holdBootGate: () => releaseStale,
			run: (signal) => new Promise(() => {
				signal.addEventListener('abort', () => {
					staleAborted = true;
				}, { once: true });
			}),
		});
		expect(controller.consume({ key: keyA, accountId: 'acc-a', now: 1000 + MAX_BOOT_TIMELINE_PREFETCH_AGE_MS + 1 })).toBeNull();
		expect(staleAborted).toBe(true);
		expect(releaseStale).toHaveBeenCalledTimes(1);

		let clearedAborted = false;
		const releaseClear = vi.fn();
		controller.start({
			key: keyA,
			accountId: 'acc-a',
			now: 1000,
			holdBootGate: () => releaseClear,
			run: (signal) => new Promise(() => {
				signal.addEventListener('abort', () => {
					clearedAborted = true;
				}, { once: true });
			}),
		});
		controller.clear();
		expect(clearedAborted).toBe(true);
		expect(releaseClear).toHaveBeenCalledTimes(1);
	});

	test('Classic cold-start initial tab skips stale snapshot pre-hydration, joins boot prefetch, and keeps 0-RTT snapshot on secondary tab switch', async () => {
		const stream = {
			useChannel: () => ({ on: () => {}, dispose: () => {} }),
			on: () => {},
			off: () => {},
		} as unknown as TimelineStreamLike;
		const pool = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});
		const scope = captureTimelineSnapshotScope(host, 'acc-a');
		await writeTimelineSnapshot({
			scope,
			feedKey: 'home',
			filterSig: '1|0|0',
			notes: [makeNote('h-stale', { text: 'stale-home' })],
			canFetchOlder: false,
			rawOldestCursor: 'h-stale',
			mfmAsts: [],
		});
		await writeTimelineSnapshot({
			scope,
			feedKey: 'local',
			filterSig: '1|1|0',
			notes: [makeNote('l-10', { text: 'cached-local' })],
			canFetchOlder: false,
			rawOldestCursor: 'l-10',
			mfmAsts: [],
		});

		const homeDeferred = Promise.withResolvers<Misskey.entities.Note[]>();
		const localDeferred = Promise.withResolvers<Misskey.entities.Note[]>();
		vi.mocked(misskeyApi).mockImplementation((endpoint) => {
			if (endpoint === 'notes/timeline') return homeDeferred.promise as never;
			if (endpoint === 'notes/local-timeline') return localDeferred.promise as never;
			return Promise.resolve([]) as never;
		});

		try {
			startClassicBootTimelinePrefetch('/');
			await vi.advanceTimersByTimeAsync(0);
			expect(vi.mocked(misskeyApi).mock.calls.filter(([ep]) => ep === 'notes/timeline')).toHaveLength(1);

			pool.setViewActive(true);
			const homeEntry = pool.setActive('home');
			await Promise.resolve();
			await Promise.resolve();
			expect(homeEntry.paginator.fetching.value).toBe(true);
			expect(homeEntry.paginator.items.value).toHaveLength(0);
			expect(vi.mocked(misskeyApi).mock.calls.filter(([ep]) => ep === 'notes/timeline')).toHaveLength(1);

			homeDeferred.resolve([makeNote('h-fresh', { text: 'fresh-home' })]);
			await vi.waitFor(() => {
				expect(homeEntry.paginator.items.value.map((n) => n.id)).toEqual(['h-fresh']);
			});

			const localEntry = pool.setActive('local');
			await vi.waitFor(() => {
				expect(localEntry.paginator.items.value.map((n) => n.id)).toEqual(['l-10']);
			});
			localDeferred.resolve([makeNote('l-11', { text: 'fresh-local' }), makeNote('l-10', { text: 'cached-local' })]);
			await vi.waitFor(() => {
				expect(localEntry.paginator.items.value.map((n) => n.id)).toEqual(['l-11', 'l-10']);
			});
		} finally {
			clearClassicBootTimelinePrefetch();
			pool.disposeAll();
		}
	});

	test('Classic cold-start initial fetch error falls back to cached snapshot on non-auth failure and purges on 401/403', async () => {
		const stream = {
			useChannel: () => ({ on: () => {}, dispose: () => {} }),
			on: () => {},
			off: () => {},
		} as unknown as TimelineStreamLike;
		const scope = captureTimelineSnapshotScope(host, 'acc-a');
		await writeTimelineSnapshot({
			scope,
			feedKey: 'home',
			filterSig: '1|0|0',
			notes: [makeNote('h-offline', { text: 'offline-home' })],
			canFetchOlder: false,
			rawOldestCursor: 'h-offline',
			mfmAsts: [],
		});

		const poolNetErr = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});
		try {
			vi.mocked(misskeyApi).mockRejectedValueOnce(new Error('network down'));
			poolNetErr.setViewActive(true);
			const homeNet = poolNetErr.setActive('home');
			await vi.waitFor(() => {
				expect(homeNet.paginator.items.value.map((n) => n.id)).toEqual(['h-offline']);
			});
			expect(homeNet.needsRefresh).toBe(true);
			expect(homeNet.initialized.value).toBe(true);
			await vi.advanceTimersByTimeAsync(2600);
			expect((await readTimelineSnapshot({ scope: captureTimelineSnapshotScope(host, 'acc-a'), feedKey: 'home', filterSig: '1|0|0' }))?.notes[0]?.id).toBe('h-offline');

			vi.mocked(misskeyApi).mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { httpStatus: 401 }));
			await homeNet.softRefresh();
			expect(homeNet.paginator.items.value).toHaveLength(0);
			expect(homeNet.paginator.error.value).toBe(true);
			expect(await readTimelineSnapshot({ scope: captureTimelineSnapshotScope(host, 'acc-a'), feedKey: 'home', filterSig: '1|0|0' })).toBeNull();
		} finally {
			poolNetErr.disposeAll();
		}

		await writeTimelineSnapshot({
			scope: captureTimelineSnapshotScope(host, 'acc-a'),
			feedKey: 'home',
			filterSig: '1|0|0',
			notes: [makeNote('h-offline-filter', { text: 'offline-home-filter' })],
			canFetchOlder: false,
			rawOldestCursor: 'h-offline-filter',
			mfmAsts: [],
		});
		const poolFilterAuth = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});
		try {
			vi.mocked(misskeyApi).mockRejectedValueOnce(new Error('network down'));
			poolFilterAuth.setViewActive(true);
			const homeFilter = poolFilterAuth.setActive('home');
			await vi.waitFor(() => {
				expect(homeFilter.paginator.items.value.map((n) => n.id)).toEqual(['h-offline-filter']);
			});
			vi.mocked(misskeyApi).mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { httpStatus: 403 }));
			homeFilter.updateFilter({
				withRenotes: false,
				withReplies: false,
				withSensitive: true,
				onlyFiles: false,
			});
			await vi.waitFor(async () => {
				expect(homeFilter.paginator.error.value).toBe(true);
				expect(homeFilter.paginator.items.value).toHaveLength(0);
				expect(await readTimelineSnapshot({ scope: captureTimelineSnapshotScope(host, 'acc-a'), feedKey: 'home', filterSig: '1|0|0' })).toBeNull();
			});
		} finally {
			poolFilterAuth.disposeAll();
		}

		await writeTimelineSnapshot({
			scope: captureTimelineSnapshotScope(host, 'acc-a'),
			feedKey: 'home',
			filterSig: '1|0|0',
			notes: [makeNote('h-text-only', { text: 'text-only-offline' })],
			canFetchOlder: false,
			rawOldestCursor: 'h-text-only',
			mfmAsts: [],
		});
		const poolFilterEmpty = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});
		try {
			vi.mocked(misskeyApi).mockRejectedValueOnce(new Error('network down'));
			poolFilterEmpty.setViewActive(true);
			const homeEmpty = poolFilterEmpty.setActive('home');
			await vi.waitFor(() => {
				expect(homeEmpty.paginator.items.value.map((n) => n.id)).toEqual(['h-text-only']);
			});
			vi.mocked(misskeyApi).mockResolvedValueOnce([] as never);
			homeEmpty.updateFilter({
				withRenotes: true,
				withReplies: false,
				withSensitive: true,
				onlyFiles: true,
			});
			await vi.waitFor(() => {
				expect(homeEmpty.initialized.value).toBe(true);
				expect(homeEmpty.paginator.fetching.value).toBe(false);
			});
			expect(homeEmpty.paginator.items.value).toHaveLength(0);
			await vi.advanceTimersByTimeAsync(2600);
			expect(await readTimelineSnapshot({ scope: captureTimelineSnapshotScope(host, 'acc-a'), feedKey: 'home', filterSig: '1|0|1' })).toBeNull();
		} finally {
			poolFilterEmpty.disposeAll();
		}

		await writeTimelineSnapshot({
			scope: captureTimelineSnapshotScope(host, 'acc-a'),
			feedKey: 'local',
			filterSig: '1|1|0',
			notes: [makeNote('l-403', { text: 'forbidden-local' })],
			canFetchOlder: false,
			rawOldestCursor: 'l-403',
			mfmAsts: [],
		});
		const poolBgAuth = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});
		try {
			vi.mocked(misskeyApi).mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { httpStatus: 403 }));
			const localBg = poolBgAuth.getEntry('local');
			await localBg.ensureInitialized({ background: true });
			expect(await readTimelineSnapshot({ scope: captureTimelineSnapshotScope(host, 'acc-a'), feedKey: 'local', filterSig: '1|1|0' })).toBeNull();
		} finally {
			poolBgAuth.disposeAll();
		}

		await writeTimelineSnapshot({
			scope: captureTimelineSnapshotScope(host, 'acc-a'),
			feedKey: 'home',
			filterSig: '1|0|0',
			notes: [makeNote('h-offline', { text: 'offline-home' })],
			canFetchOlder: false,
			rawOldestCursor: 'h-offline',
			mfmAsts: [],
		});

		const poolAuthErr = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});
		try {
			const authErr = Object.assign(new Error('Unauthorized'), { httpStatus: 401 });
			vi.mocked(misskeyApi).mockRejectedValueOnce(authErr);
			poolAuthErr.setViewActive(true);
			const homeAuth = poolAuthErr.setActive('home');
			await vi.waitFor(() => {
				expect(homeAuth.paginator.error.value).toBe(true);
			});
			expect(homeAuth.paginator.items.value).toHaveLength(0);
			expect(await readTimelineSnapshot({ scope: captureTimelineSnapshotScope(host, 'acc-a'), feedKey: 'home', filterSig: '1|0|0' })).toBeNull();
		} finally {
			poolAuthErr.disposeAll();
		}
	});

	test('recovers snapshot IDB after transient open failure or closed connection without double-counting tl_snapshot_err', async () => {
		const counterSpy = vi.spyOn(telemetryMod, 'recordTelemetryCounter');
		const prevIdb = Object.getOwnPropertyDescriptor(window, 'indexedDB');
		closeTimelineSnapshotDbForTest();

		const storeMap = new Map<string, unknown>();
		let openCalls = 0;
		let failFirstOpen = true;
		let closedFirstDb = false;

		Object.defineProperty(window, 'indexedDB', {
			configurable: true,
			value: {
				open: () => {
					openCalls += 1;
					const callIdx = openCalls;
					const req: Record<string, unknown> = {
						result: null,
						onsuccess: null,
						onupgradeneeded: null,
						onerror: null,
						onblocked: null,
					};
					if (failFirstOpen) {
						failFirstOpen = false;
						queueMicrotask(() => (req.onerror as (() => void) | null)?.());
						return req;
					}
					const db: Record<string, unknown> = {
						objectStoreNames: { contains: () => true },
						createObjectStore: () => ({}),
						close: () => {},
						onclose: null,
						onversionchange: null,
						transaction: () => {
							if (callIdx === 2 && closedFirstDb) {
								throw new DOMException('The database connection is closing.', 'InvalidStateError');
							}
							const tx: Record<string, unknown> = { oncomplete: null, onerror: null, onabort: null, abort: () => {} };
							tx.objectStore = () => ({
								getAll: () => {
									const r: Record<string, unknown> = { result: [...storeMap.values()], onsuccess: null, onerror: null };
									queueMicrotask(() => (r.onsuccess as (() => void) | null)?.());
									return r;
								},
								get: (k: string) => {
									const r: Record<string, unknown> = { result: storeMap.get(k), onsuccess: null, onerror: null };
									queueMicrotask(() => (r.onsuccess as (() => void) | null)?.());
									return r;
								},
								put: (val: { storageKey: string }) => {
									storeMap.set(val.storageKey, val);
									queueMicrotask(() => (tx.oncomplete as (() => void) | null)?.());
								},
								delete: (k: string) => {
									storeMap.delete(k);
								},
							});
							return tx;
						},
					};
					req.result = db;
					queueMicrotask(() => (req.onsuccess as (() => void) | null)?.());
					return req;
				},
			} as unknown as IDBFactory,
		});

		try {
			const scope = captureTimelineSnapshotScope(host, 'acc-a');
			const firstWrite = await writeTimelineSnapshot({
				scope,
				feedKey: 'home',
				filterSig: '1|0|0',
				notes: [makeNote('n-rec-1', { text: 'first' })],
				canFetchOlder: false,
				rawOldestCursor: 'n-rec-1',
				mfmAsts: [],
			});
			expect(firstWrite).toBe(false);
			expect(counterSpy.mock.calls.filter(([name]) => name === 'tl_snapshot_err')).toHaveLength(1);

			counterSpy.mockClear();
			const secondWrite = await writeTimelineSnapshot({
				scope,
				feedKey: 'home',
				filterSig: '1|0|0',
				notes: [makeNote('n-rec-2', { text: 'recovered' })],
				canFetchOlder: false,
				rawOldestCursor: 'n-rec-2',
				mfmAsts: [],
			});
			expect(secondWrite).toBe(true);
			expect(openCalls).toBe(2);

			closedFirstDb = true;
			scheduleTimelineSnapshotSave({
				scope,
				feedKey: 'home',
				filterSig: '1|0|0',
				notes: [makeNote('n-rec-3', { text: 'reopened-on-flush' })],
				canFetchOlder: false,
				rawOldestCursor: 'n-rec-3',
				mfmAsts: [],
				debounceMs: 10_000,
			});
			flushPendingTimelineSnapshots();
			await vi.waitFor(async () => {
				const loaded = await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|0|0' });
				expect(loaded?.notes[0]?.id).toBe('n-rec-3');
			});
			expect(openCalls).toBeGreaterThanOrEqual(3);
			expect(counterSpy.mock.calls.filter(([name]) => name === 'tl_snapshot_err')).toHaveLength(0);

			closeTimelineSnapshotDbForTest();
			const coalesceScope = captureTimelineSnapshotScope(host, 'acc-a');
			counterSpy.mockClear();
			openCalls = 0;
			Object.defineProperty(window, 'indexedDB', {
				configurable: true,
				value: {
					open: () => {
						openCalls += 1;
						const req: Record<string, unknown> = {
							result: null,
							onsuccess: null,
							onupgradeneeded: null,
							onerror: null,
							onblocked: null,
						};
						queueMicrotask(() => (req.onerror as (() => void) | null)?.());
						return req;
					},
				} as unknown as IDBFactory,
			});
			for (let i = 0; i < 5; i++) {
				scheduleTimelineSnapshotSave({
					scope: coalesceScope,
					feedKey: 'home',
					filterSig: '1|0|0',
					notes: [makeNote(`n-coalesce-${i}`, { text: `v${i}` })],
					canFetchOlder: false,
					rawOldestCursor: `n-coalesce-${i}`,
					mfmAsts: [],
					debounceMs: 200,
				});
				await Promise.resolve();
			}
			expect(counterSpy.mock.calls.filter(([name]) => name === 'tl_snapshot_err')).toHaveLength(0);
			await vi.advanceTimersByTimeAsync(250);
			expect(counterSpy.mock.calls.filter(([name]) => name === 'tl_snapshot_err')).toHaveLength(1);

			closeTimelineSnapshotDbForTest();
			const overlapScope = captureTimelineSnapshotScope(host, 'acc-a');
			counterSpy.mockClear();
			openCalls = 0;
			const openTrigger: { fire?: () => void } = {};
			Object.defineProperty(window, 'indexedDB', {
				configurable: true,
				value: {
					open: () => {
						openCalls += 1;
						const req: Record<string, unknown> = {
							result: null,
							onsuccess: null,
							onupgradeneeded: null,
							onerror: null,
							onblocked: null,
						};
						openTrigger.fire = () => (req.onerror as (() => void) | null)?.();
						return req;
					},
				} as unknown as IDBFactory,
			});
			scheduleTimelineSnapshotSave({
				scope: overlapScope,
				feedKey: 'home',
				filterSig: '1|0|0',
				notes: [makeNote('n-overlap-1', { text: 'overlap' })],
				canFetchOlder: false,
				rawOldestCursor: 'n-overlap-1',
				mfmAsts: [],
				debounceMs: 5_000,
			});
			flushPendingTimelineSnapshots();
			expect(openCalls).toBe(1);
			openTrigger.fire?.();
			await Promise.resolve();
			expect(counterSpy.mock.calls.filter(([name]) => name === 'tl_snapshot_err')).toHaveLength(1);
		} finally {
			closeTimelineSnapshotDbForTest();
			if (prevIdb) Object.defineProperty(window, 'indexedDB', prevIdb);
			counterSpy.mockRestore();
		}
	});

	test('Classic C8, F4, F6, and F9: syncs stream edits and empty deletions to IDB snapshots, bridges boot prefetch gap on first stream connect, retries failed secondary snapshot catch-up, and purges disabled feed snapshots', async () => {
		const scope = captureTimelineSnapshotScope(host, 'acc-a');
		let streamState: 'initializing' | 'reconnecting' | 'connected' = 'initializing';
		const streamListeners = new Map<string, Set<() => void>>();
		const channelListeners = new Map<string, Set<(payload: unknown) => void>>();
		const stream = {
			get state() {
				return streamState;
			},
			useChannel: (channel: string) => ({
				on: (_ev: string, fn: (payload: unknown) => void) => {
					let set = channelListeners.get(channel);
					if (!set) {
						set = new Set();
						channelListeners.set(channel, set);
					}
					set.add(fn);
				},
				dispose: () => {
					channelListeners.delete(channel);
				},
			}),
			on: (event: '_connected_' | '_disconnected_', fn: () => void) => {
				let set = streamListeners.get(event);
				if (!set) {
					set = new Set();
					streamListeners.set(event, set);
				}
				set.add(fn);
			},
			off: (event: '_connected_' | '_disconnected_', fn: () => void) => {
				streamListeners.get(event)?.delete(fn);
			},
		} as unknown as TimelineStreamLike;

		const pool = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => true,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});

		await writeTimelineSnapshot({
			scope,
			feedKey: 'local',
			filterSig: '1|1|0',
			notes: [makeNote('l-110', { text: 'old-110' }), makeNote('l-109', { text: 'old-109' })],
			canFetchOlder: false,
			rawOldestCursor: 'l-109',
			mfmAsts: [],
		});
		await writeTimelineSnapshot({
			scope,
			feedKey: 'social',
			filterSig: '1|1|0',
			notes: [makeNote('s-010', { text: 'stale-social' })],
			canFetchOlder: false,
			rawOldestCursor: 's-010',
			mfmAsts: [],
		});

		let localFailOnce = true;
		vi.mocked(misskeyApi).mockImplementation(async (endpoint, data) => {
			const req = (data ?? {}) as { sinceId?: string; limit?: number };
			if (endpoint === 'notes/timeline') {
				if (req.sinceId === 'h-100') {
					return [makeNote('h-102', { text: 'live-102' }), makeNote('h-101', { text: 'gap-101' })] as never;
				}
				return [makeNote('h-100', { text: 'prefetch-100' })] as never;
			}
			if (endpoint === 'notes/local-timeline') {
				if (localFailOnce) {
					localFailOnce = false;
					throw Object.assign(new Error('Service Unavailable'), { httpStatus: 503 });
				}
				return [
					makeNote('l-121', { text: 'ws-121' }),
					makeNote('l-115', { text: 'missed-115' }),
					makeNote('l-110', { text: 'old-110' }),
					makeNote('l-109', { text: 'old-109' }),
				] as never;
			}
			if (endpoint === 'notes/hybrid-timeline') {
				throw Object.assign(new Error('Hybrid timeline has been disabled.'), {
					httpStatus: 400,
					code: 'STL_DISABLED',
				});
			}
			return [] as never;
		});

		try {
			const prevPath = window.location.pathname;
			window.history.replaceState(null, '', '/');
			startClassicBootTimelinePrefetch('/');
			await vi.advanceTimersByTimeAsync(10);

			pool.setViewActive(true);
			const homeEntry = pool.setActive('home');
			await vi.advanceTimersByTimeAsync(10);
			expect(homeEntry.paginator.items.value.map((n) => n.id)).toEqual(['h-100']);

			streamState = 'connected';
			for (const fn of channelListeners.get('homeTimeline') ?? []) {
				fn(makeNote('h-102', { text: 'live-102' }));
			}
			await vi.advanceTimersByTimeAsync(20);
			for (const fn of streamListeners.get('_connected_') ?? []) {
				fn();
			}
			await vi.advanceTimersByTimeAsync(300);
			expect(homeEntry.paginator.items.value.map((n) => n.id)).toEqual(['h-102', 'h-101', 'h-100']);

			const localEntry = pool.setActive('local');
			await vi.advanceTimersByTimeAsync(20);
			expect(localEntry.paginator.items.value.map((n) => n.id)).toEqual(['l-110', 'l-109']);

			for (const fn of channelListeners.get('localTimeline') ?? []) {
				fn(makeNote('l-121', { text: 'ws-121' }));
			}
			await vi.advanceTimersByTimeAsync(20);
			await localEntry.syncNewer();
			await vi.advanceTimersByTimeAsync(300);
			expect(localEntry.paginator.items.value.map((n) => n.id)).toEqual(['l-121', 'l-115', 'l-110', 'l-109']);

			pool.setActive('local');
			globalEvents.emit('noteStreamUpdated', {
				id: 'h-101',
				hasFiles: false,
				cw: null,
				text: 'edited-via-stream',
				updatedAt: '2026-03-15T12:00:00.000Z',
				visibility: 'public',
			});
			await vi.advanceTimersByTimeAsync(2600);
			expect(homeEntry.paginator.items.value.find((n) => n.id === 'h-101')?.text).toBe('edited-via-stream');
			const savedHomeAfterEdit = await readTimelineSnapshot({
				scope,
				feedKey: 'home',
				filterSig: '1|0|0',
			});
			expect(savedHomeAfterEdit?.notes.find((n) => n.id === 'h-101')?.text).toBe('edited-via-stream');

			globalEvents.emit('noteDeleted', 'h-102');
			globalEvents.emit('noteDeleted', 'h-101');
			globalEvents.emit('noteDeleted', 'h-100');
			await vi.advanceTimersByTimeAsync(50);
			expect(homeEntry.paginator.items.value).toHaveLength(0);
			const savedHomeAfterClear = await readTimelineSnapshot({
				scope,
				feedKey: 'home',
				filterSig: '1|0|0',
			});
			expect(savedHomeAfterClear).toBeNull();

			const socialEntry = pool.setActive('social');
			await vi.advanceTimersByTimeAsync(50);
			expect(socialEntry.paginator.items.value).toHaveLength(0);
			expect(socialEntry.paginator.error.value).toBe(true);
			const savedSocialAfterDeny = await readTimelineSnapshot({
				scope,
				feedKey: 'social',
				filterSig: '1|1|0',
			});
			expect(savedSocialAfterDeny).toBeNull();
			window.history.replaceState(null, '', prevPath);
		} finally {
			clearClassicBootTimelinePrefetch();
			pool.disposeAll();
		}
	});

	test('C8 and F9: scrubs deleted nested quote/reply from persisted snapshot and purges disabled feed on incremental syncNewer', async () => {
		const stream = {
			useChannel: () => ({ on: () => {}, dispose: () => {} }),
			on: () => {},
			off: () => {},
		} as unknown as TimelineStreamLike;
		const scope = captureTimelineSnapshotScope(host, 'acc-a');
		let failLocalWithDisabled = false;
		vi.mocked(misskeyApi).mockImplementation(async (endpoint) => {
			if (endpoint === 'notes/timeline') {
				const target = makeNote('h-100', { text: 'secret-before-delete' });
				const quote = makeNote('h-300', {
					text: 'quoting target',
					renoteId: 'h-100',
					renote: target,
				});
				const reply = makeNote('h-200', {
					text: 'replying to target',
					replyId: 'h-100',
					reply: target,
				});
				return [quote, reply] as never;
			}
			if (endpoint === 'notes/local-timeline') {
				if (failLocalWithDisabled) {
					throw Object.assign(new Error('LTL_DISABLED'), { code: 'LTL_DISABLED', httpStatus: 403 });
				}
				return [makeNote('l-200', { text: 'local-initial' })] as never;
			}
			return [] as never;
		});

		const pool = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});
		try {
			pool.setViewActive(true);
			pool.syncTabs(['home', 'local'], 'home', {
				withRenotes: true,
				withReplies: true,
				withSensitive: true,
				onlyFiles: false,
			});
			const homeEntry = pool.setActive('home');
			await vi.advanceTimersByTimeAsync(20);
			expect(homeEntry.paginator.items.value).toHaveLength(2);
			await vi.advanceTimersByTimeAsync(2600);
			expect((await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|0|0' }))?.notes[0]?.renote?.text).toBe('secret-before-delete');

			globalEvents.emit('noteDeleted', 'h-100');
			await vi.advanceTimersByTimeAsync(2600);
			const scrubbedHome = await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|0|0' });
			expect(scrubbedHome?.notes.map((n) => n.id)).toEqual(['h-300', 'h-200']);
			expect(scrubbedHome?.notes[0]?.renote).toBeUndefined();
			expect(scrubbedHome?.notes[1]?.reply).toBeUndefined();

			const localEntry = pool.setActive('local');
			await vi.advanceTimersByTimeAsync(20);
			expect(localEntry.paginator.items.value).toHaveLength(1);
			await vi.advanceTimersByTimeAsync(2600);
			expect((await readTimelineSnapshot({ scope, feedKey: 'local', filterSig: '1|1|0' }))?.notes[0]?.id).toBe('l-200');

			failLocalWithDisabled = true;
			await localEntry.syncNewer();
			await vi.advanceTimersByTimeAsync(100);
			expect(localEntry.paginator.items.value).toHaveLength(0);
			expect(localEntry.paginator.error.value).toBe(true);
			expect(await readTimelineSnapshot({ scope, feedKey: 'local', filterSig: '1|1|0' })).toBeNull();
		} finally {
			pool.disposeAll();
		}
	});

	test('rejects specified threadRoot in snapshots and scrubs or updates nested threadRoot across Classic cache and IndexedDB', async () => {
		const scope = captureTimelineSnapshotScope(host, 'acc-a');
		const specifiedRoot = makeNote('root-dm', { visibility: 'specified', text: 'secret dm root' });
		const leafWithSpecifiedRoot = makeNote('leaf-dm-root', {
			replyId: 'mid-1',
			threadId: 'root-dm',
			threadRoot: specifiedRoot,
		});
		await writeTimelineSnapshot({
			scope,
			feedKey: 'home',
			filterSig: '1|1|0',
			notes: [leafWithSpecifiedRoot],
			canFetchOlder: false,
			rawOldestCursor: 'leaf-dm-root',
			mfmAsts: [],
		});
		expect(await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|1|0' })).toBeNull();

		const stream = {
			useChannel: () => ({ on: () => {}, dispose: () => {} }),
			on: () => {},
			off: () => {},
		} as unknown as TimelineStreamLike;

		const rootPublic = makeNote('h-root-1', { text: 'root-initial' });
		const midPublic = makeNote('h-mid-1', { text: 'mid-reply', replyId: 'h-root-1' });
		const leafPublic = makeNote('h-leaf-1', {
			text: 'leaf-reply',
			replyId: 'h-mid-1',
			threadId: 'h-root-1',
			reply: midPublic,
			threadRoot: rootPublic,
		});
		vi.mocked(misskeyApi).mockImplementation(async (endpoint) => {
			if (endpoint === 'notes/timeline') return [leafPublic] as never;
			return [] as never;
		});

		const pool = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});
		try {
			pool.setViewActive(true);
			pool.syncTabs(['home'], 'home', {
				withRenotes: true,
				withReplies: true,
				withSensitive: true,
				onlyFiles: false,
			});
			const homeEntry = pool.setActive('home');
			await vi.advanceTimersByTimeAsync(20);
			await vi.advanceTimersByTimeAsync(2600);
			expect((await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|0|0' }))?.notes[0]?.threadRoot?.text).toBe('root-initial');

			globalEvents.emit('noteUpdated', {
				...rootPublic,
				text: 'root-edited',
				updatedAt: '2026-12-27T15:00:00.000Z',
			});
			await vi.advanceTimersByTimeAsync(2600);
			expect(homeEntry.paginator.items.value[0]?.threadRoot?.text).toBe('root-edited');
			expect((await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|0|0' }))?.notes[0]?.threadRoot?.text).toBe('root-edited');

			globalEvents.emit('noteDeleted', 'h-root-1');
			await vi.advanceTimersByTimeAsync(2600);
			expect(homeEntry.paginator.items.value[0]?.threadRoot).toBeNull();
			const afterDelete = await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|0|0' });
			expect(afterDelete?.notes.map((n) => n.id)).toEqual(['h-leaf-1']);
			expect(afterDelete?.notes[0]?.threadRoot).toBeNull();
		} finally {
			pool.disposeAll();
		}

		await writeTimelineSnapshot({
			scope,
			feedKey: 'home',
			filterSig: '1|0|0',
			notes: [makeNote('cold-offline-1', { text: 'offline fallback note' })],
			canFetchOlder: false,
			rawOldestCursor: 'cold-offline-1',
			mfmAsts: [],
		});
		vi.mocked(misskeyApi).mockRejectedValue(new TypeError('Failed to fetch'));
		const offlinePool = new TimelineCachePool({
			getStream: () => stream,
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
		});
		try {
			offlinePool.setViewActive(true);
			offlinePool.syncTabs(['home'], 'home', {
				withRenotes: true,
				withReplies: true,
				withSensitive: true,
				onlyFiles: false,
			});
			const offlineHome = offlinePool.setActive('home');
			await vi.advanceTimersByTimeAsync(50);
			expect(offlineHome.paginator.items.value.map((n) => n.id)).toEqual(['cold-offline-1']);
			expect(offlineHome.paginator.error.value).toBe(false);

			globalEvents.emit('noteDeleted', 'cold-offline-1');
			await vi.advanceTimersByTimeAsync(50);
			expect(offlineHome.paginator.items.value).toHaveLength(0);
			expect(await readTimelineSnapshot({ scope, feedKey: 'home', filterSig: '1|0|0' })).toBeNull();
		} finally {
			offlinePool.disposeAll();
		}
	});
});
