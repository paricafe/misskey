/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref, shallowRef, triggerRef } from 'vue';
import * as Misskey from 'misskey-js';
import { CursorWindowCore } from '@@/js/cursor-window.js';
import { hasMfmCached, seedSpeculativeMfmAstBatch, warmMfmCached } from '@@/js/mfm-renderer.js';
import { getSharedOffthreadComputeClient } from '@@/js/offthread-compute-client.js';
import {
	TIMELINE_SNAPSHOT_CATCHUP_LIMIT,
	reconcileTimelineSnapshotCatchUp,
} from '@@/js/timeline-snapshot-cache.js';
import type { StagedGapPage } from '@@/js/timeline-snapshot-cache.js';
import {
	extractSpeculativeNoteMfmTexts,
	isSpeculativeOlderNoteEndpoint,
} from '@@/js/speculative-note-endpoints.js';
import type { ChunkedCpuJobSpec, WarmupTaskSpec } from '@@/js/warmup-scheduler.js';
import type { ComputedRef, Ref, ShallowRef, UnwrapRef } from 'vue';
import { globalEvents } from '@/events.js';
import { $i } from '@/i.js';
import type { JsonLike } from '@/utility/deep-equal.js';
import type { ClassicHistoryPaginatorSnapshot } from '@/utility/history-scroll-store.js';
import { cloneJsonLike, deepEqual } from '@/utility/deep-equal.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { consumeClassicBootTimelinePrefetch } from '@/utility/boot-timeline-prefetch.js';
import {
	cancelFrontendWarmup,
	cancelFrontendWarmupGroup,
	enqueueFrontendChunkedCpu,
	enqueueFrontendWarmup,
} from '@/utility/route-warmup.js';

const MAX_ITEMS = 30;
const MAX_QUEUE_ITEMS = 100;
const FIRST_FETCH_LIMIT = 15;
const SECOND_FETCH_LIMIT = 30;
const MAX_CATCH_UP_PAGES = Math.ceil(MAX_QUEUE_ITEMS / SECOND_FETCH_LIMIT);
let nextPaginatorWarmupId = 0;

export type PaginatorWarmupAdapter = {
	enqueue: (spec: WarmupTaskSpec) => void;
	cancel?: (id: string) => void;
	cancelGroup: (groupPrefix: string) => void;
	enqueueChunkedCpu?: <U>(spec: ChunkedCpuJobSpec<U>) => void;
	warmupMfmTexts?: (id: string, texts: readonly string[]) => void;
};

type PrefetchedOlderSlot<T> = {
	key: string;
	untilId: string;
	generation: number;
	olderEpoch: number;
	controller: AbortController;
	settled: boolean;
	inFlightStarted: boolean;
	joinedByForeground: boolean;
	abortedByLifecycle: boolean;
	result: T[] | null;
	promise: Promise<T[] | null> | null;
	deletedIds: Set<string>;
	cleanup: () => void;
};

type NoteLikeShape = {
	id?: string;
	renoteId?: string | null;
	replyId?: string | null;
	text?: string | null;
	cw?: string | null;
	fileIds?: unknown[] | null;
	poll?: unknown;
	renote?: NoteLikeShape | null;
	reply?: NoteLikeShape | null;
};

function isPureRenoteLike(noteLike: NoteLikeShape): boolean {
	return Boolean(noteLike.renoteId)
		&& !noteLike.text
		&& !noteLike.cw
		&& !noteLike.replyId
		&& !noteLike.poll
		&& !(noteLike.fileIds && noteLike.fileIds.length > 0);
}

function sanitizeNestedNote(
	node: NoteLikeShape,
	deletedIds: ReadonlySet<string>,
	depth: number,
): NoteLikeShape | undefined {
	if (depth > 4) return node;
	if (node.id != null && deletedIds.has(node.id)) return undefined;
	if (isPureRenoteLike(node) && deletedIds.has(node.renoteId!)) return undefined;
	let nextRenote = node.renote;
	let nextReply = node.reply;
	let changed = false;
	if (node.renote && typeof node.renote === 'object') {
		const sanitizedRenote = sanitizeNestedNote(node.renote, deletedIds, depth + 1);
		if (sanitizedRenote !== node.renote) {
			nextRenote = sanitizedRenote;
			changed = true;
		}
	}
	if (node.reply && typeof node.reply === 'object') {
		const sanitizedReply = sanitizeNestedNote(node.reply, deletedIds, depth + 1);
		if (sanitizedReply !== node.reply) {
			nextReply = sanitizedReply;
			changed = true;
		}
	}
	if (!changed) return node;
	return {
		...node,
		renote: nextRenote,
		reply: nextReply,
	};
}

function filterDeletedNoteItems<T extends MisskeyEntity>(items: readonly T[], deletedIds: ReadonlySet<string>): T[] {
	if (deletedIds.size === 0) return [...items];
	const out: T[] = [];
	for (let i = 0; i < items.length; i++) {
		const item = items[i]!;
		const sanitized = sanitizeNestedNote(item as unknown as NoteLikeShape, deletedIds, 0);
		if (sanitized !== undefined) {
			out.push(sanitized as T);
		}
	}
	return out;
}

export type MisskeyEntity = {
	id: string;
	createdAt: string;
	_shouldInsertAd_?: boolean;
};

type AbsEndpointType = {
	req: unknown;
	res: unknown;
};

type FilterByEpRes<E extends Record<string, AbsEndpointType>> = {
	[K in keyof E]: E[K]['res'] extends Array<{ id: string }> ? K : never
}[keyof E];
export type PaginatorCompatibleEndpointPaths = FilterByEpRes<Misskey.Endpoints>;
export type PaginatorCompatibleEndpoints = {
	[K in PaginatorCompatibleEndpointPaths]: Misskey.Endpoints[K];
};

export type ExtractorFunction<P extends IPaginator, T> = (item: UnwrapRef<P['items']>[number]) => T;

type FetchNewerOptions = {
	catchUp?: boolean;
	toQueue?: boolean | (() => boolean);
	trim?: boolean;
};

function newestFirst(a: MisskeyEntity, b: MisskeyEntity): number {
	return a.id === b.id ? 0 : a.id > b.id ? -1 : 1;
}

function filterUniqueNewItems<T extends MisskeyEntity>(
	items: T[],
	primaryIds: Set<string>,
	secondaryIds?: Set<string>,
): T[] {
	const unique: T[] = [];
	const batchSeen = new Set<string>();
	for (let i = 0; i < items.length; i++) {
		const item = items[i];
		if (primaryIds.has(item.id) || (secondaryIds?.has(item.id) ?? false) || batchSeen.has(item.id)) {
			continue;
		}
		batchSeen.add(item.id);
		unique.push(item);
	}
	return unique;
}

export interface IPaginator<T = unknown, _T = T & MisskeyEntity> {
	items: Ref<_T[]> | ShallowRef<_T[]>;
	queuedAheadItemsCount: Ref<number>;
	fetching: Ref<boolean>;
	fetchingOlder: Ref<boolean>;
	fetchingNewer: Ref<boolean>;
	refreshing: Ref<boolean>;
	canFetchOlder: Ref<boolean>;
	canFetchNewer: Ref<boolean>;
	canSearch: boolean;
	error: Ref<boolean>;
	lastErrorHttpStatus?: number | null;
	fetchOlderFailed: Ref<boolean>;
	fetchNewerFailed?: Ref<boolean>;
	computedParams: ComputedRef<Misskey.Endpoints[PaginatorCompatibleEndpointPaths]['req'] | null | undefined> | null;
	initialId: MisskeyEntity['id'] | null;
	initialDate: number | null;
	initialDirection: 'newer' | 'older';
	noPaging: boolean;
	searchQuery: Ref<null | string>;
	order: Ref<'newest' | 'oldest'>;

