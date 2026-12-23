/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { LoadDirection } from './dom-scroll-anchor.js';

export type BoundaryDetectionMode = 'non-empty' | 'exact-limit';

export interface CursorBoundarySnapshot {
	readonly epoch: number;
	readonly oldestFetchedCursor: string | null;
	readonly newestFetchedCursor: string | null;
	readonly canFetchOlder: boolean;
	readonly canFetchNewer: boolean;
	readonly fetchOlderPaused: boolean;
	readonly fetchNewerPaused: boolean;
}

export interface BoundaryAdvanceResult {
	readonly accepted: boolean;
	readonly advanced: boolean;
	readonly hasMore: boolean;
	readonly paused: boolean;
}

export interface HeadMergeOptions<T extends { id: string }> {
	readonly currentItems: readonly T[];
	readonly currentQueuedItems?: readonly T[];
	readonly incomingItems: readonly T[];
	readonly rawHeadCursor?: string | null;
	readonly rawTailCursor?: string | null;
	readonly rawFetchedCount?: number;
	readonly requestedLimit?: number;
	readonly isPinnedAtEntryEdge: boolean;
	readonly toQueueWhenUnpinned?: boolean;
	readonly maxWindowItems?: number | null;
	readonly requireOverlapToKeepTail?: boolean;
}

export interface HeadMergeResult<T extends { id: string }> {
	readonly items: T[];
	readonly queuedItems: T[];
	readonly trimmed: boolean;
	readonly replacedForGap: boolean;
	readonly epoch: number;
}

export class CursorWindowCore {
	private currentEpoch = 0;
	private oldestCursor: string | null = null;
	private newestCursor: string | null = null;
	private olderAvailable = true;
	private newerAvailable = false;
	private olderPaused = false;
	private newerPaused = false;

	public get epoch(): number {
		return this.currentEpoch;
	}

	public get oldestFetchedCursor(): string | null {
		return this.oldestCursor;
	}

	public get newestFetchedCursor(): string | null {
		return this.newestCursor;
	}

	public get canFetchOlder(): boolean {
		return this.olderAvailable;
	}

	public get canFetchNewer(): boolean {
		return this.newerAvailable;
	}

	public get fetchOlderPaused(): boolean {
		return this.olderPaused;
	}

	public get fetchNewerPaused(): boolean {
		return this.newerPaused;
	}

	public beginRequest(): number {
		return this.currentEpoch;
	}

	public isEpochCurrent(requestEpoch: number): boolean {
		return requestEpoch === this.currentEpoch;
	}

	public bumpEpoch(): number {
		this.currentEpoch += 1;
		return this.currentEpoch;
	}

	public reset(initial?: Partial<Omit<CursorBoundarySnapshot, 'epoch'>>): number {
		this.currentEpoch += 1;
		this.oldestCursor = initial?.oldestFetchedCursor ?? null;
		this.newestCursor = initial?.newestFetchedCursor ?? null;
		this.olderAvailable = initial?.canFetchOlder ?? true;
		this.newerAvailable = initial?.canFetchNewer ?? false;
		this.olderPaused = initial?.fetchOlderPaused ?? false;
		this.newerPaused = initial?.fetchNewerPaused ?? false;
		return this.currentEpoch;
	}

	public seedInitialBoundaries(params: {
		rawHeadCursor: string | null;
		rawTailCursor: string | null;
		rawCount: number;
		requestedLimit: number;
		direction: LoadDirection;
		mode?: BoundaryDetectionMode;
		canFetchOpposite?: boolean;
	}): void {
		const mode = params.mode ?? 'non-empty';
		this.newestCursor = params.rawHeadCursor;
		this.oldestCursor = params.rawTailCursor;
		this.olderPaused = false;
		this.newerPaused = false;
		const hasMoreInPrimaryDir = params.rawCount > 0 && (
			mode === 'exact-limit' ? params.rawCount >= params.requestedLimit : true
		);
		if (params.direction === 'older') {
			this.olderAvailable = hasMoreInPrimaryDir;
			this.newerAvailable = params.canFetchOpposite ?? false;
		} else {
			this.newerAvailable = hasMoreInPrimaryDir;
			this.olderAvailable = params.canFetchOpposite ?? false;
		}
	}

