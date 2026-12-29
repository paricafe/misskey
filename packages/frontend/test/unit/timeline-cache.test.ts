/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ref, watch } from 'vue';
import type * as Misskey from 'misskey-js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { globalEvents } from '@/events.js';
import { createWarmupScheduler } from '@@/js/warmup-scheduler.js';
import type { WarmupScheduler } from '@@/js/warmup-scheduler.js';
import {
	BACKGROUND_ANCHOR_TAIL_BUFFER,
	BACKGROUND_MIDWAY_TRIM_THRESHOLD,
	MAX_BACKGROUND_ENTRIES,
	TimelineCachePool,
	trimTimelinePaginatorForBackground,
	type TimelineFilter,
	type TimelineStreamLike,
} from '@/utility/timeline-cache.js';
import { Paginator } from '@/utility/paginator.js';

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: vi.fn(),
	pendingApiRequestsCount: { value: 0 },
}));

type Note = Misskey.entities.Note;

type RecordedRequest = {
	endpoint: string;
	data: Record<string, unknown>;
	resolve: (items: Note[]) => void;
	reject: (err: Error) => void;
	signal: AbortSignal | undefined;
	options: { silent?: boolean; priority?: string } | undefined;
};

class FakeChannel {
	public listeners = new Map<string, Set<(payload: unknown) => void>>();
	public disposed = false;

	constructor(
		public readonly channel: string,
		public readonly params: Record<string, unknown> | undefined,
	) {}

	public on(event: string, fn: (payload: unknown) => void): void {
		let set = this.listeners.get(event);
		if (!set) {
			set = new Set();
			this.listeners.set(event, set);
		}
		set.add(fn);
	}

	public emit(event: string, payload: unknown): void {
		const set = this.listeners.get(event);
		if (!set) return;
		for (const fn of set) fn(payload);
	}

	public dispose(): void {
		this.disposed = true;
		this.listeners.clear();
	}
}

class FakeStream implements TimelineStreamLike {
	public channels: FakeChannel[] = [];
	private streamListeners = new Map<string, Set<() => void>>();

	public useChannel<C extends keyof Misskey.Channels>(
		channel: C,
		params?: Misskey.Channels[C]['params'],
	): Misskey.IChannelConnection<Misskey.Channels[C]> {
		const ch = new FakeChannel(channel, params as Record<string, unknown> | undefined);
		this.channels.push(ch);
		return ch as unknown as Misskey.IChannelConnection<Misskey.Channels[C]>;
	}

	public on(event: '_connected_' | '_disconnected_', fn: () => void): void {
		let set = this.streamListeners.get(event);
		if (!set) {
			set = new Set();
			this.streamListeners.set(event, set);
		}
		set.add(fn);
	}

	public off(event: '_connected_' | '_disconnected_', fn: () => void): void {
		this.streamListeners.get(event)?.delete(fn);
	}

	public emitEvent(event: '_connected_' | '_disconnected_'): void {
		const set = this.streamListeners.get(event);
		if (!set) return;
		for (const fn of set) fn();
	}
}

function makeNote(num: number): Note {
	return {
		id: String(num).padStart(5, '0'),
		createdAt: new Date(1_700_000_000_000 + num * 1000).toISOString(),
		userId: 'user-1',
	} as Note;
}

const DEFAULT_FILTER: TimelineFilter = {
	withRenotes: true,
	withReplies: true,
	withSensitive: true,
	onlyFiles: false,
};

let requests: RecordedRequest[];
let fakeStream: FakeStream;
let realtimeModeRef = ref(true);
let visibilityState: DocumentVisibilityState = 'visible';
let currentNow = 1_000_000;
let pool: TimelineCachePool;
let activeTestSchedulers: WarmupScheduler[] = [];
let origRequestIdleCallback: typeof window.requestIdleCallback | undefined;
let origCancelIdleCallback: typeof window.cancelIdleCallback | undefined;

function createPool(highTrafficDisconnectDelayMs = 5_000): TimelineCachePool {
	const scheduler = createWarmupScheduler({
		initialDelayMs: 0,
		defaultInterTaskDelayMs: 200,
		idleCallbackTimeoutMs: 0,
	});
	activeTestSchedulers.push(scheduler);
	return new TimelineCachePool({
		getStream: () => fakeStream,
		isRealtimeMode: () => realtimeModeRef.value,
		watchRealtimeMode: (cb) => watch(realtimeModeRef, (val) => cb(val)),
		getPollingIntervalMs: () => 5_000,
		getNotesPerOneAd: () => 0,
		getVisibilityState: () => visibilityState,
		now: () => currentNow,
		prewarmAfterInitDelayMs: 120,
		prewarmStaggerMs: 200,
		reconnectStaggerMs: 100,
		highTrafficDisconnectDelayMs,
		enqueuePrewarmTask: (task) => {
			scheduler.enqueue({
				id: task.id,
				group: 'timeline:bg-tabs',
				lane: 'idle',
				priority: 2,
				mode: 'repeatable',
				resource: 'network',
				interTaskDelayMs: task.staggerMs,
				run: task.run,
			});
		},
		cancelPrewarmTasks: () => {
			scheduler.cancelGroup('timeline:bg-tabs');
		},
	});
}

