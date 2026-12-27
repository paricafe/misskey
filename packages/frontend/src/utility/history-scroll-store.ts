/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CursorBoundarySnapshot } from '@@/js/cursor-window.js';
import type { ScrollAxis } from '@@/js/dom-scroll-anchor.js';
import type { JsonLike } from '@/utility/deep-equal.js';

export interface ClassicHistoryScrollEntry {
	readonly anchorId: string | null;
	readonly anchorItemId?: string | null;
	readonly anchorLocalY: number;
	readonly scrollTop: number;
	readonly axis: ScrollAxis;
	readonly pinnedAtOrigin?: boolean;
}

export interface ClassicPaginatorQueryState {
	readonly baseParams: JsonLike;
	readonly configuredInitialId: string | null;
	readonly configuredInitialDirection: 'newer' | 'older';
	readonly order: 'newest' | 'oldest';
	readonly initialId: string | null;
	readonly initialDate: number | null;
	readonly initialDirection: 'newer' | 'older';
	readonly searchQuery: string | null;
}

export interface ClassicHistoryPaginatorSnapshot<T = unknown> {
	readonly endpoint: string;
	readonly queryState: ClassicPaginatorQueryState;
	readonly cursorBoundary: Omit<CursorBoundarySnapshot, 'epoch'>;
	readonly items: readonly T[];
	readonly canFetchOlder: boolean;
	readonly canFetchNewer: boolean;
	readonly offsetMode?: boolean;
}

const MAX_HISTORY_SCROLL_ENTRIES = 120;
const MAX_HISTORY_WINDOW_ENTRIES = 20;
export const MAX_TOTAL_HISTORY_ITEMS = 600;
export const MAX_SINGLE_SNAPSHOT_ITEMS = 120;
const store = new Map<string, ClassicHistoryScrollEntry>();
const windowStore = new Map<string, Map<string, ClassicHistoryPaginatorSnapshot>>();
const beforeHistoryStepListeners = new Set<() => void>();

let registeredMainRouter: { getCurrentFullPath(): string } | null = null;
let classicSessionNavIdx = 0;
let classicSessionEntryId = 0;
let nextClassicEntryIdCounter = 1;
const entryIdByNavIdx = new Map<number, number>([[0, 0]]);

export function registerClassicMainHistoryRouter(router: { getCurrentFullPath(): string }): void {
	registeredMainRouter = router;
}

export function isClassicMainHistoryRouter(router: unknown): router is { getCurrentFullPath(): string } {
	return router != null && router === registeredMainRouter;
}

export function getClassicSessionNavIdx(): number {
	return classicSessionNavIdx;
}

export function getClassicSessionHistoryEntryId(): number {
	return classicSessionEntryId;
}

export function syncClassicSessionHistoryEntry(navIdx: number, explicitEntryId?: number): number {
	const normalizedIdx = Math.max(0, navIdx);
	classicSessionNavIdx = normalizedIdx;
	if (typeof explicitEntryId === 'number' && Number.isFinite(explicitEntryId) && explicitEntryId >= 0) {
		classicSessionEntryId = explicitEntryId;
		entryIdByNavIdx.set(normalizedIdx, explicitEntryId);
		if (explicitEntryId >= nextClassicEntryIdCounter) {
			nextClassicEntryIdCounter = explicitEntryId + 1;
		}
		return classicSessionEntryId;
	}
	let mapped = entryIdByNavIdx.get(normalizedIdx);
	if (mapped === undefined) {
		mapped = nextClassicEntryIdCounter++;
		entryIdByNavIdx.set(normalizedIdx, mapped);
	}
	classicSessionEntryId = mapped;
	return classicSessionEntryId;
}

export function allocateClassicHistoryEntryId(navIdx: number): number {
	const normalizedIdx = Math.max(0, navIdx);
	pruneClassicHistoryFromNavIdx(normalizedIdx);
	const minted = nextClassicEntryIdCounter++;
	classicSessionNavIdx = normalizedIdx;
	classicSessionEntryId = minted;
	entryIdByNavIdx.set(normalizedIdx, minted);
	return minted;
}

