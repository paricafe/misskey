/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';
import { isReactive, isShallow } from 'vue';
import type * as Misskey from 'misskey-js';
import * as telemetry from '@@/js/telemetry/index.js';
import { Paginator } from '@/utility/paginator.js';
import { globalEvents } from '@/events.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { clearMfmAstCachesForTest, parseMfmCached } from '@@/js/mfm-renderer.js';

vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: vi.fn(),
}));

type Note = Misskey.entities.Note;
type PendingRequest = {
	resolve: (items: Note[]) => void;
	reject: (error: Error) => void;
	signal: AbortSignal | undefined;
	options: { silent?: boolean; priority?: string } | undefined;
};

let requests: PendingRequest[];

function notes(start: number, count = 1): Note[] {
	return Array.from({ length: count }, (_, i) => ({
		id: String(start + i).padStart(4, '0'),
		createdAt: new Date(start + i).toISOString(),
	}) as Note);
}

async function initialize(paginator: { init: () => Promise<void> }, items = notes(100, 15).toReversed()): Promise<void> {
	const loading = paginator.init();
	requests.at(-1)!.resolve(items);
	await loading;
}

function finish(request: PendingRequest, outcome: 'success' | 'failure', items: Note[]) {
	if (outcome === 'success') {
		request.resolve(items);
	} else {
		request.reject(new Error('Request failed'));
	}
}

beforeEach(() => {
	requests = [];
	vi.mocked(misskeyApi).mockReset();
	vi.mocked(misskeyApi).mockImplementation((_endpoint, _data, _token, signal, options) => new Promise((resolve, reject) => {
		requests.push({ resolve, reject, signal, options });
	}));
});

