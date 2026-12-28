/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export interface CursorBoundarySnapshot {
	readonly epoch: number;
	readonly oldestFetchedCursor: string | null;
	readonly newestFetchedCursor: string | null;
	readonly canFetchOlder: boolean;
	readonly canFetchNewer: boolean;
	readonly fetchOlderPaused: boolean;
	readonly fetchNewerPaused: boolean;
}

export class CursorWindowCore {
	private currentEpoch = 0;
	private oldestCursor: string | null = null;
	private newestCursor: string | null = null;
	private olderAvailable = true;
	private newerAvailable = false;
	private olderPaused = false;
	private newerPaused = false;

	public get oldestFetchedCursor(): string | null {
		return this.oldestCursor;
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