export function setClassicSessionNavIdx(idx: number): void {
	syncClassicSessionHistoryEntry(idx);
}

export function onBeforeClassicHistoryStep(listener: () => void): () => void {
	beforeHistoryStepListeners.add(listener);
	return () => {
		beforeHistoryStepListeners.delete(listener);
	};
}

export function notifyBeforeClassicHistoryStep(): void {
	for (const listener of beforeHistoryStepListeners) {
		listener();
	}
}

export function buildClassicHistoryScrollKey(navIdx: number, routePath: string): string {
	return `${navIdx}:${routePath}`;
}

function parseNavIdxPrefix(key: string): number | null {
	const colon = key.indexOf(':');
	if (colon <= 0) return null;
	const parsed = Number(key.slice(0, colon));
	return Number.isFinite(parsed) ? parsed : null;
}

export function pruneClassicHistoryFromNavIdx(minNavIdx: number): void {
	const prunedEntryIds = new Set<number>();
	for (const [navIdx, entryId] of [...entryIdByNavIdx.entries()]) {
		if (navIdx >= minNavIdx) {
			entryIdByNavIdx.delete(navIdx);
			prunedEntryIds.add(entryId);
		}
	}
	for (const key of [...store.keys()]) {
		const prefix = parseNavIdxPrefix(key);
		if (prefix != null && (prunedEntryIds.has(prefix) || (!Array.from(entryIdByNavIdx.values()).includes(prefix) && prefix >= minNavIdx))) {
			store.delete(key);
		}
	}
	for (const key of [...windowStore.keys()]) {
		const prefix = parseNavIdxPrefix(key);
		if (prefix != null && (prunedEntryIds.has(prefix) || (!Array.from(entryIdByNavIdx.values()).includes(prefix) && prefix >= minNavIdx))) {
			windowStore.delete(key);
		}
	}
}

export function peekClassicHistoryScroll(key: string): ClassicHistoryScrollEntry | undefined {
	return store.get(key);
}

export function getClassicHistoryScroll(key: string): ClassicHistoryScrollEntry | undefined {
	const found = store.get(key);
	if (!found) return undefined;
	store.delete(key);
	store.set(key, found);
	return found;
}

export function setClassicHistoryScroll(key: string, entry: ClassicHistoryScrollEntry): void {
	if (store.has(key)) {
		store.delete(key);
	} else if (store.size >= MAX_HISTORY_SCROLL_ENTRIES) {
		const oldestKey = store.keys().next().value;
		if (oldestKey !== undefined) {
			store.delete(oldestKey);
		}
	}
	store.set(key, entry);
}

export function consumeClassicHistoryPaginatorWindow(
	historyKey: string,
	slotKey: string,
): ClassicHistoryPaginatorSnapshot | undefined {
	const slots = windowStore.get(historyKey);
	if (!slots) return undefined;
	const found = slots.get(slotKey);
	if (!found) return undefined;
	slots.delete(slotKey);
	windowStore.delete(historyKey);
	if (slots.size > 0) {
		windowStore.set(historyKey, slots);
	}
	return found;
}

export function clearClassicHistoryPaginatorWindowSlot(
	historyKey: string,
	slotKey: string,
): void {
	const slots = windowStore.get(historyKey);
	if (!slots) return;
	slots.delete(slotKey);
	if (slots.size === 0) {
		windowStore.delete(historyKey);
	}
}

function readItemId(item: unknown): string | null {
	if (item != null && typeof item === 'object' && 'id' in item) {
		const id = (item as { id?: unknown }).id;
		return typeof id === 'string' ? id : null;
	}
	return null;
}