describe('Paginator request generations', () => {
	test('records one continuous cached outage with manual retry outcomes, skipping discarded requests', async () => {
		const paginator = new Paginator('notes/timeline', { useShallowRef: true });
		const counter = vi.spyOn(telemetry, 'recordTelemetryCounter');
		const histogram = vi.spyOn(telemetry, 'recordTelemetryHistogram');
		const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
		try {
			paginator.hydrateFromSnapshot(notes(100), { canFetchOlder: false, rawOldestCursor: '0100' });
			const catchUp = async () => { await paginator.catchUpFromSnapshot({ atTopAtCommit: () => true }); };
			const start = catchUp();
			requests.at(-1)!.reject(new Error('offline'));
			await start;
			now.mockReturnValue(1500);
			const failed = paginator.timelineTelemetry!.retry(catchUp);
			requests.at(-1)!.reject(new Error('offline'));
			await failed;
			now.mockReturnValue(3500);
			const recovered = paginator.timelineTelemetry!.retry(catchUp);
			requests.at(-1)!.resolve(notes(101));
			await recovered;
			const discarded = paginator.timelineTelemetry!.retry(catchUp);
			paginator.dispose();
			requests.at(-1)!.reject(new Error('aborted'));
			await discarded;
			expect(counter.mock.calls).toEqual([
				['tl_sync_fail', 'global'], ['tl_cache_fallback', 'global'], ['tl_retry_fail', 'global'], ['tl_retry_ok', 'global'],
			]);
			expect(histogram).toHaveBeenCalledExactlyOnceWith('tl_sync_recover_ms', 'global', 2500);
		} finally {
			now.mockRestore();
			counter.mockRestore();
			histogram.mockRestore();
		}
	});

	test('aborts requests from the previous generation without aborting or failing the replacement', async () => {
		const paginator = new Paginator('notes/timeline', { useShallowRef: true });
		await initialize(paginator);
		const initialSignal = requests[0].signal!;
		const olderLoad = paginator.fetchOlder();
		const olderRequest = requests.at(-1)!;
		const newerLoad = paginator.fetchNewer({ toQueue: true });
		const newerRequest = requests.at(-1)!;
		const olderSignal = olderRequest.signal!;
		expect(newerRequest.signal).toBe(initialSignal);
		expect(olderSignal).not.toBe(initialSignal);
		olderSignal.addEventListener('abort', () => {
			olderRequest.reject(new Error('Request aborted'));
		});
		initialSignal.addEventListener('abort', () => {
			newerRequest.reject(new Error('Request aborted'));
		});

		const replacementLoad = paginator.reload();
		const replacement = requests.at(-1)!;
		expect(initialSignal.aborted).toBe(true);
		expect(olderSignal.aborted).toBe(true);
		expect(replacement.signal).not.toBe(initialSignal);
		expect(replacement.signal!.aborted).toBe(false);
		await Promise.all([olderLoad, newerLoad]);
		expect(paginator.fetching.value).toBe(true);
		expect(paginator.fetchingOlder.value).toBe(false);
		expect(paginator.fetchingNewer.value).toBe(false);
		expect(paginator.error.value).toBe(false);
		expect(paginator.items.value).toEqual([]);

		replacement.resolve(notes(200));
		await replacementLoad;
		expect(paginator.items.value.map(item => item.id)).toEqual(['0200']);
		expect(paginator.error.value).toBe(false);
	});

	test.each(['success', 'failure'] as const)('ignores an obsolete initial request %s while the replacement loads', async (outcome) => {
		const paginator = new Paginator('notes/timeline', { useShallowRef: true });
		const firstLoad = paginator.init();
		const obsolete = requests[0];
		const replacementLoad = paginator.reload();

		finish(obsolete, outcome, notes(1));
		await firstLoad;
		expect(paginator.items.value).toEqual([]);
		expect(paginator.fetching.value).toBe(true);
		expect(paginator.error.value).toBe(false);

		requests[1].resolve(notes(200));
		await replacementLoad;
		expect(paginator.items.value.map(item => item.id)).toEqual(['0200']);
		expect(paginator.fetching.value).toBe(false);
	});

	test.each(['success', 'failure'] as const)('ignores an obsolete initial request %s after the replacement completes', async (outcome) => {
		const paginator = new Paginator('notes/timeline', { useShallowRef: true });
		const firstLoad = paginator.init();
		const obsolete = requests[0];
		await initialize(paginator, notes(200));

		finish(obsolete, outcome, notes(1));
		await firstLoad;
		expect(paginator.items.value.map(item => item.id)).toEqual(['0200']);
		expect(paginator.fetching.value).toBe(false);
		expect(paginator.error.value).toBe(false);
		expect(paginator.canFetchOlder.value).toBe(true);
	});

	test.each([
		['older', 'success'],
		['older', 'failure'],
		['newer', 'success'],
		['newer', 'failure'],
	] as const)('keeps current pagination flags and data after an obsolete %s request %s', async (direction, outcome) => {
		const paginator = new Paginator('notes/timeline', { useShallowRef: true });
		const fetchPage = () => direction === 'older' ? paginator.fetchOlder() : paginator.fetchNewer({ toQueue: true });
		await initialize(paginator);
		const obsoleteLoad = fetchPage();
		const obsolete = requests.at(-1)!;
		await initialize(paginator, notes(200));

		const currentLoad = fetchPage();
		const current = requests.at(-1)!;
		expect(current).not.toBe(obsolete);
		finish(obsolete, outcome, notes(1));
		await obsoleteLoad;

		expect(paginator.items.value.map(item => item.id)).toEqual(['0200']);
		expect(paginator.queuedAheadItemsCount.value).toBe(0);
		expect((direction === 'older' ? paginator.fetchingOlder : paginator.fetchingNewer).value).toBe(true);
		expect(paginator.canFetchOlder.value).toBe(true);
		expect(paginator.error.value).toBe(false);

		current.resolve(notes(direction === 'older' ? 199 : 201));
		await currentLoad;
		expect((direction === 'older' ? paginator.fetchingOlder : paginator.fetchingNewer).value).toBe(false);
		if (direction === 'older') {
			expect(paginator.items.value.map(item => item.id)).toEqual(['0200', '0199']);
		} else {
			expect(paginator.queuedAheadItemsCount.value).toBe(1);
			paginator.releaseQueue();
			expect(paginator.items.value.map(item => item.id)).toEqual(['0201', '0200']);
		}
	});
});

