/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
	classifyApiSyncError,
	extractApiErrorStatusAndCode,
	isCallerAbortError,
	isTimelineFeedEndpoint,
	resolveInitialTimelineRequestBudget,
} from '@@/js/network.js';
import type { ApiSyncErrorKind } from '@@/js/network.js';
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
import { createTimelineTelemetry } from '@@/js/telemetry/flows.js';
import type { TimelineTelemetry } from '@@/js/telemetry/flows.js';
import { getSharedOffthreadComputeClient } from '@@/js/offthread-compute-client.js';
import {
	extractSpeculativeNoteMfmTexts,
	isSpeculativeOlderNoteEndpoint,
} from '@@/js/speculative-note-endpoints.js';
import {
	TIMELINE_SNAPSHOT_CATCHUP_LIMIT,
	isTimelineDisabledErrorCode,
	reconcileTimelineSnapshotCatchUp,
} from '@@/js/timeline-snapshot-cache.js';
import type { StagedGapPage } from '@@/js/timeline-snapshot-cache.js';
import type { ChunkedCpuJobSpec, WarmupTaskSpec } from '@@/js/warmup-scheduler.js';
import { onPakkiApiRuntimeReset, pakkiApi } from '../../core/api-client.js';
import {
	getPakkiEntityStoreGeneration,
	getPakkiNote,
	getPakkiTimelineCacheVersion,
	ingestPakkiNotes,
	isMisskeyNoteEntity,
	registerPakkiTimelineCachePurgeHandler,
	subscribePakkiNoteMutations,
	subscribePakkiTimelineCacheInvalidation,
	visiblePageItems,
} from '../../core/entity-store.js';
import { usePakkiSnapshotSelector } from '../../core/host-context.js';
import { getPakkiSavedScrollAnchorId } from '../../runtime/router.js';
import {
	cancelPakkiWarmup,
	cancelPakkiWarmupGroup,
	consumePakkiPrimaryNavIntent,
	enqueuePakkiChunkedCpu,
	enqueuePakkiWarmup,
} from '../../core/pakki-warmup.js';
import {
	hasPakkiMfmCached,
	seedPakkiSpeculativeMfmAstBatch,
	warmPakkiMfmCached,
} from '../../mfm/mfm-context.js';
import { getExplicitPakkiHistoryKey } from '../../runtime/router.js';
import { getAccount, subscribeSession } from '../../runtime/session.js';
import * as Misskey from 'misskey-js';

let nextPakkiPaginatorWarmupId = 0;

export type PakkiPaginatorWarmupAdapter = {
	enqueue: (spec: WarmupTaskSpec) => void;
	cancel?: (id: string) => void;
	cancelGroup: (groupPrefix: string) => void;
	enqueueChunkedCpu?: <U>(spec: ChunkedCpuJobSpec<U>) => void;
	warmupMfmTexts?: (id: string, texts: readonly string[]) => void;
};

type PakkiPrefetchedOlderSlot<T> = {
	key: string;
	accountId: string | null;
	untilId: string;
	generation: number;
	olderEpoch: number;
	controller: AbortController;
	settled: boolean;
	inFlightStarted: boolean;
	joinedByForeground: boolean;
	result: T[] | null;
	promise: Promise<T[] | null> | null;
	mutatedNoteIds: Set<string>;
	cleanup: () => void;
};

function hasMutatedNoteNode(
	raw: unknown,
	mutatedIds: ReadonlySet<string>,
	visited: Set<object>,
	depth: number,
): boolean {
	if (depth > 4 || !raw || typeof raw !== 'object') return false;
	if (visited.has(raw)) return false;
	visited.add(raw);
	const note = raw as {
		id?: unknown;
		renote?: unknown;
		reply?: unknown;
		threadRoot?: unknown;
	};
	if (typeof note.id === 'string' && mutatedIds.has(note.id)) return true;
	if (hasMutatedNoteNode(note.renote, mutatedIds, visited, depth + 1)) return true;
	if (hasMutatedNoteNode(note.reply, mutatedIds, visited, depth + 1)) return true;
	if (hasMutatedNoteNode(note.threadRoot, mutatedIds, visited, depth + 1)) return true;
	return false;
}

function hasMutatedNoteInBatch(items: readonly unknown[], mutatedIds: ReadonlySet<string>): boolean {
	if (mutatedIds.size === 0) return false;
	const visited = new Set<object>();
	for (let i = 0; i < items.length; i++) {
		if (hasMutatedNoteNode(items[i], mutatedIds, visited, 0)) return true;
	}
	return false;
}

export const FIRST_FETCH_LIMIT = 15;
export const SECOND_FETCH_LIMIT = 30;
export const MAX_ITEMS = 30;
export const MAX_QUEUE_ITEMS = 100;
export const PAKKI_MAX_PAGINATOR_HISTORY_ENTRIES = 20;
export const PAKKI_MAX_SINGLE_SNAPSHOT_ITEMS = 120;
export const PAKKI_MAX_TOTAL_HISTORY_ITEMS = 600;
export const PAKKI_MAX_PEER_SWR_SLOTS = 6;
export const PAKKI_MAX_PEER_SWR_ITEMS = 30;

export function trimPakkiSnapshotWindow<T extends { id: string }>(
	snapshot: PakkiPaginatorSnapshot<T>,
	options?: { anchorId?: string | null; offsetMode?: boolean },
): PakkiPaginatorSnapshot<T> {
	if (options?.offsetMode || snapshot.items.length <= PAKKI_MAX_SINGLE_SNAPSHOT_ITEMS) {
		return snapshot;
	}
	const len = snapshot.items.length;
	let anchorIdx = -1;
	if (options?.anchorId != null) {
		for (let i = 0; i < len; i++) {
			if (snapshot.items[i].id === options.anchorId) {
				anchorIdx = i;
				break;
			}
		}
	}
	const half = Math.floor(PAKKI_MAX_SINGLE_SNAPSHOT_ITEMS / 2);
	const start = anchorIdx >= 0 ? Math.max(0, Math.min(anchorIdx - half, len - PAKKI_MAX_SINGLE_SNAPSHOT_ITEMS)) : 0;
	const end = start + PAKKI_MAX_SINGLE_SNAPSHOT_ITEMS;
	const items = snapshot.items.slice(start, end);
	const trimmedHead = start > 0;
	const trimmedTail = end < len;
	const isOldestFirst = snapshot.order === 'oldest';
	const oldestTrimmed = isOldestFirst ? trimmedHead : trimmedTail;
	const newestTrimmed = isOldestFirst ? trimmedTail : trimmedHead;
	const rawOldestCursor = oldestTrimmed
		? ((isOldestFirst ? items[0]?.id : items[items.length - 1]?.id) ?? snapshot.rawOldestCursor)
		: snapshot.rawOldestCursor;
	const isNewestFirst = (snapshot.order ?? 'newest') === 'newest';
	const aheadQueueItems = newestTrimmed ? [] : snapshot.aheadQueueItems;
	let maxSnapshotItemId: string | null = null;
	if (isNewestFirst && newestTrimmed) {
		for (let i = 0; i < len; i++) {
			const id = snapshot.items[i]!.id;
			if (maxSnapshotItemId == null || id > maxSnapshotItemId) {
				maxSnapshotItemId = id;
			}
		}
	}
	const headCursorId = isNewestFirst
		? (snapshot.headCursorId != null
			? (maxSnapshotItemId != null && maxSnapshotItemId > snapshot.headCursorId ? maxSnapshotItemId : snapshot.headCursorId)
			: ((newestTrimmed ? maxSnapshotItemId : snapshot.items[0]?.id) ?? null))
		: null;
	return {
		...snapshot,
		items,
		aheadQueueItems,
		canFetchOlder: snapshot.canFetchOlder || oldestTrimmed,
		canFetchNewer: snapshot.canFetchNewer || newestTrimmed,
		rawOldestCursor,
		headCursorId,
		retrySinceId: snapshot.retrySinceId,
	};
}

export type PakkiPaginatorRequestOptions = {
	priority?: 'low' | 'high' | 'auto';
	silent?: boolean;
	timeoutMs?: number;
	maxRetries?: number;
	maxTransportRetries?: number;
};

export type PakkiPaginatorFetcher<T> = (
	endpoint: string,
	params: Record<string, unknown>,
	signal?: AbortSignal,
	options?: PakkiPaginatorRequestOptions,
) => Promise<T[]>;

export type PakkiPaginatorFetchNewerOptions = {
	toQueue?: boolean | (() => boolean);
	trim?: boolean;
	catchUp?: boolean;
	directional?: boolean;
	fromVisible?: boolean;
	includeQueueCursor?: boolean;
	silent?: boolean;
	requestParams?: Record<string, unknown>;
};

export type PakkiPaginatorSnapshot<T> = {
	items: T[];
	aheadQueueItems: T[];
	canFetchOlder: boolean;
	canFetchNewer: boolean;
	order?: 'newest' | 'oldest';
	initialDate?: number | null;
	searchQuery?: string | null;
	rawOldestCursor?: string | null;
	headCursorId?: string | null;
	retrySinceId?: string | null;
};

type StoredPaginatorHistoryEntry = {
	cacheVersion: number;
	entityGeneration: number;
	slots: Map<string, PakkiPaginatorSnapshot<{ id: string; createdAt?: string }>>;
};

const paginatorHistoryCache = new Map<string, StoredPaginatorHistoryEntry>();

function buildPaginatorSlotKey(
	endpoint: string,
	rawParams: Record<string, unknown>,
	initialDirection: 'older' | 'newer' = 'older',
	initialId: string | null = null,
): string {
	const sortedKeys = Object.keys(rawParams).filter((k) => rawParams[k] !== undefined).sort();
	const normalized: Record<string, unknown> = {};
	for (const key of sortedKeys) {
		normalized[key] = rawParams[key];
	}
	return `${endpoint}:${initialDirection}:${initialId ?? ''}:${JSON.stringify(normalized)}`;
}

function rehydrateHistoryItems<T extends { id: string; createdAt?: string }>(items: readonly T[]): T[] {
	return visiblePageItems(
		items.map((item) => (isMisskeyNoteEntity(item) ? ((getPakkiNote(item.id) as unknown as T | undefined) ?? item) : item)),
	);
}

function readPaginatorHistorySnapshot<T extends { id: string; createdAt?: string }>(
	historyEntryKey: string | null,
	slotKey: string,
): PakkiPaginatorSnapshot<T> | undefined {
	if (!historyEntryKey) return undefined;
	const entry = paginatorHistoryCache.get(historyEntryKey);
	if (!entry) return undefined;
	if (
		entry.cacheVersion !== getPakkiTimelineCacheVersion()
		|| entry.entityGeneration !== getPakkiEntityStoreGeneration()
	) {
		paginatorHistoryCache.delete(historyEntryKey);
		return undefined;
	}
	paginatorHistoryCache.delete(historyEntryKey);
	paginatorHistoryCache.set(historyEntryKey, entry);
	const raw = entry.slots.get(slotKey) as PakkiPaginatorSnapshot<T> | undefined;
	if (!raw) return undefined;
	const restoredItems = rehydrateHistoryItems(raw.items);
	if (restoredItems.length === 0) return undefined;
	return {
		...raw,
		items: restoredItems,
		aheadQueueItems: rehydrateHistoryItems(raw.aheadQueueItems),
	};
}

function countPaginatorHistoryItems(): number {
	let total = 0;
	for (const entry of paginatorHistoryCache.values()) {
		for (const snap of entry.slots.values()) {
			total += snap.items.length + snap.aheadQueueItems.length;
		}
	}
	return total;
}

function writePaginatorHistorySnapshot<T extends { id: string; createdAt?: string }>(
	historyEntryKey: string | null,
	slotKey: string,
	snapshot: PakkiPaginatorSnapshot<T>,
	options?: { anchorId?: string | null; offsetMode?: boolean },
): void {
	if (!historyEntryKey || snapshot.items.length === 0) return;
	const trimmed = trimPakkiSnapshotWindow(snapshot, options);
	const currentVersion = getPakkiTimelineCacheVersion();
	const currentGeneration = getPakkiEntityStoreGeneration();
	let entry = paginatorHistoryCache.get(historyEntryKey);
	if (entry && entry.cacheVersion === currentVersion && entry.entityGeneration === currentGeneration) {
		paginatorHistoryCache.delete(historyEntryKey);
	} else {
		if (entry) {
			paginatorHistoryCache.delete(historyEntryKey);
		} else if (paginatorHistoryCache.size >= PAKKI_MAX_PAGINATOR_HISTORY_ENTRIES) {
			const oldestKey = paginatorHistoryCache.keys().next().value;
			if (oldestKey !== undefined) {
				paginatorHistoryCache.delete(oldestKey);
			}
		}
		entry = { cacheVersion: currentVersion, entityGeneration: currentGeneration, slots: new Map() };
	}
	entry.slots.set(slotKey, trimmed as PakkiPaginatorSnapshot<{ id: string; createdAt?: string }>);
	paginatorHistoryCache.set(historyEntryKey, entry);
	while (paginatorHistoryCache.size > 1 && countPaginatorHistoryItems() > PAKKI_MAX_TOTAL_HISTORY_ITEMS) {
		const oldestKey = paginatorHistoryCache.keys().next().value;
		if (oldestKey === undefined) break;
		paginatorHistoryCache.delete(oldestKey);
	}
}

export function getPakkiPaginatorHistoryEntryCount(): number {
	return paginatorHistoryCache.size;
}

export function clearPakkiPaginatorHistoryCache(): void {
	paginatorHistoryCache.clear();
}

type StoredPaginatorPeerSwrEntry = {
	accountId: string | null;
	cacheVersion: number;
	entityGeneration: number;
	snapshot: PakkiPaginatorSnapshot<{ id: string; createdAt?: string }>;
};

const paginatorPeerSwrCache = new Map<string, StoredPaginatorPeerSwrEntry>();
let peerSwrListenersBound = false;
let lastPeerSwrAccountId: string | null = null;

function ensurePeerSwrListeners(): void {
	if (peerSwrListenersBound) return;
	peerSwrListenersBound = true;
	lastPeerSwrAccountId = getAccount()?.id ?? null;
	subscribePakkiTimelineCacheInvalidation(clearPakkiPaginatorPeerSwrCache);
	registerPakkiTimelineCachePurgeHandler(clearPakkiPaginatorPeerSwrCache);
	onPakkiApiRuntimeReset(clearPakkiPaginatorPeerSwrCache);
	subscribeSession(() => {
		const nextId = getAccount()?.id ?? null;
		if (nextId !== lastPeerSwrAccountId) {
			lastPeerSwrAccountId = nextId;
			clearPakkiPaginatorPeerSwrCache();
		}
	});
}

function buildPeerSwrFullKey(
	accountId: string | null,
	cacheVersion: number,
	peerSwrCacheKey: string,
	slotKey: string,
): string {
	return `${accountId ?? 'guest'}\0${cacheVersion}\0${peerSwrCacheKey}\0${slotKey}`;
}