async function flushMicrotasks(): Promise<void> {
	await Promise.resolve();
	await Promise.resolve();
	await Promise.resolve();
}

beforeEach(() => {
	vi.useFakeTimers();
	origRequestIdleCallback = window.requestIdleCallback;
	origCancelIdleCallback = window.cancelIdleCallback;
	let nextIdleId = 1;
	const canceledIdleIds = new Set<number>();
	window.requestIdleCallback = ((cb: IdleRequestCallback) => {
		const id = nextIdleId++;
		queueMicrotask(() => {
			if (canceledIdleIds.has(id)) {
				canceledIdleIds.delete(id);
				return;
			}
			cb({ didTimeout: false, timeRemaining: () => 50 });
		});
		return id;
	}) as typeof window.requestIdleCallback;
	window.cancelIdleCallback = ((id: number) => {
		canceledIdleIds.add(id);
	}) as typeof window.cancelIdleCallback;
	requests = [];
	fakeStream = new FakeStream();
	realtimeModeRef = ref(true);
	visibilityState = 'visible';
	currentNow = 1_000_000;
	vi.mocked(misskeyApi).mockReset();
	vi.mocked(misskeyApi).mockImplementation((endpoint, data, _token, signal, options) => new Promise((resolve, reject) => {
		requests.push({
			endpoint: endpoint as string,
			data: (data ?? {}) as Record<string, unknown>,
			resolve: resolve as (items: Note[]) => void,
			reject,
			signal,
			options,
		});
	}));
	pool = createPool();
});