	public advanceBoundary(params: {
		requestEpoch: number;
		direction: LoadDirection;
		rawBoundaryCursor: string | null;
		rawCount: number;
		requestedLimit: number;
		mode?: BoundaryDetectionMode;
	}): BoundaryAdvanceResult {
		if (params.requestEpoch !== this.currentEpoch) {
			return {
				accepted: false,
				advanced: false,
				hasMore: params.direction === 'older' ? this.olderAvailable : this.newerAvailable,
				paused: params.direction === 'older' ? this.olderPaused : this.newerPaused,
			};
		}

		const mode = params.mode ?? 'non-empty';
		if (params.direction === 'older') {
			if (params.rawCount <= 0) {
				this.olderAvailable = false;
				this.olderPaused = false;
				return { accepted: true, advanced: false, hasMore: false, paused: false };
			}
			const stalled = params.rawBoundaryCursor != null && params.rawBoundaryCursor === this.oldestCursor;
			if (stalled) {
				this.olderPaused = true;
				return { accepted: true, advanced: false, hasMore: this.olderAvailable, paused: true };
			}
			if (params.rawBoundaryCursor != null) {
				this.oldestCursor = params.rawBoundaryCursor;
			}
			if (this.newestCursor == null && params.rawBoundaryCursor != null) {
				this.newestCursor = params.rawBoundaryCursor;
			}
			this.olderPaused = false;
			this.olderAvailable = mode === 'exact-limit' ? params.rawCount >= params.requestedLimit : true;
			return { accepted: true, advanced: true, hasMore: this.olderAvailable, paused: false };
		}

		if (params.rawCount <= 0) {
			this.newerAvailable = false;
			this.newerPaused = false;
			return { accepted: true, advanced: false, hasMore: false, paused: false };
		}
		const stalled = params.rawBoundaryCursor != null && params.rawBoundaryCursor === this.newestCursor;
		if (stalled) {
			this.newerPaused = true;
			return { accepted: true, advanced: false, hasMore: this.newerAvailable, paused: true };
		}
		if (params.rawBoundaryCursor != null) {
			this.newestCursor = params.rawBoundaryCursor;
		}
		if (this.oldestCursor == null && params.rawBoundaryCursor != null) {
			this.oldestCursor = params.rawBoundaryCursor;
		}
		this.newerPaused = false;
		this.newerAvailable = mode === 'exact-limit' ? params.rawCount >= params.requestedLimit : true;
		return { accepted: true, advanced: true, hasMore: this.newerAvailable, paused: false };
	}

	public recordFailure(direction: LoadDirection, requestEpoch?: number): void {
		if (requestEpoch != null && requestEpoch !== this.currentEpoch) return;
		if (direction === 'older') {
			this.olderPaused = true;
		} else {
			this.newerPaused = true;
		}
	}

	public resumePaused(direction?: LoadDirection): void {
		if (direction == null || direction === 'older') {
			this.olderPaused = false;
		}
		if (direction == null || direction === 'newer') {
			this.newerPaused = false;
		}
	}

	public setCanFetch(direction: LoadDirection, canFetch: boolean): void {
		if (direction === 'older') {
			this.olderAvailable = canFetch;
		} else {
			this.newerAvailable = canFetch;
		}
	}

	public syncHeadCursor(cursor: string | null): void {
		if (cursor != null) {
			this.newestCursor = cursor;
		}
	}

	public syncTailCursor(cursor: string | null): void {
		if (cursor != null) {
			this.oldestCursor = cursor;
		}
	}

