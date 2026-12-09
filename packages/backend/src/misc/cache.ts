/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Redis from 'ioredis';
import { bindThis } from '@/decorators.js';

const CAS_SET_SCRIPT = `
local cur = redis.call('GET', KEYS[1]) or '0'
if cur ~= ARGV[1] then
	return 0
end
if tonumber(ARGV[3]) > 0 then
	redis.call('SET', KEYS[2], ARGV[2], 'EX', tonumber(ARGV[3]))
else
	redis.call('SET', KEYS[2], ARGV[2])
end
return 1
`;

const INVALIDATE_SCRIPT = `
redis.call('INCR', KEYS[1])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
redis.call('DEL', KEYS[2])
return 1
`;

const SET_VERSIONED_SCRIPT = `
redis.call('INCR', KEYS[1])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3]))
if tonumber(ARGV[2]) > 0 then
	redis.call('SET', KEYS[2], ARGV[1], 'EX', tonumber(ARGV[2]))
else
	redis.call('SET', KEYS[2], ARGV[1])
end
return 1
`;

async function setRedisVersionedKey(
	redisClient: Redis.Redis,
	versionKey: string,
	dataKey: string,
	serialized: string,
	ttlSec: number,
	versionTtlSec: number,
): Promise<void> {
	if (typeof redisClient.eval === 'function') {
		await redisClient.eval(SET_VERSIONED_SCRIPT, 2, versionKey, dataKey, serialized, String(ttlSec), String(versionTtlSec));
		return;
	}
	if (typeof redisClient.incr === 'function') {
		await redisClient.incr(versionKey);
	}
	if (ttlSec === 0) {
		await redisClient.set(dataKey, serialized);
	} else {
		await redisClient.set(dataKey, serialized, 'EX', ttlSec);
	}
}

async function invalidateRedisVersionedKey(
	redisClient: Redis.Redis,
	versionKey: string,
	dataKey: string,
	versionTtlSec: number,
): Promise<void> {
	if (typeof redisClient.eval === 'function') {
		await redisClient.eval(INVALIDATE_SCRIPT, 2, versionKey, dataKey, String(versionTtlSec));
		return;
	}
	if (typeof redisClient.incr === 'function') {
		await redisClient.incr(versionKey);
	} else {
		const cur = Number.parseInt((await redisClient.get(versionKey)) ?? '0', 10);
		await redisClient.set(versionKey, String((Number.isFinite(cur) ? cur : 0) + 1));
	}
	await redisClient.del(dataKey);
}

async function casSetRedisVersionedKey(
	redisClient: Redis.Redis,
	versionKey: string,
	dataKey: string,
	expectedVersion: string,
	serialized: string,
	ttlSec: number,
): Promise<boolean> {
	if (typeof redisClient.eval === 'function') {
		const res = await redisClient.eval(CAS_SET_SCRIPT, 2, versionKey, dataKey, expectedVersion, serialized, String(ttlSec));
		return res === 1 || res === '1';
	}
	const cur = (await redisClient.get(versionKey)) ?? '0';
	if (cur !== expectedVersion) {
		return false;
	}
	if (ttlSec > 0) {
		await redisClient.set(dataKey, serialized, 'EX', ttlSec);
	} else {
		await redisClient.set(dataKey, serialized);
	}
	return true;
}

export class RedisKVCache<T> {
	private readonly lifetime: number;
	private readonly memoryCache: MemoryKVCache<T>;
	private readonly fetcher: (key: string) => Promise<T>;
	private readonly toRedisConverter: (value: T) => string;
	private readonly fromRedisConverter: (value: string) => T | undefined;
	private readonly pendingFetches = new Map<string, Promise<T>>();
	private readonly activePrefetchTokens = new Map<string, Set<symbol>>();

	constructor(
		private redisClient: Redis.Redis,
		private name: string,
		opts: {
			lifetime: RedisKVCache<T>['lifetime'];
			memoryCacheLifetime: number;
			memoryCacheLimit?: number;
			fetcher: RedisKVCache<T>['fetcher'];
			toRedisConverter: RedisKVCache<T>['toRedisConverter'];
			fromRedisConverter: RedisKVCache<T>['fromRedisConverter'];
		},
	) {
		this.lifetime = opts.lifetime;
		this.memoryCache = new MemoryKVCache(opts.memoryCacheLifetime, opts.memoryCacheLimit);
		this.fetcher = opts.fetcher;
		this.toRedisConverter = opts.toRedisConverter;
		this.fromRedisConverter = opts.fromRedisConverter;
	}

