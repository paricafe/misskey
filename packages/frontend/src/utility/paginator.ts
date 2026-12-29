/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref, shallowRef, triggerRef } from 'vue';
import * as Misskey from 'misskey-js';
import { CursorWindowCore } from '@@/js/cursor-window.js';
import {
	compareEntitiesNewestFirst,
	countRawFetchedEntities,
	filterRedundantGroupedNotifications,
	getEntityNewestCursorId,
	hasGroupedNotificationRecord,
	maxEntityNewestCursorId,
	mergeFetchedGroupedNotificationsIntoExisting,
	stitchCatchUpLatestWindow,
} from '@@/js/grouped-notification-cursor.js';
import {
	classifyApiSyncError,
	extractApiErrorStatusAndCode,
	isCallerAbortError,
	isTimelineFeedEndpoint,
	resolveInitialTimelineRequestBudget,
} from '@@/js/network.js';
import type { ApiSyncErrorKind } from '@@/js/network.js';
import { createTimelineTelemetry } from '@@/js/telemetry/flows.js';
import type { TimelineTelemetry } from '@@/js/telemetry/flows.js';
import { warmMfmCached } from '@@/js/mfm-renderer.js';
import { enqueueClassicMfmWarmup } from '@/utility/mfm-warmup.js';
import {
	TIMELINE_SNAPSHOT_CATCHUP_LIMIT,
	isTimelineDisabledErrorCode,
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
	enqueueFrontendWarmup,
} from '@/utility/route-warmup.js';

const MAX_ITEMS = 30;
const MAX_QUEUE_ITEMS = 100;
const FIRST_FETCH_LIMIT = 15;
const SECOND_FETCH_LIMIT = 30;
const MAX_CATCH_UP_RAW_PAGES = 16;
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
	threadRoot?: NoteLikeShape | null;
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
	let nextThreadRoot = node.threadRoot;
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
	if (node.threadRoot && typeof node.threadRoot === 'object') {
		const sanitizedThreadRoot = sanitizeNestedNote(node.threadRoot, deletedIds, depth + 1) ?? null;
		if (sanitizedThreadRoot !== node.threadRoot) {
			nextThreadRoot = sanitizedThreadRoot;
			changed = true;
		}
	}
	if (!changed) return node;
	return {
		...node,
		renote: nextRenote,
		reply: nextReply,
		...(node.threadRoot !== undefined ? { threadRoot: nextThreadRoot } : {}),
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
	directional?: boolean;
	toQueue?: boolean | (() => boolean);
	trim?: boolean;
	silent?: boolean;
	onAuthError?: (status: 401 | 403) => void;
};

function newestFirst(a: MisskeyEntity, b: MisskeyEntity): number {
	return compareEntitiesNewestFirst(a, b);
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
	syncError?: Ref<ApiSyncErrorKind | null>;
	fetchOlderError?: Ref<ApiSyncErrorKind | null>;
	fetchNewerError?: Ref<ApiSyncErrorKind | null>;
	onAuthError?: (status: 401 | 403) => void;
	readonly timelineTelemetry?: TimelineTelemetry;
	lastErrorHttpStatus?: number | null;
	lastErrorCode?: string | null;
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
		onFeedDenied?: (code: string) => void;
	}): Promise<boolean | void>;
	fetchOlder(): Promise<void>;
	fetchNewer(options?: FetchNewerOptions): Promise<void>;
	trim(trigger?: boolean): void;
	trimTo?(maxItems: number, trigger?: boolean): boolean;
	unshiftItems(newItems: (_T)[], trim?: boolean): void;
	pushItems(oldItems: (_T)[]): void;
	prepend(item: _T): void;
	enqueue(item: _T): void;
	releaseQueue(): void;
	removeItem(id: string): boolean | void;
	removeTopLevelOrPureRenote?(id: string): boolean;
	updateItem(id: string, updater: (item: _T) => _T): boolean | void;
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
	getNewestCursorId?(): string | null;
	markCatchUpGap?(sinceId?: string | null): void;
	hasPendingCatchUpGap?(): boolean;
	hasEmptyCatchUpGap?(): boolean;
	claimBootPrefetchCatchUp?(): { kind: 'since'; sinceId: string } | { kind: 'empty' } | null;
	hydrateFromSnapshot?(notes: _T[], options: { canFetchOlder: boolean; rawOldestCursor: string | null; syncError?: ApiSyncErrorKind | null }): void;
	catchUpFromSnapshot?(options: {
		atTopAtCommit: () => boolean;
		silent?: boolean;
		onAuthError?: (status: 401 | 403) => void;
		onFeedDenied?: (code: string) => void;
		onReconciled?: (items: _T[], canFetchOlder: boolean, rawOldestCursor: string | null) => void;
		onStagedGapReleased?: (items: _T[], canFetchOlder: boolean, rawOldestCursor: string | null) => void;
	}): Promise<boolean>;
}

