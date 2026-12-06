/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { ingestPakkiNotes } from '../../core/entity-store.js';
import type * as Misskey from 'misskey-js';

export const FIRST_FETCH_LIMIT = 15;
export const SECOND_FETCH_LIMIT = 30;
export const MAX_ITEMS = 30;
export const MAX_QUEUE_ITEMS = 100;

export type PakkiPaginatorFetcher<T> = (
	endpoint: string,
	params: Record<string, unknown>,
	signal?: AbortSignal,
) => Promise<T[]>;

export type PakkiPaginatorFetchNewerOptions = {
	toQueue?: boolean | (() => boolean);
	trim?: boolean;
};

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
	reloadKey?: string;
	fetcher?: PakkiPaginatorFetcher<T>;
	onItemsFetched?: (items: T[]) => T[] | void;
};

export type PakkiPaginatorHandle<T extends { id: string; createdAt?: string } = { id: string; createdAt?: string }> = {
	items: T[];
	aheadQueueCount: number;
	aheadQueueItems: T[];
	fetching: boolean;
	moreFetching: boolean;
	error: boolean;
	canFetchOlder: boolean;
	canFetchNewer: boolean;
	order: 'newest' | 'oldest';
	initialDate: number | null;
	searchQuery: string | null;
	init: () => Promise<void>;
	reload: () => Promise<void>;
	fetchOlder: () => Promise<void>;
	fetchNewer: (options?: PakkiPaginatorFetchNewerOptions) => Promise<void>;
	prepend: (item: T) => void;
	enqueue: (item: T) => void;
	releaseQueue: () => void;
	removeItem: (id: string) => void;
	removeWhere: (predicate: (item: T) => boolean) => void;
	updateItem: (id: string, updater: (item: T) => T) => void;
	setOrder: (next: 'newest' | 'oldest') => void;
	setInitialDate: (next: number | null) => void;
	setSearchQuery: (next: string | null) => void;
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

function isLikelyNoteEntity(item: unknown): item is Misskey.entities.Note {
	if (!item || typeof item !== 'object') return false;
	const candidate = item as Record<string, unknown>;
	return typeof candidate.id === 'string'
		&& typeof candidate.createdAt === 'string'
		&& typeof candidate.userId === 'string'
		&& candidate.user != null
		&& typeof candidate.user === 'object';
}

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

	const [items, setItems] = useState<T[]>([]);
	const [aheadQueueItems, setAheadQueueItems] = useState<T[]>([]);
	const [fetching, setFetching] = useState<boolean>(enabled);
	const [fetchingOlder, setFetchingOlder] = useState(false);
	const [fetchingNewer, setFetchingNewer] = useState(false);
	const [error, setError] = useState(false);
	const [canFetchOlder, setCanFetchOlder] = useState(false);
	const [canFetchNewer, setCanFetchNewer] = useState(false);
	const [order, setOrderState] = useState<'newest' | 'oldest'>(() => config.order ?? 'newest');
	const [initialDate, setInitialDateState] = useState<number | null>(() => config.initialDate ?? null);
	const [searchQuery, setSearchQueryState] = useState<string | null>(null);

	const configRef = useRef(config);
	configRef.current = config;

	const itemsRef = useRef<T[]>(items);
	const aheadQueueRef = useRef<T[]>(aheadQueueItems);
	const fetchingRef = useRef<boolean>(fetching);
	const fetchingOlderRef = useRef<boolean>(fetchingOlder);
	const fetchingNewerRef = useRef<boolean>(fetchingNewer);
	const canFetchOlderRef = useRef<boolean>(canFetchOlder);
	const canFetchNewerRef = useRef<boolean>(canFetchNewer);
	const orderRef = useRef<'newest' | 'oldest'>(order);
	const initialDateRef = useRef<number | null>(initialDate);
	const searchQueryRef = useRef<string | null>(searchQuery);
	const initialDirectionRef = useRef<'older' | 'newer'>(config.initialDirection ?? 'older');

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

	const requestGenerationRef = useRef(0);
	const requestControllerRef = useRef<AbortController | null>(null);
	const fetchNewerPromiseRef = useRef<Promise<void> | null>(null);

	const setItemsSync = useCallback((next: T[]) => {
		itemsRef.current = next;
		setItems(next);
	}, []);

	const setQueueSync = useCallback((next: T[]) => {
		aheadQueueRef.current = next;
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
			return Array.isArray(res) ? res : rawItems;
		}
		const noteItems: Misskey.entities.Note[] = [];
		for (const item of rawItems) {
			if (isLikelyNoteEntity(item)) {
				noteItems.push(item);
			}
		}
		if (noteItems.length > 0) {
			ingestPakkiNotes(noteItems);
		}
		return rawItems;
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
	): Promise<T[] | null> => {
		const cfg = configRef.current;
		const fetcher = cfg.fetcher ?? ((ep: string, p: Record<string, unknown>, sig?: AbortSignal) => pakkiApi<T[]>(ep, p, sig));
		try {
			const res = await fetcher(cfg.endpoint, params, signal);
			return Array.isArray(res) ? res : null;
		} catch {
			return null;
		}
	}, []);

	const getNewestId = useCallback((): string | undefined => {
		if (aheadQueueRef.current.length > 0) {
			return aheadQueueRef.current.map((x) => x.id).sort().at(-1);
		}
		return itemsRef.current.map((x) => x.id).sort().at(-1);
	}, []);

	const getOldestId = useCallback((): string | undefined => {
		return itemsRef.current.map((x) => x.id).sort().at(0);
	}, []);

	const trimItems = useCallback((nextItems: T[]): T[] => {
		if (nextItems.length >= MAX_ITEMS) {
			setCanFetchOlderSync(true);
		}
		return nextItems.slice(0, MAX_ITEMS);
	}, [setCanFetchOlderSync]);

	const unshiftItems = useCallback((newItems: readonly T[], trim = true) => {
		const uniqueItems = getNewItems(newItems, itemsRef.current);
		if (uniqueItems.length === 0) return;
		const combined = [...uniqueItems, ...itemsRef.current];
		setItemsSync(trim ? trimItems(combined) : combined);
	}, [setItemsSync, trimItems]);

	const pushItems = useCallback((oldItems: readonly T[]) => {
		const uniqueItems = getNewItems(oldItems, itemsRef.current);
		if (uniqueItems.length === 0) return;
		setItemsSync([...itemsRef.current, ...uniqueItems]);
	}, [setItemsSync]);

	const enqueueItems = useCallback((incoming: readonly T[]) => {
		const uniqueItems = getNewItems(incoming, [...itemsRef.current, ...aheadQueueRef.current]);
		if (uniqueItems.length === 0) return;
		setQueueSync([...uniqueItems, ...aheadQueueRef.current].slice(0, MAX_QUEUE_ITEMS));
	}, [setQueueSync]);

	const init = useCallback(async () => {
		const generation = ++requestGenerationRef.current;
		requestControllerRef.current?.abort();
		const controller = new AbortController();
		requestControllerRef.current = controller;

		setItemsSync([]);
		setQueueSync([]);
		fetchNewerPromiseRef.current = null;
		setFetchingOlderSync(false);
		setFetchingNewerSync(false);
		setCanFetchOlderSync(false);
		setCanFetchNewerSync(false);
		setError(false);
		setFetchingSync(true);

		const cfg = configRef.current;
		const limit = cfg.initialLimit ?? FIRST_FETCH_LIMIT;
		const direction = initialDirectionRef.current;
		const initialId = cfg.initialId ?? null;
		const date = initialDateRef.current;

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
			limit,
			...(cfg.allowPartial ? { allowPartial: true } : {}),
			...directionParams,
		};

		const apiRes = await runFetch(requestParams, controller.signal);
		if (generation !== requestGenerationRef.current) return;

		if (apiRes == null) {
			setError(true);
			setFetchingSync(false);
			return;
		}

		const ordered = (initialId != null || date != null) && direction === 'newer'
			? [...apiRes].reverse()
			: [...apiRes];
		const processed = processFetchedItems(ordered);
		pushItems(processed);

		const canMore = cfg.noPaging
			? false
			: cfg.canFetchDetection === 'limit'
				? apiRes.length >= limit
				: apiRes.length > 0;

		if (direction === 'older') {
			setCanFetchOlderSync(canMore);
		} else {
			setCanFetchNewerSync(canMore);
		}

		setError(false);
		setFetchingSync(false);
	}, [
		buildBaseParams,
		processFetchedItems,
		pushItems,
		runFetch,
		setCanFetchNewerSync,
		setCanFetchOlderSync,
		setFetchingNewerSync,
		setFetchingOlderSync,
		setFetchingSync,
		setItemsSync,
		setQueueSync,
	]);

	const reload = useCallback(() => init(), [init]);

	const fetchOlder = useCallback(async () => {
		if (!canFetchOlderRef.current || fetchingRef.current || fetchingOlderRef.current || itemsRef.current.length === 0) {
			return;
		}
		const generation = requestGenerationRef.current;
		const controller = requestControllerRef.current ?? new AbortController();
		requestControllerRef.current = controller;
		setFetchingOlderSync(true);

		const cfg = configRef.current;
		const limit = cfg.subsequentLimit ?? SECOND_FETCH_LIMIT;
		const requestParams: Record<string, unknown> = {
			...buildBaseParams(),
			limit,
			...(cfg.offsetMode
				? { offset: itemsRef.current.length }
				: { untilId: getOldestId() }),
		};

		const apiRes = await runFetch(requestParams, controller.signal);
		if (generation !== requestGenerationRef.current) return;

		setFetchingOlderSync(false);
		if (apiRes == null) return;

		const processed = processFetchedItems(apiRes);
		if (orderRef.current === 'oldest') {
			unshiftItems([...processed].reverse(), false);
		} else {
			pushItems(processed);
		}

		const initialLimit = cfg.initialLimit ?? FIRST_FETCH_LIMIT;
		const canMore = cfg.noPaging
			? false
			: cfg.canFetchDetection === 'limit'
				? apiRes.length >= initialLimit
				: apiRes.length > 0;
		setCanFetchOlderSync(canMore);
	}, [
		buildBaseParams,
		getOldestId,
		processFetchedItems,
		pushItems,
		runFetch,
		setCanFetchOlderSync,
		setFetchingOlderSync,
		unshiftItems,
	]);

	const fetchNewer = useCallback((options: PakkiPaginatorFetchNewerOptions = {}): Promise<void> => {
		if (fetchingRef.current) return Promise.resolve();
		if (fetchNewerPromiseRef.current != null) return fetchNewerPromiseRef.current;

		const generation = requestGenerationRef.current;
		const controller = requestControllerRef.current ?? new AbortController();
		requestControllerRef.current = controller;
		setFetchingNewerSync(true);

		const cfg = configRef.current;
		const limit = cfg.subsequentLimit ?? SECOND_FETCH_LIMIT;
		const requestParams: Record<string, unknown> = {
			...buildBaseParams(),
			limit,
			...(cfg.offsetMode
				? { offset: itemsRef.current.length }
				: { sinceId: getNewestId() }),
		};

		const task = runFetch(requestParams, controller.signal).then((apiRes) => {
			if (generation !== requestGenerationRef.current) return;
			if (apiRes == null) return;
			if (apiRes.length === 0) {
				setCanFetchNewerSync(false);
				return;
			}

			const processed = processFetchedItems(apiRes);
			const toQueue = typeof options.toQueue === 'function' ? options.toQueue() : options.toQueue;
			if (toQueue) {
				enqueueItems([...processed].reverse());
			} else if (orderRef.current === 'oldest') {
				pushItems(processed);
			} else {
				unshiftItems([...processed].reverse(), options.trim ?? false);
			}

			const initialLimit = cfg.initialLimit ?? FIRST_FETCH_LIMIT;
			if (cfg.canFetchDetection === 'limit') {
				setCanFetchNewerSync(apiRes.length >= initialLimit);
			} else if (!cfg.noPaging) {
				setCanFetchNewerSync(true);
			}
		}).finally(() => {
			if (generation !== requestGenerationRef.current) return;
			fetchNewerPromiseRef.current = null;
			setFetchingNewerSync(false);
		});

		fetchNewerPromiseRef.current = task;
		return task;
	}, [
		buildBaseParams,
		enqueueItems,
		getNewestId,
		processFetchedItems,
		pushItems,
		runFetch,
		setCanFetchNewerSync,
		setFetchingNewerSync,
		unshiftItems,
	]);

	const prepend = useCallback((item: T) => {
		if (itemsRef.current.some((x) => x.id === item.id)) return;
		setItemsSync(trimItems([item, ...itemsRef.current]));
	}, [setItemsSync, trimItems]);

	const enqueue = useCallback((item: T) => {
		enqueueItems([item]);
	}, [enqueueItems]);

	const releaseQueue = useCallback(() => {
		if (aheadQueueRef.current.length === 0) return;
		const queued = aheadQueueRef.current;
		setQueueSync([]);
		unshiftItems(queued, true);
	}, [setQueueSync, unshiftItems]);

	const removeWhere = useCallback((predicate: (item: T) => boolean) => {
		const nextItems = itemsRef.current.filter((item) => !predicate(item));
		if (nextItems.length !== itemsRef.current.length) {
			setItemsSync(nextItems);
		}
		const nextQueue = aheadQueueRef.current.filter((item) => !predicate(item));
		if (nextQueue.length !== aheadQueueRef.current.length) {
			setQueueSync(nextQueue);
		}
	}, [setItemsSync, setQueueSync]);

	const removeItem = useCallback((id: string) => {
		removeWhere((item) => item.id === id);
	}, [removeWhere]);

	const updateItem = useCallback((id: string, updater: (item: T) => T) => {
		const itemIndex = itemsRef.current.findIndex((item) => item.id === id);
		if (itemIndex !== -1) {
			const nextItems = [...itemsRef.current];
			nextItems[itemIndex] = updater(nextItems[itemIndex]!);
			setItemsSync(nextItems);
		}
		const queueIndex = aheadQueueRef.current.findIndex((item) => item.id === id);
		if (queueIndex !== -1) {
			const nextQueue = [...aheadQueueRef.current];
			nextQueue[queueIndex] = updater(nextQueue[queueIndex]!);
			setQueueSync(nextQueue);
		}
	}, [setItemsSync, setQueueSync]);

	const setOrder = useCallback((next: 'newest' | 'oldest') => {
		orderRef.current = next;
		initialDirectionRef.current = next === 'oldest' ? 'newer' : 'older';
		setOrderState(next);
	}, []);

	const setInitialDate = useCallback((next: number | null) => {
		initialDateRef.current = next;
		setInitialDateState(next);
	}, []);

	const setSearchQuery = useCallback((next: string | null) => {
		searchQueryRef.current = next;
		setSearchQueryState(next);
	}, []);

	useEffect(() => {
		if (!enabled) {
			setFetchingSync(false);
			return;
		}
		void init();
	}, [config.endpoint, config.reloadKey, enabled, init, initialDate, order, searchQuery, setFetchingSync]);

	useEffect(() => () => {
		requestGenerationRef.current += 1;
		requestControllerRef.current?.abort();
	}, []);

	return {
		items,
		aheadQueueCount: aheadQueueItems.length,
		aheadQueueItems,
		fetching,
		moreFetching: fetchingOlder || fetchingNewer,
		error,
		canFetchOlder,
		canFetchNewer,
		order,
		initialDate,
		searchQuery,
		init,
		reload,
		fetchOlder,
		fetchNewer,
		prepend,
		enqueue,
		releaseQueue,
		removeItem,
		removeWhere,
		updateItem,
		setOrder,
		setInitialDate,
		setSearchQuery,
	};
}