	private dataKey(key: string): string {
		return `kvcache:${this.name}:${key}`;
	}

	private versionKey(key: string): string {
		return `kvcache:v:${this.name}:${key}`;
	}

	private ttlSec(): number {
		return this.lifetime === Infinity ? 0 : Math.max(1, Math.round(this.lifetime / 1000));
	}

	private versionTtlSec(): number {
		const ttl = this.ttlSec();
		return ttl > 0 ? Math.max(ttl * 2, 7200) : 7200;
	}

	@bindThis
	public async set(key: string, value: T): Promise<void> {
		this.pendingFetches.delete(key);
		this.activePrefetchTokens.delete(key);
		this.memoryCache.set(key, value);
		await setRedisVersionedKey(
			this.redisClient,
			this.versionKey(key),
			this.dataKey(key),
			this.toRedisConverter(value),
			this.ttlSec(),
			this.versionTtlSec(),
		);
	}

	@bindThis
	public getFromMemory(key: string): T | undefined {
		return this.memoryCache.get(key);
	}

	@bindThis
	public async get(key: string): Promise<T | undefined> {
		return this.memoryCache.fetchMaybe(key, async () => {
			const cached = await this.redisClient.get(this.dataKey(key));
			return cached == null ? undefined : this.fromRedisConverter(cached);
		});
	}

	@bindThis
	public async prefetchMany(
		keys: readonly string[],
		batchFetcher: (missingKeys: string[]) => Promise<Map<string, T>>,
	): Promise<void> {
		const l1MissKeys: string[] = [];
		const seen = new Set<string>();
		for (const key of keys) {
			if (seen.has(key)) continue;
			seen.add(key);
			if (this.memoryCache.get(key) !== undefined || this.pendingFetches.has(key)) continue;
			l1MissKeys.push(key);
		}
		if (l1MissKeys.length === 0) return;

		const batchToken = Symbol();
		for (const key of l1MissKeys) {
			let tokens = this.activePrefetchTokens.get(key);
			if (!tokens) {
				tokens = new Set();
				this.activePrefetchTokens.set(key, tokens);
			}
			tokens.add(batchToken);
		}
		const isStillValid = (key: string) => this.activePrefetchTokens.get(key)?.has(batchToken) === true;

		try {
			let redisMissKeys: string[];
			if (typeof this.redisClient.mget === 'function') {
				const rawValues = await this.redisClient.mget(...l1MissKeys.map(k => this.dataKey(k)));
				redisMissKeys = [];
				for (let i = 0; i < l1MissKeys.length; i++) {
					const key = l1MissKeys[i];
					if (!isStillValid(key)) continue;
					const raw = rawValues[i];
					if (raw != null) {
						const parsed = this.fromRedisConverter(raw);
						if (parsed !== undefined) {
							if (!this.pendingFetches.has(key)) {
								this.memoryCache.set(key, parsed);
							}
							continue;
						}
					}
					redisMissKeys.push(key);
				}
			} else {
				redisMissKeys = l1MissKeys.filter(isStillValid);
			}
			if (redisMissKeys.length === 0) return;

			let startVersions: string[];
			if (typeof this.redisClient.mget === 'function') {
				const rawVers = await this.redisClient.mget(...redisMissKeys.map(k => this.versionKey(k)));
				startVersions = rawVers.map(v => v ?? '0');
			} else if (typeof this.redisClient.get === 'function') {
				startVersions = await Promise.all(
					redisMissKeys.map(k => this.redisClient.get(this.versionKey(k)).then(v => v ?? '0')),
				);
			} else {
				startVersions = redisMissKeys.map(() => '0');
			}

			const fetched = await batchFetcher(redisMissKeys);
			const ttl = this.ttlSec();
			await Promise.all(redisMissKeys.map(async (key, idx) => {
				if (!isStillValid(key)) return;
				const value = fetched.get(key);
				if (value === undefined) return;
				const committed = await casSetRedisVersionedKey(
					this.redisClient,
					this.versionKey(key),
					this.dataKey(key),
					startVersions[idx],
					this.toRedisConverter(value),
					ttl,
				);
				if (committed && isStillValid(key) && !this.pendingFetches.has(key) && this.memoryCache.get(key) === undefined) {
					this.memoryCache.set(key, value);
				}
			}));
		} finally {
			for (const key of l1MissKeys) {
				const tokens = this.activePrefetchTokens.get(key);
				if (!tokens) continue;
				tokens.delete(batchToken);
				if (tokens.size === 0) {
					this.activePrefetchTokens.delete(key);
				}
			}
		}
	}

