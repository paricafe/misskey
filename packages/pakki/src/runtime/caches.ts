/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AsyncCache<T> {
	private lifetimeMs: number;
	private fetcher: () => Promise<T>;
	private value: T | null = null;
	private updatedAt = 0;
	private inflight: Promise<T> | null = null;

	constructor(lifetimeMs: number, fetcher: () => Promise<T>) {
		this.lifetimeMs = lifetimeMs;
		this.fetcher = fetcher;
	}

	public async fetch(force = false): Promise<T> {
		const now = Date.now();
		if (!force && this.value !== null && now - this.updatedAt < this.lifetimeMs) {
			return this.value;
		}
		if (!force && this.inflight != null) {
			return this.inflight;
		}
		const pending = this.fetcher().then((res) => {
			this.value = res;
			this.updatedAt = Date.now();
			this.inflight = null;
			return res;
		}, (err) => {
			this.inflight = null;
			throw err;
		});
		this.inflight = pending;
		return pending;
	}

	public set(value: T): void {
		this.value = value;
		this.updatedAt = Date.now();
	}

	public delete(): void {
		this.value = null;
		this.updatedAt = 0;
	}
}

export class LruCache<K, V> {
	private readonly capacity: number;
	private readonly map = new Map<K, V>();

	constructor(capacity = 256) {
		this.capacity = Math.max(1, capacity);
	}

	public get(key: K): V | undefined {
		const hit = this.map.get(key);
		if (hit === undefined) return undefined;
		this.map.delete(key);
		this.map.set(key, hit);
		return hit;
	}

	public set(key: K, value: V): void {
		if (this.map.has(key)) {
			this.map.delete(key);
		} else if (this.map.size >= this.capacity) {
			const first = this.map.keys().next();
			if (!first.done) {
				this.map.delete(first.value);
			}
		}
		this.map.set(key, value);
	}

	public delete(key: K): void {
		this.map.delete(key);
	}

	public clear(): void {
		this.map.clear();
	}

	public get size(): number {
		return this.map.size;
	}
}