describe('Paginator new items', () => {
	test('shares the pending fetch and lets every caller await its completion', async () => {
		const paginator = new Paginator('notes/timeline', {});
		await initialize(paginator);
		const first = paginator.fetchNewer({ toQueue: true });
		const second = paginator.fetchNewer({ toQueue: true });
		expect(second).toBe(first);
		expect(requests).toHaveLength(2);
		expect(paginator.fetchingNewer.value).toBe(true);

		requests[1].resolve(notes(200));
		await Promise.all([first, second]);
		expect(paginator.fetchingNewer.value).toBe(false);
		expect(paginator.queuedAheadItemsCount.value).toBe(1);
	});

	test('skips new-page requests during initialization and allows retries after a failed new-page request', async () => {
		const paginator = new Paginator('notes/timeline', {});
		const initialLoad = paginator.init();
		await paginator.fetchNewer();
		expect(requests).toHaveLength(1);
		requests[0].resolve(notes(100));
		await initialLoad;

		const failedLoad = paginator.fetchNewer();
		requests[1].reject(new Error('Request failed'));
		await failedLoad;
		expect(paginator.fetchingNewer.value).toBe(false);
		const retry = paginator.fetchNewer();
		requests[2].resolve(notes(101));
		await retry;
		expect(paginator.items.value.map(item => item.id)).toEqual(['0101', '0100']);
	});

	test('deduplicates queue batches, streaming items and already displayed items', async () => {
		const paginator = new Paginator('notes/timeline', { useShallowRef: true });
		await initialize(paginator, notes(100));
		paginator.enqueue(notes(101)[0]);
		paginator.enqueue(notes(101)[0]);
		paginator.enqueue(notes(100)[0]);
		const loading = paginator.fetchNewer({ toQueue: true });
		requests.at(-1)!.resolve([...notes(100, 3), ...notes(102)]);
		await loading;
		expect(paginator.queuedAheadItemsCount.value).toBe(2);
		paginator.releaseQueue();
		expect(paginator.items.value.map(item => item.id)).toEqual(['0102', '0101', '0100']);
		expect(paginator.queuedAheadItemsCount.value).toBe(0);
	});

	test.each(['newest', 'oldest'] as const)('deduplicates overlapping pages in %s order without trimming', async (order) => {
		const paginator = new Paginator('notes/timeline', { order, useShallowRef: true });
		await initialize(paginator, notes(100, 30));
		const loading = paginator.fetchNewer();
		requests.at(-1)!.resolve([...notes(129, 3), ...notes(131)]);
		await loading;
		expect(paginator.items.value).toHaveLength(32);
		expect(new Set(paginator.items.value.map(item => item.id)).size).toBe(32);
	});
});

describe('Paginator streaming trim', () => {
	test('keeps only the latest 30 items when the streaming caller opts into trimming', async () => {
		const paginator = new Paginator('notes/timeline', { useShallowRef: true });
		await initialize(paginator);
		for (let i = 0; i < 3; i++) {
			const loading = paginator.fetchNewer({ trim: true });
			requests.at(-1)!.resolve(notes(115 + i * 15, 15));
			await loading;
		}
		expect(paginator.items.value.map(item => item.id)).toEqual(notes(130, 30).toReversed().map(item => item.id));
		expect(paginator.canFetchOlder.value).toBe(true);
	});

	test('queues the response if the reader moves away from the top during the request', async () => {
		const paginator = new Paginator('notes/timeline', { useShallowRef: true });
		await initialize(paginator, notes(100, 45).toReversed());
		let readingOlderItems = false;
		const loading = paginator.fetchNewer({ toQueue: () => readingOlderItems, trim: true });
		readingOlderItems = true;
		requests.at(-1)!.resolve(notes(145, 15));
		await loading;

		expect(paginator.items.value.map(item => item.id)).toEqual(notes(100, 45).toReversed().map(item => item.id));
		expect(paginator.queuedAheadItemsCount.value).toBe(15);
	});
});