export class Paginator<
	Endpoint extends PaginatorCompatibleEndpointPaths,
	E extends PaginatorCompatibleEndpoints[Endpoint] = PaginatorCompatibleEndpoints[Endpoint],
	T extends E['res'][number] & MisskeyEntity = E['res'][number] & MisskeyEntity,
	SRef extends boolean = true,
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
	public syncError = ref<ApiSyncErrorKind | null>(null);
	public fetchOlderError = ref<ApiSyncErrorKind | null>(null);
	public fetchNewerError = ref<ApiSyncErrorKind | null>(null);
	public onAuthError?: (status: 401 | 403) => void;
	public readonly timelineTelemetry: TimelineTelemetry;
	public lastErrorHttpStatus: number | null = null;
	public lastErrorCode: string | null = null;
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
	private retryFromEmpty = false;
	private catchUpGapEpoch = 0;
	private requestController = new AbortController();
	private olderRequestController = new AbortController();
	private fetchNewerPromise: Promise<void> | null = null;
	private disposed = false;
	private readonly prefetchTaskId = `page:older:classic:${++nextPaginatorWarmupId}`;
	private readonly prefetchTaskGroup = `${this.prefetchTaskId}:`;
	private readonly warmup: PaginatorWarmupAdapter;
	private readonly initialItemsConsumer?: (req: E['req']) => T[] | Promise<T[]> | null;
	private readonly allowBootPrefetch: boolean;
	private hasAttemptedInitialSeed = false;
	private prefetchedOlder: PrefetchedOlderSlot<T> | null = null;
	private stagedGapPage: StagedGapPage<T> | null = null;
	private hydratedCeilingId: string | null = null;
	private hydratedIds: Set<string> | null = null;
	private lastCommittedGeneration = -1;
	private onStagedGapReleased: ((items: T[], canFetchOlder: boolean, rawOldestCursor: string | null) => void) | null = null;
	private consumedBootPrefetchNewestId: string | null = null;
	private consumedEmptyBootPrefetch = false;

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
		allowBootPrefetch?: boolean;
		onAuthError?: (status: 401 | 403) => void;
	}) {
		this.endpoint = endpoint;
		this.timelineTelemetry = createTimelineTelemetry(endpoint);
		this.initialItemsConsumer = props.initialItemsConsumer;
		this.allowBootPrefetch = props.allowBootPrefetch === true;
		this.onAuthError = props.onAuthError;
		this.warmup = props.warmup ?? {
			enqueue: enqueueFrontendWarmup,
			cancel: cancelFrontendWarmup,
			cancelGroup: cancelFrontendWarmupGroup,
			warmupMfmTexts: enqueueClassicMfmWarmup,
		};
		this.useShallowRef = (props.useShallowRef ?? true) as SRef;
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
			&& this.syncError.value == null
			&& this.fetchOlderError.value == null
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
		return maxEntityNewestCursorId(source) ?? undefined;
	}

	public getNewestCursorId(): string | null {
		return this.getNewestId() ?? null;
	}

	public markCatchUpGap(sinceId?: string | null): void {
		this.catchUpGapEpoch += 1;
		const candidate = sinceId !== undefined ? sinceId : (this.getNewestId() ?? null);
		if (candidate == null) {
			if (this.retrySinceId == null) {
				this.retryFromEmpty = true;
			}
			return;
		}
		if (!this.retryFromEmpty && (this.retrySinceId == null || candidate < this.retrySinceId)) {
			this.retrySinceId = candidate;
		}
	}

	public hasPendingCatchUpGap(): boolean {
		return this.retrySinceId !== undefined || this.retryFromEmpty;
	}

	public hasEmptyCatchUpGap(): boolean {
		return this.retryFromEmpty;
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
		let newest = getEntityNewestCursorId(apiRes[0]!);
		let oldest = apiRes[0]!.id;
		for (let i = 1; i < apiRes.length; i++) {
			const newestCandidate = getEntityNewestCursorId(apiRes[i]!);
			const oldestCandidate = apiRes[i]!.id;
			if (newestCandidate > newest) newest = newestCandidate;
			if (oldestCandidate < oldest) oldest = oldestCandidate;
		}
		this.cursorCore.syncHeadCursor(newest);
		this.cursorCore.syncTailCursor(oldest);
	}

	public async init(options?: { background?: boolean; silent?: boolean; preserveLiveItems?: boolean }): Promise<void> {
		const preservePreInitLive = Boolean(options?.preserveLiveItems) && this.lastCommittedGeneration < 0 && this.hydratedIds == null;
		const earlyLive = preservePreInitLive
			? [...this.items.value, ...this.aheadQueue]
			: [];
		const hadEmptyGap = Boolean(options?.preserveLiveItems && this.retryFromEmpty);
		this.clearPrefetchedOlder();
		this.stagedGapPage = null;
		this.onStagedGapReleased = null;
		this.hydratedCeilingId = null;
		this.hydratedIds = null;
		this.retrySinceId = undefined;
		this.retryFromEmpty = false;
		this.consumedBootPrefetchNewestId = null;
		this.consumedEmptyBootPrefetch = false;
		const generation = ++this.requestGeneration;
		this.cursorCore.bumpEpoch();
		this.requestController.abort();
		this.requestController = new AbortController();
		this.olderRequestController.abort();
		this.olderRequestController = new AbortController();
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
		this.lastErrorCode = null;
		this.syncError.value = null;
		this.fetchOlderError.value = null;
		this.fetchNewerError.value = null;
		this.fetching.value = true;

		const data = this.buildInitialRequestData();
		const baseRequestOptions = options?.background
			? { silent: true, priority: 'low' as const }
			: options?.silent
				? { silent: true }
				: undefined;
		const timelineBudget = isTimelineFeedEndpoint(this.endpoint)
			? resolveInitialTimelineRequestBudget({ background: options?.background })
			: undefined;
		const requestOptions = timelineBudget
			? { ...baseRequestOptions, ...timelineBudget }
			: baseRequestOptions;
		const allowSeed = !options?.background && !this.hasAttemptedInitialSeed;
		this.hasAttemptedInitialSeed = true;
		const seeded = allowSeed
			? (this.initialItemsConsumer?.(data) ?? null)
			: null;
		const prefetched = this.allowBootPrefetch && seeded == null && !options?.background
			? consumeClassicBootTimelinePrefetch(this.endpoint, data as Record<string, unknown>, this.requestController.signal)
			: null;

		const apiRes = (await (
			(seeded != null
				? Promise.resolve(seeded).then(list => [...list])
				: (prefetched
					?? (misskeyApi(this.endpoint, data, undefined, this.requestController.signal, requestOptions) as Promise<T[]>)))
		).catch((err: unknown) => {
			if (generation === this.requestGeneration) {
				if (!options?.background && !isCallerAbortError(err, this.requestController.signal)) this.timelineTelemetry?.failure();
				const { httpStatus, errorCode } = extractApiErrorStatusAndCode(err);
				this.lastErrorHttpStatus = httpStatus;
				this.lastErrorCode = errorCode;
			}
			return null;
		})) as T[] | null;

		if (generation !== this.requestGeneration) return;

		if (apiRes == null) {
			if (hadEmptyGap) {
				this.retryFromEmpty = true;
			}
			this.error.value = true;
			this.fetching.value = false;
			return;
		}

		if (prefetched != null && !this.offsetMode && this.initialDirection === 'older' && this.order.value === 'newest') {
			if (apiRes.length > 0) {
				this.consumedBootPrefetchNewestId = maxEntityNewestCursorId(apiRes);
			} else {
				this.consumedEmptyBootPrefetch = true;
			}
		}

		if ((this.initialId || this.initialDate) && this.initialDirection === 'newer') {
			apiRes.reverse();
		}

		for (let i = 0; i < apiRes.length; i++) {
			const item = apiRes[i];
			if (i === 3) item._shouldInsertAd_ = true;
		}

		if (!this.offsetMode && this.initialDirection === 'older' && this.order.value === 'newest' && (earlyLive.length > 0 || this.items.value.length > 0)) {
			const newestFetchedId = maxEntityNewestCursorId(apiRes);
			const keptEarly = earlyLive.filter((item) => newestFetchedId == null || getEntityNewestCursorId(item) > newestFetchedId);
			const inFlightVisible = this.items.value.filter((item) => newestFetchedId == null || getEntityNewestCursorId(item) > newestFetchedId);
			const merged = filterUniqueNewItems([...inFlightVisible, ...keptEarly, ...apiRes], new Set()).sort(newestFirst);
			this.items.value = [];
			this.itemIds.clear();
			this.pushItems(merged);
		} else {
			this.pushItems(apiRes);
		}
		if (this.aheadQueue.length > 0) {
			const newestFetchedId = maxEntityNewestCursorId(apiRes);
			const keptQueue = filterUniqueNewItems(
				this.aheadQueue.filter((item) => !this.itemIds.has(item.id) && (this.offsetMode || this.initialDirection !== 'older' || this.order.value !== 'newest' || newestFetchedId == null || getEntityNewestCursorId(item) > newestFetchedId)),
				this.itemIds,
			);
			this.aheadQueue = keptQueue;
			this.aheadIds.clear();
			for (let i = 0; i < keptQueue.length; i++) {
				this.aheadIds.add(keptQueue[i].id);
			}
			this.queuedAheadItemsCount.value = keptQueue.length;
		}
		this.syncInitialRawCursors(apiRes);
		this.updateInitialCanFetch(apiRes.length, this.limit ?? FIRST_FETCH_LIMIT);

		this.lastCommittedGeneration = generation;
		if (!options?.background && seeded == null) this.timelineTelemetry?.success();
		this.lastErrorHttpStatus = null;
		this.lastErrorCode = null;
		this.syncError.value = null;
		this.fetchOlderError.value = null;
		this.fetchNewerError.value = null;
		this.error.value = false;
		this.fetching.value = false;
	}

	public claimBootPrefetchCatchUp(): { kind: 'since'; sinceId: string } | { kind: 'empty' } | null {
		if (this.consumedBootPrefetchNewestId != null) {
			const sinceId = this.consumedBootPrefetchNewestId;
			this.consumedBootPrefetchNewestId = null;
			this.consumedEmptyBootPrefetch = false;
			if (this.retrySinceId == null || sinceId < this.retrySinceId) {
				this.retrySinceId = sinceId;
			}
			return { kind: 'since', sinceId };
		}
		if (this.consumedEmptyBootPrefetch) {
			this.consumedEmptyBootPrefetch = false;
			return { kind: 'empty' };
		}
		return null;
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
		onFeedDenied?: (code: string) => void;
	}): Promise<boolean> {
		if (this.items.value.length === 0) {
			const expectedGen = this.requestGeneration + 1;
			await this.init(options);
			return this.lastCommittedGeneration === expectedGen;
		}

		const staleSnapshotIds = new Set(this.hydratedIds ?? []);
		const preReloadIds = new Set<string>();
		for (let i = 0; i < this.items.value.length; i++) {
			preReloadIds.add(this.items.value[i].id);
		}
		for (let i = 0; i < this.aheadQueue.length; i++) {
			preReloadIds.add(this.aheadQueue[i].id);
		}
		const hadRetrySinceId = this.retrySinceId;
		const hadEmptyGap = this.retryFromEmpty;
		this.clearPrefetchedOlder();
		this.stagedGapPage = null;
		this.onStagedGapReleased = null;
		this.retrySinceId = undefined;
		this.retryFromEmpty = false;
		const generation = ++this.requestGeneration;
		this.cursorCore.bumpEpoch();
		this.requestController.abort();
		this.requestController = new AbortController();
		this.olderRequestController.abort();
		this.olderRequestController = new AbortController();
		this.fetchNewerPromise = null;
		this.fetchingOlder.value = false;
		this.fetchingNewer.value = false;
		if (!(options?.silent && this.syncError.value != null)) {
			this.refreshing.value = true;
		}

		const data = this.buildInitialRequestData();
		const requestOptions = options?.background
			? { silent: true, priority: 'low' as const }
			: options?.silent
				? { silent: true }
				: undefined;

		const requestSignal = this.requestController.signal;
		const apiRes = (await misskeyApi(this.endpoint, data, undefined, requestSignal, requestOptions).catch((err) => {
			if (generation === this.requestGeneration && !isCallerAbortError(err, requestSignal)) {
				if (!options?.background) this.timelineTelemetry?.failure();
				const { httpStatus, errorCode } = extractApiErrorStatusAndCode(err);
				this.lastErrorHttpStatus = httpStatus;
				this.lastErrorCode = errorCode;
				if (!this.evictOnDefinitiveAccessFailure(httpStatus, errorCode, options)) {
					this.syncError.value = classifyApiSyncError(httpStatus, errorCode);
				}
			}
			return null;
		})) as T[] | null;

		if (generation !== this.requestGeneration) return false;

		if (apiRes == null) {
			if (hadEmptyGap) {
				this.retryFromEmpty = true;
			} else if (hadRetrySinceId !== undefined && this.retrySinceId === undefined) {
				this.retrySinceId = hadRetrySinceId;
			}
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
		const newestFetchedId = canMergeLive ? maxEntityNewestCursorId(apiRes) : null;
		const liveVisible = canMergeLive
			? this.items.value.filter((item) => !staleSnapshotIds.has(item.id) && !preReloadIds.has(item.id) && (newestFetchedId == null || getEntityNewestCursorId(item) > newestFetchedId))
			: [];
		const liveQueue = canMergeLive
			? this.aheadQueue.filter((item) => !staleSnapshotIds.has(item.id) && !preReloadIds.has(item.id) && (newestFetchedId == null || getEntityNewestCursorId(item) > newestFetchedId))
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
		this.lastErrorHttpStatus = null;
		this.lastErrorCode = null;
		this.syncError.value = null;
		this.fetchOlderError.value = null;
		this.fetchNewerError.value = null;
		this.error.value = false;
		this.fetchOlderFailed.value = false;
		this.fetchNewerFailed.value = false;
		this.refreshing.value = false;
		if (!options?.background) this.timelineTelemetry?.success();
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
				const fgSignal = this.olderRequestController.signal;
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

		let fetchErr: unknown = null;
		const requestSignal = this.olderRequestController.signal;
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

			apiRes = (await misskeyApi<T[]>(this.endpoint, data, undefined, requestSignal).catch((err: unknown) => {
				fetchErr = err;
				return null;
			})) as T[] | null;
		}

		if (generation !== this.requestGeneration || !this.cursorCore.isEpochCurrent(olderEpoch)) return;

		this.fetchingOlder.value = false;

		if (apiRes == null) {
			if (isCallerAbortError(fetchErr, requestSignal)) return;
			this.timelineTelemetry?.failure();
			const { httpStatus, errorCode } = extractApiErrorStatusAndCode(fetchErr);
			if (this.evictOnDefinitiveAccessFailure(httpStatus, errorCode)) return;
			this.lastErrorHttpStatus = httpStatus;
			this.lastErrorCode = errorCode;
			this.fetchOlderFailed.value = true;
			this.fetchOlderError.value = classifyApiSyncError(httpStatus, errorCode);
			return;
		}

		this.fetchOlderError.value = null;
		this.timelineTelemetry?.success();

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
		if (!options.silent) {
			this.fetchingNewer.value = true;
		}
		this.fetchNewerPromise = this.fetchNewerPage(options, generation).finally(() => {
			if (generation !== this.requestGeneration) return;
			this.fetchNewerPromise = null;
			this.fetchingNewer.value = false;
		});
		return this.fetchNewerPromise;
	}

	private evictOnDefinitiveAccessFailure(
		httpStatus: number | null,
		errorCode: string | null,
		options?: { onAuthError?: (status: 401 | 403) => void; onFeedDenied?: (code: string) => void },
	): boolean {
		const isDisabled = isTimelineDisabledErrorCode(errorCode);
		if (!isDisabled && httpStatus !== 401 && httpStatus !== 403) {
			return false;
		}
		this.lastErrorHttpStatus = httpStatus ?? 403;
		this.lastErrorCode = errorCode;
		this.clearPrefetchedOlder();
		this.stagedGapPage = null;
		this.onStagedGapReleased = null;
		this.hydratedCeilingId = null;
		this.hydratedIds = null;
		this.retrySinceId = undefined;
		this.retryFromEmpty = false;
		this.items.value = [];
		this.itemIds.clear();
		this.aheadQueue = [];
		this.aheadIds.clear();
		this.queuedAheadItemsCount.value = 0;
		this.canFetchOlder.value = false;
		this.canFetchNewer.value = false;
		this.fetchOlderFailed.value = false;
		this.fetchNewerFailed.value = false;
		this.syncError.value = null;
		this.fetchOlderError.value = null;
		this.fetchNewerError.value = null;
		this.error.value = true;
		if (this.useShallowRef) triggerRef(this.items);
		const authHandler = options?.onAuthError ?? this.onAuthError;
		if (isDisabled) {
			if (options?.onFeedDenied) options.onFeedDenied(errorCode);
			else authHandler?.(403);
		} else {
			authHandler?.((httpStatus === 401 ? 401 : 403));
		}
		return true;
	}

	private async fetchNewerPage(options: FetchNewerOptions, generation: number): Promise<void> {
		const catchUp = options.catchUp && !this.offsetMode && this.order.value === 'newest';
		const isDirectional = Boolean(options.directional);
		const start = this.retrySinceId ?? this.getNewestId();
		let sinceId = start;
		const requestGapEpoch = this.catchUpGapEpoch;
		const apiRes: T[] = [];
		let latestOverflowBatch: T[] | null = null;
		let ascMaxId: string | null = null;

		for (let page = 0; ; page++) {
			const data: E['req'] = {
				...(typeof this.params === 'function' ? this.params() : this.params),
				...(this.computedParams ? this.computedParams.value : {}),
				...(this.searchQuery.value != null && this.searchQuery.value.trim() !== '' ? { [this.searchParamName]: this.searchQuery.value } : {}),
				limit: page > 0 && sinceId == null ? Math.max(SECOND_FETCH_LIMIT, MAX_ITEMS) : SECOND_FETCH_LIMIT,
				...(this.offsetMode ? { offset: this.items.value.length } : { sinceId }),
			};
			let fetchErr: unknown = null;
			const requestSignal = this.requestController.signal;
			const batch = await (
				options.silent
					? misskeyApi<T[]>(this.endpoint, data, undefined, requestSignal, { silent: true, priority: 'low' })
					: misskeyApi<T[]>(this.endpoint, data, undefined, requestSignal)
			).catch((err: unknown) => {
				fetchErr = err;
				return null;
			});
			if (generation !== this.requestGeneration) return;
			if (batch == null) {
				if (isCallerAbortError(fetchErr, requestSignal)) return;
				this.timelineTelemetry?.failure();
				const { httpStatus, errorCode } = extractApiErrorStatusAndCode(fetchErr);
				if (this.evictOnDefinitiveAccessFailure(httpStatus, errorCode, options)) return;
				this.lastErrorHttpStatus = httpStatus;
				this.lastErrorCode = errorCode;
				if (!isDirectional) {
					if (catchUp) {
						this.retrySinceId = start ?? undefined;
					}
					this.syncError.value = classifyApiSyncError(httpStatus, errorCode);
				} else {
					this.fetchNewerFailed.value = true;
					this.fetchNewerError.value = classifyApiSyncError(httpStatus, errorCode);
				}
				return;
			}
			if (page > 0 && sinceId == null) {
				latestOverflowBatch = batch;
				break;
			}
			apiRes.push(...batch);
			if (!catchUp || sinceId == null || countRawFetchedEntities(batch) < SECOND_FETCH_LIMIT) break;

			const next = batch.reduce((id, item) => {
				const cur = getEntityNewestCursorId(item);
				return cur > id ? cur : id;
			}, sinceId);
			if (next === sinceId) break;
			ascMaxId = next;
			if (apiRes.length >= MAX_QUEUE_ITEMS || page + 1 >= MAX_CATCH_UP_RAW_PAGES) {
				sinceId = undefined;
			} else {
				sinceId = next;
			}
		}
		if (this.catchUpGapEpoch === requestGapEpoch) {
			this.retrySinceId = undefined;
			this.retryFromEmpty = false;
		}
		if (!isDirectional) {
			this.lastErrorHttpStatus = null;
			this.lastErrorCode = null;
			this.syncError.value = null;
		} else {
			this.fetchNewerError.value = null;
		}
		this.timelineTelemetry?.success();

		const toQueueNow = Boolean(typeof options.toQueue === 'function' ? options.toQueue() : options.toQueue);
		let stitchedAsc = apiRes;
		if (latestOverflowBatch != null && ascMaxId != null) {
			const stitched = stitchCatchUpLatestWindow(apiRes, latestOverflowBatch, ascMaxId);
			if (stitched.hasGap && latestOverflowBatch.length > 0) {
				const latestCeiling = maxEntityNewestCursorId(latestOverflowBatch) ?? '';
				if (toQueueNow) {
					this.stagedGapPage = {
						items: latestOverflowBatch,
						ceilingId: latestCeiling,
						canFetchOlder: !this.noPaging,
						rawOldestCursor: stitched.latestOldestId,
					};
					this.enqueueItems(latestOverflowBatch, true);
					return;
				}
				const inFlightLive = [...this.items.value, ...this.aheadQueue]
					.filter((item) => latestCeiling !== '' && getEntityNewestCursorId(item) > latestCeiling);
				const replaced = inFlightLive.length > 0
					? filterUniqueNewItems([...inFlightLive, ...latestOverflowBatch], new Set()).sort(newestFirst)
					: filterUniqueNewItems(latestOverflowBatch, new Set());
				const nextVisible = options.trim ? replaced.slice(0, MAX_ITEMS) : replaced;
				this.clearPrefetchedOlder();
				this.stagedGapPage = null;
				this.onStagedGapReleased = null;
				this.aheadQueue = [];
				this.sortQueueById = false;
				this.aheadIds.clear();
				this.queuedAheadItemsCount.value = 0;
				this.items.value = nextVisible;
				this.itemIds = new Set(nextVisible.map((item) => item.id));
				this.cursorCore.reset();
				this.syncInitialRawCursors(nextVisible);
				const tailCursor = options.trim && replaced.length > MAX_ITEMS
					? (nextVisible.at(-1)?.id ?? stitched.latestOldestId)
					: stitched.latestOldestId;
				if (tailCursor) {
					this.cursorCore.syncTailCursor(tailCursor);
				}
				this.fetchingOlder.value = false;
				this.fetchOlderFailed.value = false;
				this.canFetchOlder.value = !this.noPaging;
				this.canFetchNewer.value = false;
				if (this.useShallowRef) triggerRef(this.items);
				return;
			}
			stitchedAsc = stitched.itemsAsc;
		}

		let mergedExistingGroup = false;
		const preMergeNewest = maxEntityNewestCursorId(stitchedAsc);
		if (hasGroupedNotificationRecord(stitchedAsc)) {
			const groupedOnly = stitchedAsc.filter((item) => hasGroupedNotificationRecord([item]));
			const mergedVisible = mergeFetchedGroupedNotificationsIntoExisting(groupedOnly, this.items.value);
			if (mergedVisible.changed) {
				mergedExistingGroup = true;
				const nextVisible = !this.offsetMode && this.order.value === 'newest'
					? [...mergedVisible.nextExisting].sort(newestFirst)
					: mergedVisible.nextExisting;
				this.items.value = nextVisible;
				this.itemIds = new Set(nextVisible.map((item) => item.id));
				if (this.useShallowRef) triggerRef(this.items);
			}
			const mergedQueue = mergeFetchedGroupedNotificationsIntoExisting(groupedOnly, this.aheadQueue);
			if (mergedQueue.changed) {
				mergedExistingGroup = true;
				this.aheadQueue = mergedQueue.nextExisting;
				this.aheadIds = new Set(this.aheadQueue.map((item) => item.id));
				this.queuedAheadItemsCount.value = this.aheadQueue.length;
			}
		}
		const filteredRes = filterRedundantGroupedNotifications(
			stitchedAsc,
			[...this.items.value, ...this.aheadQueue],
		);

		if (filteredRes.length === 0) {
			if (mergedExistingGroup && preMergeNewest != null) {
				this.cursorCore.syncHeadCursor(preMergeNewest);
			}
			if (isDirectional) {
				this.fetchNewerFailed.value = false;
			}
			this.canFetchNewer.value = false;
			return;
		}

		const beforeLen = this.items.value.length;
		const beforeQueueLen = this.aheadQueue.length;

		if (toQueueNow) {
			this.enqueueItems([...filteredRes].reverse(), catchUp);
		} else {
			if (this.order.value === 'oldest') {
				this.pushItems(filteredRes);
			} else {
				this.unshiftItems([...filteredRes].reverse(), options.trim ?? false, catchUp);
			}
		}

		const rawNewest = maxEntityNewestCursorId(filteredRes) ?? preMergeNewest!;
		const progressed = mergedExistingGroup
			|| this.items.value.length > beforeLen
			|| this.aheadQueue.length > beforeQueueLen
			|| (!this.offsetMode && start != null && rawNewest > start);
		if (progressed) {
			this.cursorCore.syncHeadCursor(rawNewest);
		}
		this.fetchNewerFailed.value = isDirectional && !progressed;

		if (this.canFetchDetection === 'limit') {
			this.canFetchNewer.value = countRawFetchedEntities(stitchedAsc) >= SECOND_FETCH_LIMIT && !this.noPaging;
		} else if (!catchUp && (this.canFetchDetection === 'safe' || this.canFetchDetection == null)) {
			this.canFetchNewer.value = (filteredRes.length > 0 || mergedExistingGroup) && !this.noPaging;
		}
	}

	private trimInternal(trigger = true, maxItems = MAX_ITEMS): boolean {
		const minFloor = Math.min(this.limit, MAX_ITEMS);
		const targetMax = Math.max(minFloor, Math.floor(maxItems));
		const len = this.items.value.length;
		if (len >= targetMax && !this.noPaging) this.canFetchOlder.value = true;
		if (len <= targetMax) {
			if (this.useShallowRef && trigger) triggerRef(this.items);
			return false;
		}
		for (let i = targetMax; i < len; i++) {
			this.itemIds.delete(this.items.value[i].id);
		}
		this.items.value = this.items.value.slice(0, targetMax);
		this.olderRequestController.abort();
		if (!this.disposed) {
			this.olderRequestController = new AbortController();
		}
		this.clearPrefetchedOlder();
		this.cursorCore.bumpEpoch();
		let oldestRetainedId: string | null = null;
		for (let i = 0; i < this.items.value.length; i++) {
			const id = this.items.value[i]!.id;
			if (oldestRetainedId == null || id < oldestRetainedId) {
				oldestRetainedId = id;
			}
		}
		this.cursorCore.syncTailCursor(oldestRetainedId);
		this.canFetchOlder.value = !this.noPaging;
		this.fetchingOlder.value = false;
		this.fetchOlderFailed.value = false;
		this.fetchOlderError.value = null;
		if (this.useShallowRef && trigger) triggerRef(this.items);
		return true;
	}

	public trim(trigger = true): void {
		this.trimInternal(trigger);
	}

	public trimTo(maxItems: number, trigger = true): boolean {
		if (this.noPaging || this.offsetMode || this.order.value !== 'newest' || this.initialDirection !== 'older') {
			return false;
		}
		return this.trimInternal(trigger, maxItems);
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
		options: { canFetchOlder: boolean; rawOldestCursor: string | null; syncError?: ApiSyncErrorKind | null },
	): void {
		const earlyLive = [...this.items.value, ...this.aheadQueue];
		this.cancelPending();
		this.stagedGapPage = null;
		this.onStagedGapReleased = null;
		const unique = filterUniqueNewItems(notes, new Set());
		const ceilingId = maxEntityNewestCursorId(unique);
		this.hydratedCeilingId = ceilingId;
		this.hydratedIds = new Set(unique.map((item) => item.id));
		const keptEarly = earlyLive.filter((item) => ceilingId == null || getEntityNewestCursorId(item) > ceilingId);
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
		if (options.syncError == null) {
			this.lastErrorHttpStatus = null;
			this.lastErrorCode = null;
		}
		this.syncError.value = options.syncError ?? null;
		this.fetchOlderError.value = null;
		this.fetchNewerError.value = null;
		if (options.syncError != null) this.timelineTelemetry?.fallback();
		this.error.value = false;
		this.fetchOlderFailed.value = false;
		this.fetchNewerFailed.value = false;
		this.fetching.value = false;
		if (this.useShallowRef) triggerRef(this.items);
	}

	public async catchUpFromSnapshot(options: {
		atTopAtCommit: () => boolean;
		silent?: boolean;
		onAuthError?: (status: 401 | 403) => void;
		onFeedDenied?: (code: string) => void;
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
		if (!options.silent) {
			this.refreshing.value = true;
		}
		const requestSignal = this.requestController.signal;
		let apiRes: T[];
		try {
			apiRes = (
				options.silent
					? await misskeyApi(this.endpoint, baseData, undefined, requestSignal, { silent: true, priority: 'low' })
					: await misskeyApi(this.endpoint, baseData, undefined, requestSignal)
			) as T[];
		} catch (err) {
			if (generation !== this.requestGeneration) return false;
			this.refreshing.value = false;
			if (isCallerAbortError(err, requestSignal)) return false;
			this.timelineTelemetry?.failure();
			const { httpStatus, errorCode } = extractApiErrorStatusAndCode(err);
			this.lastErrorHttpStatus = httpStatus;
			this.lastErrorCode = errorCode;
			const isDisabled = isTimelineDisabledErrorCode(errorCode);
			if (isDisabled || httpStatus === 401 || httpStatus === 403) {
				this.stagedGapPage = null;
				this.hydratedCeilingId = null;
				this.hydratedIds = null;
				this.items.value = [];
				this.itemIds.clear();
				this.aheadQueue = [];
				this.aheadIds.clear();
				this.queuedAheadItemsCount.value = 0;
				this.canFetchOlder.value = false;
				this.syncError.value = null;
				this.fetchOlderError.value = null;
				this.fetchNewerError.value = null;
				this.error.value = true;
				if (this.useShallowRef) triggerRef(this.items);
				if (isDisabled) {
					if (options.onFeedDenied) options.onFeedDenied(errorCode);
					else options.onAuthError?.(403);
				} else {
					options.onAuthError?.(httpStatus as 401 | 403);
				}
			} else {
				this.timelineTelemetry?.fallback();
				this.syncError.value = classifyApiSyncError(httpStatus, errorCode);
			}
			return false;
		}
		if (generation !== this.requestGeneration) return false;
		if (!Array.isArray(apiRes)) {
			this.timelineTelemetry?.failure();
			this.timelineTelemetry?.fallback();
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
			this.cursorCore.reset();
			this.retrySinceId = undefined;
			this.retryFromEmpty = false;
			this.requestGeneration++;
			this.requestController.abort();
			this.olderRequestController.abort();
			if (!this.disposed) {
				this.requestController = new AbortController();
				this.olderRequestController = new AbortController();
			}
			this.fetchNewerPromise = null;
			this.fetching.value = false;
			this.fetchingOlder.value = false;
			this.fetchingNewer.value = false;
			this.fetchOlderFailed.value = false;
			this.fetchNewerFailed.value = false;
			this.fetchOlderError.value = null;
			this.fetchNewerError.value = null;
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
		this.timelineTelemetry?.success();
		this.lastErrorHttpStatus = null;
		this.lastErrorCode = null;
		this.syncError.value = null;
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
			const newerQueue = this.aheadQueue.filter((item) => ceilingId === '' || getEntityNewestCursorId(item) > ceilingId);
			const newerVisible = this.items.value.filter((item) => ceilingId === '' || getEntityNewestCursorId(item) > ceilingId);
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
			this.retryFromEmpty = false;
			this.requestGeneration++;
			this.cursorCore.reset();
			this.requestController.abort();
			this.olderRequestController.abort();
			if (!this.disposed) {
				this.requestController = new AbortController();
				this.olderRequestController = new AbortController();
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

	public removeTopLevelOrPureRenote(id: string): boolean {
		let mutated = false;
		const matchesRemoved = (x: T): boolean => x.id === id || (isPureRenoteLike(x as unknown as NoteLikeShape) && (x as unknown as NoteLikeShape).renoteId === id);
		if (this.itemIds.has(id) || this.items.value.some(matchesRemoved)) {
			const prevOldest = this.getOldestId();
			let itemRemoved = false;
			for (let i = this.items.value.length - 1; i >= 0; i--) {
				const candidate = this.items.value[i]!;
				if (matchesRemoved(candidate)) {
					this.items.value.splice(i, 1);
					this.itemIds.delete(candidate.id);
					itemRemoved = true;
				}
			}
			if (itemRemoved) {
				mutated = true;
				if (this.items.value.length === 0 || this.getOldestId() !== prevOldest) {
					this.clearPrefetchedOlder();
				}
				if (this.useShallowRef) triggerRef(this.items);
			}
		}
		if (this.aheadIds.has(id) || this.aheadQueue.some(matchesRemoved)) {
			let queueRemoved = false;
			for (let i = this.aheadQueue.length - 1; i >= 0; i--) {
				const candidate = this.aheadQueue[i]!;
				if (matchesRemoved(candidate)) {
					this.aheadQueue.splice(i, 1);
					this.aheadIds.delete(candidate.id);
					queueRemoved = true;
				}
			}
			if (queueRemoved) {
				mutated = true;
				this.queuedAheadItemsCount.value = this.aheadQueue.length;
			}
		}
		if (this.stagedGapPage != null) {
			const nextStaged = this.stagedGapPage.items.filter(x => !matchesRemoved(x));
			if (nextStaged.length !== this.stagedGapPage.items.length) {
				mutated = true;
				this.stagedGapPage = { ...this.stagedGapPage, items: nextStaged };
			}
		}
		return mutated;
	}

	public removeItem(id: string): boolean {
		const deletedIds = new Set([id]);
		let mutated = this.removeTopLevelOrPureRenote(id);
		let nestedItemsMutated = false;
		for (let i = 0; i < this.items.value.length; i++) {
			const item = this.items.value[i]!;
			const sanitized = sanitizeNestedNote(item as unknown as NoteLikeShape, deletedIds, 0);
			if (sanitized !== undefined && (sanitized as unknown as T) !== item) {
				this.items.value[i] = sanitized as unknown as T;
				nestedItemsMutated = true;
			}
		}
		if (nestedItemsMutated) {
			mutated = true;
			if (this.useShallowRef) triggerRef(this.items);
		}
		for (let i = 0; i < this.aheadQueue.length; i++) {
			const item = this.aheadQueue[i]!;
			const sanitized = sanitizeNestedNote(item as unknown as NoteLikeShape, deletedIds, 0);
			if (sanitized !== undefined && (sanitized as unknown as T) !== item) {
				this.aheadQueue[i] = sanitized as unknown as T;
				mutated = true;
			}
		}
		if (this.stagedGapPage != null) {
			let stagedChanged = false;
			const nextStaged = this.stagedGapPage.items.map((item) => {
				const sanitized = sanitizeNestedNote(item as unknown as NoteLikeShape, deletedIds, 0);
				if (sanitized !== undefined && (sanitized as unknown as T) !== item) {
					stagedChanged = true;
					return sanitized as unknown as T;
				}
				return item;
			});
			if (stagedChanged) {
				mutated = true;
				this.stagedGapPage = { ...this.stagedGapPage, items: nextStaged };
			}
		}
		return mutated;
	}

	public updateItem(id: string, updater: (item: T) => T): boolean {
		let mutated = false;
		const patchNested = (entry: T, depth = 0): T => {
			if (entry.id === id) return updater(entry);
			if (depth >= 2) return entry;
			const like = entry as unknown as { renote?: T | null; reply?: T | null; threadRoot?: T | null };
			let nextRenote = like.renote;
			let nextReply = like.reply;
			let nextThreadRoot = like.threadRoot;
			let nestedChanged = false;
			if (like.renote && typeof like.renote === 'object') {
				nextRenote = patchNested(like.renote, depth + 1);
				nestedChanged = nextRenote !== like.renote;
			}
			if (like.reply && typeof like.reply === 'object') {
				nextReply = patchNested(like.reply, depth + 1);
				nestedChanged = nestedChanged || nextReply !== like.reply;
			}
			if (like.threadRoot && typeof like.threadRoot === 'object') {
				nextThreadRoot = patchNested(like.threadRoot, depth + 1);
				nestedChanged = nestedChanged || nextThreadRoot !== like.threadRoot;
			}
			if (!nestedChanged) return entry;
			return {
				...entry,
				...(like.renote !== undefined ? { renote: nextRenote } : {}),
				...(like.reply !== undefined ? { reply: nextReply } : {}),
				...(like.threadRoot !== undefined ? { threadRoot: nextThreadRoot } : {}),
			};
		};

		let itemsChanged = false;
		for (let i = 0; i < this.items.value.length; i++) {
			const item = this.items.value[i]!;
			const updated = patchNested(item);
			if (updated !== item) {
				if (updated.id !== item.id) {
					this.itemIds.delete(item.id);
					this.itemIds.add(updated.id);
				}
				this.items.value[i] = updated;
				itemsChanged = true;
			}
		}
		if (itemsChanged) {
			mutated = true;
			if (this.useShallowRef) triggerRef(this.items);
		}

		for (let i = 0; i < this.aheadQueue.length; i++) {
			const item = this.aheadQueue[i]!;
			const updated = patchNested(item);
			if (updated !== item) {
				if (updated.id !== item.id) {
					this.aheadIds.delete(item.id);
					this.aheadIds.add(updated.id);
				}
				this.aheadQueue[i] = updated;
				mutated = true;
			}
		}

		if (this.stagedGapPage != null) {
			let stagedChanged = false;
			const nextStaged = this.stagedGapPage.items.map((item) => {
				const updated = patchNested(item);
				if (updated !== item) stagedChanged = true;
				return updated;
			});
			if (stagedChanged) {
				mutated = true;
				this.stagedGapPage = { ...this.stagedGapPage, items: nextStaged };
			}
		}
		return mutated;
	}

	public cancelPending(): void {
		this.clearPrefetchedOlder();
		this.stagedGapPage = null;
		this.onStagedGapReleased = null;
		this.hydratedCeilingId = null;
		this.hydratedIds = null;
		this.retrySinceId = undefined;
		this.retryFromEmpty = false;
		this.requestGeneration++;
		this.cursorCore.bumpEpoch();
		this.requestController.abort();
		this.olderRequestController.abort();
		if (!this.disposed) {
			this.requestController = new AbortController();
			this.olderRequestController = new AbortController();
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
		this.timelineTelemetry?.reset();
		this.items.value = [];
		this.itemIds.clear();
		this.cursorCore.reset();
		this.canFetchOlder.value = false;
		this.canFetchNewer.value = false;
		this.lastErrorHttpStatus = null;
		this.lastErrorCode = null;
		this.syncError.value = null;
		this.fetchOlderError.value = null;
		this.fetchNewerError.value = null;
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
		this.timelineTelemetry?.reset();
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
		this.lastErrorHttpStatus = null;
		this.lastErrorCode = null;
		this.syncError.value = null;
		this.fetchOlderError.value = null;
		this.fetchNewerError.value = null;
		this.error.value = false;
		this.fetching.value = false;
		return true;
	}
}
