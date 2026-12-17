/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type PakkiVirtualListAnchor = {
	id: string;
	offset: number;
};

export class PakkiVirtualListLayout {
	private ids: readonly string[] = [];
	private indices = new Map<string, number>();
	private heights = new Map<string, number>();
	private offsets = [0];
	private dirtyFrom = Infinity;

	constructor(private readonly estimatedHeight = 200) {}

	public update(ids: readonly string[]): void {
		this.ids = [...ids];
		this.indices = new Map(ids.map((id, i) => [id, i]));
		for (const id of this.heights.keys()) {
			if (!this.indices.has(id)) {
				this.heights.delete(id);
			}
		}
		this.dirtyFrom = 0;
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

	private rebuild(): void {
		if (this.dirtyFrom === Infinity) return;
		const start = this.dirtyFrom;
		if (start === 0) {
			this.offsets = [0];
		} else {
			this.offsets.length = start + 1;
		}
		for (let i = start; i < this.ids.length; i++) {
			this.offsets.push(this.offsets[i]! + (this.heights.get(this.ids[i]!) ?? this.estimatedHeight));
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
	): { start: number; end: number; top: number; bottom: number } {
		const before = typeof overscan === 'number' ? overscan : overscan.before;
		const after = typeof overscan === 'number' ? overscan : overscan.after;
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

	public anchor(top: number): PakkiVirtualListAnchor | null {
		if (this.ids.length === 0) return null;
		const index = Math.min(this.ids.length - 1, this.indexAt(Math.max(0, top)));
		const id = this.ids[index];
		if (id == null) return null;
		return { id, offset: top - this.offset(index) };
	}

	public position(anchor: PakkiVirtualListAnchor): number | null {
		const index = this.indices.get(anchor.id);
		return index == null ? null : this.offset(index) + anchor.offset;
	}
}
