/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type FetchFunction<K, V> = (key: K) => Promise<V>;
type ResolverPair<V> = { resolve: (value: V | PromiseLike<V>) => void; reject: (reason?: unknown) => void };

export class DebounceLoader<K, V> {
	private resolverMap = new Map<K, ResolverPair<V>>();
	private promiseMap = new Map<K, Promise<V>>();
	private resolvedPromise = Promise.resolve();
	constructor(private loadFn: FetchFunction<K, V>) {}

	public load(key: K): Promise<V> {
		const existing = this.promiseMap.get(key);
		if (existing !== undefined) return existing;

		const isFirst = this.promiseMap.size === 0;
		const promise = new Promise<V>((resolve, reject) => { this.resolverMap.set(key, { resolve, reject }); });
		this.promiseMap.set(key, promise);
		if (isFirst) {
			this.resolvedPromise.then(() => process.nextTick(() => {
				const resolvers = [...this.resolverMap];
				this.resolverMap.clear();
				this.promiseMap.clear();
				for (const [k, { resolve, reject }] of resolvers) this.loadFn(k).then(resolve, reject);
			}));
		}
		return promise;
	}
}
