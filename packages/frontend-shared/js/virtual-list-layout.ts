/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type VirtualListAnchor = {
	id: string;
	offset: number;
};

export type PakkiVirtualListAnchor = VirtualListAnchor;

export class VirtualListLayout {
	private ids: readonly string[] = [];
	private indices = new Map<string, number>();
	private heights = new Map<string, number>();
	private offsets = [0];
	private dirtyFrom = Infinity;

	constructor(private readonly estimatedHeight = 200) {}

	public update(ids: readonly string[]): void {
		const prevIds = this.ids;
		const prevLen = prevIds.length;
		const nextLen = ids.length;
		const minLen = prevLen < nextLen ? prevLen : nextLen;

		let firstDiff = 0;
		while (firstDiff < minLen && prevIds[firstDiff] === ids[firstDiff]) {
			firstDiff++;
		}

		if (firstDiff === prevLen && nextLen === prevLen) {
			return;
		}

		this.ids = [...ids];

		if (firstDiff === prevLen && nextLen > prevLen) {
			for (let i = prevLen; i < nextLen; i++) {
				this.indices.set(ids[i], i);
			}
			if (prevLen < this.dirtyFrom) {
				this.dirtyFrom = prevLen;
			}
			return;
		}

		this.indices.clear();
		for (let i = 0; i < nextLen; i++) {
			this.indices.set(ids[i], i);
		}
		for (const id of this.heights.keys()) {
			if (!this.indices.has(id)) {
				this.heights.delete(id);
			}
		}
		if (firstDiff < this.dirtyFrom) {
			this.dirtyFrom = firstDiff;
		}
	}

	public indexOf(id: string): number {
		return this.indices.get(id) ?? -1;
	}

	public hasMeasured(id: string): boolean {
		return this.heights.has(id);
	}

	public measure(id: string, height: number): boolean {
		const index = this.indices.get(id);
		if (index == null || !Number.isFinite(height) || height < 0 || this.heights.get(id) === height) {
			return false;
		}
		this.heights.set(id, height);
		if (index < this.dirtyFrom) {
			this.dirtyFrom = index;
		}
		return true;
	}

	public snapshotHeights(): Map<string, number> {
		return new Map(this.heights);
	}

	public restoreHeights(saved: Iterable<readonly [string, number]>): void {
		let earliest = Infinity;
		for (const [id, height] of saved) {
			if (!Number.isFinite(height) || height < 0) continue;
			const index = this.indices.get(id);
			if (index == null) {
				this.heights.set(id, height);
				continue;
			}
			if (this.heights.get(id) !== height) {
				this.heights.set(id, height);
				if (index < earliest) earliest = index;
			}
		}
		if (earliest < this.dirtyFrom) {
			this.dirtyFrom = earliest;
		}
	}

	private rebuild(): void {
		if (this.dirtyFrom === Infinity) return;
		const start = Math.min(this.dirtyFrom, this.ids.length);
		const len = this.ids.length;
		this.offsets.length = len + 1;
		if (start === 0) {
			this.offsets[0] = 0;
		}
		for (let i = start; i < len; i++) {
			this.offsets[i + 1] = this.offsets[i] + (this.heights.get(this.ids[i]) ?? this.estimatedHeight);
		}
		this.dirtyFrom = Infinity;
	}

	public offset(index: number): number {
		this.rebuild();
		return this.offsets[Math.max(0, Math.min(index, this.ids.length))] ?? 0;
	}

	public get totalHeight(): number {
		return this.offset(this.ids.length);
	}

	private indexAt(position: number): number {
		this.rebuild();
		let low = 0;
		let high = this.ids.length;
		while (low < high) {
			const middle = (low + high) >>> 1;
			if ((this.offsets[middle + 1] ?? 0) <= position) {
				low = middle + 1;
			} else {
				high = middle;
			}
		}
		return low;
	}

	public range(
		top: number,
		viewportHeight: number,
		overscan: number | { before: number; after: number } = 600,
		overscanAfter?: number,
	): { start: number; end: number; top: number; bottom: number } {
		const before = typeof overscan === 'number' ? overscan : overscan.before;
		const after = typeof overscan === 'number' ? (overscanAfter ?? overscan) : overscan.after;
		const start = this.indexAt(Math.max(0, top - before));
		const endPosition = top + viewportHeight + after;
		const end = endPosition <= 0 ? 0 : Math.min(this.ids.length, this.indexAt(endPosition) + 1);
		const safeStart = Math.min(start, end);
		return {
			start: safeStart,
			end,
			top: this.offset(safeStart),
			bottom: this.totalHeight - this.offset(end),
		};
	}

	public anchor(top: number): VirtualListAnchor | null {
		if (this.ids.length === 0) return null;
		const index = Math.min(this.ids.length - 1, this.indexAt(Math.max(0, top)));
		return { id: this.ids[index], offset: top - this.offset(index) };
	}

	public readingAnchor(
		top: number,
		stickyInsetStart = 0,
		viewportHeight = 0,
	): VirtualListAnchor | null {
		if (this.ids.length === 0) return null;
		const safeSticky = Math.max(0, stickyInsetStart);
		const clampedTop = Math.max(0, top);
		const readingTop = clampedTop + safeSticky;
		const index = Math.min(this.ids.length - 1, this.indexAt(readingTop));
		const rowStart = this.offset(index);
		if (safeSticky > 0 && rowStart < readingTop && index + 1 < this.ids.length) {
			const nextStart = this.offset(index + 1);
			const viewportBottom = Math.max(readingTop, clampedTop + Math.max(0, viewportHeight));
			if (nextStart < viewportBottom) {
				return { id: this.ids[index + 1], offset: clampedTop - nextStart };
			}
		}
		return { id: this.ids[index], offset: clampedTop - rowStart };
	}

	public position(anchor: VirtualListAnchor): number | null {
		const index = this.indices.get(anchor.id);
		return index == null ? null : this.offset(index) + anchor.offset;
	}
}

export { VirtualListLayout as PakkiVirtualListLayout };