function rehydratePeerSwrItems<T extends { id: string; createdAt?: string }>(items: readonly T[]): T[] {
	const mapped: T[] = [];
	for (const item of items) {
		if (isMisskeyNoteEntity(item)) {
			mapped.push((getPakkiNote(item.id) as unknown as T | undefined) ?? item);
			continue;
		}
		if ('note' in item && item.note && isMisskeyNoteEntity(item.note)) {
			const freshNote = getPakkiNote(item.note.id) ?? item.note;
			if (visiblePageItems([freshNote]).length === 0) continue;
			mapped.push(freshNote !== item.note ? { ...item, note: freshNote } : item);
			continue;
		}
		mapped.push(item);
	}
	return visiblePageItems(mapped);
}

function readPaginatorPeerSwrSnapshot<T extends { id: string; createdAt?: string }>(
	peerSwrCacheKey: string | undefined,
	accountId: string | null,
	slotKey: string,
): PakkiPaginatorSnapshot<T> | undefined {
	if (!peerSwrCacheKey) return undefined;
	ensurePeerSwrListeners();
	const currentVersion = getPakkiTimelineCacheVersion();
	const currentGeneration = getPakkiEntityStoreGeneration();
	const fullKey = buildPeerSwrFullKey(accountId, currentVersion, peerSwrCacheKey, slotKey);
	const entry = paginatorPeerSwrCache.get(fullKey);
	if (!entry) return undefined;
	if (
		entry.accountId !== accountId
		|| entry.cacheVersion !== currentVersion
		|| entry.entityGeneration !== currentGeneration
	) {
		paginatorPeerSwrCache.delete(fullKey);
		return undefined;
	}
	paginatorPeerSwrCache.delete(fullKey);
	paginatorPeerSwrCache.set(fullKey, entry);
	const restoredItems = rehydratePeerSwrItems(entry.snapshot.items as unknown as readonly T[]);
	if (restoredItems.length === 0) return undefined;
	return {
		...(entry.snapshot as PakkiPaginatorSnapshot<T>),
		items: restoredItems,
		aheadQueueItems: [],
	};
}

function writePaginatorPeerSwrSnapshot<T extends { id: string; createdAt?: string }>(
	peerSwrCacheKey: string | undefined,
	accountId: string | null,
	slotKey: string,
	snapshot: PakkiPaginatorSnapshot<T>,
	options?: { offsetMode?: boolean },
): void {
	if (!peerSwrCacheKey || snapshot.items.length === 0) return;
	ensurePeerSwrListeners();
	const currentVersion = getPakkiTimelineCacheVersion();
	const currentGeneration = getPakkiEntityStoreGeneration();
	const sliced = snapshot.items.length > PAKKI_MAX_PEER_SWR_ITEMS
		? snapshot.items.slice(0, PAKKI_MAX_PEER_SWR_ITEMS)
		: snapshot.items.slice();
	const wasSliced = snapshot.items.length > PAKKI_MAX_PEER_SWR_ITEMS;
	let rawOldestCursor = snapshot.rawOldestCursor ?? null;
	if (wasSliced && !options?.offsetMode && sliced.length > 0) {
		let minId = sliced[0]!.id;
		for (let i = 1; i < sliced.length; i++) {
			const id = sliced[i]!.id;
			if (id < minId) minId = id;
		}
		rawOldestCursor = minId;
	}
	const fullKey = buildPeerSwrFullKey(accountId, currentVersion, peerSwrCacheKey, slotKey);
	paginatorPeerSwrCache.delete(fullKey);
	paginatorPeerSwrCache.set(fullKey, {
		accountId,
		cacheVersion: currentVersion,
		entityGeneration: currentGeneration,
		snapshot: {
			items: sliced as Array<{ id: string; createdAt?: string }>,
			aheadQueueItems: [],
			canFetchOlder: snapshot.canFetchOlder || wasSliced,
			canFetchNewer: false,
			order: snapshot.order,
			initialDate: null,
			searchQuery: null,
			rawOldestCursor,
			headCursorId: null,
			retrySinceId: null,
		},
	});
	while (paginatorPeerSwrCache.size > PAKKI_MAX_PEER_SWR_SLOTS) {
		const oldestKey = paginatorPeerSwrCache.keys().next().value;
		if (oldestKey === undefined) break;
		paginatorPeerSwrCache.delete(oldestKey);
	}
}

function deletePaginatorPeerSwrSnapshot(
	peerSwrCacheKey: string | undefined,
	accountId: string | null,
	slotKey: string,
): void {
	if (!peerSwrCacheKey) return;
	const fullKey = buildPeerSwrFullKey(accountId, getPakkiTimelineCacheVersion(), peerSwrCacheKey, slotKey);
	paginatorPeerSwrCache.delete(fullKey);
}

export function getPakkiPaginatorPeerSwrEntryCount(): number {
	return paginatorPeerSwrCache.size;
}

export function clearPakkiPaginatorPeerSwrCache(): void {
	paginatorPeerSwrCache.clear();
}

export type PakkiPaginatorConfig<T extends { id: string; createdAt?: string }> = {
	endpoint: string;
	params: Record<string, unknown> | (() => Record<string, unknown>);
	initialLimit?: number;
	subsequentLimit?: number;
	allowPartial?: boolean;
	offsetMode?: boolean;
	noPaging?: boolean;
	initialDirection?: 'older' | 'newer';
	initialDate?: number | null;
	initialId?: string | null;
	order?: 'newest' | 'oldest';
	canFetchDetection?: 'safe' | 'limit';
	searchParamName?: string;
	enabled?: boolean;
	holdAutoInit?: boolean;
	initialSeed?: {
		key: string;
		items: T[];
		canFetchOlder: boolean;
		rawOldestCursor?: string | null;
	} | null;
	resume?: PakkiPaginatorSnapshot<T>;
	historyCache?: boolean;
	peerSwrCacheKey?: string;
	reloadKey?: string;
	fetcher?: PakkiPaginatorFetcher<T>;
	allowSpeculativePrefetch?: boolean;
	warmup?: PakkiPaginatorWarmupAdapter;
	getTransientRequestParams?: (kind: 'init' | 'reload' | 'older' | 'newer') => Record<string, unknown> | undefined;
	onItemsFetched?: (items: T[]) => T[] | void;
	onInit?: (phase: 'start' | 'success' | 'error' | 'aborted', options?: { background?: boolean; httpStatus?: number | null; errorCode?: string | null }) => void;
	onAuthError?: (status: 401 | 403) => void;
	onFeedDenied?: (code: string) => void;
};

export type PakkiPaginatorInitOptions = {
	background?: boolean;
	externalSignal?: AbortSignal;
	skipNextAutoInit?: boolean;
	preserveLiveItems?: boolean;
};

export type PakkiPaginatorHandle<T extends { id: string; createdAt?: string } = { id: string; createdAt?: string }> = PakkiPaginatorSnapshot<T> & {
	aheadQueueCount: number;
	fetching: boolean;
	revalidating?: boolean;
	moreFetching: boolean;
	fetchingOlder?: boolean;
	autoFetchOlderPaused?: boolean;
	autoFetchNewerPaused?: boolean;
	resumedFromHistory?: boolean;
	hasCatchUpGap?: boolean;
	hasTrimmedHead?: boolean;
	getHasCatchUpGap?: () => boolean;
	getHasTrimmedHead?: () => boolean;
	getFetching?: () => boolean;
	getRevalidating?: () => boolean;
	getHeadCursorId?: () => string | null;
	getRawOldestCursor?: () => string | null;
	getRetrySinceId?: () => string | null;
	seedRetrySinceId?: (sinceId: string) => void;
	markSnapshotCatchUpPending?: () => void;
	hasStagedGapPage?: () => boolean;
	getItems?: () => readonly T[];
	getAheadQueueItems?: () => readonly T[];
	getError?: () => boolean;
	error: boolean;
	syncError?: ApiSyncErrorKind | null;
	fetchOlderError?: ApiSyncErrorKind | null;
	fetchNewerError?: ApiSyncErrorKind | null;
	readonly timelineTelemetry?: TimelineTelemetry;
	getSyncError?: () => ApiSyncErrorKind | null;
	order: 'newest' | 'oldest';
	initialDate: number | null;
	searchQuery: string | null;
	init: (options?: PakkiPaginatorInitOptions) => Promise<void>;
	reload: (options?: { keepItems?: boolean }) => Promise<void>;
	hydrateFromSnapshot?: (notes: T[], options: { canFetchOlder: boolean; rawOldestCursor: string | null; syncError?: ApiSyncErrorKind | null }) => void;
	catchUpFromSnapshot?: (options: {
		atTopAtCommit: () => boolean;
		silent?: boolean;
		onAuthError?: (status: 401 | 403) => void;
		onFeedDenied?: (code: string) => void;
		onReconciled?: (items: T[], canFetchOlder: boolean, rawOldestCursor: string | null) => void;
		mergeItem?: (fresh: T, existing: T | undefined) => T;
	}) => Promise<boolean>;
	fetchOlder: () => Promise<void>;
	fetchNewer: (options?: PakkiPaginatorFetchNewerOptions) => Promise<void>;
	prepend: (item: T) => void;
	enqueue: (item: T) => void;
	releaseQueue: (trim?: boolean) => void;
	removeItem: (id: string) => void;
	removeTopLevelOrPureRenote?: (id: string) => void;
	removeWhere: (predicate: (item: T) => boolean) => void;
	updateItem: (id: string, updater: (item: T) => T) => void;
	setOrder: (next: 'newest' | 'oldest') => void;
	setInitialDate: (next: number | null) => void;
	setSearchQuery: (next: string | null) => void;
	canSpeculativePrefetchOlder?: () => boolean;
	prefetchOlder?: () => void;
};

function getNewItems<T extends { id: string }>(
	incoming: readonly T[],
	existing: readonly Pick<{ id: string }, 'id'>[],
): T[] {
	const ids = new Set(existing.map((item) => item.id));
	return incoming.filter((item) => {
		if (ids.has(item.id)) return false;
		ids.add(item.id);
		return true;
	});
}

function newestFirst(a: { id: string }, b: { id: string }): number {
	return compareEntitiesNewestFirst(a, b);
}

const countRawFetchedItems = countRawFetchedEntities;

export function computeDateSeparatorPair(
	prevIso: string | null | undefined,
	nextIso: string | null | undefined,
): { prevText: string; nextText: string } | null {
	if (!prevIso || !nextIso) return null;
	const prevDate = new Date(prevIso);
	const nextDate = new Date(nextIso);
	if (Number.isNaN(prevDate.getTime()) || Number.isNaN(nextDate.getTime())) {
		return null;
	}
	if (
		prevDate.getFullYear() === nextDate.getFullYear()
		&& prevDate.getMonth() === nextDate.getMonth()
		&& prevDate.getDate() === nextDate.getDate()
	) {
		return null;
	}
	return {
		prevText: `${prevDate.getMonth() + 1}/${prevDate.getDate()}`,
		nextText: `${nextDate.getMonth() + 1}/${nextDate.getDate()}`,
	};
}

