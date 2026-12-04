/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class FenwickTree {
	private tree: Float64Array;
	private values: Float64Array;
	public length: number;

	constructor(size = 0) {
		this.length = size;
		this.tree = new Float64Array(size + 1);
		this.values = new Float64Array(size);
	}

	public buildFrom(sizes: readonly number[]): void {
		const n = sizes.length;
		this.length = n;
		this.values = new Float64Array(n);
		this.tree = new Float64Array(n + 1);
		for (let i = 0; i < n; i++) {
			const v = sizes[i] > 0 ? sizes[i] : 0;
			this.values[i] = v;
			this.tree[i + 1] = v;
		}
		for (let i = 1; i <= n; i++) {
			const parent = i + (i & -i);
			if (parent <= n) {
				this.tree[parent] += this.tree[i];
			}
		}
	}

	public get(index: number): number {
		if (index < 0 || index >= this.length) return 0;
		return this.values[index];
	}

	public set(index: number, nextValue: number): number {
		if (index < 0 || index >= this.length) return 0;
		const safe = Number.isFinite(nextValue) && nextValue >= 0 ? nextValue : 0;
		const delta = safe - this.values[index];
		if (delta === 0) return 0;
		this.values[index] = safe;
		for (let i = index + 1; i <= this.length; i += i & -i) {
			this.tree[i] += delta;
		}
		return delta;
	}

	public prefixSum(count: number): number {
		let sum = 0;
		let i = Math.max(0, Math.min(count, this.length));
		while (i > 0) {
			sum += this.tree[i];
			i -= i & -i;
		}
		return sum;
	}

	public get total(): number {
		return this.prefixSum(this.length);
	}

	public lowerBound(target: number): number {
		if (this.length === 0 || target <= 0) return 0;
		let idx = 0;
		let acc = 0;
		let bit = 1;
		while ((bit << 1) <= this.length) bit <<= 1;
		while (bit > 0) {
			const next = idx + bit;
			if (next <= this.length && acc + this.tree[next] <= target) {
				acc += this.tree[next];
				idx = next;
			}
			bit >>= 1;
		}
		return Math.min(idx, this.length);
	}
}

export class VirtualLayoutEngine {
	private ids: readonly string[] = [];
	private indexById = new Map<string, number>();
	private measured = new Map<string, number>();
	private fenwick = new FenwickTree(0);

	constructor(private estimatedHeight = 200) {}

	public updateIds(ids: readonly string[]): void {
		this.ids = ids;
		this.indexById = new Map();
		for (let i = 0; i < ids.length; i++) {
			this.indexById.set(ids[i], i);
		}
		for (const id of this.measured.keys()) {
			if (!this.indexById.has(id)) {
				this.measured.delete(id);
			}
		}
		const heights = new Array<number>(ids.length);
		for (let i = 0; i < ids.length; i++) {
			heights[i] = this.measured.get(ids[i]) ?? this.estimatedHeight;
		}
		this.fenwick.buildFrom(heights);
	}

	public measure(id: string, height: number): boolean {
		const idx = this.indexById.get(id);
		if (idx == null || !Number.isFinite(height) || height < 0) return false;
		const prev = this.measured.get(id);
		if (prev != null && Math.abs(prev - height) < 0.5) return false;
		this.measured.set(id, height);
		this.fenwick.set(idx, height);
		return true;
	}

	public offset(index: number): number {
		return this.fenwick.prefixSum(index);
	}

	public get totalHeight(): number {
		return this.fenwick.total;
	}

	public get count(): number {
		return this.ids.length;
	}

	public range(
		top: number,
		viewportHeight: number,
		overscan = 600,
	): { start: number; end: number; topSpacer: number; bottomSpacer: number } {
		const n = this.ids.length;
		if (n === 0) {
			return { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0 };
		}
		const start = this.fenwick.lowerBound(Math.max(0, top - overscan));
		const endPos = Math.max(0, top + viewportHeight + overscan);
		const end = Math.min(n, this.fenwick.lowerBound(endPos) + 1);
		const clampedStart = Math.min(start, end);
		const topSpacer = this.fenwick.prefixSum(clampedStart);
		const endOffset = this.fenwick.prefixSum(end);
		return {
			start: clampedStart,
			end,
			topSpacer,
			bottomSpacer: Math.max(0, this.fenwick.total - endOffset),
		};
	}

	public anchor(top: number): { id: string; offset: number } | null {
		if (this.ids.length === 0) return null;
		const idx = Math.min(this.ids.length - 1, this.fenwick.lowerBound(Math.max(0, top)));
		return {
			id: this.ids[idx],
			offset: top - this.fenwick.prefixSum(idx),
		};
	}

	public position(anchor: { id: string; offset: number }): number | null {
		const idx = this.indexById.get(anchor.id);
		if (idx == null) return null;
		return this.fenwick.prefixSum(idx) + anchor.offset;
	}
}