describe('Paginator softReload and dispose', () => {
	test('keeps existing items visible while refreshing and replaces them atomically on resolve', async () => {
		const paginator = new Paginator('notes/timeline', { useShallowRef: true });
		await initialize(paginator, notes(100, 3).toReversed());

		paginator.fetchOlderFailed.value = true;
		const refreshLoad = paginator.softReload();
		expect(paginator.refreshing.value).toBe(true);
		expect(paginator.fetching.value).toBe(false);
		expect(paginator.items.value.map(item => item.id)).toEqual(['0102', '0101', '0100']);

		requests.at(-1)!.resolve(notes(200, 2).toReversed());
		await refreshLoad;
		expect(paginator.refreshing.value).toBe(false);
		expect(paginator.error.value).toBe(false);
		expect(paginator.fetchOlderFailed.value).toBe(false);
		expect(paginator.items.value.map(item => item.id)).toEqual(['0201', '0200']);
	});

	test('preserves cached items when softReload fails', async () => {
		const paginator = new Paginator('notes/timeline', { useShallowRef: true });
		await initialize(paginator, notes(100, 2).toReversed());

		paginator.fetchOlderFailed.value = true;
		const refreshLoad = paginator.softReload();
		requests.at(-1)!.reject(new Error('Network timeout'));
		await refreshLoad;

		expect(paginator.refreshing.value).toBe(false);
		expect(paginator.error.value).toBe(false);
		expect(paginator.fetchOlderFailed.value).toBe(true);
		expect(paginator.items.value.map(item => item.id)).toEqual(['0101', '0100']);
	});

	test('aborts in-flight request when dispose is called', async () => {
		const paginator = new Paginator('notes/timeline', { useShallowRef: true });
		const initLoad = paginator.init();
		const signal = requests[0].signal!;
		expect(signal.aborted).toBe(false);

		paginator.dispose();
		expect(signal.aborted).toBe(true);
		expect(paginator.fetching.value).toBe(false);
		requests[0].resolve(notes(300));
		await initLoad;
		expect(paginator.items.value).toEqual([]);
	});

	test('drops stale in-flight fetchOlder after releaseQueue trims tail to 30 so next page has zero gap', async () => {
		const paginator = new Paginator('notes/timeline', { useShallowRef: true });
		await initialize(paginator, notes(51, 50).toReversed());

		const staleOlder = paginator.fetchOlder();
		const staleReq = requests.at(-1)!;
		paginator.enqueue(notes(101)[0]);
		paginator.releaseQueue();
		expect(paginator.items.value).toHaveLength(30);
		expect(paginator.items.value[0].id).toBe('0101');
		expect(paginator.items.value.at(-1)!.id).toBe('0072');

		staleReq.resolve(notes(21, 30).toReversed());
		await staleOlder;
		expect(paginator.items.value).toHaveLength(30);
		expect(paginator.items.value.at(-1)!.id).toBe('0072');

		const freshOlder = paginator.fetchOlder();
		expect(vi.mocked(misskeyApi)).toHaveBeenLastCalledWith(
			'notes/timeline',
			expect.objectContaining({ untilId: '0072' }),
			undefined,
			expect.any(AbortSignal),
		);
		requests.at(-1)!.resolve(notes(42, 30).toReversed());
		await freshOlder;
		expect(paginator.items.value[29].id).toBe('0072');
		expect(paginator.items.value[30].id).toBe('0071');
	});

	test('uses actual configured limit instead of FIRST_FETCH_LIMIT for canFetchDetection=limit', async () => {
		const paginator = new Paginator('drive/files', {
			limit: 30,
			canFetchDetection: 'limit',
		});
		await initialize(paginator, notes(100, 20).toReversed());
		expect(paginator.canFetchOlder.value).toBe(false);
	});

	test('recreates AbortController in cancelPending so fetchOlder works after restoreHistorySnapshot', async () => {
		const paginator = new Paginator('notes/timeline', { useShallowRef: true });
		await initialize(paginator, notes(100, 5).toReversed());
		const snapshot = paginator.exportHistorySnapshot()!;
		expect(snapshot).not.toBeNull();

		const restored = paginator.restoreHistorySnapshot(snapshot);
		expect(restored).toBe(true);

		const olderLoad = paginator.fetchOlder();
		const req = requests.at(-1)!;
		expect(req.signal?.aborted).toBe(false);
		req.resolve(notes(90, 2).toReversed());
		await olderLoad;
		expect(paginator.items.value.map((x) => x.id)).toContain('0091');
	});

	test('enforces allowlist, warms MFM cache, filters deleted notes, and consumes settled prefetch without duplicate fetch', async () => {
		clearMfmAstCachesForTest();
		const notifPaginator = new Paginator('i/notifications', { useShallowRef: true });
		await initialize(notifPaginator, notes(100, 2).toReversed());
		expect(notifPaginator.canSpeculativePrefetchOlder()).toBe(false);

		const antennaPaginator = new Paginator('antennas/notes', {
			params: { antennaId: 'a1' },
			useShallowRef: true,
		});
		await initialize(antennaPaginator, notes(100, 2).toReversed());
		expect(antennaPaginator.canSpeculativePrefetchOlder()).toBe(false);

		const cpuJobs: Array<() => void> = [];
		const paginator = new Paginator('notes/timeline', {
			useShallowRef: true,
			warmup: {
				enqueue: (spec) => {
					void spec.run(new AbortController().signal);
				},
				cancelGroup: () => {},
				enqueueChunkedCpu: (spec) => {
					cpuJobs.push(() => {
						for (const item of spec.items) spec.processItem(item);
					});
				},
			},
		});
		await initialize(paginator, notes(100, 5).toReversed());
		expect(paginator.canSpeculativePrefetchOlder()).toBe(true);

		const countBeforePrefetch = requests.length;
		paginator.prefetchOlder();
		expect(requests).toHaveLength(countBeforePrefetch + 1);
		expect(requests.at(-1)!.options).toEqual({ silent: true, priority: 'low' });

		requests.at(-1)!.resolve([
			{ ...notes(95)[0], text: 'prefetched **hello**' },
			{ ...notes(94)[0], text: 'deleted before commit' },
		]);
		await Promise.resolve();
		await Promise.resolve();
		expect(cpuJobs).toHaveLength(1);
		cpuJobs[0]();
		expect(parseMfmCached('prefetched **hello**').length).toBeGreaterThan(0);

		globalEvents.emit('noteDeleted', '0094');
		const countBeforeConsume = requests.length;
		await paginator.fetchOlder();
		expect(requests).toHaveLength(countBeforeConsume);
		expect(paginator.items.value.map((x) => x.id)).toContain('0095');
		expect(paginator.items.value.map((x) => x.id)).not.toContain('0094');
		paginator.dispose();
	});

	test('applies 11s initial budget only to timeline feed init, leaving softReload, fetchOlder, and non-timeline endpoints unchanged', async () => {
		const timelinePaginator = new Paginator('notes/timeline', { useShallowRef: true });
		const initLoad = timelinePaginator.init();
		expect(requests.at(-1)!.options).toEqual({
			timeoutMs: 11_000,
			maxRetries: 1,
			maxTransportRetries: 1,
		});
		requests.at(-1)!.resolve(notes(100, 15).toReversed());
		await initLoad;

		const softReloadLoad = timelinePaginator.softReload();
		expect(requests.at(-1)!.options).toBeUndefined();
		requests.at(-1)!.resolve(notes(120, 15).toReversed());
		await softReloadLoad;

		const olderLoad = timelinePaginator.fetchOlder();
		expect(requests.at(-1)!.options).toBeUndefined();
		requests.at(-1)!.resolve(notes(80, 15).toReversed());
		await olderLoad;

		const bgInit = timelinePaginator.init({ background: true });
		expect(requests.at(-1)!.options).toEqual({
			silent: true,
			priority: 'low',
			timeoutMs: 11_000,
			maxRetries: 0,
			maxTransportRetries: 0,
		});
		requests.at(-1)!.resolve(notes(100, 15).toReversed());
		await bgInit;
		timelinePaginator.dispose();

		const notificationsPaginator = new Paginator('i/notifications', { useShallowRef: true });
		const notifInit = notificationsPaginator.init();
		expect(requests.at(-1)!.options).toBeUndefined();
		requests.at(-1)!.resolve([]);
		await notifInit;
		notificationsPaginator.dispose();
	});

	test('joins an in-flight prefetchOlder request and invalidates prefetch when tail trims or reloads', async () => {
		let cancelCount = 0;
		const paginator = new Paginator('notes/timeline', {
			useShallowRef: true,
			warmup: {
				enqueue: (spec) => {
					void spec.run(new AbortController().signal);
				},
				cancelGroup: () => {
					cancelCount += 1;
				},
			},
		});
		await initialize(paginator, notes(51, 30).toReversed());

		paginator.prefetchOlder();
		const prefetchReq = requests.at(-1)!;
		const countAfterPrefetch = requests.length;

		const olderLoad = paginator.fetchOlder();
		expect(requests).toHaveLength(countAfterPrefetch);
		expect(prefetchReq.signal?.aborted).toBe(false);
		prefetchReq.resolve(notes(49, 2).toReversed());
		await olderLoad;
		expect(paginator.items.value.map((x) => x.id)).toContain('0050');

		paginator.prefetchOlder();
		const stalePrefetch = requests.at(-1)!;
		paginator.enqueue(notes(200)[0]);
		paginator.releaseQueue();
		expect(stalePrefetch.signal?.aborted).toBe(true);
		expect(cancelCount).toBeGreaterThan(0);
		paginator.dispose();
	});

	test('isolates prefetch task cancellation across numeric ID prefixes and strips deleted nested reply/renote bodies', async () => {
		const { createWarmupScheduler } = await import('@@/js/warmup-scheduler.js');
		const scheduler = createWarmupScheduler({
			initialDelayMs: 0,
			defaultInterTaskDelayMs: 0,
			idleCallbackTimeoutMs: 0,
		});
		const adapter = {
			enqueue: scheduler.enqueue,
			cancel: scheduler.cancel,
			cancelGroup: scheduler.cancelGroup,
		};
		const instances = Array.from({ length: 10 }, () => new Paginator('notes/timeline', {
			useShallowRef: true,
			warmup: adapter,
		}));
		for (const p of instances) {
			await initialize(p, notes(100, 3).toReversed());
		}

		instances[0]!.prefetchOlder();
		instances[9]!.prefetchOlder();
		instances[0]!.cancelPrefetchedOlder();

		expect(instances[9]!.canSpeculativePrefetchOlder()).toBe(true);
		await Promise.resolve();
		await Promise.resolve();

		globalEvents.emit('noteDeleted', '0080');
		const quotedWithDeletedReply = {
			...notes(90)[0],
			replyId: '0080',
			reply: { ...notes(80)[0], text: 'deleted reply' },
			renoteId: '0081',
			renote: {
				...notes(81)[0],
				text: 'quote wrapper',
				renoteId: '0080',
				renote: { ...notes(80)[0], text: 'deep deleted' },
			},
			poll: { choices: [] },
		} as unknown as Note;

		const directWarmup = new Paginator('notes/timeline', {
			useShallowRef: true,
			warmup: {
				enqueue: (spec) => {
					void spec.run(new AbortController().signal);
				},
				cancelGroup: () => {},
			},
		});
		await initialize(directWarmup, notes(100, 3).toReversed());
		directWarmup.prefetchOlder();
		requests.at(-1)!.resolve([quotedWithDeletedReply]);
		await Promise.resolve();
		await Promise.resolve();
		globalEvents.emit('noteDeleted', '0080');
		await directWarmup.fetchOlder();

		const kept = directWarmup.items.value.find((item) => item.id === '0090') as Note | undefined;
		expect(kept).toBeDefined();
		expect(kept?.reply).toBeUndefined();
		expect((kept?.renote as unknown as { renote?: unknown })?.renote).toBeUndefined();

		directWarmup.prefetchOlder();
		const joinedReq = requests.at(-1)!;
		const reqCountAfterJoinStart = requests.length;
		const joinedLoad = directWarmup.fetchOlder();
		directWarmup.cancelPrefetchedOlder();
		expect(joinedReq.signal?.aborted).toBe(false);
		joinedReq.resolve(notes(85, 2).toReversed());
		await joinedLoad;
		expect(requests).toHaveLength(reqCountAfterJoinStart);

		for (const p of instances) p.dispose();
		directWarmup.dispose();
		scheduler.dispose();
	});

	test('softReload with preserveLiveItems drops muted or deleted pre-refresh items while keeping post-request live arrivals', async () => {
		const paginator = new Paginator('notes/user-list-timeline', {
			params: { listId: 'l-1' },
			useShallowRef: true,
		});
		await initialize(paginator, [notes(200)[0]!, notes(100)[0]!]);
		expect(paginator.items.value.map((x) => x.id)).toEqual(['0200', '0100']);

		const reloadWithRemaining = paginator.softReload({ preserveLiveItems: true });
		paginator.unshiftItems([notes(300)[0]!]);
		requests.at(-1)!.resolve([notes(100)[0]!]);
		await reloadWithRemaining;

		expect(paginator.items.value.map((x) => x.id)).toEqual(['0300', '0100']);

		const reloadToEmpty = paginator.softReload({ preserveLiveItems: true });
		requests.at(-1)!.resolve([]);
		await reloadToEmpty;

		expect(paginator.items.value).toEqual([]);
		paginator.dispose();

		const defaultInitPaginator = new Paginator('notes/timeline', { useShallowRef: true });
		const initPromise = defaultInitPaginator.init();
		defaultInitPaginator.unshiftItems([notes(101)[0]!]);
		defaultInitPaginator.enqueue(notes(102)[0]!);
		requests.at(-1)!.resolve([notes(100)[0]!]);
		await initPromise;

		expect(defaultInitPaginator.items.value.map((x) => x.id)).toEqual(['0101', '0100']);
		expect(defaultInitPaginator.queuedAheadItemsCount.value).toBe(1);
		defaultInitPaginator.releaseQueue();
		expect(defaultInitPaginator.items.value.map((x) => x.id)).toEqual(['0102', '0101', '0100']);
		defaultInitPaginator.dispose();
	});

	test('P1-5: defaults Paginator items to shallowRef while allowing explicit useShallowRef false', async () => {
		const defaultPag = new Paginator('notes/timeline', {});
		await initialize(defaultPag, [notes(10)[0]!]);
		expect(isShallow(defaultPag.items)).toBe(true);
		expect(isReactive(defaultPag.items.value[0])).toBe(false);
		defaultPag.dispose();

		const deepPag = new Paginator('notes/timeline', { useShallowRef: false });
		await initialize(deepPag, [notes(11)[0]!]);
		expect(isShallow(deepPag.items)).toBe(false);
		expect(isReactive(deepPag.items.value[0])).toBe(true);
		deepPag.dispose();
	});
});