	@bindThis
	public async delete(key: string): Promise<void> {
		this.pendingFetches.delete(key);
		this.activePrefetchTokens.delete(key);
		this.memoryCache.delete(key);
		await invalidateRedisVersionedKey(this.redisClient, this.versionKey(key), this.dataKey(key), this.versionTtlSec());
	}

	@bindThis
	public async fetch(key: string): Promise<T> {
		const memoryCached = this.memoryCache.get(key);
		if (memoryCached !== undefined) return memoryCached;

		const pendingFetch = this.pendingFetches.get(key);
		if (pendingFetch !== undefined) return pendingFetch;

		return this.fetchAndCache(key);
	}

	@bindThis
	private async fetchAndCache(key: string, refresh = false): Promise<T> {
		const pendingFetch = Promise.resolve().then(async () => {
			if (!refresh) {
				const cachedValue = await this.get(key);
				if (cachedValue !== undefined) return cachedValue;
			}

			const startVersion = (await this.redisClient.get(this.versionKey(key))) ?? '0';
			const value = await this.fetcher(key);
			if (this.pendingFetches.get(key) === pendingFetch) {
				const committed = await casSetRedisVersionedKey(
					this.redisClient,
					this.versionKey(key),
					this.dataKey(key),
					startVersion,
					this.toRedisConverter(value),
					this.ttlSec(),
				);
				if (committed && this.pendingFetches.get(key) === pendingFetch) {
					this.memoryCache.set(key, value);
				}
			}
			return value;
		});
		this.pendingFetches.set(key, pendingFetch);

		try {
			return await pendingFetch;
		} finally {
			if (this.pendingFetches.get(key) === pendingFetch) {
				this.pendingFetches.delete(key);
			}
		}
	}

	@bindThis
	public async refresh(key: string) {
		this.pendingFetches.delete(key);
		this.activePrefetchTokens.delete(key);
		this.memoryCache.delete(key);
		await this.fetchAndCache(key, true);
	}

	@bindThis
	public gc() {
		this.memoryCache.gc();
	}

	@bindThis
	public dispose() {
		this.memoryCache.dispose();
	}
}

export class RedisSingleCache<T> {
	private readonly lifetime: number;
	private readonly memoryCache: MemorySingleCache<T>;
	private readonly fetcher: () => Promise<T>;
	private readonly toRedisConverter: (value: T) => string;
	private readonly fromRedisConverter: (value: string) => T | undefined;
	private pendingFetch: Promise<T> | undefined;
	private version = 0;

	constructor(
		private redisClient: Redis.Redis,
		private name: string,
		opts: {
			lifetime: number;
			memoryCacheLifetime: number;
			fetcher: RedisSingleCache<T>['fetcher'];
			toRedisConverter: RedisSingleCache<T>['toRedisConverter'];
			fromRedisConverter: RedisSingleCache<T>['fromRedisConverter'];
		},
	) {
		this.lifetime = opts.lifetime;
		this.memoryCache = new MemorySingleCache(opts.memoryCacheLifetime);
		this.fetcher = opts.fetcher;
		this.toRedisConverter = opts.toRedisConverter;
		this.fromRedisConverter = opts.fromRedisConverter;
	}

	private dataKey(): string {
		return `singlecache:${this.name}`;
	}

	private versionKey(): string {
		return `singlecache:v:${this.name}`;
	}

	private ttlSec(): number {
		return this.lifetime === Infinity ? 0 : Math.max(1, Math.round(this.lifetime / 1000));
	}

	private versionTtlSec(): number {
		const ttl = this.ttlSec();
		return ttl > 0 ? Math.max(ttl * 2, 7200) : 7200;
	}

	@bindThis
	public async set(value: T): Promise<void> {
		this.version++;
		this.pendingFetch = undefined;
		this.memoryCache.set(value);
		const ttl = this.ttlSec();
		if (ttl === 0) {
			await this.redisClient.set(
				this.dataKey(),
				this.toRedisConverter(value),
			);
		} else {
			await this.redisClient.set(
				this.dataKey(),
				this.toRedisConverter(value),
				'EX', ttl,
			);
		}
	}

	@bindThis
	public async get(): Promise<T | undefined> {
		const memoryCached = this.memoryCache.get();
		if (memoryCached !== undefined) return memoryCached;

		const version = this.version;
		const cached = await this.redisClient.get(this.dataKey());
		if (cached == null) return undefined;

		const value = this.fromRedisConverter(cached);
		if (value !== undefined && this.version === version) {
			this.memoryCache.set(value);
		}

		return value;
	}