function trimClassicPaginatorSnapshot(
	historyKey: string,
	snapshot: ClassicHistoryPaginatorSnapshot,
): ClassicHistoryPaginatorSnapshot {
	if (snapshot.offsetMode || snapshot.items.length <= MAX_SINGLE_SNAPSHOT_ITEMS) {
		return snapshot;
	}
	const scrollEntry = store.get(historyKey);
	const anchorId = scrollEntry?.anchorItemId ?? scrollEntry?.anchorId ?? null;
	const len = snapshot.items.length;
	let anchorIdx = -1;
	if (anchorId != null) {
		for (let i = 0; i < len; i++) {
			if (readItemId(snapshot.items[i]) === anchorId) {
				anchorIdx = i;
				break;
			}
		}
	}
	const half = Math.floor(MAX_SINGLE_SNAPSHOT_ITEMS / 2);
	const start = anchorIdx >= 0 ? Math.max(0, Math.min(anchorIdx - half, len - MAX_SINGLE_SNAPSHOT_ITEMS)) : 0;
	const end = start + MAX_SINGLE_SNAPSHOT_ITEMS;
	const sliced = snapshot.items.slice(start, end);
	const trimmedHead = start > 0;
	const trimmedTail = end < len;
	const isOldestFirst = snapshot.queryState.order === 'oldest';
	const headId = readItemId(sliced[0]);
	const tailId = readItemId(sliced[sliced.length - 1]);
	const oldestTrimmed = isOldestFirst ? trimmedHead : trimmedTail;
	const newestTrimmed = isOldestFirst ? trimmedTail : trimmedHead;
	const canFetchOlder = snapshot.canFetchOlder || oldestTrimmed;
	const canFetchNewer = snapshot.canFetchNewer || newestTrimmed;
	const nextOldestCursor = oldestTrimmed
		? (isOldestFirst ? headId : tailId) ?? snapshot.cursorBoundary.oldestFetchedCursor
		: snapshot.cursorBoundary.oldestFetchedCursor;
	const nextNewestCursor = newestTrimmed
		? (isOldestFirst ? tailId : headId) ?? snapshot.cursorBoundary.newestFetchedCursor
		: snapshot.cursorBoundary.newestFetchedCursor;

	return {
		...snapshot,
		items: sliced,
		canFetchOlder,
		canFetchNewer,
		cursorBoundary: {
			...snapshot.cursorBoundary,
			oldestFetchedCursor: nextOldestCursor,
			newestFetchedCursor: nextNewestCursor,
			canFetchOlder,
			canFetchNewer,
		},
	};
}

function countWindowStoreItems(): number {
	let total = 0;
	for (const slots of windowStore.values()) {
		for (const snap of slots.values()) {
			total += snap.items.length;
		}
	}
	return total;
}

export function setClassicHistoryPaginatorWindow(
	historyKey: string,
	slotKey: string,
	snapshot: ClassicHistoryPaginatorSnapshot,
): void {
	const trimmed = trimClassicPaginatorSnapshot(historyKey, snapshot);
	let slots = windowStore.get(historyKey);
	if (slots) {
		windowStore.delete(historyKey);
	} else {
		if (windowStore.size >= MAX_HISTORY_WINDOW_ENTRIES) {
			const oldestKey = windowStore.keys().next().value;
			if (oldestKey !== undefined) {
				windowStore.delete(oldestKey);
			}
		}
		slots = new Map<string, ClassicHistoryPaginatorSnapshot>();
	}
	slots.set(slotKey, trimmed);
	windowStore.set(historyKey, slots);
	while (windowStore.size > 1 && countWindowStoreItems() > MAX_TOTAL_HISTORY_ITEMS) {
		const oldestKey = windowStore.keys().next().value;
		if (oldestKey === undefined) break;
		windowStore.delete(oldestKey);
	}
}

export function clearClassicHistoryScrollForTest(): void {
	store.clear();
	windowStore.clear();
	const base = nextClassicEntryIdCounter++;
	classicSessionNavIdx = 0;
	classicSessionEntryId = base;
	entryIdByNavIdx.clear();
	entryIdByNavIdx.set(0, base);
}
