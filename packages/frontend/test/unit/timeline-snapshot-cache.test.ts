/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type * as Misskey from 'misskey-js';
import {
	TIMELINE_SNAPSHOT_DB_NAME,
	captureTimelineSnapshotScope,
	cleanupLegacyTimelineSnapshotDatabase,
	clearAllTimelineSnapshots,
	closeTimelineSnapshotDbForTest,
	deleteTimelineSnapshotDatabase,
	isEligibleTimelineSnapshotFeed,
	isTimelineSnapshotScopeCurrent,
	isTimelineVisibilityMutatingEndpoint,
	purgeAccountTimelineSnapshots,
	reconcileTimelineSnapshotCatchUp,
} from '@@/js/timeline-snapshot-cache.js';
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
	const openSpy = vi.fn(() => {
		throw new Error('indexedDB.open should not be called for retired timeline snapshots');
	});
	const deletedDbs: string[] = [];
	const factory = {
		open: openSpy,
		deleteDatabase: (name: string) => {
			deletedDbs.push(name);
			const req: Record<string, unknown> = { result: undefined, error: null, onsuccess: null, onerror: null, onblocked: null };
			queueMicrotask(() => {
				(req.onsuccess as (() => void) | null)?.();
			});
			return req;
		},
	} as unknown as IDBFactory;
	return { factory, openSpy, deletedDbs };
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

let lastOpenSpy: ReturnType<typeof vi.fn> | null = null;
let lastDeletedDbs: string[] = [];