afterEach(() => {
	pool.disposeAll();
	for (const scheduler of activeTestSchedulers.splice(0)) {
		scheduler.dispose();
	}
	if (origRequestIdleCallback !== undefined) {
		window.requestIdleCallback = origRequestIdleCallback;
	} else {
		Reflect.deleteProperty(window, 'requestIdleCallback');
	}
	if (origCancelIdleCallback !== undefined) {
		window.cancelIdleCallback = origCancelIdleCallback;
	} else {
		Reflect.deleteProperty(window, 'cancelIdleCallback');
	}
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('TimelineCachePool caching and 2A prewarm', () => {
	test('reuses cached timeline data across tab switches without re-initializing', async () => {
		pool.setViewActive(true);
		pool.syncTabs(['home', 'local', 'social'], 'home', DEFAULT_FILTER);

		expect(requests).toHaveLength(1);
		expect(requests[0].endpoint).toBe('notes/timeline');
		requests[0].resolve([makeNote(100), makeNote(99)]);
		await flushMicrotasks();

		// Staggered prewarm waits 120ms after init before starting local, then +200ms social
		await vi.advanceTimersByTimeAsync(119);
		expect(requests).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(requests.map(r => r.endpoint)).toEqual(['notes/timeline', 'notes/local-timeline']);
		requests[1].resolve([makeNote(200)]);
		await flushMicrotasks();

		await vi.advanceTimersByTimeAsync(200);
		expect(requests.map(r => r.endpoint)).toEqual([
			'notes/timeline',
			'notes/local-timeline',
			'notes/hybrid-timeline',
		]);
		requests[2].resolve([makeNote(300)]);
		await flushMicrotasks();

		const requestCountBeforeSwitch = requests.length;
		pool.setActive('local');
		await flushMicrotasks();
		expect(pool.getEntry('local').paginator.items.value.map(n => n.id)).toEqual(['00200']);
		pool.setActive('home');
		await flushMicrotasks();
		expect(pool.getEntry('home').paginator.items.value.map(n => n.id)).toEqual(['00100', '00099']);
		expect(requests).toHaveLength(requestCountBeforeSwitch);
	});

	test('caps background prewarmed entries at 8 (up to 4 pinned lists + eligible basic timelines) and evicts LRU non-neighbor', async () => {
		const tabs = [
			'list:1',
			'list:2',
			'list:3',
			'list:4',
			'list:5',
			'list:6',
			'home',
			'local',
			'social',
			'global',
		] as const;

		pool.setViewActive(true);
		pool.syncTabs([...tabs], 'home', DEFAULT_FILTER);

		// Up to 4 lists + eligible basic timelines (home/local/social; global excluded from auto-prewarm) = 7 entries
		const initialEndpoints = new Set(tabs.filter(t => pool.hasEntry(t)));
		expect(initialEndpoints.size).toBe(MAX_BACKGROUND_ENTRIES - 1);
		expect(pool.hasEntry('global')).toBe(false);
		expect(pool.hasEntry('list:5')).toBe(false);
		expect(pool.hasEntry('list:6')).toBe(false);

		// Visiting global reaches MAX_BACKGROUND_ENTRIES (8)
		currentNow += 10_000;
		pool.setActive('global');
		expect(new Set(tabs.filter(t => pool.hasEntry(t))).size).toBe(MAX_BACKGROUND_ENTRIES);

		// Switching to list:5 stays capped at MAX_BACKGROUND_ENTRIES and protects neighbor list:4 while evicting LRU non-neighbor
		currentNow += 10_000;
		pool.setActive('list:5');
		expect(pool.hasEntry('list:5')).toBe(true);
		const cachedTabs = tabs.filter(t => pool.hasEntry(t));
		expect(cachedTabs.length).toBe(MAX_BACKGROUND_ENTRIES);
		expect(pool.hasEntry('list:4')).toBe(true);
		expect(pool.hasEntry('list:6')).toBe(false);
	});

	test('strictly waits for active first-screen timeline completion even on slow networks (>5000ms) before starting staggered prewarm', async () => {
		pool.setViewActive(true);
		pool.syncTabs(['home', 'local', 'social'], 'home', DEFAULT_FILTER);

		expect(requests.map(r => r.endpoint)).toEqual(['notes/timeline']);

		await vi.advanceTimersByTimeAsync(5_000);
		expect(requests).toHaveLength(1);

		requests[0].resolve([makeNote(100)]);
		await flushMicrotasks();

		await vi.advanceTimersByTimeAsync(100);
		expect(requests).toHaveLength(1);

		await vi.advanceTimersByTimeAsync(20);
		expect(requests.map(r => r.endpoint)).toEqual(['notes/timeline', 'notes/local-timeline']);
		requests[1].resolve([makeNote(200)]);
		await flushMicrotasks();

		await vi.advanceTimersByTimeAsync(200);
		expect(requests.map(r => r.endpoint)).toEqual([
			'notes/timeline',
			'notes/local-timeline',
			'notes/hybrid-timeline',
		]);
		requests[2].resolve([makeNote(300)]);
		await flushMicrotasks();
	});

	test('does not start background prewarm if active first-screen timeline fails', async () => {
		pool.setViewActive(true);
		pool.syncTabs(['home', 'local', 'social'], 'home', DEFAULT_FILTER);

		expect(requests.map(r => r.endpoint)).toEqual(['notes/timeline']);
		requests[0].reject(new Error('network error'));
		await flushMicrotasks();

		await vi.advanceTimersByTimeAsync(5_000);
		expect(requests).toHaveLength(1);
		expect(pool.getEntry('home').paginator.error.value).toBe(true);
		expect(pool.getEntry('local').initialized.value).toBe(false);
	});

	test('serializes background prewarm tasks with silent low-priority options and cancels queued or in-flight tasks on resync and dispose', async () => {
		pool.setViewActive(true);
		pool.syncTabs(['home', 'local', 'social'], 'home', DEFAULT_FILTER);
		requests[0].resolve([makeNote(100)]);
		await flushMicrotasks();

		await vi.advanceTimersByTimeAsync(120);
		expect(requests.map(r => r.endpoint)).toEqual(['notes/timeline', 'notes/local-timeline']);
		expect(requests[1].options).toEqual({
			silent: true,
			priority: 'low',
			timeoutMs: 11_000,
			maxRetries: 0,
			maxTransportRetries: 0,
		});

		await vi.advanceTimersByTimeAsync(1_000);
		expect(requests).toHaveLength(2);

		const localReq = requests[1];
		pool.syncTabs(['list:1', 'home', 'local', 'social'], 'home', DEFAULT_FILTER);
		expect(localReq.signal?.aborted).toBe(true);
		await vi.advanceTimersByTimeAsync(199);
		expect(requests).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(1);
		expect(requests.map(r => r.endpoint)).toEqual([
			'notes/timeline',
			'notes/local-timeline',
			'notes/user-list-timeline',
		]);
		expect(requests[2].options).toEqual({
			silent: true,
			priority: 'low',
			timeoutMs: 11_000,
			maxRetries: 0,
			maxTransportRetries: 0,
		});

		pool.disposeAll();
		expect(requests[2].signal?.aborted).toBe(true);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(requests).toHaveLength(3);
	});
});

describe('TimelineCacheEntry 1A background updates and sound suppression', () => {
	test('merges incoming notes silently into top for background timelines at top, queues for scrolled timelines, and suppresses background sound', async () => {
		pool.setViewActive(true);
		pool.syncTabs(['home', 'local', 'social'], 'home', DEFAULT_FILTER);
		requests[0].resolve([makeNote(100)]);
		await flushMicrotasks();
		await vi.advanceTimersByTimeAsync(120);
		requests[1].resolve([makeNote(200)]);
		await flushMicrotasks();
		await vi.advanceTimersByTimeAsync(200);
		requests[2].resolve([makeNote(300)]);
		await flushMicrotasks();

		const homeEntry = pool.getEntry('home');
		const localEntry = pool.getEntry('local');
		const socialEntry = pool.getEntry('social');

		const playedOn: string[] = [];
		homeEntry.setSoundHandler(() => playedOn.push('home'));
		localEntry.setSoundHandler(() => playedOn.push('local'));
		socialEntry.setSoundHandler(() => playedOn.push('social'));

		localEntry.isAtTop.value = true;
		socialEntry.isAtTop.value = false;

		const homeCh = fakeStream.channels.find(c => c.channel === 'homeTimeline')!;
		const localCh = fakeStream.channels.find(c => c.channel === 'localTimeline')!;
		const socialCh = fakeStream.channels.find(c => c.channel === 'hybridTimeline')!;

		homeCh.emit('note', makeNote(101));
		localCh.emit('note', makeNote(201));
		socialCh.emit('note', makeNote(301));

		await vi.advanceTimersByTimeAsync(200);
		await flushMicrotasks();

		expect(homeEntry.paginator.items.value.map(n => n.id)).toEqual(['00101', '00100']);
		// Inactive background timeline at top merges silently into items
		expect(localEntry.paginator.items.value.map(n => n.id)).toEqual(['00201', '00200']);
		expect(localEntry.paginator.queuedAheadItemsCount.value).toBe(0);
		// Inactive background timeline scrolled down preserves reading position via queue
		expect(socialEntry.paginator.items.value.map(n => n.id)).toEqual(['00300']);
		expect(socialEntry.paginator.queuedAheadItemsCount.value).toBe(1);
		// Only active visible timeline triggers SFX
		expect(playedOn).toEqual(['home']);
	});
});

describe('TimelineCachePool reconnect, polling, filter, and global note events', () => {
	test('triggers staggered fetchNewer catch-up on websocket reconnect and applies global noteUpdated/noteDeleted across caches', async () => {
		pool.setViewActive(true);
		pool.syncTabs(['home', 'local'], 'home', DEFAULT_FILTER);
		requests[0].resolve([makeNote(100)]);
		await flushMicrotasks();
		await vi.advanceTimersByTimeAsync(120);
		requests[1].resolve([makeNote(200)]);
		await flushMicrotasks();

		const countBeforeReconnect = requests.length;
		fakeStream.emitEvent('_disconnected_');
		fakeStream.emitEvent('_connected_');

		expect(requests.length).toBe(countBeforeReconnect + 1);
		expect(requests[countBeforeReconnect].endpoint).toBe('notes/timeline');
		requests[countBeforeReconnect].resolve([makeNote(105)]);
		await flushMicrotasks();

		await vi.advanceTimersByTimeAsync(120);
		expect(requests.length).toBe(countBeforeReconnect + 2);
		expect(requests[countBeforeReconnect + 1].endpoint).toBe('notes/local-timeline');
		requests[countBeforeReconnect + 1].resolve([makeNote(205)]);
		await flushMicrotasks();

		expect(pool.getEntry('home').paginator.items.value.map(n => n.id)).toEqual(['00105', '00100']);
		expect(pool.getEntry('local').paginator.items.value.map(n => n.id)).toEqual(['00205', '00200']);

		globalEvents.emit('noteUpdated', { ...makeNote(205), text: 'edited' } as Note);
		globalEvents.emit('noteDeleted', '00100');
		expect((pool.getEntry('local').paginator.items.value[0] as Note).text).toBe('edited');
		expect(pool.getEntry('home').paginator.items.value.map(n => n.id)).toEqual(['00105']);
	});

	test('polls active and inactive timelines at staggered intervals when realtimeMode is false and pauses when hidden', async () => {
		realtimeModeRef.value = false;
		pool.setViewActive(true);
		pool.syncTabs(['home', 'local'], 'home', DEFAULT_FILTER);
		requests[0].resolve([makeNote(100)]);
		await flushMicrotasks();
		await vi.advanceTimersByTimeAsync(120);
		requests[1].resolve([makeNote(200)]);
		await flushMicrotasks();

		// Active polling at 5000ms
		await vi.advanceTimersByTimeAsync(5_000);
		expect(requests.map(r => r.endpoint)).toEqual([
			'notes/timeline',
			'notes/local-timeline',
			'notes/timeline',
		]);
		requests[2].resolve([makeNote(102)]);
		await flushMicrotasks();

		// Background polling at 2x (10000ms) + stagger
		await vi.advanceTimersByTimeAsync(5_500);
		const localPollReq = requests.slice(3).find(r => r.endpoint === 'notes/local-timeline');
		expect(localPollReq).toBeDefined();
		localPollReq!.resolve([makeNote(202)]);
		await flushMicrotasks();

		expect(pool.getEntry('local').paginator.items.value.map(n => n.id)).toEqual(['00202', '00200']);

		const beforeHiddenCount = requests.length;
		visibilityState = 'hidden';
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.advanceTimersByTimeAsync(20_000);
		expect(requests).toHaveLength(beforeHiddenCount);
	});

	test('toggling withReplies only soft-refreshes local/social and keeps home intact', async () => {
		pool.setViewActive(true);
		pool.syncTabs(['home', 'local'], 'home', DEFAULT_FILTER);
		requests[0].resolve([makeNote(100)]);
		await flushMicrotasks();
		await vi.advanceTimersByTimeAsync(120);
		requests[1].resolve([makeNote(200)]);
		await flushMicrotasks();

		const beforeFilterCount = requests.length;
		pool.syncTabs(['home', 'local'], 'home', {
			...DEFAULT_FILTER,
			withReplies: false,
		});

		expect(pool.getEntry('home').needsRefresh).toBe(false);
		expect(pool.getEntry('local').needsRefresh).toBe(true);

		// Switching to local triggers non-destructive softReload while preserving old note until resolved
		pool.setActive('local');
		const localEntry = pool.getEntry('local');
		expect(localEntry.paginator.refreshing.value).toBe(true);
		expect(localEntry.paginator.items.value.map(n => n.id)).toEqual(['00200']);
		expect(requests.length).toBe(beforeFilterCount + 1);
		expect(requests.at(-1)!.endpoint).toBe('notes/local-timeline');

		requests.at(-1)!.resolve([makeNote(250)]);
		await flushMicrotasks();
		expect(localEntry.paginator.refreshing.value).toBe(false);
		expect(localEntry.paginator.items.value.map(n => n.id)).toEqual(['00250']);
	});

	test('excludes inactive global timeline from background prewarm, reconnect catch-up, and inactive polling', async () => {
		pool.setViewActive(true);
		pool.syncTabs(['home', 'local', 'global'], 'home', DEFAULT_FILTER);

		expect(requests.map(r => r.endpoint)).toEqual(['notes/timeline']);
		requests[0].resolve([makeNote(100)]);
		await flushMicrotasks();

		// Wait long enough for fallback prewarm & stagger across all eligible tabs
		await vi.advanceTimersByTimeAsync(2_000);
		expect(requests.map(r => r.endpoint)).toEqual(['notes/timeline', 'notes/local-timeline']);
		requests[1].resolve([makeNote(200)]);
		await flushMicrotasks();

		// globalTimeline WebSocket must not be connected while inactive
		expect(fakeStream.channels.map(c => c.channel)).not.toContain('globalTimeline');

		// Reconnect catch-up refreshes stale home/local if elapsed, never unvisited global
		currentNow += 60_000;
		const beforeReconnect = requests.length;
		fakeStream.emitEvent('_connected_');
		await vi.advanceTimersByTimeAsync(500);
		expect(requests.slice(beforeReconnect).every(r => r.endpoint !== 'notes/global-timeline')).toBe(true);
		for (const req of requests.slice(beforeReconnect)) {
			req.resolve([]);
		}
		await flushMicrotasks();

		// Non-realtime inactive polling skips global while on home
		realtimeModeRef.value = false;
		const beforePoll = requests.length;
		await vi.advanceTimersByTimeAsync(20_000);
		expect(requests.slice(beforePoll).some(r => r.endpoint === 'notes/global-timeline')).toBe(false);
	});

	test('disconnects globalTimeline WS after idle delay offscreen while keeping cached items & scroll, and silently syncNewer on return', async () => {
		pool.disposeAll();
		pool = createPool(1_000);
		pool.setViewActive(true);
		pool.syncTabs(['home', 'global'], 'home', DEFAULT_FILTER);

		requests[0].resolve([makeNote(100)]);
		await flushMicrotasks();

		// User visits global: initializes HTTP + connects globalTimeline WS
		pool.setActive('global');
		const globalInitReq = requests.find(r => r.endpoint === 'notes/global-timeline');
		expect(globalInitReq).toBeDefined();
		globalInitReq!.resolve([makeNote(500), makeNote(499)]);
		await flushMicrotasks();

		const firstGlobalChannel = fakeStream.channels.find(c => c.channel === 'globalTimeline');
		expect(firstGlobalChannel).toBeDefined();
		expect(firstGlobalChannel!.disposed).toBe(false);
		pool.saveScrollTop('global', 420);

		// Switching back to home does not disconnect immediately
		pool.setActive('home');
		await vi.advanceTimersByTimeAsync(500);
		expect(firstGlobalChannel!.disposed).toBe(false);

		// Returning before idle timeout keeps existing channel alive
		pool.setActive('global');
		await vi.advanceTimersByTimeAsync(800);
		expect(firstGlobalChannel!.disposed).toBe(false);

		// Leaving for longer than highTrafficDisconnectDelayMs disposes WS while preserving cache
		pool.setActive('home');
		await vi.advanceTimersByTimeAsync(1_100);
		expect(firstGlobalChannel!.disposed).toBe(true);

		const globalEntry = pool.getEntry('global');
		expect(globalEntry.paginator.items.value.map(n => n.id)).toEqual(['00500', '00499']);
		expect(pool.getSavedScrollTop('global')).toBe(420);

		// Returning to global reconnects WS and silently fetches newer notes
		const reqCountBeforeReturn = requests.length;
		pool.setActive('global');
		const activeGlobalChannels = fakeStream.channels.filter(c => c.channel === 'globalTimeline' && !c.disposed);
		expect(activeGlobalChannels).toHaveLength(1);
		expect(activeGlobalChannels[0]).not.toBe(firstGlobalChannel);

		const syncReq = requests.slice(reqCountBeforeReturn).find(r => r.endpoint === 'notes/global-timeline');
		expect(syncReq).toBeDefined();
		syncReq!.resolve([makeNote(505)]);
		await flushMicrotasks();

		expect(globalEntry.paginator.items.value.map(n => n.id)).toEqual(['00505', '00500', '00499']);
	});

	test('ignores stale prewarm responses after a filter change', async () => {
		pool.setViewActive(true);
		const filter = { ...DEFAULT_FILTER, withReplies: false };
		pool.syncTabs(['home', 'local'], 'home', filter);
		requests[0].resolve([makeNote(100)]);
		await vi.advanceTimersByTimeAsync(150);
		const stale = requests[1];
		pool.syncTabs(['home', 'local'], 'home', { ...filter, onlyFiles: true });
		stale.resolve([makeNote(200)]);
		requests[2].resolve([makeNote(101)]);
		await vi.advanceTimersByTimeAsync(250);
		const entry = pool.setActive('local');
		expect(stale.signal?.aborted).toBe(true);
		expect(entry.paginator.items.value).toEqual([]);
		expect(requests.at(-1)!.data.withFiles).toBe(true);
		requests.at(-1)!.resolve([makeNote(201)]);
		await flushMicrotasks();
		expect(entry.paginator.items.value.map(note => note.id)).toEqual(['00201']);
	});

	test.each(['top', 'scrolled', 'scroll-during-sync'])('catches up from the last HTTP page while live notes arrive (%s)', async position => {
		pool.setViewActive(true);
		pool.syncTabs(['home', 'global'], 'home', DEFAULT_FILTER);
		requests[0].resolve([makeNote(98)]);
		await flushMicrotasks();
		const entry = pool.setActive('global');
		requests[1].resolve([makeNote(100)]);
		await flushMicrotasks();
		entry.isAtTop.value = position !== 'scrolled';
		pool.setActive('home');
		await vi.advanceTimersByTimeAsync(5100);
		pool.setActive('global');
		const request = requests.at(-1)!;
		expect(request.data.sinceId).toBe('00100');
		request.resolve(Array.from({ length: 30 }, (_, i) => makeNote(101 + i)));
		await vi.advanceTimersByTimeAsync(100);
		fakeStream.channels.find(c => c.channel === 'globalTimeline' && !c.disposed)!.emit('note', makeNote(146));
		await vi.advanceTimersByTimeAsync(200);
		if (position === 'scroll-during-sync') entry.isAtTop.value = false;
		expect(requests.at(-1)!.data.sinceId).toBe('00130');
		requests.at(-1)!.resolve(Array.from({ length: 16 }, (_, i) => makeNote(131 + i)));
		await vi.advanceTimersByTimeAsync(100);
		if (position !== 'top') {
			expect(entry.paginator.items.value[0].id).toBe(position === 'scrolled' ? '00100' : '00146');
			expect(entry.paginator.queuedAheadItemsCount.value).toBe(position === 'scrolled' ? 46 : 45);
			entry.paginator.releaseQueue();
		}
		expect(entry.paginator.items.value.map(note => note.id)).toEqual(Array.from({ length: 30 }, (_, i) => makeNote(146 - i).id));
		expect(entry.paginator.canFetchOlder.value).toBe(true);
	});

	test('bounds catch-up and keeps older posts reachable after a long disconnect', async () => {
		pool.setViewActive(true);
		pool.syncTabs(['home'], 'home', DEFAULT_FILTER);
		requests[0].resolve([makeNote(100)]);
		await flushMicrotasks();
		const entry = pool.getEntry('home');
		const sync = entry.syncNewer();
		for (let page = 0; page < 4; page++) {
			requests.at(-1)!.resolve(Array.from({ length: 30 }, (_, i) => makeNote(101 + page * 30 + i)));
			await flushMicrotasks();
		}
		expect(requests.at(-1)!.data.sinceId).toBeUndefined();
		requests.at(-1)!.resolve(Array.from({ length: 30 }, (_, i) => makeNote(500 - i)));
		await sync;
		expect(requests).toHaveLength(6);
		expect(entry.paginator.items.value.at(0)?.id).toBe('00500');
		expect(entry.paginator.items.value.at(-1)?.id).toBe('00471');
		expect(entry.paginator.canFetchOlder.value).toBe(true);
	});

	test('retries a failed page from the last complete sync despite newer live posts', async () => {
		pool.setViewActive(true);
		pool.syncTabs(['home'], 'home', DEFAULT_FILTER);
		requests[0].resolve([makeNote(100)]);
		await flushMicrotasks();
		const entry = pool.getEntry('home');
		const sync = entry.syncNewer();
		requests[1].resolve(Array.from({ length: 30 }, (_, i) => makeNote(101 + i)));
		await flushMicrotasks();
		entry.enqueueIncomingNote(makeNote(146));
		entry.flushPendingPrepends();
		requests[2].reject(new Error('offline'));
		await sync;
		const retry = entry.syncNewer();
		expect(requests[3].data.sinceId).toBe('00100');
		requests[3].resolve([]);
		await retry;
	});

	test('findNoteById resolves direct, renoted, and replied notes prioritizing the active tab', async () => {
		const targetReply = { ...makeNote(77), text: 'reply target' } as Note;
		const targetRenote = { ...makeNote(88), text: 'renote target' } as Note;
		const wrapperNote = { ...makeNote(100), reply: targetReply, renote: targetRenote } as Note;

		pool.setViewActive(true);
		pool.syncTabs(['home', 'local'], 'home', DEFAULT_FILTER);
		requests[0].resolve([wrapperNote]);
		await flushMicrotasks();

		expect(pool.findNoteById('00100')).toBe(wrapperNote);
		expect(pool.findNoteById('00088')).toBe(targetRenote);
		expect(pool.findNoteById('00077')).toBe(targetReply);
		expect(pool.findNoteById('99999')).toBeNull();
	});

	test('preserves pre-disconnect catch-up cursor when background reconnect receives live notes before foreground wake and staggered sync', async () => {
		pool.setViewActive(true);
		pool.syncTabs(['home', 'list:l1'], 'home', DEFAULT_FILTER);
		requests[0].resolve([makeNote(100)]);
		await flushMicrotasks();
		await vi.advanceTimersByTimeAsync(200);
		expect(requests).toHaveLength(2);
		requests[1].resolve([makeNote(200)]);
		await flushMicrotasks();

		const homeEntry = pool.getEntry('home');
		const listEntry = pool.getEntry('list:l1');

		visibilityState = 'hidden';
		window.document.dispatchEvent(new Event('visibilitychange'));

		fakeStream.emitEvent('_disconnected_');
		fakeStream.emitEvent('_connected_');

		const homeChannel = fakeStream.channels.find(c => c.channel === 'homeTimeline' && !c.disposed)!;
		homeChannel.emit('note', makeNote(102));
		await vi.advanceTimersByTimeAsync(150);
		expect(requests).toHaveLength(2);

		visibilityState = 'visible';
		window.document.dispatchEvent(new Event('visibilitychange'));

		expect(requests).toHaveLength(3);
		expect(requests[2].endpoint).toBe('notes/timeline');
		expect(requests[2].data.sinceId).toBe('00100');
		requests[2].resolve([makeNote(102), makeNote(101)]);
		await flushMicrotasks();

		expect(homeEntry.paginator.items.value.map(n => n.id)).toEqual(['00102', '00101', '00100']);

		const listChannel = fakeStream.channels.find(c => c.channel === 'userList' && !c.disposed)!;
		listChannel.emit('note', makeNote(202));
		listEntry.flushPendingPrepends();

		await vi.advanceTimersByTimeAsync(120);
		expect(requests).toHaveLength(4);
		expect(requests[3].endpoint).toBe('notes/user-list-timeline');
		expect(requests[3].data.sinceId).toBe('00200');
		requests[3].resolve([makeNote(202), makeNote(201)]);
		await flushMicrotasks();

		expect(listEntry.paginator.items.value.map(n => n.id)).toEqual(['00202', '00201', '00200']);
	});

	test('recovers gap when online fires before WS reconnect and drains inactive high-traffic tab gap on quick switch back', async () => {
		pool.setViewActive(true);
		pool.syncTabs(['home', 'global'], 'home', DEFAULT_FILTER);
		requests[0].resolve([makeNote(100)]);
		await flushMicrotasks();

		const globalEntry = pool.setActive('global');
		requests[1].resolve([makeNote(500)]);
		await flushMicrotasks();

		const homeEntry = pool.setActive('home');
		fakeStream.emitEvent('_disconnected_');
		window.dispatchEvent(new Event('online'));
		expect(requests).toHaveLength(3);
		expect(requests[2].data.sinceId).toBe('00100');

		fakeStream.emitEvent('_connected_');
		const homeChannel = fakeStream.channels.find(c => c.channel === 'homeTimeline' && !c.disposed)!;
		homeChannel.emit('note', makeNote(102));
		homeEntry.flushPendingPrepends();

		requests[2].resolve([]);
		await flushMicrotasks();
		await flushMicrotasks();

		expect(requests).toHaveLength(4);
		expect(requests[3].endpoint).toBe('notes/timeline');
		expect(requests[3].data.sinceId).toBe('00100');
		requests[3].resolve([makeNote(102), makeNote(101)]);
		await flushMicrotasks();
		expect(homeEntry.paginator.items.value.map(n => n.id)).toEqual(['00102', '00101', '00100']);

		await vi.advanceTimersByTimeAsync(500);
		expect(requests).toHaveLength(4);
		expect(globalEntry.disconnectedWhileInactive).toBe(false);

		currentNow += 1_000;
		pool.setActive('global');
		expect(requests).toHaveLength(5);
		expect(requests[4].endpoint).toBe('notes/global-timeline');
		expect(requests[4].data.sinceId).toBe('00500');
		requests[4].resolve([makeNote(501)]);
		await flushMicrotasks();
		expect(globalEntry.paginator.items.value.map(n => n.id)).toEqual(['00501', '00500']);
	});

	test('P1-4: trims stationary at-top background timelines to 30 and midway timelines with anchor buffer while isolating fetchOlder aborts', async () => {
		const apiMock = vi.mocked(misskeyApi);
		const pool = new TimelineCachePool({
			getStream: () => new FakeStream(),
			isRealtimeMode: () => false,
			watchRealtimeMode: () => () => {},
			getPollingIntervalMs: () => 60_000,
			getNotesPerOneAd: () => 0,
			getVisibilityState: () => 'visible',
			createPaginator: () => new Paginator('notes/timeline', { limit: 15, useShallowRef: true }),
			now: () => 1_000,
			prewarmAfterInitDelayMs: 100,
			prewarmStaggerMs: 100,
			reconnectStaggerMs: 100,
			highTrafficDisconnectDelayMs: 100,
		});

		const makeBatch = (count: number, startId: number) => Array.from({ length: count }, (_, i) => makeNote(startId - i));

		const atTopEntry = pool.getEntry('home', { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: false });
		atTopEntry.paginator.items.value = makeBatch(60, 60);
		atTopEntry.paginator.canFetchOlder.value = false;
		atTopEntry.isAtTop.value = true;
		atTopEntry.scrollTop = 0;
		for (const item of atTopEntry.paginator.items.value) {
			atTopEntry.measuredHeights.set(item.id, 120);
		}
		expect(atTopEntry.trimForBackground(0)).toBe(true);
		expect(atTopEntry.paginator.items.value).toHaveLength(30);
		expect(atTopEntry.paginator.items.value.at(-1)?.id).toBe('00031');
		expect(atTopEntry.paginator.canFetchOlder.value).toBe(true);
		expect(atTopEntry.measuredHeights.size).toBe(30);

		let olderSignal: AbortSignal | undefined;
		let newerSignal: AbortSignal | undefined;
		let resolveNewer!: (notes: Note[]) => void;
		apiMock.mockImplementation(async (_ep, data, _token, signal) => {
			const req = data as { untilId?: string; sinceId?: string };
			if (req.untilId != null) {
				olderSignal = signal;
				return await new Promise<Note[]>((_resolve, reject) => {
					signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
				});
			}
			if (req.sinceId != null) {
				newerSignal = signal;
				return await new Promise<Note[]>((resolve) => {
					resolveNewer = resolve;
				});
			}
			return [];
		});

		const midwayPag = new Paginator('notes/timeline', { limit: 15, useShallowRef: true });
		midwayPag.fetching.value = false;
		midwayPag.items.value = makeBatch(180, 180);
		midwayPag.canFetchOlder.value = true;
		expect(trimTimelinePaginatorForBackground(midwayPag, {
			atTopStationary: false,
			anchorEndIndex: 140,
		})).toBe(false);

		const olderReq = midwayPag.fetchOlder();
		const newerReq = midwayPag.fetchNewer();
		expect(midwayPag.trimTo(50 + BACKGROUND_ANCHOR_TAIL_BUFFER)).toBe(true);
		expect(midwayPag.items.value).toHaveLength(95);
		expect(midwayPag.items.value.at(-1)?.id).toBe('00086');
		expect(midwayPag.canFetchOlder.value).toBe(true);
		expect(midwayPag.fetchingOlder.value).toBe(false);
		expect(olderSignal?.aborted).toBe(true);
		expect(newerSignal?.aborted).toBe(false);

		resolveNewer([makeNote(181)]);
		await Promise.allSettled([olderReq, newerReq]);
		expect(midwayPag.items.value[0]?.id).toBe('00181');
		expect(midwayPag.items.value).toHaveLength(96);

		const smallMidwayPag = new Paginator('notes/timeline', { limit: 15, useShallowRef: true });
		smallMidwayPag.items.value = makeBatch(BACKGROUND_MIDWAY_TRIM_THRESHOLD, BACKGROUND_MIDWAY_TRIM_THRESHOLD);
		expect(trimTimelinePaginatorForBackground(smallMidwayPag, { atTopStationary: false, anchorEndIndex: 40 })).toBe(false);

		const poolEntry = pool.getEntry('local', { withRenotes: true, withReplies: true, withSensitive: true, onlyFiles: false });
		poolEntry.paginator.items.value = makeBatch(50, 50);
		poolEntry.isAtTop.value = true;
		poolEntry.scrollTop = 0;
		pool.setViewActive(false);
		expect(poolEntry.paginator.items.value).toHaveLength(30);

		pool.disposeAll();
	});
});