	public applyHeadItems<T extends { id: string }>(opts: HeadMergeOptions<T>): HeadMergeResult<T> {
		const queuedBase = opts.currentQueuedItems ? [...opts.currentQueuedItems] : [];
		if (opts.incomingItems.length === 0) {
			return {
				items: [...opts.currentItems],
				queuedItems: queuedBase,
				trimmed: false,
				replacedForGap: false,
				epoch: this.currentEpoch,
			};
		}

		const firstIncoming = opts.incomingItems[0];
		const headCursor = opts.rawHeadCursor ?? firstIncoming.id;
		this.newestCursor = headCursor;

		if (!opts.isPinnedAtEntryEdge && opts.toQueueWhenUnpinned) {
			const existingIds = new Set<string>();
			for (const item of opts.currentItems) existingIds.add(item.id);
			for (const item of queuedBase) existingIds.add(item.id);
			const additions = opts.incomingItems.filter((item) => !existingIds.has(item.id));
			return {
				items: [...opts.currentItems],
				queuedItems: [...additions, ...queuedBase],
				trimmed: false,
				replacedForGap: false,
				epoch: this.currentEpoch,
			};
		}

		if (opts.requireOverlapToKeepTail && opts.currentItems.length > 0) {
			const existingIds = new Set(opts.currentItems.map((item) => item.id));
			const hasOverlap = opts.incomingItems.some((item) => existingIds.has(item.id));
			const fullPageFetched = opts.rawFetchedCount != null && opts.requestedLimit != null
				? opts.rawFetchedCount >= opts.requestedLimit
				: !hasOverlap;
			if (!hasOverlap && fullPageFetched) {
				this.currentEpoch += 1;
				const nextItems = [...opts.incomingItems];
				this.oldestCursor = opts.rawTailCursor ?? nextItems.at(-1)?.id ?? null;
				this.olderAvailable = true;
				this.olderPaused = false;
				return {
					items: nextItems,
					queuedItems: [],
					trimmed: false,
					replacedForGap: true,
					epoch: this.currentEpoch,
				};
			}
		}

		const seen = new Set<string>();
		const merged: T[] = [];
		for (const item of opts.incomingItems) {
			if (!seen.has(item.id)) {
				seen.add(item.id);
				merged.push(item);
			}
		}
		for (const item of opts.currentItems) {
			if (!seen.has(item.id)) {
				seen.add(item.id);
				merged.push(item);
			}
		}

		this.oldestCursor ??= opts.rawTailCursor ?? merged.at(-1)?.id ?? null;

		const maxItems = opts.maxWindowItems;
		if (opts.isPinnedAtEntryEdge && maxItems != null && maxItems > 0 && merged.length > maxItems) {
			const sliced = merged.slice(0, maxItems);
			this.currentEpoch += 1;
			this.oldestCursor = sliced.at(-1)?.id ?? null;
			this.olderAvailable = true;
			this.olderPaused = false;
			return {
				items: sliced,
				queuedItems: [],
				trimmed: true,
				replacedForGap: false,
				epoch: this.currentEpoch,
			};
		}

		return {
			items: merged,
			queuedItems: queuedBase,
			trimmed: false,
			replacedForGap: false,
			epoch: this.currentEpoch,
		};
	}

	public snapshot(): CursorBoundarySnapshot {
		return {
			epoch: this.currentEpoch,
			oldestFetchedCursor: this.oldestCursor,
			newestFetchedCursor: this.newestCursor,
			canFetchOlder: this.olderAvailable,
			canFetchNewer: this.newerAvailable,
			fetchOlderPaused: this.olderPaused,
			fetchNewerPaused: this.newerPaused,
		};
	}

	public restore(snap: Omit<CursorBoundarySnapshot, 'epoch'>): number {
		this.currentEpoch += 1;
		this.oldestCursor = snap.oldestFetchedCursor;
		this.newestCursor = snap.newestFetchedCursor;
		this.olderAvailable = snap.canFetchOlder;
		this.newerAvailable = snap.canFetchNewer;
		this.olderPaused = snap.fetchOlderPaused;
		this.newerPaused = snap.fetchNewerPaused;
		return this.currentEpoch;
	}
}
