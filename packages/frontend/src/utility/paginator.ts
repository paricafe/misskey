/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref, shallowRef, triggerRef } from 'vue';
import * as Misskey from 'misskey-js';
import { CursorWindowCore } from '@@/js/cursor-window.js';
import { warmMfmCached } from '@@/js/mfm-renderer.js';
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
	fetchOlderFailed: Ref<boolean>;
	fetchNewerFailed?: Ref<boolean>;
	computedParams: ComputedRef<Misskey.Endpoints[PaginatorCompatibleEndpointPaths]['req'] | null | undefined> | null;
	initialId: MisskeyEntity['id'] | null;
	initialDate: number | null;
	initialDirection: 'newer' | 'older';
	noPaging: boolean;
	searchQuery: Ref<null | string>;
	order: Ref<'newest' | 'oldest'>;

	init(options?: { background?: boolean }): Promise<void>;
	reload(): Promise<void>;
	softReload(options?: { background?: boolean }): Promise<void>;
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
	dispose?(): void;
	canSpeculativePrefetchOlder?(): boolean;
	prefetchOlder?(): void;
	cancelPrefetchedOlder?(): void;
	getHistorySlotKey?(): string;
	exportHistorySnapshot?(): ClassicHistoryPaginatorSnapshot | null;
	restoreHistorySnapshot?(snapshot: ClassicHistoryPaginatorSnapshot): boolean;
	resetForFreshHistoryEntry?(): Promise<void>;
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
	private prefetchedOlder: PrefetchedOlderSlot<T> | null = null;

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
	}) {
		this.endpoint = endpoint;
		this.warmup = props.warmup ?? {
			enqueue: enqueueFrontendWarmup,
			cancel: cancelFrontendWarmup,
			cancelGroup: cancelFrontendWarmupGroup,
			enqueueChunkedCpu: enqueueFrontendChunkedCpu,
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
					this.warmup.enqueueChunkedCpu?.({
						id: `prep:notes:${this.prefetchTaskId}:${slot.olderEpoch}`,
						group: 'prep:mfm',
						priority: 1,
						sliceBudgetMs: 5,
						items: texts,
						processItem: (text) => warmMfmCached(text, false),
					});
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

	public async init(options?: { background?: boolean }): Promise<void> {
		this.clearPrefetchedOlder();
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
		this.fetching.value = true;

		const data = this.buildInitialRequestData();
		const requestOptions = options?.background ? { silent: true, priority: 'low' as const } : undefined;

		const apiRes = (await misskeyApi(this.endpoint, data, undefined, this.requestController.signal, requestOptions).catch(() => null)) as T[] | null;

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

		this.pushItems(apiRes);
		this.syncInitialRawCursors(apiRes);
		this.updateInitialCanFetch(apiRes.length, this.limit ?? FIRST_FETCH_LIMIT);

		this.error.value = false;
		this.fetching.value = false;
	}

	public reload(): Promise<void> {
		return this.init();
	}

	public async softReload(options?: { background?: boolean }): Promise<void> {
		if (this.items.value.length === 0) {
			return this.init(options);
		}

		this.clearPrefetchedOlder();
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
		const requestOptions = options?.background ? { silent: true, priority: 'low' as const } : undefined;

		const apiRes = (await misskeyApi(this.endpoint, data, undefined, this.requestController.signal, requestOptions).catch(() => null)) as T[] | null;

		if (generation !== this.requestGeneration) return;

		if (apiRes == null) {
			this.refreshing.value = false;
			return;
		}

		if ((this.initialId || this.initialDate) && this.initialDirection === 'newer') {
			apiRes.reverse();
		}

		for (let i = 0; i < apiRes.length; i++) {
			const item = apiRes[i];
			if (i === 3) item._shouldInsertAd_ = true;
		}

		this.aheadQueue = [];
		this.sortQueueById = false;
		this.aheadIds.clear();
		this.queuedAheadItemsCount.value = 0;
		this.itemIds.clear();
		const uniqueItems = filterUniqueNewItems(apiRes, this.itemIds);
		for (let i = 0; i < uniqueItems.length; i++) {
			this.itemIds.add(uniqueItems[i].id);
		}
		this.items.value = uniqueItems;
		this.syncInitialRawCursors(apiRes);
		this.updateInitialCanFetch(apiRes.length, this.limit ?? FIRST_FETCH_LIMIT);

		this.error.value = false;
		this.fetchOlderFailed.value = false;
		this.fetchNewerFailed.value = false;
		this.refreshing.value = false;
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
			this.unshiftItems(apiRes.toReversed(), false);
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
			this.enqueueItems(apiRes.toReversed(), catchUp);
		} else {
			if (this.order.value === 'oldest') {
				this.pushItems(apiRes);
			} else {
				this.unshiftItems(apiRes.toReversed(), options.trim ?? false, catchUp);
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

	public releaseQueue(): void {
		if (this.aheadQueue.length === 0) return;
		const queued = this.aheadQueue;
		const sortById = this.sortQueueById;
		this.aheadQueue = [];
		this.sortQueueById = false;
		this.aheadIds.clear();
		this.unshiftItems(queued, true, sortById);
		this.queuedAheadItemsCount.value = 0;
	}

	public removeItem(id: string): void {
		if (!this.itemIds.has(id)) return;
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

	public updateItem(id: string, updater: (item: T) => T): void {
		if (!this.itemIds.has(id)) return;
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

	public cancelPending(): void {
		this.clearPrefetchedOlder();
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
		};
	}

	public restoreHistorySnapshot(snapshot: ClassicHistoryPaginatorSnapshot): boolean {
		if (snapshot.endpoint !== this.endpoint) return false;
		if (snapshot.queryState.configuredInitialDirection !== this.configuredInitialDirection) return false;
		if (snapshot.queryState.configuredInitialId !== this.configuredInitialId) return false;
		if (!deepEqual(snapshot.queryState.baseParams, this.getBaseParamsSnapshot())) return false;
		if (snapshot.items.length === 0) return false;

		this.cancelPending();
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