beforeEach(() => {
	vi.useFakeTimers();
	window.localStorage.clear();
	window.localStorage.setItem('account', JSON.stringify({ id: 'acc-a' }));
	const { factory, openSpy, deletedDbs } = createMemoryIdbFactory();
	lastOpenSpy = openSpy;
	lastDeletedDbs = deletedDbs;
	Object.defineProperty(window, 'indexedDB', { configurable: true, value: factory });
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

	test('fences account scopes, bumps visibility epochs, and deletes legacy snapshot DB without opening it', async () => {
		const scopeA = captureTimelineSnapshotScope('example.com', 'acc-a');
		expect(isTimelineSnapshotScopeCurrent(scopeA)).toBe(true);

		window.localStorage.setItem('account', JSON.stringify({ id: 'acc-b' }));
		expect(isTimelineSnapshotScopeCurrent(scopeA)).toBe(false);

		window.localStorage.setItem('account', JSON.stringify({ id: 'acc-a' }));
		await purgeAccountTimelineSnapshots('example.com', 'acc-a');
		expect(isTimelineSnapshotScopeCurrent(scopeA)).toBe(false);

		const scopeA2 = captureTimelineSnapshotScope('example.com', 'acc-a');
		expect(scopeA2.visibilityEpoch).toBe(scopeA.visibilityEpoch + 1);
		expect(isTimelineSnapshotScopeCurrent(scopeA2)).toBe(true);

		cleanupLegacyTimelineSnapshotDatabase();
		await clearAllTimelineSnapshots();
		await deleteTimelineSnapshotDatabase();

		expect(isTimelineSnapshotScopeCurrent(scopeA2)).toBe(false);
		expect(lastOpenSpy).not.toHaveBeenCalled();
		expect(lastDeletedDbs).toEqual([
			TIMELINE_SNAPSHOT_DB_NAME,
			TIMELINE_SNAPSHOT_DB_NAME,
			TIMELINE_SNAPSHOT_DB_NAME,
		]);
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

	test('P1-1: visibility purge marks Classic TimelineCacheEntry stale and soft-refreshes active entry without writing IDB snapshots', async () => {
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

		const callsBeforePurge = vi.mocked(misskeyApi).mock.calls.length;
		vi.mocked(misskeyApi).mockImplementation(() => new Promise(() => {}));
		await purgeAccountTimelineSnapshots(host, 'acc-a');
		expect(isTimelineSnapshotScopeCurrent(scopeBefore)).toBe(false);
		expect(vi.mocked(misskeyApi).mock.calls.length).toBe(callsBeforePurge + 1);

		entry.enqueueIncomingNote(makeNote('n11', { userId: 'other-user' }));
		entry.flushPendingPrepends();
		await vi.advanceTimersByTimeAsync(2600);
		expect(lastOpenSpy).not.toHaveBeenCalled();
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

	test('P1-3: confirmed empty catch-up preserves only live arrivals', () => {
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

	test('P2-11: Classic active and background timeline loads keep in-memory cache without persisting IDB snapshots', async () => {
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

		expect(home.paginator.items.value.map((n) => n.id)).toEqual(['n10']);
		expect(local.paginator.items.value.map((n) => n.id)).toEqual(['n20']);
		expect(social.paginator.items.value.map((n) => n.id)).toEqual(['n30']);
		expect(lastOpenSpy).not.toHaveBeenCalled();
		pool.disposeAll();
	});

	test('R2-1: failed softRefresh after visibility purge keeps needsRefresh and never persists IDB snapshot', async () => {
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

		expect(entry.needsRefresh).toBe(true);
		expect(lastOpenSpy).not.toHaveBeenCalled();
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
		expect(home.paginator.items.value).toHaveLength(0);

		pool.setViewActive(true);
		vi.mocked(misskeyApi).mockResolvedValueOnce([makeNote('n20'), makeNote('n19')] as never);
		const home2 = pool.setActive('home');
		await home2.softRefresh();
		const callCountBeforePurgeB = vi.mocked(misskeyApi).mock.calls.length;
		await purgeAccountTimelineSnapshots(host, 'acc-b');
		expect(vi.mocked(misskeyApi).mock.calls.length).toBe(callCountBeforePurgeB);
		pool.disposeAll();

		const oldScope = captureTimelineSnapshotScope(host, 'acc-a');
		await purgeAccountTimelineSnapshots(host, 'acc-a');
		expect(isTimelineSnapshotScopeCurrent(oldScope)).toBe(false);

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

	test('setActive skips IDB snapshots and joins in-flight background prewarm on tab switch', async () => {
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

		const bgLocal = Promise.withResolvers<Misskey.entities.Note[]>();
		const bgSocial = Promise.withResolvers<Misskey.entities.Note[]>();
		let localCalls = 0;
		let socialCalls = 0;
		vi.mocked(misskeyApi).mockImplementation((endpoint) => {
			if (endpoint === 'notes/local-timeline') {
				localCalls += 1;
				return bgLocal.promise as never;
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
		await Promise.resolve();
		await Promise.resolve();
		expect(localEntry.paginator.items.value).toHaveLength(0);
		expect(localCalls).toBe(1);
		expect(cancelPrewarmTask).not.toHaveBeenCalledWith('timeline:tab:local');

		bgLocal.resolve([makeNote('l11', { text: 'fresh-local' })]);
		await localBgPromise;
		await vi.waitFor(() => {
			expect(localEntry.paginator.items.value.map((n) => n.id)).toEqual(['l11']);
		});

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
		expect(lastOpenSpy).not.toHaveBeenCalled();
		pool.disposeAll();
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
			expect(controller.hasActiveKey('acc-a', keyA, 1010)).toBe(false);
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

	test('Classic skips stale IDB snapshots on both initial and secondary tabs while joining boot prefetch and keeping in-memory tabs instant', async () => {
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

		const homeDeferred = Promise.withResolvers<Misskey.entities.Note[]>();
		const localDeferred = Promise.withResolvers<Misskey.entities.Note[]>();
		vi.mocked(misskeyApi).mockImplementation((endpoint) => {
			if (endpoint === 'notes/timeline') return homeDeferred.promise as never;
			if (endpoint === 'notes/local-timeline') return localDeferred.promise as never;
			return Promise.resolve([]) as never;
		});

		try {
			startClassicBootTimelinePrefetch('/');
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
			await Promise.resolve();
			await Promise.resolve();
			expect(localEntry.paginator.fetching.value).toBe(true);
			expect(localEntry.paginator.items.value).toHaveLength(0);
			localDeferred.resolve([makeNote('l-11', { text: 'fresh-local' })]);
			await vi.waitFor(() => {
				expect(localEntry.paginator.items.value.map((n) => n.id)).toEqual(['l-11']);
			});

			const callsBeforeBack = vi.mocked(misskeyApi).mock.calls.length;
			const backToHome = pool.setActive('home');
			expect(backToHome.paginator.items.value.map((n) => n.id)).toEqual(['h-fresh']);
			expect(vi.mocked(misskeyApi).mock.calls.length).toBe(callsBeforeBack);
		} finally {
			clearClassicBootTimelinePrefetch();
			pool.disposeAll();
		}
	});

	test('Classic cold-start network, 5xx, 401, and 403 errors surface error state without falling back to stale IDB snapshots', async () => {
		const stream = {
			useChannel: () => ({ on: () => {}, dispose: () => {} }),
			on: () => {},
			off: () => {},
		} as unknown as TimelineStreamLike;

		const cases = [
			new Error('network down'),
			Object.assign(new Error('Bad Gateway'), { httpStatus: 502 }),
			Object.assign(new Error('Unauthorized'), { httpStatus: 401 }),
			Object.assign(new Error('Forbidden'), { httpStatus: 403 }),
		];
		for (const err of cases) {
			const pool = new TimelineCachePool({
				getStream: () => stream,
				isRealtimeMode: () => false,
				watchRealtimeMode: () => () => {},
				getPollingIntervalMs: () => 60_000,
				getNotesPerOneAd: () => 0,
				getVisibilityState: () => 'visible',
			});
			try {
				vi.mocked(misskeyApi).mockRejectedValueOnce(err);
				pool.setViewActive(true);
				const home = pool.setActive('home');
				await vi.waitFor(() => {
					expect(home.paginator.error.value).toBe(true);
				});
				expect(home.paginator.items.value).toHaveLength(0);
			} finally {
				pool.disposeAll();
			}
		}
		expect(lastOpenSpy).not.toHaveBeenCalled();
	});

	test('Classic in-memory pool syncs stream edits/deletions, bridges boot prefetch gap on first stream connect, and surfaces disabled feeds', async () => {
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

		vi.mocked(misskeyApi).mockImplementation(async (endpoint, data) => {
			const req = (data ?? {}) as { sinceId?: string; limit?: number };
			if (endpoint === 'notes/timeline') {
				if (req.sinceId === 'h-100') {
					return [makeNote('h-102', { text: 'live-102' }), makeNote('h-101', { text: 'gap-101' })] as never;
				}
				return [makeNote('h-100', { text: 'prefetch-100' })] as never;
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

			globalEvents.emit('noteStreamUpdated', {
				id: 'h-101',
				hasFiles: false,
				cw: null,
				text: 'edited-via-stream',
				updatedAt: '2026-03-15T12:00:00.000Z',
				visibility: 'public',
			});
			await vi.advanceTimersByTimeAsync(50);
			expect(homeEntry.paginator.items.value.find((n) => n.id === 'h-101')?.text).toBe('edited-via-stream');

			globalEvents.emit('noteDeleted', 'h-102');
			globalEvents.emit('noteDeleted', 'h-101');
			globalEvents.emit('noteDeleted', 'h-100');
			await vi.advanceTimersByTimeAsync(50);
			expect(homeEntry.paginator.items.value).toHaveLength(0);

			const socialEntry = pool.setActive('social');
			await vi.advanceTimersByTimeAsync(50);
			expect(socialEntry.paginator.items.value).toHaveLength(0);
			expect(socialEntry.paginator.error.value).toBe(true);
			window.history.replaceState(null, '', prevPath);
		} finally {
			clearClassicBootTimelinePrefetch();
			pool.disposeAll();
		}
	});

	test('Classic in-memory pool scrubs deleted nested quote/reply and clears disabled feed on incremental syncNewer', async () => {
		const stream = {
			useChannel: () => ({ on: () => {}, dispose: () => {} }),
			on: () => {},
			off: () => {},
		} as unknown as TimelineStreamLike;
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

			globalEvents.emit('noteDeleted', 'h-100');
			await vi.advanceTimersByTimeAsync(20);
			expect(homeEntry.paginator.items.value.map((n) => n.id)).toEqual(['h-300', 'h-200']);
			expect(homeEntry.paginator.items.value[0]?.renote).toBeUndefined();
			expect(homeEntry.paginator.items.value[1]?.reply).toBeUndefined();

			const localEntry = pool.setActive('local');
			await vi.advanceTimersByTimeAsync(20);
			expect(localEntry.paginator.items.value).toHaveLength(1);

			failLocalWithDisabled = true;
			await localEntry.syncNewer();
			await vi.advanceTimersByTimeAsync(100);
			expect(localEntry.paginator.items.value).toHaveLength(0);
			expect(localEntry.paginator.error.value).toBe(true);
		} finally {
			pool.disposeAll();
		}
	});

	test('scrubs/updates nested threadRoot in memory and never opens retired snapshot IDB offline', async () => {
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
			expect(homeEntry.paginator.items.value[0]?.threadRoot?.text).toBe('root-initial');

			globalEvents.emit('noteUpdated', {
				...rootPublic,
				text: 'root-edited',
				updatedAt: '2026-12-27T15:00:00.000Z',
			});
			await vi.advanceTimersByTimeAsync(20);
			expect(homeEntry.paginator.items.value[0]?.threadRoot?.text).toBe('root-edited');

			globalEvents.emit('noteDeleted', 'h-root-1');
			await vi.advanceTimersByTimeAsync(20);
			expect(homeEntry.paginator.items.value[0]?.threadRoot).toBeNull();
		} finally {
			pool.disposeAll();
		}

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
			expect(offlineHome.paginator.items.value).toHaveLength(0);
			expect(offlineHome.paginator.error.value).toBe(true);
			expect(lastOpenSpy).not.toHaveBeenCalled();
		} finally {
			offlinePool.disposeAll();
		}
	});
});