	init(options?: { background?: boolean; silent?: boolean; preserveLiveItems?: boolean }): Promise<void>;
	reload(): Promise<void>;
	softReload(options?: {
		background?: boolean;
		silent?: boolean;
		preserveLiveItems?: boolean;
		onAuthError?: (status: 401 | 403) => void;
	}): Promise<boolean | void>;
	fetchOlder(): Promise<void>;
	fetchNewer(options?: FetchNewerOptions): Promise<void>;
	trim(trigger?: boolean): void;
	unshiftItems(newItems: (_T)[], trim?: boolean): void;
	pushItems(oldItems: (_T)[]): void;
	prepend(item: _T): void;
	enqueue(item: _T): void;
	releaseQueue(): void;
	removeItem(id: string): void;
	updateItem(id: string, updater: (item: _T) => _T): void;
	cancelPending?(): void;
	clear?(): void;
	dispose?(): void;
	canSpeculativePrefetchOlder?(): boolean;
	prefetchOlder?(): void;
	cancelPrefetchedOlder?(): void;
	getHistorySlotKey?(): string;
	exportHistorySnapshot?(): ClassicHistoryPaginatorSnapshot | null;
	restoreHistorySnapshot?(snapshot: ClassicHistoryPaginatorSnapshot): boolean;
	resetForFreshHistoryEntry?(): Promise<void>;
	hasStagedGapPage?(): boolean;
	hydrateFromSnapshot?(notes: _T[], options: { canFetchOlder: boolean; rawOldestCursor: string | null }): void;
	catchUpFromSnapshot?(options: {
		atTopAtCommit: () => boolean;
		onAuthError?: (status: 401 | 403) => void;
		onReconciled?: (items: _T[], canFetchOlder: boolean, rawOldestCursor: string | null) => void;
		onStagedGapReleased?: (items: _T[], canFetchOlder: boolean, rawOldestCursor: string | null) => void;
	}): Promise<boolean>;
}

export class Paginator<
	Endpoint extends PaginatorCompatibleEndpointPaths,
	E extends PaginatorCompatibleEndpoints[Endpoint] = PaginatorCompatibleEndpoints[Endpoint],
	T extends E['res'][number] & MisskeyEntity = E['res'][number] & MisskeyEntity,
	SRef extends boolean = false,
