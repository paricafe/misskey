/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type FlushedIncomingBatch<T> = {
	items: T[];
	overflowed: boolean;
};

export type BoundedIncomingBufferOptions = {
	maxItems?: number;
};

export interface BoundedIncomingBuffer<T extends { id: string }> {
	push(item: T): boolean;
	flush(): FlushedIncomingBatch<T>;
	clear(): void;
	readonly size: number;
	readonly hasOverflowed: boolean;
}

export function createBoundedIncomingBuffer<T extends { id: string }>(
	options?: BoundedIncomingBufferOptions,
): BoundedIncomingBuffer<T> {
	const maxItems = Math.max(1, options?.maxItems ?? 100);
	const map = new Map<string, T>();
	let overflowed = false;

	return {
		push(item: T): boolean {
			if (map.has(item.id)) {
				map.set(item.id, item);
				return false;
			}
			if (map.size >= maxItems) {
				const oldestKey = map.keys().next().value;
				if (oldestKey !== undefined) {
					map.delete(oldestKey);
				}
				overflowed = true;
			}
			map.set(item.id, item);
			return true;
		},
		flush(): FlushedIncomingBatch<T> {
			const items = Array.from(map.values());
			const wasOverflowed = overflowed;
			map.clear();
			overflowed = false;
			return { items, overflowed: wasOverflowed };
		},
		clear(): void {
			map.clear();
			overflowed = false;
		},
		get size(): number {
			return map.size;
		},
		get hasOverflowed(): boolean {
			return overflowed;
		},
	};
}