	@bindThis
	public async delete(): Promise<void> {
		this.version++;
		this.pendingFetch = undefined;
		this.memoryCache.delete();
		await invalidateRedisVersionedKey(this.redisClient, this.versionKey(), this.dataKey(), this.versionTtlSec());
	}

	@bindThis
	public async fetch(): Promise<T> {
		const memoryCached = this.memoryCache.get();
		if (memoryCached !== undefined) {
			return memoryCached;
		}

		if (this.pendingFetch !== undefined) {
			return this.pendingFetch;
		}

		const version = this.version;
		const pendingFetch = (async () => {
			const cachedValue = await this.get();
			if (cachedValue !== undefined) {
				return cachedValue;
			}

			const startVersion = (await this.redisClient.get(this.versionKey())) ?? '0';
			const value = await this.fetcher();
			if (this.version === version) {
				const committed = await casSetRedisVersionedKey(
					this.redisClient,
					this.versionKey(),
					this.dataKey(),
					startVersion,
					this.toRedisConverter(value),
					this.ttlSec(),
				);
				if (committed && this.version === version) {
					this.memoryCache.set(value);
				}
			}
			return value;
		})();
		this.pendingFetch = pendingFetch;

		try {
			return await pendingFetch;
		} finally {
			if (this.pendingFetch === pendingFetch) {
				this.pendingFetch = undefined;
			}
		}
	}

	@bindThis
	public async refresh() {
		const version = ++this.version;
		this.pendingFetch = undefined;
		const startVersion = (await this.redisClient.get(this.versionKey())) ?? '0';
		const value = await this.fetcher();
		if (this.version === version) {
			const committed = await casSetRedisVersionedKey(
				this.redisClient,
				this.versionKey(),
				this.dataKey(),
				startVersion,
				this.toRedisConverter(value),
				this.ttlSec(),
			);
			if (committed && this.version === version) {
				this.memoryCache.set(value);
			}
		}
	}
}

export class MemoryKVCache<T> {
	private readonly cache = new Map<string, { date: number; value: T; }>();
	private readonly pendingFetches = new Map<string, Promise<T | undefined>>();
	private invalidationEpoch = 0;
	private readonly gcIntervalHandle = setInterval(() => this.gc(), 1000 * 60 * 3);

	constructor(
		private readonly lifetime: number,
		private readonly limit: number = Infinity,
	) {}

	@bindThis
	/**
	 * @deprecated これを直接呼び出すべきではない。InternalEventなどで変更を全てのプロセス/マシンに通知するべき
	 */
	public set(key: string, value: T): void {
		if (this.limit <= 0) {
			throw new Error('Limit must be greater than 0');
		}
		this.pendingFetches.delete(key);

		if (this.limit !== Infinity) {
			this.cache.delete(key);

			while (this.cache.size >= this.limit) {
				const oldestKey = this.cache.keys().next().value;
				if (oldestKey == null) {
					throw new Error('Cache is empty but size exceeds the limit');
				}
				this.cache.delete(oldestKey);
			}
		}

		this.cache.set(key, {
			date: Date.now(),
			value,
		});
	}

	@bindThis
	public get(key: string): T | undefined {
		const cached = this.cache.get(key);
		if (cached == null) return undefined;
		if ((Date.now() - cached.date) > this.lifetime) {
			this.cache.delete(key);
			return undefined;
		}
		if (this.limit !== Infinity) {
			this.cache.delete(key);
			this.cache.set(key, cached);
		}
		return cached.value;
	}

	@bindThis
	public delete(key: string): void {
		this.pendingFetches.delete(key);
		this.cache.delete(key);
	}

	@bindThis
	public invalidateWhere(predicate: (value: T) => boolean): void {
		// 冷缓存下的并发 fetch 尚未落入 cache，需递增 epoch 并清空 in-flight 请求以阻断旧值回填
		this.invalidationEpoch++;
		this.pendingFetches.clear();
		const keys: string[] = [];
		for (const [key, entry] of this.cache.entries()) {
			if (predicate(entry.value)) {
				keys.push(key);
			}
		}
		for (const key of keys) {
			this.cache.delete(key);
		}
	}