export function usePakkiPaginator<T extends { id: string; createdAt?: string }>(
	config: PakkiPaginatorConfig<T>,
): PakkiPaginatorHandle<T> {
	const enabled = config.enabled ?? true;
	const historyCacheEnabled = config.historyCache ?? true;
	const timelineTelemetry = useMemo(() => createTimelineTelemetry(config.endpoint), [config.endpoint, config.reloadKey]);
	const activeHistoryKeyRef = useRef<string | null>(getExplicitPakkiHistoryKey());
	const snapshotUserId = usePakkiSnapshotSelector((s) => s?.user?.id);
	const activeAccountId = snapshotUserId ?? getAccount()?.id ?? null;

	const [autoInitialResume] = useState<PakkiPaginatorSnapshot<T> | undefined>(() => {
		if (!enabled || config.resume !== undefined || !historyCacheEnabled) return undefined;
		const resolved = typeof config.params === 'function' ? config.params() : config.params;
		return readPaginatorHistorySnapshot<T>(
			activeHistoryKeyRef.current,
			buildPaginatorSlotKey(config.endpoint, resolved, config.initialDirection ?? 'older', config.initialId ?? null),
		);
	});

	const initialSeed = enabled ? (config.initialSeed ?? null) : null;
	const [initialPeerSwr] = useState<PakkiPaginatorSnapshot<T> | undefined>(() => {
		if (!enabled || initialSeed || config.resume !== undefined || autoInitialResume || !config.peerSwrCacheKey) {
			return undefined;
		}
		if (config.initialDate != null) return undefined;
		const resolved = typeof config.params === 'function' ? config.params() : config.params;
		return readPaginatorPeerSwrSnapshot<T>(
			config.peerSwrCacheKey,
			activeAccountId,
			buildPaginatorSlotKey(config.endpoint, resolved, config.initialDirection ?? 'older', config.initialId ?? null),
		);
	});

	const resume = enabled && !initialSeed ? (config.resume ?? autoInitialResume) : undefined;
	const initialRenderSnapshot = resume ?? initialPeerSwr;
	const resumed = useRef(Boolean(resume));
	const pendingPeerSwrRevalidateRef = useRef(Boolean(initialPeerSwr));
	const peerSwrBaselineMaxIdRef = useRef<string | null>(
		initialPeerSwr && initialPeerSwr.items.length > 0
			? maxEntityNewestCursorId(initialPeerSwr.items)
			: null,
	);
	const hasRunOrConsumedInitRef = useRef(Boolean(resume || initialSeed || initialPeerSwr));
	const settledReloadKeyRef = useRef<string | null>(null);
	const settledSeedKeyRef = useRef<string | null>(initialSeed?.key ?? null);
	const [resumedFromHistory, setResumedFromHistory] = useState<boolean>(Boolean(autoInitialResume));
	const [hasCatchUpGap, setHasCatchUpGapState] = useState<boolean>(() => Boolean(resume?.retrySinceId != null));
	const hasCatchUpGapRef = useRef<boolean>(Boolean(resume?.retrySinceId != null));
	const setHasCatchUpGapSync = useCallback((next: boolean) => {
		hasCatchUpGapRef.current = next;
		setHasCatchUpGapState(next);
	}, []);
	const getHasCatchUpGap = useCallback(() => hasCatchUpGapRef.current, []);
	const pendingReleaseAfterCatchUpRef = useRef<{ trim: boolean } | null>(null);
	const getItems = useCallback((): readonly T[] => itemsRef.current, []);
	const getAheadQueueItems = useCallback((): readonly T[] => aheadQueueRef.current, []);
	const [items, setItems] = useState<T[]>(() => visiblePageItems(initialSeed?.items ?? initialRenderSnapshot?.items ?? []));
	const [aheadQueueItems, setAheadQueueItems] = useState<T[]>(() => visiblePageItems(resume?.aheadQueueItems ?? []));
	const [fetching, setFetching] = useState<boolean>(enabled && !initialRenderSnapshot && !initialSeed);
	const [revalidating, setRevalidatingState] = useState<boolean>(Boolean(initialPeerSwr));
	const revalidatingRef = useRef<boolean>(Boolean(initialPeerSwr));
	const setRevalidatingSync = useCallback((next: boolean) => {
		revalidatingRef.current = next;
		setRevalidatingState(next);
	}, []);
	const getRevalidating = useCallback(() => revalidatingRef.current, []);
	const [fetchingOlder, setFetchingOlder] = useState(false);
	const [fetchingNewer, setFetchingNewer] = useState(false);
	const [autoFetchOlderPaused, setAutoFetchOlderPaused] = useState(false);
	const [autoFetchNewerPaused, setAutoFetchNewerPaused] = useState(false);
	const [error, setErrorState] = useState(false);
	const errorRef = useRef(false);
	const setError = useCallback((next: boolean) => {
		errorRef.current = next;
		setErrorState(next);
	}, []);
	const getError = useCallback(() => errorRef.current, []);
	const [syncError, setSyncErrorState] = useState<ApiSyncErrorKind | null>(null);
	const syncErrorRef = useRef<ApiSyncErrorKind | null>(null);
	const setSyncErrorSync = useCallback((next: ApiSyncErrorKind | null) => {
		syncErrorRef.current = next;
		setSyncErrorState(next);
	}, []);
	const [fetchOlderError, setFetchOlderErrorState] = useState<ApiSyncErrorKind | null>(null);
	const fetchOlderErrorRef = useRef<ApiSyncErrorKind | null>(null);
	const setFetchOlderErrorSync = useCallback((next: ApiSyncErrorKind | null) => {
		fetchOlderErrorRef.current = next;
		setFetchOlderErrorState(next);
	}, []);
	const [fetchNewerError, setFetchNewerErrorState] = useState<ApiSyncErrorKind | null>(null);
	const fetchNewerErrorRef = useRef<ApiSyncErrorKind | null>(null);
	const setFetchNewerErrorSync = useCallback((next: ApiSyncErrorKind | null) => {
		fetchNewerErrorRef.current = next;
		setFetchNewerErrorState(next);
	}, []);
	const getSyncError = useCallback(() => syncErrorRef.current, []);
	const lastFetchErrorStatusRef = useRef<number | null>(null);
	const lastFetchErrorCodeRef = useRef<string | null>(null);
	const lastFetchAbortedRef = useRef(false);
	const [canFetchOlder, setCanFetchOlder] = useState(initialSeed ? (initialSeed.canFetchOlder && !config.noPaging) : (initialRenderSnapshot?.canFetchOlder ?? false));
	const [canFetchNewer, setCanFetchNewer] = useState(resume?.canFetchNewer ?? false);
	const [order, setOrderState] = useState<'newest' | 'oldest'>(() => resume?.order ?? config.order ?? 'newest');
	const [initialDate, setInitialDateState] = useState<number | null>(() => (
		resume?.initialDate !== undefined ? resume.initialDate : (config.initialDate ?? null)
	));
	const [searchQuery, setSearchQueryState] = useState<string | null>(() => resume?.searchQuery ?? null);

	const configRef = useRef(config);
	configRef.current = config;
	const accountIdRef = useRef<string | null>(activeAccountId);
	const prefetchTaskIdRef = useRef<string>('');
	if (prefetchTaskIdRef.current === '') {
		prefetchTaskIdRef.current = `page:older:pakki:${++nextPakkiPaginatorWarmupId}`;
	}
	const prefetchedOlderRef = useRef<PakkiPrefetchedOlderSlot<T> | null>(null);

	const getWarmupAdapter = useCallback((): PakkiPaginatorWarmupAdapter => (
		configRef.current.warmup ?? {
			enqueue: enqueuePakkiWarmup,
			cancel: cancelPakkiWarmup,
			cancelGroup: cancelPakkiWarmupGroup,
			warmupMfmTexts: (id, texts) => {
				const client = getSharedOffthreadComputeClient();
				if (!client.isWorkerRunning()) {
					enqueuePakkiChunkedCpu({
						id,
						group: 'prep:mfm',
						priority: 1,
						sliceBudgetMs: 5,
						items: texts,
						processItem: (text) => warmPakkiMfmCached(text, false),
					});
					return;
				}
				enqueuePakkiWarmup({
					id,
					group: 'prep:mfm',
					lane: 'idle',
					priority: 1,
					mode: 'repeatable',
					resource: 'cpu',
					run: async (signal) => {
						if (signal.aborted) return;
						if (!client.isWorkerRunning()) {
							const uncached = texts.filter((text) => !hasPakkiMfmCached(text, false));
							if (uncached.length > 0) {
								enqueuePakkiChunkedCpu({
									id: `${id}:chunked`,
									group: 'prep:mfm',
									priority: 1,
									sliceBudgetMs: 5,
									items: uncached,
									processItem: (text) => warmPakkiMfmCached(text, false),
								});
							}
							return;
						}
						const items = texts
							.filter((text) => !hasPakkiMfmCached(text, false))
							.map((text) => ({ mode: 'full' as const, text }));
						if (items.length === 0) return;
						const results = await client.parseMfmBatch(items, { allowMainThreadFallback: false });
						if (!signal.aborted && results.length > 0) {
							seedPakkiSpeculativeMfmAstBatch(results);
						}
					},
				});
			},
		}
	), []);

	const cancelPrefetchTask = useCallback((warmup: PakkiPaginatorWarmupAdapter) => {
		if (warmup.cancel) {
			warmup.cancel(prefetchTaskIdRef.current);
		} else {
			warmup.cancelGroup(`${prefetchTaskIdRef.current}:`);
		}
	}, []);

	const clearPrefetchedOlder = useCallback((abortJoined = true) => {
		const slot = prefetchedOlderRef.current;
		const warmup = getWarmupAdapter();
		if (!slot) {
			cancelPrefetchTask(warmup);
			return;
		}
		prefetchedOlderRef.current = null;
		slot.cleanup();
		cancelPrefetchTask(warmup);
		if (!slot.joinedByForeground || abortJoined) {
			slot.controller.abort();
		}
	}, [cancelPrefetchTask, getWarmupAdapter]);

	if (accountIdRef.current !== activeAccountId) {
		accountIdRef.current = activeAccountId;
		clearPrefetchedOlder();
	}

	const itemsRef = useRef<T[]>(items);
	const aheadQueueRef = useRef<T[]>(aheadQueueItems);
	const fetchingRef = useRef<boolean>(fetching);
	const fetchingOlderRef = useRef<boolean>(fetchingOlder);
	const fetchingNewerRef = useRef<boolean>(fetchingNewer);
	const queueDuringRecovery = useRef(false);
	const canFetchOlderRef = useRef<boolean>(canFetchOlder);
	const canFetchNewerRef = useRef<boolean>(canFetchNewer);
	const orderRef = useRef<'newest' | 'oldest'>(order);
	const initialDateRef = useRef<number | null>(initialDate);
	const searchQueryRef = useRef<string | null>(searchQuery);
	const initialDirectionRef = useRef<'older' | 'newer'>(
		resume?.order != null
			? (resume.order === 'oldest' ? 'newer' : 'older')
			: (config.initialDirection ?? 'older'),
	);

	const prevPropInitialDirectionRef = useRef(config.initialDirection);
	if (config.initialDirection !== prevPropInitialDirectionRef.current) {
		prevPropInitialDirectionRef.current = config.initialDirection;
		initialDirectionRef.current = config.initialDirection ?? 'older';
	}

	const prevPropInitialDateRef = useRef(config.initialDate);
	useEffect(() => {
		if (config.initialDate !== prevPropInitialDateRef.current) {
			prevPropInitialDateRef.current = config.initialDate;
			const nextDate = config.initialDate ?? null;
			initialDateRef.current = nextDate;
			setInitialDateState(nextDate);
		}
	}, [config.initialDate]);

	const autoFetchOlderPausedRef = useRef(false);
	const requestGenerationRef = useRef(0);
	const olderEpochRef = useRef(0);
	const rawOldestCursorRef = useRef<string | null>(
		initialSeed
			? (initialSeed.rawOldestCursor ?? initialSeed.items.at(-1)?.id ?? null)
			: (initialRenderSnapshot?.rawOldestCursor ?? null),
	);
	const headCursorIdRef = useRef<string | null>(resume?.headCursorId ?? null);
	const stagedGapPageRef = useRef<StagedGapPage<T> | null>(null);
	const hydratedCeilingIdRef = useRef<string | null>(null);
	const hydratedIdsRef = useRef<Set<string> | null>(null);
	const requestControllerRef = useRef<AbortController | null>(null);
	const catchUpSeqRef = useRef(0);
	const catchUpGapEpochRef = useRef(0);
	const catchUpControllerRef = useRef<AbortController | null>(null);
	const fetchNewerPromiseRef = useRef<Promise<void> | null>(null);
	const retryCursor = useRef<{ sinceId?: string } | null>(
		resume?.retrySinceId != null ? { sinceId: resume.retrySinceId } : null,
	);
	const getRetrySinceId = useCallback(() => retryCursor.current?.sinceId ?? null, []);
	const getFetching = useCallback(() => fetchingRef.current, []);
	const getHeadCursorId = useCallback(() => headCursorIdRef.current, []);
	const getRawOldestCursor = useCallback(() => rawOldestCursorRef.current, []);
	const seedRetrySinceId = useCallback((sinceId: string) => {
		if (!sinceId) return;
		catchUpGapEpochRef.current += 1;
		if (retryCursor.current?.sinceId == null || sinceId < retryCursor.current.sinceId) {
			retryCursor.current = { sinceId };
		}
	}, []);
	const markSnapshotCatchUpPending = useCallback(() => {
		catchUpGapEpochRef.current += 1;
		setHasCatchUpGapSync(true);
	}, [setHasCatchUpGapSync]);
	const getHasTrimmedHead = useCallback(() => {
		if (orderRef.current !== 'newest' || headCursorIdRef.current == null) return false;
		const topVisible = itemsRef.current[0];
		return topVisible != null && getEntityNewestCursorId(topVisible) < headCursorIdRef.current;
	}, []);
	const advanceHeadCursor = useCallback((candidates: readonly T[]) => {
		for (let i = 0; i < candidates.length; i++) {
			const id = getEntityNewestCursorId(candidates[i]!);
			if (headCursorIdRef.current != null && id > headCursorIdRef.current) {
				headCursorIdRef.current = id;
			}
		}
	}, []);
	const sortQueueOnRelease = useRef(false);

	const setItemsSync = useCallback((next: T[]) => {
		itemsRef.current = next;
		setItems(next);
	}, []);

	const setQueueSync = useCallback((next: T[]) => {
		aheadQueueRef.current = next;
		if (!next.length) sortQueueOnRelease.current = false;
		setAheadQueueItems(next);
	}, []);

	const setFetchingSync = useCallback((next: boolean) => {
		fetchingRef.current = next;
		setFetching(next);
	}, []);

	const setFetchingOlderSync = useCallback((next: boolean) => {
		fetchingOlderRef.current = next;
		setFetchingOlder(next);
	}, []);

	const setFetchingNewerSync = useCallback((next: boolean) => {
		fetchingNewerRef.current = next;
		setFetchingNewer(next);
	}, []);

	const setCanFetchOlderSync = useCallback((next: boolean) => {
		canFetchOlderRef.current = next;
		setCanFetchOlder(next);
	}, []);

	const setCanFetchNewerSync = useCallback((next: boolean) => {
		canFetchNewerRef.current = next;
		setCanFetchNewer(next);
	}, []);

	const processFetchedItems = useCallback((rawItems: T[]): T[] => {
		const cb = configRef.current.onItemsFetched;
		if (cb) {
			const res = cb(rawItems);
			return visiblePageItems(Array.isArray(res) ? res : rawItems);
		}
		ingestPakkiNotes(rawItems.filter((item): item is T & Misskey.entities.Note => isMisskeyNoteEntity(item)));
		return visiblePageItems(rawItems);
	}, []);

	const buildBaseParams = useCallback((): Record<string, unknown> => {
		const cfg = configRef.current;
		const resolved = typeof cfg.params === 'function' ? cfg.params() : cfg.params;
		const queryText = searchQueryRef.current;
		const searchKey = cfg.searchParamName ?? 'search';
		return {
			...resolved,
			...(queryText != null && queryText.trim() !== '' ? { [searchKey]: queryText } : {}),
		};
	}, []);

	const runFetch = useCallback(async (
		params: Record<string, unknown>,
		signal: AbortSignal,
		catchUp = false,
		requestOptions?: PakkiPaginatorRequestOptions,
		allowIntentConsume = false,
	): Promise<T[] | null> => {
		const cfg = configRef.current;
		const fetcher = cfg.fetcher ?? ((ep: string, p: Record<string, unknown>, sig?: AbortSignal, opts?: PakkiPaginatorRequestOptions) => pakkiApi<T[]>(ep, p, sig, undefined, opts));
		lastFetchErrorStatusRef.current = null;
		lastFetchErrorCodeRef.current = null;
		lastFetchAbortedRef.current = false;
		try {
			const intentPromise = allowIntentConsume && !cfg.fetcher && !catchUp
				? consumePakkiPrimaryNavIntent<T>(cfg.endpoint, params, signal)
				: null;
			const res = intentPromise != null
				? await intentPromise
				: requestOptions !== undefined
					? await fetcher(cfg.endpoint, params, signal, requestOptions)
					: await fetcher(cfg.endpoint, params, signal);
			if (Array.isArray(res)) return res;
			if (catchUp) console.warn('[pakki] Invalid timeline catch-up response', cfg.endpoint);
			return null;
		} catch (err) {
			if (isCallerAbortError(err, signal)) {
				lastFetchAbortedRef.current = true;
				return null;
			}
			const { httpStatus, errorCode } = extractApiErrorStatusAndCode(err);
			lastFetchErrorStatusRef.current = httpStatus;
			lastFetchErrorCodeRef.current = errorCode;
			if (catchUp && !signal.aborted) console.warn('[pakki] Timeline catch-up failed', cfg.endpoint, err);
			return null;
		}
	}, []);

	const getNewestId = useCallback((fromVisible = false): string | undefined => {
		let newest: string | undefined;
		for (const item of !fromVisible && aheadQueueRef.current.length ? aheadQueueRef.current : itemsRef.current) {
			const id = getEntityNewestCursorId(item);
			if (newest == null || id > newest) newest = id;
		}
		if (!fromVisible && orderRef.current === 'newest' && headCursorIdRef.current != null) {
			if (newest == null || headCursorIdRef.current > newest) {
				newest = headCursorIdRef.current;
			}
		}
		return newest;
	}, []);

	const getOldestId = useCallback((): string | undefined => {
		let oldest: string | undefined;
		for (const { id } of itemsRef.current) {
			if (oldest == null || id < oldest) oldest = id;
		}
		const rawOldest = rawOldestCursorRef.current;
		if (rawOldest != null && (oldest == null || rawOldest < oldest)) {
			return rawOldest;
		}
		return oldest;
	}, []);

	const trimItems = useCallback((nextItems: T[]): T[] => {
		if (nextItems.length >= MAX_ITEMS) {
			setCanFetchOlderSync(true);
		}
		if (nextItems.length <= MAX_ITEMS) {
			return nextItems;
		}
		const sliced = nextItems.slice(0, MAX_ITEMS);
		olderEpochRef.current += 1;
		rawOldestCursorRef.current = sliced.at(-1)?.id ?? null;
		clearPrefetchedOlder();
		setFetchingOlderSync(false);
		autoFetchOlderPausedRef.current = false;
		setAutoFetchOlderPaused(false);
		return sliced;
	}, [clearPrefetchedOlder, setCanFetchOlderSync, setFetchingOlderSync]);

	const unshiftItems = useCallback((newItems: readonly T[], trim = true, sortById = false) => {
		const uniqueItems = getNewItems(newItems, itemsRef.current);
		if (uniqueItems.length === 0) return;
		const combined = [...uniqueItems, ...itemsRef.current];
		if (sortById) combined.sort(newestFirst);
		setItemsSync(trim ? trimItems(combined) : combined);
	}, [setItemsSync, trimItems]);

	const pushItems = useCallback((oldItems: readonly T[]) => {
		const uniqueItems = getNewItems(oldItems, itemsRef.current);
		if (uniqueItems.length === 0) return;
		setItemsSync([...itemsRef.current, ...uniqueItems]);
	}, [setItemsSync]);

	const enqueueItems = useCallback((incoming: readonly T[], sortById = false) => {
		const uniqueItems = getNewItems(incoming, [...itemsRef.current, ...aheadQueueRef.current]);
		if (uniqueItems.length === 0) return;
		const combined = [...uniqueItems, ...aheadQueueRef.current];
		if (sortById) {
			combined.sort(newestFirst);
			sortQueueOnRelease.current = true;
		}
		setQueueSync(combined.slice(0, MAX_QUEUE_ITEMS));
	}, [setQueueSync]);

	const firstPage = useCallback(async (
		signal: AbortSignal,
		kind: 'init' | 'reload' = 'init',
		requestOptions?: PakkiPaginatorRequestOptions,
	) => {
		const cfg = configRef.current;
		const limit = cfg.initialLimit ?? FIRST_FETCH_LIMIT;
		const direction = initialDirectionRef.current;
		const initialId = cfg.initialId ?? null;
		const date = initialDateRef.current;
		const transientParams = cfg.getTransientRequestParams?.(kind) ?? {};

		const directionParams: Record<string, unknown> = (initialId == null && date == null && direction === 'newer')
			? { sinceId: '0' }
			: direction === 'newer'
				? {
					...(initialId != null ? { sinceId: initialId } : {}),
					...(date != null ? { sinceDate: date } : {}),
				}
				: (initialId != null || date != null) && direction === 'older'
					? {
						...(initialId != null ? { untilId: initialId } : {}),
						...(date != null ? { untilDate: date } : {}),
					}
					: {};

		const requestParams: Record<string, unknown> = {
			...buildBaseParams(),
			...transientParams,
			limit,
			...(cfg.allowPartial ? { allowPartial: true } : {}),
			...directionParams,
		};

		const apiRes = await runFetch(requestParams, signal, false, requestOptions, kind === 'init');
		if (apiRes == null) return null;
		const ordered = (initialId != null || date != null) && direction === 'newer'
			? [...apiRes].reverse()
			: apiRes;
		return { ordered, direction, limit };
	}, [buildBaseParams, runFetch]);

	const canSpeculativePrefetchOlder = useCallback((): boolean => {
		const cfg = configRef.current;
		return (cfg.enabled ?? true)
			&& (!cfg.fetcher || cfg.allowSpeculativePrefetch === true)
			&& isSpeculativeOlderNoteEndpoint(cfg.endpoint)
			&& !cfg.offsetMode
			&& !cfg.noPaging
			&& orderRef.current === 'newest'
			&& canFetchOlderRef.current
			&& !fetchingRef.current
			&& !fetchingOlderRef.current
			&& !errorRef.current
			&& syncErrorRef.current == null
			&& fetchOlderErrorRef.current == null
			&& !autoFetchOlderPausedRef.current
			&& itemsRef.current.length > 0
			&& getOldestId() != null;
	}, [getOldestId]);

	const buildOlderPrefetchParams = useCallback((untilId: string): Record<string, unknown> => {
		const cfg = configRef.current;
		const limit = cfg.subsequentLimit ?? SECOND_FETCH_LIMIT;
		const transientParams = cfg.getTransientRequestParams?.('older') ?? {};
		return {
			...buildBaseParams(),
			...transientParams,
			limit,
			untilId,
		};
	}, [buildBaseParams]);

	const prefetchOlder = useCallback(() => {
		if (!canSpeculativePrefetchOlder()) return;
		const untilId = getOldestId();
		if (!untilId) return;
		const cfg = configRef.current;
		const requestParams = buildOlderPrefetchParams(untilId);
		const accountId = accountIdRef.current;
		const key = `${accountId ?? ''}:${cfg.endpoint}:${orderRef.current}:${JSON.stringify(requestParams)}`;
		const generation = requestGenerationRef.current;
		const olderEpoch = olderEpochRef.current;
		const existing = prefetchedOlderRef.current;
		if (
			existing
			&& existing.key === key
			&& existing.accountId === accountId
			&& existing.untilId === untilId
			&& existing.generation === generation
			&& existing.olderEpoch === olderEpoch
			&& (!existing.settled || existing.result != null)
		) {
			return;
		}
		clearPrefetchedOlder();

		const slotController = new AbortController();
		const mutatedNoteIds = new Set<string>();
		const unsubMutations = subscribePakkiNoteMutations((noteId) => {
			mutatedNoteIds.add(noteId);
		});
		let detachSchedulerAbort: (() => void) | null = null;
		let cleaned = false;
		const slot: PakkiPrefetchedOlderSlot<T> = {
			key,
			accountId,
			untilId,
			generation,
			olderEpoch,
			controller: slotController,
			settled: false,
			inFlightStarted: false,
			joinedByForeground: false,
			result: null,
			promise: null,
			mutatedNoteIds,
			cleanup: () => {
				if (cleaned) return;
				cleaned = true;
				detachSchedulerAbort?.();
				detachSchedulerAbort = null;
				unsubMutations();
			},
		};
		prefetchedOlderRef.current = slot;

		const warmup = getWarmupAdapter();
		warmup.enqueue({
			id: prefetchTaskIdRef.current,
			group: `${prefetchTaskIdRef.current}:`,
			lane: 'idle',
			priority: 2,
			mode: 'repeatable',
			resource: 'network',
			run: async (schedulerSignal) => {
				if (schedulerSignal.aborted || prefetchedOlderRef.current !== slot) return;
				const currentUntilId = getOldestId();
				if (
					!canSpeculativePrefetchOlder()
					|| requestGenerationRef.current !== slot.generation
					|| olderEpochRef.current !== slot.olderEpoch
					|| currentUntilId !== slot.untilId
					|| accountIdRef.current !== slot.accountId
					|| configRef.current.endpoint !== cfg.endpoint
				) {
					clearPrefetchedOlder();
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
				const reqPromise = pakkiApi<T[]>(
					cfg.endpoint,
					requestParams,
					slotController.signal,
					undefined,
					{
						silent: true,
						priority: 'low',
						deferIngest: true,
						...(slot.accountId ? { expectedAccountId: slot.accountId } : {}),
					},
				).then((res) => (Array.isArray(res) ? res : null)).catch(() => null);
				slot.promise = reqPromise;
				const res = await reqPromise;
				detachSchedulerAbort?.();
				detachSchedulerAbort = null;
				if (prefetchedOlderRef.current !== slot) return;

				if (
					res == null
					|| requestGenerationRef.current !== slot.generation
					|| olderEpochRef.current !== slot.olderEpoch
					|| getOldestId() !== slot.untilId
					|| accountIdRef.current !== slot.accountId
					|| configRef.current.endpoint !== cfg.endpoint
				) {
					if (!slot.joinedByForeground) {
						clearPrefetchedOlder();
					}
					return;
				}
				slot.result = res;
				slot.settled = true;
				const texts = extractSpeculativeNoteMfmTexts(res, 20);
				if (texts.length > 0) {
					const jobId = `prep:notes:${prefetchTaskIdRef.current}:${slot.olderEpoch}`;
					if (warmup.warmupMfmTexts) {
						warmup.warmupMfmTexts(jobId, texts);
					} else {
						warmup.enqueueChunkedCpu?.({
							id: jobId,
							group: 'prep:mfm',
							priority: 1,
							sliceBudgetMs: 5,
							items: texts,
							processItem: (text) => warmPakkiMfmCached(text, false),
						});
					}
				}
			},
		});
	}, [buildOlderPrefetchParams, canSpeculativePrefetchOlder, clearPrefetchedOlder, getOldestId, getWarmupAdapter]);

	const persistPeerSwrSnapshot = useCallback((
		overrideItems?: T[],
		overrideCanFetchOlder?: boolean,
		overrideRawOldestCursor?: string | null,
	) => {
		const cfg = configRef.current;
		if (!cfg.peerSwrCacheKey) return;
		if (searchQueryRef.current != null || initialDateRef.current != null || orderRef.current !== (cfg.order ?? 'newest')) {
			return;
		}
		const targetItems = overrideItems ?? itemsRef.current;
		if (targetItems.length === 0) return;
		const resolved = typeof cfg.params === 'function' ? cfg.params() : cfg.params;
		const slotKey = buildPaginatorSlotKey(cfg.endpoint, resolved, cfg.initialDirection ?? 'older', cfg.initialId ?? null);
		writePaginatorPeerSwrSnapshot<T>(
			cfg.peerSwrCacheKey,
			accountIdRef.current,
			slotKey,
			{
				items: targetItems,
				aheadQueueItems: [],
				canFetchOlder: overrideCanFetchOlder ?? canFetchOlderRef.current,
				canFetchNewer: false,
				order: orderRef.current,
				initialDate: null,
				searchQuery: null,
				rawOldestCursor: overrideRawOldestCursor !== undefined ? overrideRawOldestCursor : rawOldestCursorRef.current,
				headCursorId: null,
				retrySinceId: null,
			},
			{ offsetMode: cfg.offsetMode },
		);
	}, []);

	const removePeerSwrSnapshot = useCallback(() => {
		const cfg = configRef.current;
		if (!cfg.peerSwrCacheKey) return;
		const resolved = typeof cfg.params === 'function' ? cfg.params() : cfg.params;
		const slotKey = buildPaginatorSlotKey(cfg.endpoint, resolved, cfg.initialDirection ?? 'older', cfg.initialId ?? null);
		deletePaginatorPeerSwrSnapshot(cfg.peerSwrCacheKey, accountIdRef.current, slotKey);
	}, []);

	const init = useCallback(async (initOptions?: PakkiPaginatorInitOptions) => {
		const background = Boolean(initOptions?.background);
		const externalSignal = initOptions?.externalSignal;
		if (externalSignal?.aborted) return;
		pendingPeerSwrRevalidateRef.current = false;
		setRevalidatingSync(false);
		const earlyLive = initOptions?.preserveLiveItems
			? [...itemsRef.current, ...aheadQueueRef.current]
			: [];
		clearPrefetchedOlder();
		stagedGapPageRef.current = null;
		hydratedCeilingIdRef.current = null;
		hydratedIdsRef.current = null;
		const generation = ++requestGenerationRef.current;
		olderEpochRef.current += 1;
		rawOldestCursorRef.current = null;
		headCursorIdRef.current = null;
		requestControllerRef.current?.abort();
		const controller = new AbortController();
		requestControllerRef.current = controller;
		let abortedByExternal = false;
		const onExternalAbort = () => {
			abortedByExternal = true;
			controller.abort();
		};
		externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
		if (background || initOptions?.skipNextAutoInit) {
			settledReloadKeyRef.current = configRef.current.reloadKey ?? configRef.current.endpoint;
			hasRunOrConsumedInitRef.current = true;
		}
		configRef.current.onInit?.('start', { background });

		setItemsSync([]);
		setQueueSync([]);
		setResumedFromHistory(false);
		setHasCatchUpGapSync(false);
		pendingReleaseAfterCatchUpRef.current = null;
		fetchNewerPromiseRef.current = null;
		queueDuringRecovery.current = false;
		retryCursor.current = null;
		setFetchingOlderSync(false);
		setFetchingNewerSync(false);
		autoFetchOlderPausedRef.current = false;
		setAutoFetchOlderPaused(false);
		setAutoFetchNewerPaused(false);
		setCanFetchOlderSync(false);
		setCanFetchNewerSync(false);
		setSyncErrorSync(null);
		setFetchOlderErrorSync(null);
		setFetchNewerErrorSync(null);
		setError(false);
		setFetchingSync(true);

		const baseInitRequestOptions = background ? { priority: 'low' as const, silent: true } : undefined;
		const timelineBudget = isTimelineFeedEndpoint(configRef.current.endpoint)
			? resolveInitialTimelineRequestBudget({ background })
			: undefined;
		const initRequestOptions = timelineBudget
			? { ...baseInitRequestOptions, ...timelineBudget }
			: baseInitRequestOptions;
		const page = await firstPage(
			controller.signal,
			'init',
			initRequestOptions,
		).finally(() => {
			externalSignal?.removeEventListener('abort', onExternalAbort);
		});
		if (generation !== requestGenerationRef.current) return;
		if (abortedByExternal || externalSignal?.aborted) {
			if (background && settledReloadKeyRef.current === (configRef.current.reloadKey ?? configRef.current.endpoint)) {
				settledReloadKeyRef.current = null;
			}
			setFetchingSync(false);
			configRef.current.onInit?.('aborted', { background });
			return;
		}

		if (!page) {
			if (!background && !lastFetchAbortedRef.current) timelineTelemetry?.failure();
			setSyncErrorSync(null);
			setError(true);
			setFetchingSync(false);
			configRef.current.onInit?.('error', {
				background,
				httpStatus: lastFetchErrorStatusRef.current,
				errorCode: lastFetchErrorCodeRef.current,
			});
			return;
		}

		const { ordered, direction, limit } = page;
		const cfg = configRef.current;
		const processed = processFetchedItems(ordered);
		if (!cfg.offsetMode && processed.length > 0) {
			let visOldest = processed[0]!.id;
			for (let i = 1; i < processed.length; i++) {
				const id = processed[i]!.id;
				if (id < visOldest) visOldest = id;
			}
			rawOldestCursorRef.current = visOldest;
		}
		if (!cfg.offsetMode && direction === 'older' && orderRef.current === 'newest' && earlyLive.length > 0) {
			const newestFetchedId = maxEntityNewestCursorId(processed);
			const keptEarly = earlyLive.filter((item) => newestFetchedId == null || getEntityNewestCursorId(item) > newestFetchedId);
			const merged = getNewItems([...keptEarly, ...processed], []).sort(newestFirst);
			pushItems(merged);
		} else {
			pushItems(processed);
		}

		const canMore = cfg.noPaging
			? false
			: cfg.canFetchDetection === 'limit'
				? ordered.length >= limit
				: ordered.length > 0;

		if (direction === 'older') {
			setCanFetchOlderSync(canMore);
		} else {
			setCanFetchNewerSync(canMore);
		}

		setSyncErrorSync(null);
		setFetchOlderErrorSync(null);
		setFetchNewerErrorSync(null);
		setError(false);
		setFetchingSync(false);
		persistPeerSwrSnapshot(itemsRef.current, canMore, rawOldestCursorRef.current);
		if (!background) timelineTelemetry?.success();
		configRef.current.onInit?.('success', { background });
	}, [
		clearPrefetchedOlder,
		firstPage,
		persistPeerSwrSnapshot,
		processFetchedItems,
		pushItems,
		setCanFetchNewerSync,
		setCanFetchOlderSync,
		setFetchNewerErrorSync,
		setFetchOlderErrorSync,
		setFetchingNewerSync,
		setFetchingOlderSync,
		setFetchingSync,
		setHasCatchUpGapSync,
		setItemsSync,
		setQueueSync,
		setRevalidatingSync,
		setSyncErrorSync,
		timelineTelemetry,
	]);

	const evictOnDefinitiveAccessFailure = useCallback((errStatus: number | null, errCode: string | null): boolean => {
		const isDisabled = isTimelineDisabledErrorCode(errCode);
		if (!isDisabled && errStatus !== 401 && errStatus !== 403) {
			return false;
		}
		clearPrefetchedOlder();
		stagedGapPageRef.current = null;
		hydratedCeilingIdRef.current = null;
		hydratedIdsRef.current = null;
		headCursorIdRef.current = null;
		pendingReleaseAfterCatchUpRef.current = null;
		retryCursor.current = null;
		setHasCatchUpGapSync(false);
		setItemsSync([]);
		setQueueSync([]);
		setCanFetchOlderSync(false);
		setCanFetchNewerSync(false);
		autoFetchOlderPausedRef.current = false;
		setAutoFetchOlderPaused(false);
		setAutoFetchNewerPaused(false);
		setSyncErrorSync(null);
		setFetchOlderErrorSync(null);
		setFetchNewerErrorSync(null);
		setError(true);
		if (isDisabled) {
			if (configRef.current.onFeedDenied) configRef.current.onFeedDenied(errCode!);
			else configRef.current.onAuthError?.(403);
		} else {
			configRef.current.onAuthError?.((errStatus === 401 ? 401 : 403));
		}
		return true;
	}, [
		clearPrefetchedOlder,
		setCanFetchNewerSync,
		setCanFetchOlderSync,
		setFetchNewerErrorSync,
		setFetchOlderErrorSync,
		setHasCatchUpGapSync,
		setItemsSync,
		setQueueSync,
		setSyncErrorSync,
	]);

	const revalidatePeerSwr = useCallback(async () => {
		clearPrefetchedOlder();
		const generation = ++requestGenerationRef.current;
		olderEpochRef.current += 1;
		requestControllerRef.current?.abort();
		const controller = new AbortController();
		requestControllerRef.current = controller;
		setRevalidatingSync(true);
		configRef.current.onInit?.('start', { background: true });
		const baselineMaxId = peerSwrBaselineMaxIdRef.current;
		const page = await firstPage(controller.signal, 'init', { priority: 'low', silent: true });
		if (generation !== requestGenerationRef.current) return;
		if (!page) {
			setRevalidatingSync(false);
			if (lastFetchAbortedRef.current) {
				configRef.current.onInit?.('aborted', { background: true });
				return;
			}
			const errStatus = lastFetchErrorStatusRef.current;
			const errCode = lastFetchErrorCodeRef.current;
			if (evictOnDefinitiveAccessFailure(errStatus, errCode)) {
				removePeerSwrSnapshot();
				configRef.current.onInit?.('error', {
					background: true,
					httpStatus: errStatus,
					errorCode: errCode,
				});
				return;
			}
			setSyncErrorSync(classifyApiSyncError(errStatus, errCode));
			configRef.current.onInit?.('error', {
				background: true,
				httpStatus: errStatus,
				errorCode: errCode,
			});
			return;
		}
		const { ordered, direction, limit } = page;
		const cfg = configRef.current;
		const processed = processFetchedItems(ordered);
		let nextRawOldest: string | null = null;
		if (!cfg.offsetMode && processed.length > 0) {
			let visOldest = processed[0]!.id;
			for (let i = 1; i < processed.length; i++) {
				const id = processed[i]!.id;
				if (id < visOldest) visOldest = id;
			}
			nextRawOldest = visOldest;
		}
		rawOldestCursorRef.current = nextRawOldest;
		headCursorIdRef.current = null;
		let nextItems = processed;
		if (!cfg.offsetMode && direction === 'older' && orderRef.current === 'newest' && baselineMaxId != null) {
			const newestFetchedId = maxEntityNewestCursorId(processed);
			const incomingLive = [...itemsRef.current, ...aheadQueueRef.current].filter((item) => {
				const cid = getEntityNewestCursorId(item);
				return cid > baselineMaxId && (newestFetchedId == null || cid > newestFetchedId);
			});
			if (incomingLive.length > 0) {
				nextItems = getNewItems([...incomingLive, ...processed], []).sort(newestFirst);
			}
		}
		setItemsSync(nextItems);
		const canMore = cfg.noPaging
			? false
			: cfg.canFetchDetection === 'limit'
				? ordered.length >= limit
				: ordered.length > 0;
		if (direction === 'older') {
			setCanFetchOlderSync(canMore);
		} else {
			setCanFetchNewerSync(canMore);
		}
		setSyncErrorSync(null);
		setFetchOlderErrorSync(null);
		setFetchNewerErrorSync(null);
		setError(false);
		setRevalidatingSync(false);
		persistPeerSwrSnapshot(nextItems, canMore, nextRawOldest);
		configRef.current.onInit?.('success', { background: true });
	}, [
		clearPrefetchedOlder,
		evictOnDefinitiveAccessFailure,
		firstPage,
		persistPeerSwrSnapshot,
		processFetchedItems,
		removePeerSwrSnapshot,
		setCanFetchNewerSync,
		setCanFetchOlderSync,
		setFetchNewerErrorSync,
		setFetchOlderErrorSync,
		setItemsSync,
		setRevalidatingSync,
		setSyncErrorSync,
	]);

	const reload = useCallback(async (options?: { keepItems?: boolean }) => {
		clearPrefetchedOlder();
		if (!options?.keepItems || error) return init();
		pendingPeerSwrRevalidateRef.current = false;
		setRevalidatingSync(false);
		hydratedIdsRef.current = null;
		if (fetchingRef.current) return;
		const generation = requestGenerationRef.current;
		const controller = requestControllerRef.current ??= new AbortController();
		setFetchingNewerSync(true);
		const page = await firstPage(controller.signal, 'reload').finally(() => {
			if (generation === requestGenerationRef.current) {
				setFetchingNewerSync(false);
			}
		});
		if (generation !== requestGenerationRef.current) return;
		if (!page) {
			if (lastFetchAbortedRef.current) return;
			timelineTelemetry?.failure();
			const errStatus = lastFetchErrorStatusRef.current;
			const errCode = lastFetchErrorCodeRef.current;
			if (evictOnDefinitiveAccessFailure(errStatus, errCode)) {
				return;
			}
			setSyncErrorSync(classifyApiSyncError(errStatus, errCode));
			return;
		}
		timelineTelemetry?.success();
		setSyncErrorSync(null);
		setFetchOlderErrorSync(null);
		setFetchNewerErrorSync(null);

		const cfg = configRef.current;
		if (!cfg.offsetMode && itemsRef.current.length > 0 && countRawFetchedItems(page.ordered) >= page.limit) {
			const existingCursorIds = new Set<string>();
			for (const item of [...itemsRef.current, ...aheadQueueRef.current]) {
				existingCursorIds.add(item.id);
				existingCursorIds.add(getEntityNewestCursorId(item));
			}
			const hasOverlap = page.ordered.some(
				(item) => existingCursorIds.has(item.id) || existingCursorIds.has(getEntityNewestCursorId(item)),
			);
			if (!hasOverlap) {
				olderEpochRef.current += 1;
				let rawOldest = page.ordered[0]!.id;
				for (let i = 1; i < page.ordered.length; i++) {
					const id = page.ordered[i]!.id;
					if (id < rawOldest) rawOldest = id;
				}
				rawOldestCursorRef.current = rawOldest;
				headCursorIdRef.current = null;
				retryCursor.current = null;
				setHasCatchUpGapSync(false);
				const processed = processFetchedItems(page.ordered);
				const newestFetchedId = !cfg.offsetMode && page.direction === 'older' && orderRef.current === 'newest'
					? maxEntityNewestCursorId(processed)
					: null;
				const inFlightLive = newestFetchedId != null
					? [...itemsRef.current, ...aheadQueueRef.current].filter((item) => getEntityNewestCursorId(item) > newestFetchedId)
					: [];
				const nextVisible = inFlightLive.length > 0
					? getNewItems([...inFlightLive, ...processed], []).sort(newestFirst)
					: processed;
				setFetchingOlderSync(false);
				autoFetchOlderPausedRef.current = false;
				setAutoFetchOlderPaused(false);
				setQueueSync([]);
				setItemsSync(nextVisible);
				if (!cfg.noPaging) {
					if (page.direction === 'older') setCanFetchOlderSync(true);
					else setCanFetchNewerSync(true);
				}
				persistPeerSwrSnapshot(nextVisible, !cfg.noPaging && page.direction === 'older' ? true : canFetchOlderRef.current, rawOldestCursorRef.current);
				return;
			}
		}

		if (!cfg.offsetMode && page.ordered.length > 0) {
			let rawOldest = page.ordered[0]!.id;
			for (let i = 1; i < page.ordered.length; i++) {
				const id = page.ordered[i]!.id;
				if (id < rawOldest) rawOldest = id;
			}
			if (rawOldestCursorRef.current == null || rawOldest < rawOldestCursorRef.current) {
				rawOldestCursorRef.current = rawOldest;
			}
		}
		if (hasGroupedNotificationRecord(page.ordered)) {
			const processedGrouped = processFetchedItems(page.ordered.filter((item) => hasGroupedNotificationRecord([item])));
			const mergedVisible = mergeFetchedGroupedNotificationsIntoExisting(processedGrouped, itemsRef.current);
			if (mergedVisible.changed) {
				const nextVisible = !cfg.offsetMode && orderRef.current === 'newest'
					? [...mergedVisible.nextExisting].sort(newestFirst)
					: mergedVisible.nextExisting;
				setItemsSync(nextVisible);
			}
			const mergedQueue = mergeFetchedGroupedNotificationsIntoExisting(processedGrouped, aheadQueueRef.current);
			if (mergedQueue.changed) {
				setQueueSync(mergedQueue.nextExisting);
			}
		}
		const nonRedundantOrdered = filterRedundantGroupedNotifications(
			page.ordered,
			[...itemsRef.current, ...aheadQueueRef.current],
		);
		const fresh = getNewItems(nonRedundantOrdered, [...itemsRef.current, ...aheadQueueRef.current]);
		if (!fresh.length) return;
		const processed = processFetchedItems(fresh);
		if ((!itemsRef.current.length || (!cfg.offsetMode && page.ordered.length >= page.limit)) && !cfg.noPaging) {
			if (page.direction === 'older') setCanFetchOlderSync(true);
			else setCanFetchNewerSync(true);
		}
		unshiftItems(processed, false, !cfg.offsetMode && orderRef.current === 'newest');
		persistPeerSwrSnapshot();
	}, [
		clearPrefetchedOlder,
		error,
		evictOnDefinitiveAccessFailure,
		firstPage,
		init,
		persistPeerSwrSnapshot,
		processFetchedItems,
		setCanFetchNewerSync,
		setCanFetchOlderSync,
		setFetchNewerErrorSync,
		setFetchOlderErrorSync,
		setFetchingNewerSync,
		setFetchingOlderSync,
		setHasCatchUpGapSync,
		setItemsSync,
		setQueueSync,
		setRevalidatingSync,
		setSyncErrorSync,
		timelineTelemetry,
		unshiftItems,
	]);

	const fetchOlder = useCallback(async () => {
		if (!canFetchOlderRef.current || fetchingRef.current || fetchingOlderRef.current || itemsRef.current.length === 0) {
			return;
		}
		const generation = requestGenerationRef.current;
		const olderEpoch = olderEpochRef.current;
		const wasPaused = autoFetchOlderPausedRef.current;
		const controller = requestControllerRef.current ?? new AbortController();
		requestControllerRef.current = controller;
		setFetchingOlderSync(true);

		const cfg = configRef.current;
		const limit = cfg.subsequentLimit ?? SECOND_FETCH_LIMIT;
		const untilId = cfg.offsetMode ? undefined : getOldestId();
		const offset = itemsRef.current.length;
		const transientParams = cfg.getTransientRequestParams?.('older') ?? {};
		const requestParams: Record<string, unknown> = {
			...buildBaseParams(),
			...transientParams,
			limit,
			...(cfg.offsetMode ? { offset } : { untilId }),
		};

		let apiRes: T[] | null | undefined;
		let usedPrefetched = false;
		const slot = prefetchedOlderRef.current;
		const expectedKey = untilId != null
			? `${accountIdRef.current ?? ''}:${cfg.endpoint}:${orderRef.current}:${JSON.stringify(requestParams)}`
			: '';
		const slotMatches = !cfg.offsetMode
			&& untilId != null
			&& slot != null
			&& slot.key === expectedKey
			&& slot.accountId === accountIdRef.current
			&& slot.untilId === untilId
			&& slot.generation === generation
			&& slot.olderEpoch === olderEpoch;

		if (slot && slotMatches) {
			if (slot.settled && slot.result != null) {
				const staleByMutation = hasMutatedNoteInBatch(slot.result, slot.mutatedNoteIds);
				const settledItems = slot.result;
				clearPrefetchedOlder();
				if (!staleByMutation) {
					apiRes = settledItems;
					usedPrefetched = true;
				}
			} else if (slot.inFlightStarted && slot.promise != null) {
				slot.joinedByForeground = true;
				const fgSignal = controller.signal;
				const onFgAbort = () => slot.controller.abort();
				if (fgSignal.aborted) {
					slot.controller.abort();
				} else {
					fgSignal.addEventListener('abort', onFgAbort, { once: true });
				}
				cancelPrefetchTask(getWarmupAdapter());
				const joined = await slot.promise;
				fgSignal.removeEventListener('abort', onFgAbort);
				const staleByMutation = joined != null && hasMutatedNoteInBatch(joined, slot.mutatedNoteIds);
				if (prefetchedOlderRef.current === slot) {
					clearPrefetchedOlder(false);
				}
				if (generation !== requestGenerationRef.current || olderEpoch !== olderEpochRef.current) return;
				if (joined != null && !staleByMutation) {
					apiRes = joined;
					usedPrefetched = true;
				}
			} else {
				clearPrefetchedOlder();
			}
		} else if (slot) {
			clearPrefetchedOlder();
		}

		if (apiRes === undefined) {
			apiRes = await runFetch(requestParams, controller.signal);
		}
		if (generation !== requestGenerationRef.current || olderEpoch !== olderEpochRef.current) return;

		setFetchingOlderSync(false);
		if (apiRes == null) {
			if (lastFetchAbortedRef.current) return;
			timelineTelemetry?.failure();
			if (evictOnDefinitiveAccessFailure(lastFetchErrorStatusRef.current, lastFetchErrorCodeRef.current)) {
				return;
			}
			autoFetchOlderPausedRef.current = true;
			setAutoFetchOlderPaused(true);
			setFetchOlderErrorSync(classifyApiSyncError(lastFetchErrorStatusRef.current, lastFetchErrorCodeRef.current));
			return;
		}
		timelineTelemetry?.success();
		setFetchOlderErrorSync(null);

		let rawOldest: string | null = null;
		for (let i = 0; i < apiRes.length; i++) {
			const id = apiRes[i]!.id;
			if (rawOldest == null || id < rawOldest) rawOldest = id;
		}

		const batchForCommit = usedPrefetched ? visiblePageItems(apiRes) : apiRes;
		if (usedPrefetched) {
			ingestPakkiNotes(batchForCommit.filter((item): item is T & Misskey.entities.Note => isMisskeyNoteEntity(item)));
		}
		const processed = processFetchedItems(batchForCommit);
		if (orderRef.current === 'oldest') {
			unshiftItems([...processed].reverse(), false);
		} else {
			pushItems(processed);
		}

		const visibleAdvanced = untilId == null
			? itemsRef.current.length > offset
			: processed.some((item) => item.id < untilId);
		const rawAdvanced = !cfg.offsetMode && untilId != null && rawOldest != null && rawOldest < untilId;

		if (visibleAdvanced && rawOldest != null && !cfg.offsetMode) {
			rawOldestCursorRef.current = rawOldest;
		} else if (!visibleAdvanced && wasPaused && rawAdvanced && rawOldest != null) {
			rawOldestCursorRef.current = rawOldest;
		}

		const nextPaused = apiRes.length > 0 && !visibleAdvanced;
		autoFetchOlderPausedRef.current = nextPaused;
		setAutoFetchOlderPaused(nextPaused);
		const canMore = cfg.noPaging
			? false
			: cfg.canFetchDetection === 'limit'
				? apiRes.length >= limit
				: apiRes.length > 0;
		setCanFetchOlderSync(canMore);
	}, [
		buildBaseParams,
		cancelPrefetchTask,
		clearPrefetchedOlder,
		evictOnDefinitiveAccessFailure,
		getOldestId,
		getWarmupAdapter,
		processFetchedItems,
		pushItems,
		runFetch,
		setCanFetchOlderSync,
		setFetchOlderErrorSync,
		setFetchingOlderSync,
		timelineTelemetry,
		unshiftItems,
	]);

	const fetchNewer = useCallback((options: PakkiPaginatorFetchNewerOptions = {}): Promise<void> => {
		if (fetchingRef.current) return Promise.resolve();
		if (options.catchUp && options.toQueue === true) queueDuringRecovery.current = true;
		if (fetchNewerPromiseRef.current != null) return fetchNewerPromiseRef.current;

		const generation = requestGenerationRef.current;
		const controller = requestControllerRef.current ?? new AbortController();
		requestControllerRef.current = controller;
		if (!options.silent) {
			setFetchingNewerSync(true);
		}

		const cfg = configRef.current;
		const limit = cfg.subsequentLimit ?? SECOND_FETCH_LIMIT;
		const catchUp = Boolean(options.catchUp && limit > 0 && !cfg.offsetMode && orderRef.current === 'newest');
		const isDirectional = Boolean(options.directional);
		const params = buildBaseParams();
		const useVisibleCursor = Boolean(options.fromVisible) || (!options.includeQueueCursor && !catchUp && orderRef.current === 'newest');
		const visibleStart = getNewestId(true);
		const start = options.fromVisible
			? (catchUp && retryCursor.current?.sinceId != null && (visibleStart == null || retryCursor.current.sinceId < visibleStart)
				? retryCursor.current.sinceId
				: visibleStart)
			: (catchUp && retryCursor.current ? retryCursor.current.sinceId : getNewestId(useVisibleCursor));
		const offset = itemsRef.current.length;
		const requestGapEpoch = catchUpGapEpochRef.current;

		const fetchPages = async () => {
			const apiRes: T[] = [];
			let latestOverflowBatch: T[] | null = null;
			let ascMaxId: string | null = null;
			let sinceId = start;
			for (let page = 1; ; page++) {
				const transientParams = cfg.getTransientRequestParams?.('newer') ?? {};
				const batch = await runFetch(
					{
						...params,
						...transientParams,
						...(options.requestParams ?? {}),
						limit: page > 1 && sinceId == null ? Math.max(limit, MAX_ITEMS) : limit,
						...(cfg.offsetMode ? { offset } : { sinceId }),
					},
					controller.signal,
					catchUp,
					options.silent ? { silent: true, priority: 'low' } : undefined,
				);
				if (generation !== requestGenerationRef.current) return;
				if (batch == null) {
					if (lastFetchAbortedRef.current) return;
					timelineTelemetry?.failure();
					const errStatus = lastFetchErrorStatusRef.current;
					const errCode = lastFetchErrorCodeRef.current;
					if (evictOnDefinitiveAccessFailure(errStatus, errCode)) {
						return;
					}
					if (!isDirectional) {
						if (catchUp) {
							pendingReleaseAfterCatchUpRef.current = null;
							retryCursor.current = { sinceId: start };
							setHasCatchUpGapSync(true);
						}
						setSyncErrorSync(classifyApiSyncError(errStatus, errCode));
					} else {
						setAutoFetchNewerPaused(true);
						setFetchNewerErrorSync(classifyApiSyncError(errStatus, errCode));
					}
					return;
				}
				if (page > 1 && sinceId == null) {
					latestOverflowBatch = batch;
					break;
				}
				apiRes.push(...batch);
				if (!catchUp || sinceId == null || countRawFetchedItems(batch) < limit) break;
				const next = batch.reduce((id, item) => {
					const cur = getEntityNewestCursorId(item);
					return cur > id ? cur : id;
				}, sinceId);
				if (next === sinceId) break;
				ascMaxId = next;
				sinceId = (apiRes.length >= MAX_QUEUE_ITEMS || page >= 16) ? undefined : next;
			}
			let pendingRelease: { trim: boolean } | null = null;
			timelineTelemetry?.success();
			if (!isDirectional) {
				setSyncErrorSync(null);
				if (catchUp) {
					pendingRelease = pendingReleaseAfterCatchUpRef.current;
					pendingReleaseAfterCatchUpRef.current = null;
					if (catchUpGapEpochRef.current === requestGapEpoch) {
						retryCursor.current = null;
						setHasCatchUpGapSync(false);
					}
				}
			} else {
				setFetchNewerErrorSync(null);
			}
			const bridgedFromVisibleHead = Boolean(options.fromVisible)
				&& (visibleStart == null || start == null || start <= visibleStart);
			const toQueue = typeof options.toQueue === 'function' ? options.toQueue() : options.toQueue;
			const commitBridgedToVisible = bridgedFromVisibleHead && !queueDuringRecovery.current && !toQueue;
			const shouldQueueResult = !((pendingRelease != null && (!getHasTrimmedHead() || bridgedFromVisibleHead)) || commitBridgedToVisible)
				&& Boolean(queueDuringRecovery.current || toQueue || (catchUp && aheadQueueRef.current.length > 0) || (catchUp && getHasTrimmedHead()));

			let stitchedAsc = apiRes;
			if (latestOverflowBatch != null && ascMaxId != null) {
				const stitched = stitchCatchUpLatestWindow(apiRes, latestOverflowBatch, ascMaxId);
				if (stitched.hasGap && latestOverflowBatch.length > 0) {
					const processedLatestDesc = processFetchedItems(latestOverflowBatch);
					const latestCeiling = maxEntityNewestCursorId(processedLatestDesc) ?? '';
					if (shouldQueueResult) {
						stagedGapPageRef.current = {
							items: processedLatestDesc,
							ceilingId: latestCeiling,
							canFetchOlder: !cfg.noPaging,
							rawOldestCursor: stitched.latestOldestId,
						};
						setHasCatchUpGapSync(true);
						enqueueItems(processedLatestDesc, true);
						return;
					}
					const inFlightLive = [...itemsRef.current, ...aheadQueueRef.current]
						.filter((item) => latestCeiling !== '' && getEntityNewestCursorId(item) > latestCeiling);
					const replaced = inFlightLive.length > 0
						? getNewItems([...inFlightLive, ...processedLatestDesc], []).sort(newestFirst)
						: processedLatestDesc;
					const shouldTrim = pendingRelease ? pendingRelease.trim : (options.trim ?? false);
					const nextVisible = shouldTrim ? replaced.slice(0, MAX_ITEMS) : replaced;
					olderEpochRef.current += 1;
					clearPrefetchedOlder();
					setFetchingOlderSync(false);
					autoFetchOlderPausedRef.current = false;
					setAutoFetchOlderPaused(false);
					stagedGapPageRef.current = null;
					headCursorIdRef.current = null;
					setQueueSync([]);
					sortQueueOnRelease.current = false;
					rawOldestCursorRef.current = shouldTrim && replaced.length > MAX_ITEMS
						? (nextVisible.at(-1)?.id ?? stitched.latestOldestId)
						: stitched.latestOldestId;
					setItemsSync(nextVisible);
					setCanFetchOlderSync(!cfg.noPaging);
					setCanFetchNewerSync(false);
					return;
				}
				stitchedAsc = stitched.itemsAsc;
			}

			let mergedExistingGroup = false;
			if (hasGroupedNotificationRecord(stitchedAsc)) {
				const processedGrouped = processFetchedItems(stitchedAsc.filter((item) => hasGroupedNotificationRecord([item])));
				const mergedVisible = mergeFetchedGroupedNotificationsIntoExisting(processedGrouped, itemsRef.current);
				if (mergedVisible.changed) {
					mergedExistingGroup = true;
					advanceHeadCursor(processedGrouped);
					const nextVisible = !cfg.offsetMode && orderRef.current === 'newest'
						? [...mergedVisible.nextExisting].sort(newestFirst)
						: mergedVisible.nextExisting;
					setItemsSync(nextVisible);
				}
				const mergedQueue = mergeFetchedGroupedNotificationsIntoExisting(processedGrouped, aheadQueueRef.current);
				if (mergedQueue.changed) {
					mergedExistingGroup = true;
					setQueueSync(mergedQueue.nextExisting);
				}
			}
			const existingAll = [...itemsRef.current, ...aheadQueueRef.current];
			const deduplicatedRes = filterRedundantGroupedNotifications(stitchedAsc, existingAll);
			const candidateNew = catchUp
				? getNewItems(deduplicatedRes, existingAll)
				: deduplicatedRes;
			if (candidateNew.length === 0) {
				if ((pendingRelease != null || commitBridgedToVisible) && aheadQueueRef.current.length > 0 && (!getHasTrimmedHead() || bridgedFromVisibleHead)) {
					const queued = aheadQueueRef.current;
					const sortById = sortQueueOnRelease.current;
					setQueueSync([]);
					unshiftItems(queued, pendingRelease ? pendingRelease.trim : (options.trim ?? false), sortById);
				}
				if ((bridgedFromVisibleHead || !catchUp) && orderRef.current === 'newest') {
					headCursorIdRef.current = null;
				}
				if (isDirectional) {
					setAutoFetchNewerPaused(!mergedExistingGroup && false);
				}
				setCanFetchNewerSync(getHasTrimmedHead());
				return;
			}

			const processed = processFetchedItems(candidateNew);
			if ((pendingRelease != null && (!getHasTrimmedHead() || bridgedFromVisibleHead)) || commitBridgedToVisible) {
				const queued = aheadQueueRef.current;
				const merged = getNewItems([...processed, ...queued], []);
				merged.sort(newestFirst);
				setQueueSync([]);
				sortQueueOnRelease.current = false;
				headCursorIdRef.current = null;
				unshiftItems(merged, pendingRelease ? pendingRelease.trim : (options.trim ?? false), true);
			} else if (shouldQueueResult) {
				enqueueItems([...processed].reverse(), catchUp);
			} else if (orderRef.current === 'oldest') {
				pushItems(processed);
			} else {
				advanceHeadCursor(processed);
				unshiftItems([...processed].reverse(), options.trim ?? false, catchUp);
			}

			if (
				!catchUp
				&& orderRef.current === 'newest'
				&& headCursorIdRef.current != null
				&& itemsRef.current[0] != null
				&& getEntityNewestCursorId(itemsRef.current[0]) >= headCursorIdRef.current
				&& aheadQueueRef.current.length === 0
			) {
				headCursorIdRef.current = null;
			}

			const advanced = cfg.offsetMode || start == null
				? itemsRef.current.length > offset
				: (mergedExistingGroup || processed.some((item) => getEntityNewestCursorId(item) > start));
			setAutoFetchNewerPaused(isDirectional && !advanced);
			if (catchUp) {
				setCanFetchNewerSync(getHasTrimmedHead());
			} else if (cfg.canFetchDetection === 'limit') {
				setCanFetchNewerSync(countRawFetchedItems(stitchedAsc) >= limit);
			} else if (!cfg.noPaging) {
				setCanFetchNewerSync(headCursorIdRef.current != null ? getHasTrimmedHead() || countRawFetchedItems(stitchedAsc) >= limit : true);
			}
		};
		const task = fetchPages().finally(() => {
			if (generation !== requestGenerationRef.current) return;
			fetchNewerPromiseRef.current = null;
			queueDuringRecovery.current = false;
			setFetchingNewerSync(false);
		});

		fetchNewerPromiseRef.current = task;
		return task;
	}, [
		advanceHeadCursor,
		buildBaseParams,
		clearPrefetchedOlder,
		enqueueItems,
		evictOnDefinitiveAccessFailure,
		getHasTrimmedHead,
		getNewestId,
		processFetchedItems,
		pushItems,
		runFetch,
		setCanFetchNewerSync,
		setCanFetchOlderSync,
		setFetchNewerErrorSync,
		setFetchOlderErrorSync,
		setFetchingNewerSync,
		setFetchingOlderSync,
		setHasCatchUpGapSync,
		setItemsSync,
		setQueueSync,
		setSyncErrorSync,
		timelineTelemetry,
		unshiftItems,
	]);

	const prepend = useCallback((item: T) => {
		if (itemsRef.current.some((x) => x.id === item.id)) return;
		advanceHeadCursor([item]);
		setItemsSync(trimItems([item, ...itemsRef.current]));
	}, [advanceHeadCursor, setItemsSync, trimItems]);

	const enqueue = useCallback((item: T) => {
		enqueueItems([item]);
	}, [enqueueItems]);

	const hasStagedGapPage = useCallback(() => stagedGapPageRef.current != null, []);

	const hydrateFromSnapshot = useCallback((
		notes: T[],
		options: { canFetchOlder: boolean; rawOldestCursor: string | null; syncError?: ApiSyncErrorKind | null },
	) => {
		const earlyLive = [...itemsRef.current, ...aheadQueueRef.current];
		clearPrefetchedOlder();
		stagedGapPageRef.current = null;
		requestGenerationRef.current += 1;
		olderEpochRef.current += 1;
		requestControllerRef.current?.abort();
		requestControllerRef.current = new AbortController();
		const unique = getNewItems(notes, []);
		const ceilingId = maxEntityNewestCursorId(unique);
		hydratedCeilingIdRef.current = ceilingId;
		hydratedIdsRef.current = new Set(unique.map((item) => item.id));
		const keptEarly = earlyLive.filter((item) => ceilingId == null || getEntityNewestCursorId(item) > ceilingId);
		const combined = keptEarly.length > 0
			? getNewItems([...keptEarly, ...unique], []).sort(newestFirst)
			: unique;
		rawOldestCursorRef.current = options.rawOldestCursor ?? unique.at(-1)?.id ?? null;
		headCursorIdRef.current = null;
		pendingReleaseAfterCatchUpRef.current = null;
		fetchNewerPromiseRef.current = null;
		queueDuringRecovery.current = false;
		retryCursor.current = null;
		setFetchingOlderSync(false);
		setFetchingNewerSync(false);
		autoFetchOlderPausedRef.current = false;
		setAutoFetchOlderPaused(false);
		setAutoFetchNewerPaused(false);
		setItemsSync(combined);
		setQueueSync([]);
		setCanFetchOlderSync(options.canFetchOlder && !configRef.current.noPaging);
		setCanFetchNewerSync(false);
		setSyncErrorSync(options.syncError ?? null);
		setFetchOlderErrorSync(null);
		setFetchNewerErrorSync(null);
		if (options.syncError != null) timelineTelemetry?.fallback();
		setError(false);
		setFetchingSync(false);
		settledReloadKeyRef.current = configRef.current.reloadKey ?? configRef.current.endpoint;
		hasRunOrConsumedInitRef.current = true;
	}, [
		clearPrefetchedOlder,
		setCanFetchNewerSync,
		setCanFetchOlderSync,
		setFetchNewerErrorSync,
		setFetchOlderErrorSync,
		setFetchingNewerSync,
		setFetchingOlderSync,
		setFetchingSync,
		setItemsSync,
		setQueueSync,
		setSyncErrorSync,
		timelineTelemetry,
	]);

	const catchUpFromSnapshot = useCallback(async (options: {
		atTopAtCommit: () => boolean;
		silent?: boolean;
		onAuthError?: (status: 401 | 403) => void;
		onFeedDenied?: (code: string) => void;
		onReconciled?: (items: T[], canFetchOlder: boolean, rawOldestCursor: string | null) => void;
		mergeItem?: (fresh: T, existing: T | undefined) => T;
	}): Promise<boolean> => {
		const cfg = configRef.current;
		const generation = requestGenerationRef.current;
		const catchUpSeq = ++catchUpSeqRef.current;
		catchUpControllerRef.current?.abort();
		const controller = new AbortController();
		catchUpControllerRef.current = controller;
		const parentSignal = requestControllerRef.current?.signal;
		const onParentAbort = () => controller.abort();
		parentSignal?.addEventListener('abort', onParentAbort, { once: true });
		const fetcher = cfg.fetcher ?? ((ep: string, p: Record<string, unknown>, sig?: AbortSignal, reqOpts?: PakkiPaginatorRequestOptions) => pakkiApi<T[]>(ep, p, sig, undefined, reqOpts));
		const params: Record<string, unknown> = {
			...buildBaseParams(),
			...(cfg.getTransientRequestParams?.('reload') ?? {}),
			limit: TIMELINE_SNAPSHOT_CATCHUP_LIMIT,
			allowPartial: false,
		};
		if (!options.silent) {
			setFetchingNewerSync(true);
		}
		let rawItems: T[];
		try {
			rawItems = options.silent
				? await fetcher(cfg.endpoint, params, controller.signal, { silent: true, priority: 'low' })
				: await fetcher(cfg.endpoint, params, controller.signal);
		} catch (err) {
			parentSignal?.removeEventListener('abort', onParentAbort);
			if (generation !== requestGenerationRef.current || catchUpSeq !== catchUpSeqRef.current) return false;
			setFetchingNewerSync(false);
			if (isCallerAbortError(err, controller.signal)) return false;
			timelineTelemetry?.failure();
			const { httpStatus: status, errorCode: code } = extractApiErrorStatusAndCode(err);
			const isDisabled = isTimelineDisabledErrorCode(code);
			if (isDisabled || status === 401 || status === 403) {
				stagedGapPageRef.current = null;
				hydratedCeilingIdRef.current = null;
				hydratedIdsRef.current = null;
				headCursorIdRef.current = null;
				retryCursor.current = null;
				setHasCatchUpGapSync(false);
				setItemsSync([]);
				setQueueSync([]);
				setCanFetchOlderSync(false);
				setSyncErrorSync(null);
				setFetchOlderErrorSync(null);
				setFetchNewerErrorSync(null);
				setError(true);
				if (isDisabled) {
					if (options.onFeedDenied) options.onFeedDenied(code);
					else options.onAuthError?.(403);
				} else {
					options.onAuthError?.(status as 401 | 403);
				}
			} else {
				timelineTelemetry?.fallback();
				setSyncErrorSync(classifyApiSyncError(status, code));
			}
			return false;
		}
		parentSignal?.removeEventListener('abort', onParentAbort);
		if (generation !== requestGenerationRef.current || catchUpSeq !== catchUpSeqRef.current) return false;
		if (!Array.isArray(rawItems)) {
			timelineTelemetry?.failure();
			timelineTelemetry?.fallback();
			setFetchingNewerSync(false);
			return false;
		}
		const processed = processFetchedItems(rawItems);
		const reconciled = reconcileTimelineSnapshotCatchUp<T>({
			items: itemsRef.current,
			aheadQueue: aheadQueueRef.current,
			serverItems: processed,
			rawServerCount: rawItems.length,
			hydratedCeilingId: hydratedCeilingIdRef.current,
			hydratedIds: hydratedIdsRef.current,
			hadCanFetchOlder: canFetchOlderRef.current,
			atTopAtCommit: options.atTopAtCommit(),
			maxItems: MAX_ITEMS,
			maxQueueItems: MAX_QUEUE_ITEMS,
			catchUpLimit: TIMELINE_SNAPSHOT_CATCHUP_LIMIT,
			mergeItem: options.mergeItem,
		});
		hydratedCeilingIdRef.current = null;
		hydratedIdsRef.current = null;
		headCursorIdRef.current = null;
		stagedGapPageRef.current = reconciled.stagedGapPage;
		setItemsSync(reconciled.items);
		setQueueSync(reconciled.aheadQueue);
		sortQueueOnRelease.current = reconciled.aheadQueue.length > 0;
		if (reconciled.resetCursor) {
			clearPrefetchedOlder();
			requestGenerationRef.current += 1;
			olderEpochRef.current += 1;
			requestControllerRef.current?.abort();
			requestControllerRef.current = new AbortController();
			fetchNewerPromiseRef.current = null;
			queueDuringRecovery.current = false;
			retryCursor.current = null;
			setFetchingSync(false);
			setFetchingOlderSync(false);
			setFetchingNewerSync(false);
			autoFetchOlderPausedRef.current = false;
			setAutoFetchOlderPaused(false);
			setAutoFetchNewerPaused(false);
			setFetchOlderErrorSync(null);
			setFetchNewerErrorSync(null);
		}
		if (reconciled.rawOldestCursor && reconciled.stagedGapPage == null) {
			rawOldestCursorRef.current = reconciled.rawOldestCursor;
		}
		setHasCatchUpGapSync(reconciled.stagedGapPage != null);
		setCanFetchOlderSync(reconciled.canFetchOlder && !cfg.noPaging);
		timelineTelemetry?.success();
		setSyncErrorSync(null);
		setError(false);
		setFetchingNewerSync(false);
		const snapshotTarget = reconciled.stagedGapPage ?? reconciled.snapshotWindow ?? {
			items: reconciled.items,
			canFetchOlder: reconciled.canFetchOlder,
			rawOldestCursor: reconciled.rawOldestCursor,
		};
		options.onReconciled?.(snapshotTarget.items, snapshotTarget.canFetchOlder && !cfg.noPaging, snapshotTarget.rawOldestCursor);
		return true;
	}, [
		buildBaseParams,
		clearPrefetchedOlder,
		processFetchedItems,
		setCanFetchOlderSync,
		setFetchNewerErrorSync,
		setFetchOlderErrorSync,
		setFetchingNewerSync,
		setFetchingOlderSync,
		setFetchingSync,
		setHasCatchUpGapSync,
		setItemsSync,
		setQueueSync,
		setSyncErrorSync,
		timelineTelemetry,
	]);

	const releaseQueue = useCallback((trim = true) => {
		if (stagedGapPageRef.current != null) {
			const staged = stagedGapPageRef.current;
			stagedGapPageRef.current = null;
			const ceilingId = staged.ceilingId;
			const newerQueue = aheadQueueRef.current.filter((item) => ceilingId === '' || getEntityNewestCursorId(item) > ceilingId);
			const newerVisible = itemsRef.current.filter((item) => ceilingId === '' || getEntityNewestCursorId(item) > ceilingId);
			const merged = getNewItems([...newerQueue, ...newerVisible, ...staged.items], []);
			merged.sort(newestFirst);
			const limit = Math.max(MAX_ITEMS, staged.items.length);
			const nextItems = trim ? merged.slice(0, limit) : merged;
			setQueueSync([]);
			setHasCatchUpGapSync(false);
			pendingReleaseAfterCatchUpRef.current = null;
			clearPrefetchedOlder();
			requestGenerationRef.current += 1;
			olderEpochRef.current += 1;
			requestControllerRef.current?.abort();
			requestControllerRef.current = new AbortController();
			fetchNewerPromiseRef.current = null;
			queueDuringRecovery.current = false;
			retryCursor.current = null;
			setFetchingSync(false);
			setFetchingOlderSync(false);
			setFetchingNewerSync(false);
			autoFetchOlderPausedRef.current = false;
			setAutoFetchOlderPaused(false);
			setAutoFetchNewerPaused(false);
			setItemsSync(nextItems);
			rawOldestCursorRef.current = trim && merged.length > limit
				? (nextItems.at(-1)?.id ?? staged.rawOldestCursor)
				: staged.rawOldestCursor;
			setCanFetchOlderSync(staged.canFetchOlder && !configRef.current.noPaging);
			return;
		}
		if ((hasCatchUpGapRef.current || getHasTrimmedHead()) && stagedGapPageRef.current == null) {
			pendingReleaseAfterCatchUpRef.current = { trim };
			void fetchNewer({ catchUp: true, fromVisible: true, toQueue: false, trim });
			return;
		}
		if (aheadQueueRef.current.length === 0) return;
		const queued = aheadQueueRef.current;
		const sortById = sortQueueOnRelease.current;
		setQueueSync([]);
		unshiftItems(queued, trim, sortById);
	}, [clearPrefetchedOlder, fetchNewer, getHasTrimmedHead, setCanFetchOlderSync, setFetchingNewerSync, setFetchingOlderSync, setFetchingSync, setHasCatchUpGapSync, setItemsSync, setQueueSync, unshiftItems]);

	const removeWhere = useCallback((predicate: (item: T) => boolean) => {
		const prevOldest = getOldestId();
		const nextItems = itemsRef.current.filter((item) => !predicate(item));
		if (nextItems.length !== itemsRef.current.length) {
			setItemsSync(nextItems);
			if (nextItems.length === 0 || getOldestId() !== prevOldest) {
				clearPrefetchedOlder();
			}
		}
		const nextQueue = aheadQueueRef.current.filter((item) => !predicate(item));
		if (nextQueue.length !== aheadQueueRef.current.length) {
			setQueueSync(nextQueue);
		}
		if (stagedGapPageRef.current != null) {
			const nextStaged = stagedGapPageRef.current.items.filter((item) => !predicate(item));
			if (nextStaged.length !== stagedGapPageRef.current.items.length) {
				stagedGapPageRef.current = { ...stagedGapPageRef.current, items: nextStaged };
			}
		}
	}, [clearPrefetchedOlder, getOldestId, setItemsSync, setQueueSync]);

	const removeTopLevelOrPureRenote = useCallback((id: string) => {
		removeWhere((item) => {
			if (item.id === id) return true;
			return isMisskeyNoteEntity(item) && Misskey.note.isPureRenote(item) && item.renoteId === id;
		});
	}, [removeWhere]);

	const removeItem = useCallback((id: string) => {
		removeTopLevelOrPureRenote(id);
		const scrubNested = (entry: T, depth = 0): T => {
			if (depth >= 2 || !entry || typeof entry !== 'object') return entry;
			const like = entry as unknown as { renote?: T | null; reply?: T | null; threadRoot?: T | null };
			let nextRenote = like.renote;
			let nextReply = like.reply;
			let nextThreadRoot = like.threadRoot;
			let changed = false;
			if (like.renote && typeof like.renote === 'object') {
				const rn = like.renote;
				if (rn.id === id || (isMisskeyNoteEntity(rn) && Misskey.note.isPureRenote(rn) && rn.renoteId === id)) {
					nextRenote = undefined;
					changed = true;
				} else {
					const scrubbedRn = scrubNested(rn, depth + 1);
					if (scrubbedRn !== rn) {
						nextRenote = scrubbedRn;
						changed = true;
					}
				}
			}
			if (like.reply && typeof like.reply === 'object') {
				const rp = like.reply;
				if (rp.id === id || (isMisskeyNoteEntity(rp) && Misskey.note.isPureRenote(rp) && rp.renoteId === id)) {
					nextReply = null;
					changed = true;
				} else {
					const scrubbedRp = scrubNested(rp, depth + 1);
					if (scrubbedRp !== rp) {
						nextReply = scrubbedRp;
						changed = true;
					}
				}
			}
			if (like.threadRoot && typeof like.threadRoot === 'object') {
				const tr = like.threadRoot;
				if (tr.id === id || (isMisskeyNoteEntity(tr) && Misskey.note.isPureRenote(tr) && tr.renoteId === id)) {
					nextThreadRoot = null;
					changed = true;
				} else {
					const scrubbedTr = scrubNested(tr, depth + 1);
					if (scrubbedTr !== tr) {
						nextThreadRoot = scrubbedTr;
						changed = true;
					}
				}
			}
			if (!changed) return entry;
			return {
				...entry,
				...(like.renote !== undefined ? { renote: nextRenote } : {}),
				...(like.reply !== undefined ? { reply: nextReply } : {}),
				...(like.threadRoot !== undefined ? { threadRoot: nextThreadRoot } : {}),
			};
		};
		let itemsChanged = false;
		const nextItems = itemsRef.current.map((item) => {
			const scrubbed = scrubNested(item, 0);
			if (scrubbed !== item) itemsChanged = true;
			return scrubbed;
		});
		if (itemsChanged) setItemsSync(nextItems);
		let queueChanged = false;
		const nextQueue = aheadQueueRef.current.map((item) => {
			const scrubbed = scrubNested(item, 0);
			if (scrubbed !== item) queueChanged = true;
			return scrubbed;
		});
		if (queueChanged) setQueueSync(nextQueue);
		if (stagedGapPageRef.current != null) {
			let stagedChanged = false;
			const nextStaged = stagedGapPageRef.current.items.map((item) => {
				const scrubbed = scrubNested(item, 0);
				if (scrubbed !== item) stagedChanged = true;
				return scrubbed;
			});
			if (stagedChanged) {
				stagedGapPageRef.current = { ...stagedGapPageRef.current, items: nextStaged };
			}
		}
	}, [removeTopLevelOrPureRenote, setItemsSync, setQueueSync]);

	const updateItem = useCallback((id: string, updater: (item: T) => T) => {
		const patchNested = (entry: T, depth = 0): T => {
			if (entry.id === id) return updater(entry);
			if (depth >= 2 || !entry || typeof entry !== 'object') return entry;
			const like = entry as unknown as { renote?: T | null; reply?: T | null; threadRoot?: T | null };
			let nextRenote = like.renote;
			let nextReply = like.reply;
			let nextThreadRoot = like.threadRoot;
			let changed = false;
			if (like.renote && typeof like.renote === 'object') {
				nextRenote = patchNested(like.renote, depth + 1);
				changed = nextRenote !== like.renote;
			}
			if (like.reply && typeof like.reply === 'object') {
				nextReply = patchNested(like.reply, depth + 1);
				changed = changed || nextReply !== like.reply;
			}
			if (like.threadRoot && typeof like.threadRoot === 'object') {
				nextThreadRoot = patchNested(like.threadRoot, depth + 1);
				changed = changed || nextThreadRoot !== like.threadRoot;
			}
			if (!changed) return entry;
			return {
				...entry,
				...(like.renote !== undefined ? { renote: nextRenote } : {}),
				...(like.reply !== undefined ? { reply: nextReply } : {}),
				...(like.threadRoot !== undefined ? { threadRoot: nextThreadRoot } : {}),
			};
		};
		let itemsChanged = false;
		const nextItems = itemsRef.current.map((item) => {
			const patched = patchNested(item, 0);
			if (patched !== item) itemsChanged = true;
			return patched;
		});
		if (itemsChanged) setItemsSync(nextItems);
		let queueChanged = false;
		const nextQueue = aheadQueueRef.current.map((item) => {
			const patched = patchNested(item, 0);
			if (patched !== item) queueChanged = true;
			return patched;
		});
		if (queueChanged) setQueueSync(nextQueue);
		if (stagedGapPageRef.current != null) {
			let stagedChanged = false;
			const nextStaged = stagedGapPageRef.current.items.map((item) => {
				const patched = patchNested(item, 0);
				if (patched !== item) stagedChanged = true;
				return patched;
			});
			if (stagedChanged) {
				stagedGapPageRef.current = { ...stagedGapPageRef.current, items: nextStaged };
			}
		}
	}, [setItemsSync, setQueueSync]);

	const setOrder = useCallback((next: 'newest' | 'oldest') => {
		clearPrefetchedOlder();
		settledReloadKeyRef.current = null;
		orderRef.current = next;
		initialDirectionRef.current = next === 'oldest' ? 'newer' : 'older';
		setOrderState(next);
	}, [clearPrefetchedOlder]);

	const setInitialDate = useCallback((next: number | null) => {
		clearPrefetchedOlder();
		settledReloadKeyRef.current = null;
		initialDateRef.current = next;
		setInitialDateState(next);
	}, [clearPrefetchedOlder]);

	const setSearchQuery = useCallback((next: string | null) => {
		clearPrefetchedOlder();
		settledReloadKeyRef.current = null;
		searchQueryRef.current = next;
		setSearchQueryState(next);
	}, [clearPrefetchedOlder]);

	const persistHistorySnapshot = useCallback((targetHistoryKey = activeHistoryKeyRef.current) => {
		if (!historyCacheEnabled || !targetHistoryKey) return;
		if (fetchingRef.current || errorRef.current || itemsRef.current.length === 0) return;
		const cfg = configRef.current;
		const resolved = typeof cfg.params === 'function' ? cfg.params() : cfg.params;
		const slotKey = buildPaginatorSlotKey(cfg.endpoint, resolved, cfg.initialDirection ?? 'older', cfg.initialId ?? null);
		writePaginatorHistorySnapshot<T>(targetHistoryKey, slotKey, {
			items: itemsRef.current,
			aheadQueueItems: aheadQueueRef.current,
			canFetchOlder: canFetchOlderRef.current,
			canFetchNewer: canFetchNewerRef.current,
			order: orderRef.current,
			initialDate: initialDateRef.current,
			searchQuery: searchQueryRef.current,
			rawOldestCursor: rawOldestCursorRef.current,
			headCursorId: headCursorIdRef.current,
			retrySinceId: retryCursor.current?.sinceId ?? null,
		}, { offsetMode: cfg.offsetMode, anchorId: getPakkiSavedScrollAnchorId(targetHistoryKey) });
	}, [historyCacheEnabled]);

	useLayoutEffect(() => {
		if (!historyCacheEnabled || typeof window === 'undefined') return undefined;
		activeHistoryKeyRef.current = getExplicitPakkiHistoryKey();
		const onHistoryKeyChange = () => {
			activeHistoryKeyRef.current = getExplicitPakkiHistoryKey();
		};
		const onBeforeHistorySave = () => {
			persistHistorySnapshot(activeHistoryKeyRef.current);
		};
		window.addEventListener('pakki:history-key-change', onHistoryKeyChange);
		window.addEventListener('pakki:before-history-save', onBeforeHistorySave);
		return () => {
			window.removeEventListener('pakki:history-key-change', onHistoryKeyChange);
			window.removeEventListener('pakki:before-history-save', onBeforeHistorySave);
			persistHistorySnapshot(activeHistoryKeyRef.current);
		};
	}, [historyCacheEnabled, persistHistorySnapshot]);

	useEffect(() => () => {
		if (!fetchingRef.current && !revalidatingRef.current && !errorRef.current && itemsRef.current.length > 0) {
			persistPeerSwrSnapshot();
		}
	}, [persistPeerSwrSnapshot]);

	useEffect(() => {
		if (resumed.current) {
			resumed.current = false;
			return;
		}
		if (!enabled) {
			clearPrefetchedOlder();
			setFetchingSync(false);
			return;
		}
		if (config.initialSeed && settledSeedKeyRef.current !== config.initialSeed.key) {
			const seed = config.initialSeed;
			clearPrefetchedOlder();
			stagedGapPageRef.current = null;
			requestGenerationRef.current += 1;
			olderEpochRef.current += 1;
			requestControllerRef.current?.abort();
			requestControllerRef.current = new AbortController();
			fetchNewerPromiseRef.current = null;
			queueDuringRecovery.current = false;
			retryCursor.current = null;
			setFetchingOlderSync(false);
			setFetchingNewerSync(false);
			autoFetchOlderPausedRef.current = false;
			setAutoFetchOlderPaused(false);
			setAutoFetchNewerPaused(false);
			const visibleSeedItems = visiblePageItems(seed.items);
			const seedOldestCursor = seed.rawOldestCursor ?? seed.items.at(-1)?.id ?? null;
			const historyIds = new Set(itemsRef.current.map((item) => item.id));
			const hasOverlapWithHistory = visibleSeedItems.some((item) => historyIds.has(item.id));
			const shouldMergeHistoryTail = resumedFromHistory
				&& seed.canFetchOlder
				&& hasOverlapWithHistory
				&& itemsRef.current.length > 0
				&& seedOldestCursor != null;
			const olderHistoryTail = shouldMergeHistoryTail
				? itemsRef.current.filter((item) => item.id < seedOldestCursor)
				: [];
			const mergedItems = olderHistoryTail.length > 0
				? getNewItems([...visibleSeedItems, ...olderHistoryTail], [])
				: visibleSeedItems;
			setItemsSync(mergedItems);
			setQueueSync([]);
			if (olderHistoryTail.length > 0) {
				rawOldestCursorRef.current = rawOldestCursorRef.current ?? olderHistoryTail.at(-1)?.id ?? seedOldestCursor;
				setCanFetchOlderSync(canFetchOlderRef.current && !configRef.current.noPaging);
			} else {
				rawOldestCursorRef.current = seedOldestCursor;
				setCanFetchOlderSync(seed.canFetchOlder && !configRef.current.noPaging);
			}
			setCanFetchNewerSync(false);
			setSyncErrorSync(null);
			setFetchOlderErrorSync(null);
			setFetchNewerErrorSync(null);
			setError(false);
			setFetchingSync(false);
			settledSeedKeyRef.current = seed.key;
			settledReloadKeyRef.current = config.reloadKey ?? config.endpoint;
			hasRunOrConsumedInitRef.current = true;
			return;
		}
		if (config.initialSeed && settledSeedKeyRef.current === config.initialSeed.key) {
			return;
		}
		if (config.holdAutoInit) {
			if (itemsRef.current.length === 0) {
				setFetchingSync(true);
			}
			return;
		}
		if (pendingPeerSwrRevalidateRef.current) {
			pendingPeerSwrRevalidateRef.current = false;
			hasRunOrConsumedInitRef.current = true;
			void revalidatePeerSwr();
			return;
		}
		if (!hasRunOrConsumedInitRef.current && historyCacheEnabled && configRef.current.resume === undefined) {
			hasRunOrConsumedInitRef.current = true;
			const liveHKey = getExplicitPakkiHistoryKey();
			if (liveHKey != null && liveHKey === activeHistoryKeyRef.current) {
				const cfg = configRef.current;
				const resolved = typeof cfg.params === 'function' ? cfg.params() : cfg.params;
				const cached = readPaginatorHistorySnapshot<T>(
					liveHKey,
					buildPaginatorSlotKey(cfg.endpoint, resolved, cfg.initialDirection ?? 'older', cfg.initialId ?? null),
				);
				if (cached) {
					setItemsSync(cached.items);
					setQueueSync(cached.aheadQueueItems);
					setCanFetchOlderSync(cached.canFetchOlder);
					setCanFetchNewerSync(cached.canFetchNewer);
					rawOldestCursorRef.current = cached.rawOldestCursor ?? null;
					headCursorIdRef.current = cached.headCursorId ?? null;
					retryCursor.current = cached.retrySinceId != null ? { sinceId: cached.retrySinceId } : null;
					setHasCatchUpGapSync(cached.retrySinceId != null);
					let mutatedReactiveDep = false;
					if (cached.order != null && cached.order !== orderRef.current) {
						orderRef.current = cached.order;
						initialDirectionRef.current = cached.order === 'oldest' ? 'newer' : 'older';
						setOrderState(cached.order);
						mutatedReactiveDep = true;
					}
					if (cached.initialDate !== undefined && cached.initialDate !== initialDateRef.current) {
						initialDateRef.current = cached.initialDate;
						setInitialDateState(cached.initialDate);
						mutatedReactiveDep = true;
					}
					if (cached.searchQuery !== undefined && cached.searchQuery !== searchQueryRef.current) {
						searchQueryRef.current = cached.searchQuery;
						setSearchQueryState(cached.searchQuery);
						mutatedReactiveDep = true;
					}
					if (mutatedReactiveDep) {
						resumed.current = true;
					}
					setResumedFromHistory(true);
					setSyncErrorSync(null);
					setFetchOlderErrorSync(null);
					setFetchNewerErrorSync(null);
					setError(false);
					setFetchingSync(false);
					return;
				}
			}
		}
		if (settledReloadKeyRef.current !== null && settledReloadKeyRef.current === (config.reloadKey ?? config.endpoint)) {
			settledReloadKeyRef.current = null;
			return;
		}
		hasRunOrConsumedInitRef.current = true;
		void init();
	}, [
		config.endpoint,
		config.holdAutoInit,
		config.initialSeed,
		config.reloadKey,
		enabled,
		historyCacheEnabled,
		init,
		initialDate,
		order,
		revalidatePeerSwr,
		searchQuery,
		setCanFetchNewerSync,
		setCanFetchOlderSync,
		setFetchNewerErrorSync,
		setFetchOlderErrorSync,
		setFetchingNewerSync,
		setFetchingOlderSync,
		setFetchingSync,
		setHasCatchUpGapSync,
		setItemsSync,
		setQueueSync,
		setSyncErrorSync,
	]);

	useEffect(() => () => {
		clearPrefetchedOlder();
		requestGenerationRef.current += 1;
		requestControllerRef.current?.abort();
	}, [clearPrefetchedOlder]);

	return {
		items,
		aheadQueueCount: aheadQueueItems.length,
		aheadQueueItems,
		fetching,
		revalidating,
		moreFetching: fetchingOlder || fetchingNewer,
		fetchingOlder,
		autoFetchOlderPaused,
		autoFetchNewerPaused,
		resumedFromHistory,
		hasCatchUpGap,
		hasTrimmedHead: order === 'newest' && headCursorIdRef.current != null && items[0] != null && getEntityNewestCursorId(items[0]) < headCursorIdRef.current,
		getHasCatchUpGap,
		getHasTrimmedHead,
		getFetching,
		getRevalidating,
		getHeadCursorId,
		getRawOldestCursor,
		getRetrySinceId,
		seedRetrySinceId,
		markSnapshotCatchUpPending,
		hasStagedGapPage,
		getItems,
		getAheadQueueItems,
		getError,
		error,
		syncError,
		fetchOlderError,
		fetchNewerError,
		timelineTelemetry,
		getSyncError,
		canFetchOlder,
		canFetchNewer,
		order,
		initialDate,
		searchQuery,
		rawOldestCursor: rawOldestCursorRef.current,
		headCursorId: headCursorIdRef.current,
		init,
		reload,
		hydrateFromSnapshot,
		catchUpFromSnapshot,
		fetchOlder,
		fetchNewer,
		prepend,
		enqueue,
		releaseQueue,
		removeItem,
		removeTopLevelOrPureRenote,
		removeWhere,
		updateItem,
		setOrder,
		setInitialDate,
		setSearchQuery,
		canSpeculativePrefetchOlder,
		prefetchOlder,
	};
}
