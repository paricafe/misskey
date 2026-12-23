/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { CursorBoundarySnapshot } from '@@/js/cursor-window.js';
import type { ScrollAxis } from '@@/js/dom-scroll-anchor.js';
import type { JsonLike } from '@/utility/deep-equal.js';

export interface ClassicHistoryScrollEntry {
	readonly anchorId: string | null;
	readonly anchorLocalY: number;
	readonly scrollTop: number;
	readonly axis: ScrollAxis;
	readonly pinnedAtOrigin?: boolean;
}

export interface ClassicPaginatorQueryState {
	readonly baseParams: JsonLike;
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
}

const MAX_HISTORY_SCROLL_ENTRIES = 120;
const MAX_HISTORY_WINDOW_ENTRIES = 20;
const store = new Map<string, ClassicHistoryScrollEntry>();
const windowStore = new Map<string, Map<string, ClassicHistoryPaginatorSnapshot>>();
const beforeHistoryStepListeners = new Set<() => void>();

let registeredMainRouter: { getCurrentFullPath(): string } | null = null;
let classicSessionNavIdx = 0;

export function registerClassicMainHistoryRouter(router: { getCurrentFullPath(): string }): void {
	registeredMainRouter = router;
}

export function isClassicMainHistoryRouter(router: unknown): router is { getCurrentFullPath(): string } {
	return router != null && router === registeredMainRouter;
}

export function getClassicSessionNavIdx(): number {
	return classicSessionNavIdx;
}

export function setClassicSessionNavIdx(idx: number): void {
	classicSessionNavIdx = Math.max(0, idx);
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

export function getClassicHistoryPaginatorWindow(
	historyKey: string,
	slotKey: string,
): ClassicHistoryPaginatorSnapshot | undefined {
	const slots = windowStore.get(historyKey);
	if (!slots) return undefined;
	windowStore.delete(historyKey);
	windowStore.set(historyKey, slots);
	return slots.get(slotKey);
}

export function setClassicHistoryPaginatorWindow(
	historyKey: string,
	slotKey: string,
	snapshot: ClassicHistoryPaginatorSnapshot,
): void {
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
	slots.set(slotKey, snapshot);
	windowStore.set(historyKey, slots);
}

export function clearClassicHistoryScrollForTest(): void {
	store.clear();
	windowStore.clear();
}