	@bindThis
	public async fetch(key: string, fetcher: () => Promise<T>, validator?: (cachedValue: T) => boolean): Promise<T> {
		const cachedValue = this.get(key);
		if (cachedValue !== undefined) {
			if (validator) {
				if (validator(cachedValue)) {
					return cachedValue;
				}
			} else {
				return cachedValue;
			}
		}

		const pendingFetch = this.pendingFetches.get(key);
		if (pendingFetch !== undefined) {
			const value = await pendingFetch;
			if (value !== undefined) return value;
			return this.fetch(key, fetcher, validator);
		}

		return this.fetchAndCache(key, fetcher);
	}

	@bindThis
	public async fetchMaybe(key: string, fetcher: () => Promise<T | undefined>, validator?: (cachedValue: T) => boolean): Promise<T | undefined> {
		const cachedValue = this.get(key);
		if (cachedValue !== undefined) {
			if (validator) {
				if (validator(cachedValue)) {
					return cachedValue;
				}
			} else {
				return cachedValue;
			}
		}

		const pendingFetch = this.pendingFetches.get(key);
		if (pendingFetch !== undefined) return pendingFetch;

		return this.fetchAndCache(key, fetcher);
	}

	@bindThis
	private async fetchAndCache<V extends T | undefined>(key: string, fetcher: () => Promise<V>): Promise<V> {
		const startEpoch = this.invalidationEpoch;
		const pendingFetch = Promise.resolve().then(fetcher).then(value => {
			if (value !== undefined && this.invalidationEpoch === startEpoch && this.pendingFetches.get(key) === pendingFetch) {
				this.set(key, value);
			}
			return value;
		});
		this.pendingFetches.set(key, pendingFetch);

		try {
			return await pendingFetch;
		} finally {
			if (this.pendingFetches.get(key) === pendingFetch) {
				this.pendingFetches.delete(key);
			}
		}
	}

	@bindThis
	public gc(): void {
		const now = Date.now();

		for (const [key, { date }] of this.cache.entries()) {
			const age = now - date;
			if (age >= this.lifetime) this.cache.delete(key);
		}
	}

	@bindThis
	public dispose(): void {
		clearInterval(this.gcIntervalHandle);
	}

	public get entries() {
		return this.cache.entries();
	}
}

export class MemorySingleCache<T> {
	private cachedAt: number | null = null;
	private value: T | undefined;
	private pendingFetch: Promise<T | undefined> | undefined;
	private version = 0;

	constructor(
		private lifetime: number,
	) {}

	@bindThis
	public set(value: T): void {
		this.version++;
		this.pendingFetch = undefined;
		this.cachedAt = Date.now();
		this.value = value;
	}

	@bindThis
	public get(): T | undefined {
		if (this.cachedAt == null) return undefined;
		if ((Date.now() - this.cachedAt) > this.lifetime) {
			this.value = undefined;
			this.cachedAt = null;
			return undefined;
		}
		return this.value;
	}

	@bindThis
	public delete() {
		this.version++;
		this.pendingFetch = undefined;
		this.value = undefined;
		this.cachedAt = null;
	}

	@bindThis
	public async fetch(fetcher: () => Promise<T>, validator?: (cachedValue: T) => boolean): Promise<T> {
		const cachedValue = this.get();
		if (cachedValue !== undefined) {
			if (validator) {
				if (validator(cachedValue)) {
					return cachedValue;
				}
			} else {
				return cachedValue;
			}
		}

		if (!validator && this.pendingFetch !== undefined) {
			const value = await this.pendingFetch;
			if (value !== undefined) return value;
			return this.fetch(fetcher, validator);
		}

		return this.fetchAndCache(fetcher);
	}

	@bindThis
	public async fetchMaybe(fetcher: () => Promise<T | undefined>, validator?: (cachedValue: T) => boolean): Promise<T | undefined> {
		const cachedValue = this.get();
		if (cachedValue !== undefined) {
			if (validator) {
				if (validator(cachedValue)) {
					return cachedValue;
				}
			} else {
				return cachedValue;
			}
		}

		if (!validator && this.pendingFetch !== undefined) {
			return this.pendingFetch;
		}

		return this.fetchAndCache(fetcher);
	}

	@bindThis
	private async fetchAndCache<V extends T | undefined>(fetcher: () => Promise<V>): Promise<V> {
		const fetchVersion = this.version;
		const pendingFetch = Promise.resolve().then(fetcher).then(value => {
			if (value !== undefined && this.version === fetchVersion && this.pendingFetch === pendingFetch) {
				this.set(value);
			}
			return value;
		});
		this.pendingFetch = pendingFetch;

		try {
			return await pendingFetch;
		} finally {
			if (this.pendingFetch === pendingFetch) {
				this.pendingFetch = undefined;
			}
		}
	}
}