> implements IPaginator {
	public items: SRef extends true ? ShallowRef<T[]> : Ref<T[]>;

	public queuedAheadItemsCount = ref(0);
	public fetching = ref(true);
	public fetchingOlder = ref(false);
	public fetchingNewer = ref(false);
	public refreshing = ref(false);
	public canFetchOlder = ref(false);
	public canFetchNewer = ref(false);
	public canSearch = false;
	public error = ref(false);
	public lastErrorHttpStatus: number | null = null;
	public fetchOlderFailed = ref(false);
	public fetchNewerFailed = ref(false);
	private endpoint: Endpoint;
	private limit: number;
	private params: E['req'] | (() => E['req']);
	public computedParams: ComputedRef<E['req'] | null | undefined> | null;
	public initialId: MisskeyEntity['id'] | null = null;
	public initialDate: number | null = null;

	public initialDirection: 'newer' | 'older';
	private readonly configuredOrder: 'newest' | 'oldest';
	private readonly configuredInitialId: MisskeyEntity['id'] | null;
	private readonly configuredInitialDate: number | null;
	private readonly configuredInitialDirection: 'newer' | 'older';

	private offsetMode: boolean;
	public noPaging: boolean;
	public searchQuery = ref<null | string>('');
	private searchParamName: keyof E['req'] | 'search';
	private canFetchDetection: 'safe' | 'limit' | null = null;
	private aheadQueue: T[] = [];
	private sortQueueById = false;
	private itemIds = new Set<string>();
	private aheadIds = new Set<string>();
	private useShallowRef: SRef;
	private requestGeneration = 0;
	private cursorCore = new CursorWindowCore();
	private retrySinceId: string | undefined;
	private requestController = new AbortController();
	private fetchNewerPromise: Promise<void> | null = null;
	private disposed = false;
	private readonly prefetchTaskId = `page:older:classic:${++nextPaginatorWarmupId}`;
	private readonly prefetchTaskGroup = `${this.prefetchTaskId}:`;
	private readonly warmup: PaginatorWarmupAdapter;
	private readonly initialItemsConsumer?: (req: E['req']) => T[] | Promise<T[]> | null;
	private hasAttemptedInitialSeed = false;
	private prefetchedOlder: PrefetchedOlderSlot<T> | null = null;
	private stagedGapPage: StagedGapPage<T> | null = null;
	private hydratedCeilingId: string | null = null;
	private hydratedIds: Set<string> | null = null;
	private lastCommittedGeneration = -1;
	private onStagedGapReleased: ((items: T[], canFetchOlder: boolean, rawOldestCursor: string | null) => void) | null = null;

	public order: Ref<'newest' | 'oldest'>;

	constructor(endpoint: Endpoint, props: {
		limit?: number;
		params?: E['req'] | (() => E['req']);
		computedParams?: ComputedRef<E['req'] | null | undefined>;

		noPaging?: boolean;

		offsetMode?: boolean;

		initialId?: MisskeyEntity['id'];
		initialDate?: number | null;
		initialDirection?: 'newer' | 'older';

		order?: 'newest' | 'oldest';

		canFetchDetection?: 'safe' | 'limit';

		useShallowRef?: SRef;

		canSearch?: boolean;
		searchParamName?: keyof E['req'];
		warmup?: PaginatorWarmupAdapter;
		initialItemsConsumer?: (req: E['req']) => T[] | Promise<T[]> | null;
	}) {
		this.endpoint = endpoint;
		this.initialItemsConsumer = props.initialItemsConsumer;
		this.warmup = props.warmup ?? {
			enqueue: enqueueFrontendWarmup,
			cancel: cancelFrontendWarmup,
			cancelGroup: cancelFrontendWarmupGroup,
			warmupMfmTexts: (id, texts) => {
				const client = getSharedOffthreadComputeClient();
				if (!client.canUseWorker()) {
					enqueueFrontendChunkedCpu({
						id,
						group: 'prep:mfm',
						priority: 1,
						sliceBudgetMs: 5,
						items: texts,
						processItem: (text) => warmMfmCached(text, false),
					});
					return;
				}
				enqueueFrontendWarmup({
					id,
					group: 'prep:mfm',
					lane: 'idle',
					priority: 1,
					mode: 'repeatable',
					resource: 'cpu',
					run: async (signal) => {
						if (signal.aborted) return;
						const items = texts
							.filter((text) => !hasMfmCached(text, false))
							.map((text) => ({ mode: 'full' as const, text }));
						if (items.length === 0) return;
						const results = await client.parseMfmBatch(items, { allowMainThreadFallback: false });
						if (!signal.aborted && results.length > 0) {
							seedSpeculativeMfmAstBatch(results);
						}
					},
				});
			},
		};
		this.useShallowRef = (props.useShallowRef ?? false) as SRef;
		if (this.useShallowRef) {
			this.items = shallowRef<T[]>([]);
		} else {
			this.items = ref<T[]>([]) as Ref<T[]>;
		}

		this.limit = props.limit ?? FIRST_FETCH_LIMIT;
		this.params = props.params ?? {};
		this.computedParams = props.computedParams ?? null;
		this.configuredOrder = props.order ?? 'newest';
		this.configuredInitialId = props.initialId ?? null;
		this.configuredInitialDate = props.initialDate ?? null;
		this.configuredInitialDirection = props.initialDirection ?? 'older';
		this.order = ref(this.configuredOrder);
		this.initialId = this.configuredInitialId;
		this.initialDate = this.configuredInitialDate;
		this.initialDirection = this.configuredInitialDirection;
		this.canFetchDetection = props.canFetchDetection ?? null;
		this.noPaging = props.noPaging ?? false;
		this.offsetMode = props.offsetMode ?? false;
		this.canSearch = props.canSearch ?? false;
		this.searchParamName = props.searchParamName ?? 'search';

		this.getNewestId = this.getNewestId.bind(this);
		this.getOldestId = this.getOldestId.bind(this);
		this.init = this.init.bind(this);
		this.reload = this.reload.bind(this);
		this.softReload = this.softReload.bind(this);
		this.fetchOlder = this.fetchOlder.bind(this);
		this.fetchNewer = this.fetchNewer.bind(this);
		this.unshiftItems = this.unshiftItems.bind(this);
		this.pushItems = this.pushItems.bind(this);
		this.prepend = this.prepend.bind(this);
		this.enqueue = this.enqueue.bind(this);
		this.releaseQueue = this.releaseQueue.bind(this);
		this.removeItem = this.removeItem.bind(this);
		this.updateItem = this.updateItem.bind(this);
		this.canSpeculativePrefetchOlder = this.canSpeculativePrefetchOlder.bind(this);
		this.prefetchOlder = this.prefetchOlder.bind(this);
		this.cancelPrefetchedOlder = this.cancelPrefetchedOlder.bind(this);
		this.dispose = this.dispose.bind(this);
	}

	private cancelPrefetchTask(): void {
		if (this.warmup.cancel) {
			this.warmup.cancel(this.prefetchTaskId);
		} else {
			this.warmup.cancelGroup(this.prefetchTaskGroup);
		}
	}

	public cancelPrefetchedOlder(): void {
		this.clearPrefetchedOlder(false);
	}

	private buildPrefetchOlderKey(): string {
		return `${$i?.id ?? ''}:${this.endpoint}:${this.order.value}:${this.searchQuery.value ?? ''}:${JSON.stringify(this.getBaseParamsSnapshot())}`;
	}

	private clearPrefetchedOlder(abortJoined = true): void {
		const slot = this.prefetchedOlder;
		if (!slot) {
			this.cancelPrefetchTask();
			return;
		}
		this.prefetchedOlder = null;
		slot.cleanup();
		this.cancelPrefetchTask();
		if (!slot.joinedByForeground || abortJoined) {
			slot.abortedByLifecycle = true;
			slot.controller.abort();
		}
	}

	public canSpeculativePrefetchOlder(): boolean {
		return !this.disposed
			&& isSpeculativeOlderNoteEndpoint(this.endpoint)
			&& !this.offsetMode
			&& !this.noPaging
			&& this.order.value === 'newest'
			&& this.canFetchOlder.value
			&& !this.fetching.value
			&& !this.refreshing.value
			&& !this.fetchingOlder.value
			&& !this.error.value
			&& !this.fetchOlderFailed.value
			&& this.items.value.length > 0
			&& this.getOldestId() != null;
	}

	public prefetchOlder(): void {
		if (!this.canSpeculativePrefetchOlder()) return;
		const untilId = this.getOldestId();
		if (!untilId) return;
		const key = this.buildPrefetchOlderKey();
		const generation = this.requestGeneration;
		const olderEpoch = this.cursorCore.snapshot().epoch;
		const existing = this.prefetchedOlder;
		if (
			existing
			&& existing.key === key
			&& existing.untilId === untilId
			&& existing.generation === generation
			&& this.cursorCore.isEpochCurrent(existing.olderEpoch)
			&& (!existing.settled || existing.result != null)
		) {
			return;
		}
		this.clearPrefetchedOlder();

		const slotController = new AbortController();
		const deletedIds = new Set<string>();
		const onNoteDeleted = (noteId: string) => {
			deletedIds.add(noteId);
		};
		globalEvents.on('noteDeleted', onNoteDeleted);

		let detachSchedulerAbort: (() => void) | null = null;
		let cleaned = false;
		const slot: PrefetchedOlderSlot<T> = {
			key,
			untilId,
			generation,
			olderEpoch,
			controller: slotController,
			settled: false,
			inFlightStarted: false,
			joinedByForeground: false,
			abortedByLifecycle: false,
			result: null,
			promise: null,
			deletedIds,
			cleanup: () => {
				if (cleaned) return;
				cleaned = true;
				detachSchedulerAbort?.();
				detachSchedulerAbort = null;
				globalEvents.off('noteDeleted', onNoteDeleted);
			},
		};
		this.prefetchedOlder = slot;

		const data: E['req'] = {
			...(typeof this.params === 'function' ? this.params() : this.params),
			...(this.computedParams ? this.computedParams.value : {}),
			...(this.searchQuery.value != null && this.searchQuery.value.trim() !== '' ? { [this.searchParamName]: this.searchQuery.value } : {}),
			limit: SECOND_FETCH_LIMIT,
			untilId,
		};

		this.warmup.enqueue({
			id: this.prefetchTaskId,
			group: this.prefetchTaskGroup,
			lane: 'idle',
			priority: 2,
			mode: 'repeatable',
			resource: 'network',
			run: async (schedulerSignal) => {
				if (schedulerSignal.aborted || this.prefetchedOlder !== slot) return;
				if (
					!this.canSpeculativePrefetchOlder()
					|| this.requestGeneration !== slot.generation
					|| !this.cursorCore.isEpochCurrent(slot.olderEpoch)
					|| this.getOldestId() !== slot.untilId
					|| this.buildPrefetchOlderKey() !== slot.key
				) {
					this.clearPrefetchedOlder();
					return;
				}
				const onSchedulerAbort = () => {
					if (!slot.joinedByForeground) {
						slotController.abort();
					}
				};
				schedulerSignal.addEventListener('abort', onSchedulerAbort, { once: true });
				detachSchedulerAbort = () => schedulerSignal.removeEventListener('abort', onSchedulerAbort);

				slot.inFlightStarted = true;
				const reqPromise = misskeyApi<T[]>(
					this.endpoint,
					data,
					undefined,
					slotController.signal,
					{ silent: true, priority: 'low' },
				).catch(() => null);
				slot.promise = reqPromise;
				const res = await reqPromise;
				detachSchedulerAbort?.();
				detachSchedulerAbort = null;
				if (this.prefetchedOlder !== slot) return;

				if (
					res == null
					|| this.disposed
					|| this.requestGeneration !== slot.generation
					|| !this.cursorCore.isEpochCurrent(slot.olderEpoch)
					|| this.getOldestId() !== slot.untilId
					|| this.buildPrefetchOlderKey() !== slot.key
				) {
					if (!slot.joinedByForeground) {
						this.clearPrefetchedOlder();
					}
					return;
				}
				slot.result = res;
				slot.settled = true;
				const texts = extractSpeculativeNoteMfmTexts(res, 20);
				if (texts.length > 0) {
					const jobId = `prep:notes:${this.prefetchTaskId}:${slot.olderEpoch}`;
					if (this.warmup.warmupMfmTexts) {
						this.warmup.warmupMfmTexts(jobId, texts);
					} else {
						this.warmup.enqueueChunkedCpu?.({
							id: jobId,
							group: 'prep:mfm',
							priority: 1,
							sliceBudgetMs: 5,
							items: texts,
							processItem: (text) => warmMfmCached(text, false),
						});
					}
				}
			},
		});
	}

	private getNewestId(): string | null | undefined {
		const source = this.aheadQueue.length > 0 ? this.aheadQueue : this.items.value;
		if (source.length === 0) return undefined;
		let newest = source[0].id;
		for (let i = 1; i < source.length; i++) {
			const id = source[i].id;
			if (id > newest) newest = id;
		}
		return newest;
	}

	private getOldestId(): string | null | undefined {
		const source = this.items.value;
		const rawOldest = this.cursorCore.oldestFetchedCursor;
		if (source.length === 0) return rawOldest ?? undefined;
		let oldest = source[0].id;
		for (let i = 1; i < source.length; i++) {
			const id = source[i].id;
			if (id < oldest) oldest = id;
		}
		if (rawOldest != null && rawOldest < oldest) {
			return rawOldest;
		}
		return oldest;
	}

	private buildInitialRequestData(): E['req'] {
		return {
			...(typeof this.params === 'function' ? this.params() : this.params),
			...(this.computedParams ? this.computedParams.value : {}),
			...(this.searchQuery.value != null && this.searchQuery.value.trim() !== '' ? { [this.searchParamName]: this.searchQuery.value } : {}),
			limit: this.limit ?? FIRST_FETCH_LIMIT,
			allowPartial: true,
			...((this.initialId == null && this.initialDate == null) && this.initialDirection === 'newer' ? {
				sinceId: '0',
			} : this.initialDirection === 'newer' ? {
				sinceId: this.initialId ?? undefined,
				sinceDate: this.initialDate ?? undefined,
			} : (this.initialId || this.initialDate) && this.initialDirection === 'older' ? {
				untilId: this.initialId ?? undefined,
				untilDate: this.initialDate ?? undefined,
			} : {}),
		};
	}

	private updateInitialCanFetch(length: number, requestedLimit = this.limit ?? FIRST_FETCH_LIMIT): void {
		if (this.canFetchDetection === 'limit') {
			(this.initialDirection === 'older' ? this.canFetchOlder : this.canFetchNewer).value = length >= requestedLimit && !this.noPaging;
		} else if (this.canFetchDetection === 'safe' || this.canFetchDetection == null) {
			(this.initialDirection === 'older' ? this.canFetchOlder : this.canFetchNewer).value = length > 0 && !this.noPaging;
		}
	}

	private syncInitialRawCursors(apiRes: readonly T[]): void {
		if (apiRes.length === 0) return;
		let newest = apiRes[0].id;
		let oldest = apiRes[0].id;
		for (let i = 1; i < apiRes.length; i++) {
			const id = apiRes[i].id;
			if (id > newest) newest = id;
			if (id < oldest) oldest = id;
		}
		this.cursorCore.syncHeadCursor(newest);
		this.cursorCore.syncTailCursor(oldest);
	}

	public async init(options?: { background?: boolean; silent?: boolean; preserveLiveItems?: boolean }): Promise<void> {
		const earlyLive = options?.preserveLiveItems
			? [...this.items.value, ...this.aheadQueue]
			: [];
		this.clearPrefetchedOlder();
		this.stagedGapPage = null;
		this.onStagedGapReleased = null;
		this.hydratedCeilingId = null;
		this.hydratedIds = null;
		this.retrySinceId = undefined;
		const generation = ++this.requestGeneration;
		this.cursorCore.bumpEpoch();
		this.requestController.abort();
		this.requestController = new AbortController();
		this.items.value = [];
		this.aheadQueue = [];
		this.sortQueueById = false;
		this.itemIds.clear();
		this.aheadIds.clear();
		this.queuedAheadItemsCount.value = 0;
		this.fetchNewerPromise = null;
		this.fetchingOlder.value = false;
		this.fetchOlderFailed.value = false;
		this.fetchNewerFailed.value = false;
		this.fetchingNewer.value = false;
		this.refreshing.value = false;
		this.canFetchOlder.value = false;
		this.canFetchNewer.value = false;
		this.lastErrorHttpStatus = null;
		this.fetching.value = true;

		const data = this.buildInitialRequestData();
		const requestOptions = options?.background
			? { silent: true, priority: 'low' as const }
			: options?.silent
				? { silent: true }
				: undefined;
		const allowSeed = !options?.background && !this.hasAttemptedInitialSeed;
		this.hasAttemptedInitialSeed = true;
		const seeded = allowSeed
			? (this.initialItemsConsumer?.(data) ?? null)
			: null;
		const prefetched = seeded == null && !options?.background
			? consumeClassicBootTimelinePrefetch(this.endpoint, data as Record<string, unknown>, this.requestController.signal)
			: null;

		const apiRes = (await (
			(seeded != null
				? Promise.resolve(seeded).then(list => [...list])
				: (prefetched
					?? (misskeyApi(this.endpoint, data, undefined, this.requestController.signal, requestOptions) as Promise<T[]>)))
		).catch((err: unknown) => {
			if (generation === this.requestGeneration) {
				const httpStatus = err && typeof err === 'object' && 'httpStatus' in err
					? (err as { httpStatus?: unknown }).httpStatus
					: undefined;
				this.lastErrorHttpStatus = typeof httpStatus === 'number' ? httpStatus : null;
			}
			return null;
		})) as T[] | null;

		if (generation !== this.requestGeneration) return;

		if (apiRes == null) {
			this.error.value = true;
			this.fetching.value = false;
			return;
		}

		if ((this.initialId || this.initialDate) && this.initialDirection === 'newer') {
			apiRes.reverse();
		}

		for (let i = 0; i < apiRes.length; i++) {
			const item = apiRes[i];
			if (i === 3) item._shouldInsertAd_ = true;
		}

		if (!this.offsetMode && this.initialDirection === 'older' && this.order.value === 'newest' && earlyLive.length > 0) {
			const newestFetchedId = apiRes.length > 0
				? apiRes.reduce((max, item) => (item.id > max ? item.id : max), apiRes[0]!.id)
				: null;
			const keptEarly = earlyLive.filter((item) => newestFetchedId == null || item.id > newestFetchedId);
			const merged = filterUniqueNewItems([...keptEarly, ...apiRes], new Set()).sort(newestFirst);
			this.pushItems(merged);
		} else {
			this.pushItems(apiRes);
		}
		this.syncInitialRawCursors(apiRes);
		this.updateInitialCanFetch(apiRes.length, this.limit ?? FIRST_FETCH_LIMIT);

		this.lastCommittedGeneration = generation;
		this.lastErrorHttpStatus = null;
		this.error.value = false;
		this.fetching.value = false;
	}

	public reload(): Promise<void> {
		this.hasAttemptedInitialSeed = true;
		return this.init();
	}

	public async softReload(options?: {
		background?: boolean;
		silent?: boolean;
		preserveLiveItems?: boolean;
		onAuthError?: (status: 401 | 403) => void;
	}): Promise<boolean> {
		if (this.items.value.length === 0) {
			const expectedGen = this.requestGeneration + 1;
			await this.init(options);
			return this.lastCommittedGeneration === expectedGen;
		}

		const staleSnapshotIds = new Set(this.hydratedIds ?? []);
		this.clearPrefetchedOlder();
		this.stagedGapPage = null;
		this.onStagedGapReleased = null;
		this.retrySinceId = undefined;
		const generation = ++this.requestGeneration;
		this.cursorCore.bumpEpoch();
		this.requestController.abort();
		this.requestController = new AbortController();
		this.fetchNewerPromise = null;
		this.fetchingOlder.value = false;
		this.fetchingNewer.value = false;
		this.refreshing.value = true;

		const data = this.buildInitialRequestData();
		const requestOptions = options?.background
			? { silent: true, priority: 'low' as const }
			: options?.silent
				? { silent: true }
				: undefined;

		const apiRes = (await misskeyApi(this.endpoint, data, undefined, this.requestController.signal, requestOptions).catch((err) => {
			if (generation === this.requestGeneration) {
				const httpStatus = err && typeof err === 'object' && 'httpStatus' in err
					? (err as { httpStatus?: unknown }).httpStatus
					: undefined;
				if (httpStatus === 401 || httpStatus === 403) {
					this.hydratedCeilingId = null;
					this.hydratedIds = null;
					options?.onAuthError?.(httpStatus);
				}
			}
			return null;
		})) as T[] | null;

		if (generation !== this.requestGeneration) return false;

		if (apiRes == null) {
			this.refreshing.value = false;
			return false;
		}

		this.hydratedCeilingId = null;
		this.hydratedIds = null;

		if ((this.initialId || this.initialDate) && this.initialDirection === 'newer') {
			apiRes.reverse();
		}

		for (let i = 0; i < apiRes.length; i++) {
			const item = apiRes[i];
			if (i === 3) item._shouldInsertAd_ = true;
		}

		const canMergeLive = Boolean(options?.preserveLiveItems) && !this.offsetMode && this.initialDirection === 'older' && this.order.value === 'newest';
		const newestFetchedId = canMergeLive && apiRes.length > 0
			? apiRes.reduce((max, item) => (item.id > max ? item.id : max), apiRes[0]!.id)
			: null;
		const liveVisible = canMergeLive
			? this.items.value.filter((item) => !staleSnapshotIds.has(item.id) && (newestFetchedId == null || item.id > newestFetchedId))
			: [];
		const liveQueue = canMergeLive
			? this.aheadQueue.filter((item) => !staleSnapshotIds.has(item.id) && (newestFetchedId == null || item.id > newestFetchedId))
			: [];

		this.itemIds.clear();
		const mergedInput = liveVisible.length > 0
			? [...liveVisible, ...apiRes].sort(newestFirst)
			: apiRes;
		const uniqueItems = filterUniqueNewItems(mergedInput, this.itemIds);
		for (let i = 0; i < uniqueItems.length; i++) {
			this.itemIds.add(uniqueItems[i].id);
		}
		this.items.value = uniqueItems;

		this.aheadIds.clear();
		if (liveQueue.length > 0) {
			const uniqueQueue = filterUniqueNewItems(liveQueue, this.itemIds).sort(newestFirst);
			this.aheadQueue = uniqueQueue;
			for (let i = 0; i < uniqueQueue.length; i++) {
				this.aheadIds.add(uniqueQueue[i].id);
			}
			this.sortQueueById = uniqueQueue.length > 0;
			this.queuedAheadItemsCount.value = uniqueQueue.length;
		} else {
			this.aheadQueue = [];
			this.sortQueueById = false;
			this.queuedAheadItemsCount.value = 0;
		}
		this.cursorCore.reset();
		this.syncInitialRawCursors(apiRes);
		this.updateInitialCanFetch(apiRes.length, this.limit ?? FIRST_FETCH_LIMIT);

		this.lastCommittedGeneration = generation;
		this.error.value = false;
		this.fetchOlderFailed.value = false;
		this.fetchNewerFailed.value = false;
		this.refreshing.value = false;
		return true;
	}

	public async fetchOlder(): Promise<void> {
		if (!this.canFetchOlder.value || this.fetching.value || this.refreshing.value || this.fetchingOlder.value || this.items.value.length === 0) return;
		const generation = this.requestGeneration;
		const olderEpoch = this.cursorCore.beginRequest();
		const requestedUntilId = this.offsetMode ? undefined : this.getOldestId();
		const beforeCount = this.items.value.length;
		this.fetchingOlder.value = true;

		let apiRes: T[] | null | undefined;
		const slot = this.prefetchedOlder;
		const slotMatches = !this.offsetMode
			&& requestedUntilId != null
			&& slot != null
			&& slot.key === this.buildPrefetchOlderKey()
			&& slot.untilId === requestedUntilId
			&& slot.generation === generation
			&& this.cursorCore.isEpochCurrent(slot.olderEpoch);

		if (slot && slotMatches) {
			if (slot.settled && slot.result != null) {
				const deleted = new Set(slot.deletedIds);
				const settledItems = slot.result;
				this.clearPrefetchedOlder();
				apiRes = filterDeletedNoteItems(settledItems, deleted);
			} else if (slot.inFlightStarted && slot.promise != null) {
				slot.joinedByForeground = true;
				const fgSignal = this.requestController.signal;
				const onFgAbort = () => slot.controller.abort();
				if (fgSignal.aborted) {
					slot.controller.abort();
				} else {
					fgSignal.addEventListener('abort', onFgAbort, { once: true });
				}
				this.cancelPrefetchTask();
				const joined = await slot.promise;
				fgSignal.removeEventListener('abort', onFgAbort);
				const deleted = new Set(slot.deletedIds);
				if (this.prefetchedOlder === slot) {
					this.clearPrefetchedOlder(false);
				}
				if (generation !== this.requestGeneration || !this.cursorCore.isEpochCurrent(olderEpoch)) return;
				if (joined != null) {
					apiRes = filterDeletedNoteItems(joined, deleted);
				} else if (slot.abortedByLifecycle) {
					this.fetchingOlder.value = false;
					return;
				}
			} else {
				this.clearPrefetchedOlder();
			}
		} else if (slot) {
			this.clearPrefetchedOlder();
		}

		if (apiRes === undefined) {
			const data: E['req'] = {
				...(typeof this.params === 'function' ? this.params() : this.params),
				...(this.computedParams ? this.computedParams.value : {}),
				...(this.searchQuery.value != null && this.searchQuery.value.trim() !== '' ? { [this.searchParamName]: this.searchQuery.value } : {}),
				limit: SECOND_FETCH_LIMIT,
				...(this.offsetMode ? {
					offset: beforeCount,
				} : {
					untilId: requestedUntilId,
				}),
			};

			apiRes = (await misskeyApi<T[]>(this.endpoint, data, undefined, this.requestController.signal).catch(_ => {
				return null;
			})) as T[] | null;
		}

		if (generation !== this.requestGeneration || !this.cursorCore.isEpochCurrent(olderEpoch)) return;

		this.fetchingOlder.value = false;

		if (apiRes == null) {
			this.fetchOlderFailed.value = true;
			return;
		}

		let rawOldest: string | null = null;
		for (let i = 0; i < apiRes.length; i++) {
			const item = apiRes[i];
			if (i === 10) item._shouldInsertAd_ = true;
			if (rawOldest == null || item.id < rawOldest) rawOldest = item.id;
		}

		if (this.order.value === 'oldest') {
			this.unshiftItems([...apiRes].reverse(), false);
		} else {
			this.pushItems(apiRes);
		}

		const advanced = this.offsetMode
			? this.items.value.length > beforeCount
			: (requestedUntilId == null ? apiRes.length > 0 : (rawOldest != null && rawOldest < requestedUntilId));
		if (rawOldest != null && advanced) {
			this.cursorCore.syncTailCursor(rawOldest);
		}
		this.fetchOlderFailed.value = apiRes.length > 0 && !advanced;

		if (this.canFetchDetection === 'limit') {
			this.canFetchOlder.value = apiRes.length >= SECOND_FETCH_LIMIT && !this.noPaging;
		} else if (this.canFetchDetection === 'safe' || this.canFetchDetection == null) {
			this.canFetchOlder.value = apiRes.length > 0 && !this.noPaging;
		}
	}

	public fetchNewer(options: FetchNewerOptions = {}): Promise<void> {
		if (this.fetching.value || this.refreshing.value) return Promise.resolve();
		if (this.fetchNewerPromise != null) return this.fetchNewerPromise;

		const generation = this.requestGeneration;
		this.fetchingNewer.value = true;
		this.fetchNewerPromise = this.fetchNewerPage(options, generation).finally(() => {
			if (generation !== this.requestGeneration) return;
			this.fetchNewerPromise = null;
			this.fetchingNewer.value = false;
		});
		return this.fetchNewerPromise;
	}

	private async fetchNewerPage(options: FetchNewerOptions, generation: number): Promise<void> {
		const catchUp = options.catchUp && !this.offsetMode && this.order.value === 'newest';
		const start = this.retrySinceId ?? this.getNewestId();
		let sinceId = start;
		const apiRes: T[] = [];

		for (let page = 0; ; page++) {
			const data: E['req'] = {
				...(typeof this.params === 'function' ? this.params() : this.params),
				...(this.computedParams ? this.computedParams.value : {}),
				...(this.searchQuery.value != null && this.searchQuery.value.trim() !== '' ? { [this.searchParamName]: this.searchQuery.value } : {}),
				limit: SECOND_FETCH_LIMIT,
				...(this.offsetMode ? { offset: this.items.value.length } : { sinceId }),
			};
			const batch = await misskeyApi<T[]>(this.endpoint, data, undefined, this.requestController.signal).catch(() => null);
			if (generation !== this.requestGeneration) return;
			if (batch == null) {
				if (catchUp) this.retrySinceId = start ?? undefined;
				else this.fetchNewerFailed.value = true;
				return;
			}
			apiRes.push(...batch);
			if (!catchUp || sinceId == null || batch.length < SECOND_FETCH_LIMIT) break;

			// The live stream can already be ahead of this page. Advance only from HTTP results.
			const next = batch.reduce((id, note) => note.id > id ? note.id : id, sinceId);
			if (next === sinceId) break;
			if (page + 1 >= MAX_CATCH_UP_PAGES) {
				// Beyond the queue capacity, load the newest window and allow paging backwards.
				sinceId = undefined;
			} else {
				sinceId = next;
			}
		}
		this.retrySinceId = undefined;

		if (apiRes.length === 0) {
			this.fetchNewerFailed.value = false;
			this.canFetchNewer.value = false;
			return;
		}

		const beforeLen = this.items.value.length;
		const beforeQueueLen = this.aheadQueue.length;

		if (typeof options.toQueue === 'function' ? options.toQueue() : options.toQueue) {
			this.enqueueItems([...apiRes].reverse(), catchUp);
		} else {
			if (this.order.value === 'oldest') {
				this.pushItems(apiRes);
			} else {
				this.unshiftItems([...apiRes].reverse(), options.trim ?? false, catchUp);
			}
		}

		let rawNewest = apiRes[0].id;
		for (let i = 1; i < apiRes.length; i++) {
			if (apiRes[i].id > rawNewest) rawNewest = apiRes[i].id;
		}
		const progressed = this.items.value.length > beforeLen
			|| this.aheadQueue.length > beforeQueueLen
			|| (!this.offsetMode && start != null && rawNewest > start);
		if (progressed) {
			this.cursorCore.syncHeadCursor(rawNewest);
		}
		this.fetchNewerFailed.value = !catchUp && !progressed;

		if (this.canFetchDetection === 'limit') {
			this.canFetchNewer.value = apiRes.length >= SECOND_FETCH_LIMIT && !this.noPaging;
		}
	}

	private trimInternal(trigger = true): boolean {
		const len = this.items.value.length;
		if (len >= MAX_ITEMS) this.canFetchOlder.value = true;
		if (len <= MAX_ITEMS) {
			if (this.useShallowRef && trigger) triggerRef(this.items);
			return false;
		}
		for (let i = MAX_ITEMS; i < len; i++) {
			this.itemIds.delete(this.items.value[i].id);
		}
		this.items.value = this.items.value.slice(0, MAX_ITEMS);
		this.clearPrefetchedOlder();
		this.cursorCore.bumpEpoch();
		this.cursorCore.syncTailCursor(this.items.value.at(-1)?.id ?? null);
		this.fetchingOlder.value = false;
		this.fetchOlderFailed.value = false;
		if (this.useShallowRef && trigger) triggerRef(this.items);
		return true;
	}

	public trim(trigger = true): void {
		this.trimInternal(trigger);
	}

	public unshiftItems(newItems: T[], trim = true, sortById = false): void {
		const uniqueItems = filterUniqueNewItems(newItems, this.itemIds);
		if (uniqueItems.length === 0) return;
		for (let i = 0; i < uniqueItems.length; i++) {
			this.itemIds.add(uniqueItems[i].id);
		}
		this.items.value.unshift(...uniqueItems);
		if (sortById) this.items.value.sort(newestFirst);
		const trimmed = trim ? this.trimInternal(true) : false;
		if (this.useShallowRef && !trimmed) triggerRef(this.items);
	}

	public pushItems(oldItems: T[]): void {
		const uniqueItems = filterUniqueNewItems(oldItems, this.itemIds);
		if (uniqueItems.length === 0) return;
		for (let i = 0; i < uniqueItems.length; i++) {
			this.itemIds.add(uniqueItems[i].id);
		}
		this.items.value.push(...uniqueItems);
		if (this.useShallowRef) triggerRef(this.items);
	}

	public prepend(item: T): void {
		if (this.itemIds.has(item.id)) return;
		this.itemIds.add(item.id);
		this.items.value.unshift(item);
		const trimmed = this.trimInternal(false);
		if (this.useShallowRef && !trimmed) triggerRef(this.items);
	}

	public enqueue(item: T): void {
		this.enqueueItems([item]);
	}

	private enqueueItems(items: T[], sortById = false): void {
		const uniqueItems = filterUniqueNewItems(items, this.itemIds, this.aheadIds);
		if (uniqueItems.length === 0) return;
		const combined = [...uniqueItems, ...this.aheadQueue];
		this.sortQueueById ||= sortById;
		if (this.sortQueueById) combined.sort(newestFirst);
		if (combined.length > MAX_QUEUE_ITEMS) {
			this.aheadQueue = combined.slice(0, MAX_QUEUE_ITEMS);
			this.aheadIds.clear();
			for (let i = 0; i < this.aheadQueue.length; i++) {
				this.aheadIds.add(this.aheadQueue[i].id);
			}
		} else {
			this.aheadQueue = combined;
			for (let i = 0; i < uniqueItems.length; i++) {
				this.aheadIds.add(uniqueItems[i].id);
			}
		}
		this.queuedAheadItemsCount.value = this.aheadQueue.length;
	}

	public hasStagedGapPage(): boolean {
		return this.stagedGapPage != null;
	}

	public hydrateFromSnapshot(
		notes: T[],
		options: { canFetchOlder: boolean; rawOldestCursor: string | null },
	): void {
		const earlyLive = [...this.items.value, ...this.aheadQueue];
		this.cancelPending();
		this.stagedGapPage = null;
		this.onStagedGapReleased = null;
		const unique = filterUniqueNewItems(notes, new Set());
		const ceilingId = unique.length > 0
			? unique.reduce((max, item) => (item.id > max ? item.id : max), unique[0]!.id)
			: null;
		this.hydratedCeilingId = ceilingId;
		this.hydratedIds = new Set(unique.map((item) => item.id));
		const keptEarly = earlyLive.filter((item) => ceilingId == null || item.id > ceilingId);
		const combined = keptEarly.length > 0
			? filterUniqueNewItems([...keptEarly, ...unique], new Set()).sort(newestFirst)
			: unique;
		this.items.value = combined;
		this.itemIds = new Set(combined.map((item) => item.id));
		this.syncInitialRawCursors(unique);
		if (options.rawOldestCursor) {
			this.cursorCore.syncTailCursor(options.rawOldestCursor);
		}
		this.canFetchOlder.value = options.canFetchOlder && !this.noPaging;
		this.canFetchNewer.value = false;
		this.error.value = false;
		this.fetchOlderFailed.value = false;
		this.fetchNewerFailed.value = false;
		this.fetching.value = false;
		if (this.useShallowRef) triggerRef(this.items);
	}

	public async catchUpFromSnapshot(options: {
		atTopAtCommit: () => boolean;
		onAuthError?: (status: 401 | 403) => void;
		onReconciled?: (items: T[], canFetchOlder: boolean, rawOldestCursor: string | null) => void;
		onStagedGapReleased?: (items: T[], canFetchOlder: boolean, rawOldestCursor: string | null) => void;
	}): Promise<boolean> {
		if (this.disposed) return false;
		const generation = this.requestGeneration;
		const baseData: E['req'] = {
			...(typeof this.params === 'function' ? this.params() : this.params),
			...(this.computedParams ? this.computedParams.value : {}),
			...(this.searchQuery.value != null && this.searchQuery.value.trim() !== '' ? { [this.searchParamName]: this.searchQuery.value } : {}),
			limit: TIMELINE_SNAPSHOT_CATCHUP_LIMIT,
			allowPartial: false,
		};
		this.refreshing.value = true;
		let apiRes: T[];
		try {
			apiRes = (await misskeyApi(this.endpoint, baseData, undefined, this.requestController.signal)) as T[];
		} catch (err) {
			if (generation !== this.requestGeneration) return false;
			this.refreshing.value = false;
			const httpStatus = err && typeof err === 'object' && 'httpStatus' in err
				? (err as { httpStatus?: unknown }).httpStatus
				: undefined;
			if (httpStatus === 401 || httpStatus === 403) {
				this.stagedGapPage = null;
				this.hydratedCeilingId = null;
				this.hydratedIds = null;
				this.items.value = [];
				this.itemIds.clear();
				this.aheadQueue = [];
				this.aheadIds.clear();
				this.queuedAheadItemsCount.value = 0;
				this.canFetchOlder.value = false;
				this.error.value = true;
				if (this.useShallowRef) triggerRef(this.items);
				options.onAuthError?.(httpStatus);
			}
			return false;
		}
		if (generation !== this.requestGeneration) return false;
		if (!Array.isArray(apiRes)) {
			this.refreshing.value = false;
			return false;
		}

		const reconciled = reconcileTimelineSnapshotCatchUp<T>({
			items: this.items.value,
			aheadQueue: this.aheadQueue,
			serverItems: apiRes,
			rawServerCount: apiRes.length,
			hydratedCeilingId: this.hydratedCeilingId,
			hydratedIds: this.hydratedIds,
			hadCanFetchOlder: this.canFetchOlder.value,
			atTopAtCommit: options.atTopAtCommit(),
			maxItems: MAX_ITEMS,
			maxQueueItems: MAX_QUEUE_ITEMS,
			catchUpLimit: TIMELINE_SNAPSHOT_CATCHUP_LIMIT,
		});

		this.hydratedCeilingId = null;
		this.hydratedIds = null;
		this.stagedGapPage = reconciled.stagedGapPage;
		this.items.value = reconciled.items;
		this.itemIds = new Set(reconciled.items.map((item) => item.id));
		this.aheadQueue = reconciled.aheadQueue;
		this.aheadIds = new Set(reconciled.aheadQueue.map((item) => item.id));
		this.sortQueueById = reconciled.aheadQueue.length > 0;
		this.queuedAheadItemsCount.value = reconciled.aheadQueue.length;
		if (reconciled.resetCursor) {
			this.clearPrefetchedOlder();
			this.cursorCore.bumpEpoch();
			this.cursorCore.reset();
			this.retrySinceId = undefined;
			this.requestGeneration++;
			this.requestController.abort();
			if (!this.disposed) {
				this.requestController = new AbortController();
			}
			this.fetchNewerPromise = null;
			this.fetching.value = false;
			this.fetchingOlder.value = false;
			this.fetchingNewer.value = false;
			this.fetchOlderFailed.value = false;
			this.fetchNewerFailed.value = false;
			if (reconciled.items.length > 0) {
				this.syncInitialRawCursors(reconciled.items);
			}
			if (reconciled.rawOldestCursor) {
				this.cursorCore.syncTailCursor(reconciled.rawOldestCursor);
			}
		} else if (reconciled.rawOldestCursor && reconciled.stagedGapPage == null) {
			this.cursorCore.syncTailCursor(reconciled.rawOldestCursor);
		}
		this.canFetchOlder.value = reconciled.canFetchOlder && !this.noPaging;
		this.error.value = false;
		this.refreshing.value = false;
		if (this.useShallowRef) triggerRef(this.items);
		if (reconciled.stagedGapPage != null) {
			this.onStagedGapReleased = options.onStagedGapReleased ?? options.onReconciled ?? null;
			options.onReconciled?.(
				reconciled.stagedGapPage.items,
				reconciled.stagedGapPage.canFetchOlder && !this.noPaging,
				reconciled.stagedGapPage.rawOldestCursor,
			);
		} else if (reconciled.snapshotWindow != null) {
			this.onStagedGapReleased = options.onStagedGapReleased ?? options.onReconciled ?? null;
			options.onReconciled?.(
				reconciled.snapshotWindow.items,
				reconciled.snapshotWindow.canFetchOlder && !this.noPaging,
				reconciled.snapshotWindow.rawOldestCursor,
			);
		} else {
			this.onStagedGapReleased = null;
			options.onReconciled?.(reconciled.items, this.canFetchOlder.value, reconciled.rawOldestCursor);
		}
		return true;
	}

	public releaseQueue(): void {
		if (this.stagedGapPage != null) {
			const staged = this.stagedGapPage;
			const onReleased = this.onStagedGapReleased;
			this.stagedGapPage = null;
			this.onStagedGapReleased = null;
			const ceilingId = staged.ceilingId;
			const newerQueue = this.aheadQueue.filter((item) => ceilingId === '' || item.id > ceilingId);
			const newerVisible = this.items.value.filter((item) => ceilingId === '' || item.id > ceilingId);
			const merged = filterUniqueNewItems([...newerQueue, ...newerVisible, ...staged.items], new Set());
			merged.sort(newestFirst);
			const limit = Math.max(MAX_ITEMS, staged.items.length);
			const nextItems = merged.slice(0, limit);
			this.aheadQueue = [];
			this.sortQueueById = false;
			this.aheadIds.clear();
			this.queuedAheadItemsCount.value = 0;
			this.clearPrefetchedOlder();
			this.retrySinceId = undefined;
			this.requestGeneration++;
			this.cursorCore.bumpEpoch();
			this.cursorCore.reset();
			this.requestController.abort();
			if (!this.disposed) {
				this.requestController = new AbortController();
			}
			this.fetchNewerPromise = null;
			this.fetching.value = false;
			this.fetchingOlder.value = false;
			this.fetchingNewer.value = false;
			this.refreshing.value = false;
			this.fetchOlderFailed.value = false;
			this.fetchNewerFailed.value = false;
			this.items.value = nextItems;
			this.itemIds = new Set(nextItems.map((item) => item.id));
			this.syncInitialRawCursors(nextItems);
			const tailCursor = merged.length > limit ? (nextItems.at(-1)?.id ?? staged.rawOldestCursor) : staged.rawOldestCursor;
			if (tailCursor) {
				this.cursorCore.syncTailCursor(tailCursor);
			}
			this.canFetchOlder.value = staged.canFetchOlder && !this.noPaging;
			if (this.useShallowRef) triggerRef(this.items);
			onReleased?.(nextItems, this.canFetchOlder.value, tailCursor ?? null);
			return;
		}
		if (this.aheadQueue.length === 0) return;
		const queued = this.aheadQueue;
		const sortById = this.sortQueueById;
		const onReleased = this.onStagedGapReleased;
		this.onStagedGapReleased = null;
		this.aheadQueue = [];
		this.sortQueueById = false;
		this.aheadIds.clear();
		this.unshiftItems(queued, true, sortById);
		this.queuedAheadItemsCount.value = 0;
		onReleased?.(this.items.value, this.canFetchOlder.value, this.cursorCore.oldestFetchedCursor ?? this.items.value.at(-1)?.id ?? null);
	}

	public removeItem(id: string): void {
		if (this.itemIds.has(id)) {
			const prevOldest = this.getOldestId();
			const index = this.items.value.findIndex(x => x.id === id);
			if (index !== -1) {
				this.items.value.splice(index, 1);
				this.itemIds.delete(id);
				if (this.items.value.length === 0 || this.getOldestId() !== prevOldest) {
					this.clearPrefetchedOlder();
				}
				if (this.useShallowRef) triggerRef(this.items);
			}
		}
		if (this.aheadIds.has(id)) {
			const qIndex = this.aheadQueue.findIndex(x => x.id === id);
			if (qIndex !== -1) {
				this.aheadQueue.splice(qIndex, 1);
				this.aheadIds.delete(id);
				this.queuedAheadItemsCount.value = this.aheadQueue.length;
			}
		}
		if (this.stagedGapPage != null) {
			const nextStaged = this.stagedGapPage.items.filter(x => x.id !== id);
			if (nextStaged.length !== this.stagedGapPage.items.length) {
				this.stagedGapPage = { ...this.stagedGapPage, items: nextStaged };
			}
		}
	}

	public updateItem(id: string, updater: (item: T) => T): void {
		if (this.itemIds.has(id)) {
			const index = this.items.value.findIndex(x => x.id === id);
			if (index !== -1) {
				const item = this.items.value[index]!;
				const updated = updater(item);
				if (updated.id !== id) {
					this.itemIds.delete(id);
					this.itemIds.add(updated.id);
				}
				this.items.value[index] = updated;
				if (this.useShallowRef) triggerRef(this.items);
			}
		}
		if (this.aheadIds.has(id)) {
			const qIndex = this.aheadQueue.findIndex(x => x.id === id);
			if (qIndex !== -1) {
				const item = this.aheadQueue[qIndex]!;
				const updated = updater(item);
				if (updated.id !== id) {
					this.aheadIds.delete(id);
					this.aheadIds.add(updated.id);
				}
				this.aheadQueue[qIndex] = updated;
			}
		}
		if (this.stagedGapPage != null) {
			const sIndex = this.stagedGapPage.items.findIndex(x => x.id === id);
			if (sIndex !== -1) {
				const nextStaged = [...this.stagedGapPage.items];
				nextStaged[sIndex] = updater(nextStaged[sIndex]!);
				this.stagedGapPage = { ...this.stagedGapPage, items: nextStaged };
			}
		}
	}

	public cancelPending(): void {
		this.clearPrefetchedOlder();
		this.stagedGapPage = null;
		this.onStagedGapReleased = null;
		this.hydratedCeilingId = null;
		this.hydratedIds = null;
		this.retrySinceId = undefined;
		this.requestGeneration++;
		this.cursorCore.bumpEpoch();
		this.requestController.abort();
		if (!this.disposed) {
			this.requestController = new AbortController();
		}
		this.fetchNewerPromise = null;
		this.fetching.value = false;
		this.fetchingOlder.value = false;
		this.fetchingNewer.value = false;
		this.refreshing.value = false;
		this.aheadQueue = [];
		this.sortQueueById = false;
		this.aheadIds.clear();
		this.queuedAheadItemsCount.value = 0;
	}

	public clear(): void {
		this.cancelPending();
		this.items.value = [];
		this.itemIds.clear();
		this.cursorCore.reset();
		this.canFetchOlder.value = false;
		this.canFetchNewer.value = false;
		if (this.useShallowRef) triggerRef(this.items);
	}

	public dispose(): void {
		this.disposed = true;
		this.cancelPending();
	}

	private getBaseParamsSnapshot(): JsonLike {
		return cloneJsonLike({
			...(typeof this.params === 'function' ? this.params() : this.params),
			...(this.computedParams ? this.computedParams.value : {}),
		} as JsonLike);
	}

	public getHistorySlotKey(): string {
		return `${this.endpoint}:${this.configuredInitialDirection}:${this.configuredInitialId ?? ''}:${JSON.stringify(this.getBaseParamsSnapshot())}`;
	}

	public resetForFreshHistoryEntry(): Promise<void> {
		this.order.value = this.configuredOrder;
		this.initialId = this.configuredInitialId;
		this.initialDate = this.configuredInitialDate;
		this.initialDirection = this.configuredInitialDirection;
		this.searchQuery.value = '';
		return this.init();
	}

	public exportHistorySnapshot(): ClassicHistoryPaginatorSnapshot<T> | null {
		if (this.fetching.value || this.error.value || this.items.value.length === 0) {
			return null;
		}
		const { epoch: _epoch, ...cursorBoundary } = this.cursorCore.snapshot();
		return {
			endpoint: this.endpoint,
			queryState: {
				baseParams: this.getBaseParamsSnapshot(),
				configuredInitialId: this.configuredInitialId,
				configuredInitialDirection: this.configuredInitialDirection,
				order: this.order.value,
				initialId: this.initialId,
				initialDate: this.initialDate,
				initialDirection: this.initialDirection,
				searchQuery: this.searchQuery.value,
			},
			cursorBoundary,
			items: [...this.items.value],
			canFetchOlder: this.canFetchOlder.value,
			canFetchNewer: this.canFetchNewer.value,
			offsetMode: this.offsetMode,
		};
	}

	public restoreHistorySnapshot(snapshot: ClassicHistoryPaginatorSnapshot): boolean {
		if (snapshot.endpoint !== this.endpoint) return false;
		if (snapshot.queryState.configuredInitialDirection !== this.configuredInitialDirection) return false;
		if (snapshot.queryState.configuredInitialId !== this.configuredInitialId) return false;
		if (!deepEqual(snapshot.queryState.baseParams, this.getBaseParamsSnapshot())) return false;
		if (snapshot.items.length === 0) return false;

		this.cancelPending();
		this.stagedGapPage = null;
		this.hydratedCeilingId = null;
		this.hydratedIds = null;
		this.order.value = snapshot.queryState.order;
		this.initialId = snapshot.queryState.initialId;
		this.initialDate = snapshot.queryState.initialDate;
		this.initialDirection = snapshot.queryState.initialDirection;
		this.searchQuery.value = snapshot.queryState.searchQuery;

		const restoredItems = [...(snapshot.items as readonly T[])];
		this.itemIds = new Set(restoredItems.map(item => item.id));
		this.items.value = restoredItems;
		if (this.useShallowRef) triggerRef(this.items);

		this.cursorCore.restore(snapshot.cursorBoundary);
		this.canFetchOlder.value = snapshot.canFetchOlder;
		this.canFetchNewer.value = snapshot.canFetchNewer;
		this.fetchOlderFailed.value = false;
		this.fetchNewerFailed.value = false;
		this.error.value = false;
		this.fetching.value = false;
		return true;
	}
}
