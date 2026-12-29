/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { customRef, shallowRef, watch, onScopeDispose } from 'vue';
import type { Ref, ShallowRef } from 'vue';
import { $i } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { get, set } from '@/utility/idb-proxy.js';
import { fetchRegistryScopeAll } from '@/utility/registry-bulk-loader.js';
import { store } from '@/store.js';
import { TypedBroadcastChannel as BroadcastChannel } from '@/utility/typed-broadcast-channel.js';
import { deepClone } from '@/utility/clone.js';
import { deepMerge } from '@/utility/merge.js';

type StateDef = Record<string, {
	where: 'account' | 'device' | 'deviceAccount';
	default: any;
}>;

type State<T extends StateDef> = { [K in keyof T]: T[K]['default']; };
type ReactiveState<T extends StateDef> = { [K in keyof T]: ShallowRef<T[K]['default']>; };

type ArrayElement<A> = A extends readonly (infer T)[] ? T : never;

type PizzaxChannelMessage<T extends StateDef> = {
	where: 'device' | 'deviceAccount';
	key: keyof T;
	value: T[keyof T]['default'];
	userId?: string;
};

export type PizzaxRemoteLoadScheduler = (id: string, run: (signal: AbortSignal) => Promise<void>) => void;

export type PizzaxRemoteSyncState = 'pending' | 'confirmed' | 'cached' | 'unavailable';

let remoteLoadScheduler: PizzaxRemoteLoadScheduler | null = null;

type QueuedRemoteLoad = {
	id: string;
	run: (signal?: AbortSignal) => Promise<void>;
};

let queuedRemoteLoads: QueuedRemoteLoad[] = [];
let queuedRemoteLoadTimer: number | null = null;

function flushClassicRegistryRemoteLoads(): void {
	queuedRemoteLoadTimer = null;
	if (queuedRemoteLoads.length === 0) return;
	const batch = queuedRemoteLoads;
	queuedRemoteLoads = [];
	if (!remoteLoadScheduler) {
		for (const item of batch) {
			void item.run();
		}
		return;
	}
	if (batch.length === 1) {
		const only = batch[0]!;
		remoteLoadScheduler(only.id, (signal) => only.run(signal));
		return;
	}
	remoteLoadScheduler(batch[0]!.id, async (signal) => {
		await Promise.all(batch.map(item => item.run(signal)));
	});
}

export function scheduleClassicRegistryRemoteLoad(id: string, run: (signal?: AbortSignal) => Promise<void>): void {
	queuedRemoteLoads.push({ id, run });
	if (queuedRemoteLoadTimer == null) {
		queuedRemoteLoadTimer = window.setTimeout(flushClassicRegistryRemoteLoads, 1);
	}
}

export function configurePizzaxRemoteLoadScheduler(scheduler: PizzaxRemoteLoadScheduler | null): void {
	remoteLoadScheduler = scheduler;
	if (scheduler === null) {
		queuedRemoteLoads = [];
		if (queuedRemoteLoadTimer != null) {
			window.clearTimeout(queuedRemoteLoadTimer);
			queuedRemoteLoadTimer = null;
		}
	}
}

const REMOTE_LOAD_SETTLE_TIMEOUT_MS = 8000;

export class Pizzax<T extends StateDef> {
	public readonly ready: Promise<void>;
	public readonly loaded: Promise<void>;
	public remoteSyncState: PizzaxRemoteSyncState = 'pending';

	public readonly key: string;
	public readonly deviceStateKeyName: `pizzax::${this['key']}`;
	public readonly deviceAccountStateKeyName: `pizzax::${this['key']}::${string}` | '';
	public readonly registryCacheKeyName: `pizzax::${this['key']}::cache::${string}` | '';

	public readonly def: T;

	private readonly hasAccountKeys: boolean;
	private readonly cachedAccountKeys = new Set<keyof T>();
	private readonly dirtyAccountKeys = new Set<keyof T>();
	private readonly preInitWrittenKeys = new Set<keyof T>();
	private readonly remoteConfirmedListeners = new Set<() => void>();
	private initialized = false;
	private unknownDeviceState: Record<string, unknown> | null = null;
	private unknownDeviceAccountState: Record<string, unknown> | null = null;

	public readonly s: State<T>;

	public readonly r: ReactiveState<T>;

	private pizzaxChannel: BroadcastChannel<PizzaxChannelMessage<T>>;

	private currentIdbJob: Promise<unknown> = Promise.resolve();
	private addIdbSetJob<T>(job: () => Promise<T>) {
		const promise = this.currentIdbJob.then(job, err => {
			console.error('Pizzax failed to save data to idb!', err);
			return job();
		});
		this.currentIdbJob = promise;
		return promise;
	}

	constructor(key: string, def: T) {
		this.key = key;
		this.deviceStateKeyName = `pizzax::${key}`;
		this.deviceAccountStateKeyName = $i ? `pizzax::${key}::${$i.id}` : '';
		this.registryCacheKeyName = $i ? `pizzax::${key}::cache::${$i.id}` : '';
		this.def = def;
		this.hasAccountKeys = Object.values(def).some(v => v.where === 'account');

		this.pizzaxChannel = new BroadcastChannel(`pizzax::${key}`);

		this.s = {} as State<T>;
		this.r = {} as ReactiveState<T>;

		for (const [k, v] of Object.entries(def) as [keyof T, T[keyof T]['default']][]) {
			const defaultValue = deepClone(v.default);
			this.s[k] = defaultValue;
			this.r[k] = shallowRef(defaultValue);
		}

		this.ready = this.init();
		this.loaded = this.ready.then(() => this.load());
	}

	private isPureObject(value: unknown): value is Record<string | number | symbol, unknown> {
		return typeof value === 'object' && value !== null && !Array.isArray(value);
	}

	private mergeState<X>(value: X, def: X): X {
		if (this.isPureObject(value) && this.isPureObject(def)) {
			const merged = deepMerge<Record<PropertyKey, unknown>>(value, def);

			if (_DEV_) console.log('Merging state. Incoming: ', value, ' Default: ', def, ' Result: ', merged);

			return merged as X;
		}
		return value;
	}

	private async init(): Promise<void> {
		await this.migrate();

		const [rawDeviceState, rawDeviceAccountState, rawRegistryCache] = await Promise.all([
			get(this.deviceStateKeyName),
			$i ? get(this.deviceAccountStateKeyName) : Promise.resolve(null),
			$i ? get(this.registryCacheKeyName) : Promise.resolve(null),
		]);
		const deviceState: State<T> = rawDeviceState || {};
		const deviceAccountState = rawDeviceAccountState || {};
		const registryCache = rawRegistryCache || {};

		this.unknownDeviceState = this.captureUnknownKeys(deviceState);
		this.unknownDeviceAccountState = this.captureUnknownKeys(deviceAccountState);

		for (const [k, v] of Object.entries(this.def) as [keyof T, T[keyof T]['default']][]) {
			if (this.preInitWrittenKeys.has(k)) {
				if (v.where === 'account' && $i) {
					this.cachedAccountKeys.add(k);
				}
			} else if (v.where === 'device' && Object.prototype.hasOwnProperty.call(deviceState, k)) {
				this.r[k].value = this.s[k] = this.mergeState<T[keyof T]['default']>(deviceState[k], v.default);
			} else if (v.where === 'account' && $i && Object.prototype.hasOwnProperty.call(registryCache, k)) {
				this.cachedAccountKeys.add(k);
				this.r[k].value = this.s[k] = this.mergeState<T[keyof T]['default']>(registryCache[k], v.default);
			} else if (v.where === 'deviceAccount' && Object.prototype.hasOwnProperty.call(deviceAccountState, k)) {
				this.r[k].value = this.s[k] = this.mergeState<T[keyof T]['default']>(deviceAccountState[k], v.default);
			} else {
				this.r[k].value = this.s[k] = deepClone(v.default);
			}
		}

		this.preInitWrittenKeys.clear();
		this.initialized = true;

		if (!this.hasAccountKeys || !$i) {
			this.remoteSyncState = 'confirmed';
		}

		this.pizzaxChannel.addEventListener('message', (ev) => {
			const { where, key, value, userId } = ev.data;
			if (where === 'deviceAccount' && (!$i || userId !== $i.id)) return;
			this.r[key].value = this.s[key] = value;
		});
	}

	public isAccountKeyConfirmed(key: keyof T): boolean {
		return this.remoteSyncState === 'confirmed' || this.cachedAccountKeys.has(key);
	}

	public onRemoteConfirmed(listener: () => void): () => void {
		if (this.remoteSyncState === 'confirmed') {
			listener();
			return () => {};
		}
		this.remoteConfirmedListeners.add(listener);
		return () => {
			this.remoteConfirmedListeners.delete(listener);
		};
	}

	private load(): Promise<void> {
		if (!this.hasAccountKeys || !$i) {
			this.remoteSyncState = 'confirmed';
			return Promise.resolve();
		}

		if (typeof navigator !== 'undefined' && navigator.onLine === false) {
			this.remoteSyncState = this.cachedAccountKeys.size > 0 ? 'cached' : 'unavailable';
			return Promise.resolve();
		}

		return new Promise((resolve) => {
			let settled = false;
			let fallbackTimer: number | null = null;
			const settle = () => {
				if (settled) return;
				settled = true;
				if (fallbackTimer != null) {
					window.clearTimeout(fallbackTimer);
					fallbackTimer = null;
				}
				resolve();
			};
			const settleUnavailable = () => {
				if (this.remoteSyncState === 'pending') {
					this.remoteSyncState = this.cachedAccountKeys.size > 0 ? 'cached' : 'unavailable';
				}
				settle();
			};

			fallbackTimer = window.setTimeout(settleUnavailable, REMOTE_LOAD_SETTLE_TIMEOUT_MS);

			const runRemoteSync = async (signal?: AbortSignal) => {
				try {
					await store.ready;
					const kvs = await fetchRegistryScopeAll(['client', this.key], { signal });
					const cache: Partial<T> = {};
					for (const [k, v] of Object.entries(this.def) as [keyof T, T[keyof T]['default']][]) {
						if (v.where === 'account') {
							if (this.dirtyAccountKeys.has(k)) {
								cache[k] = this.s[k];
							} else if (Object.prototype.hasOwnProperty.call(kvs, k)) {
								this.r[k].value = this.s[k] = (kvs as Partial<T>)[k];
								cache[k] = (kvs as Partial<T>)[k];
								this.cachedAccountKeys.add(k);
							} else {
								this.r[k].value = this.s[k] = deepClone(v.default);
								this.cachedAccountKeys.add(k);
							}
						}
					}
					this.remoteSyncState = 'confirmed';
					await this.addIdbSetJob(() => set(this.registryCacheKeyName, cache));
					for (const listener of [...this.remoteConfirmedListeners]) {
						listener();
					}
					this.remoteConfirmedListeners.clear();
					settle();
				} catch {
					settleUnavailable();
				}
			};

			scheduleClassicRegistryRemoteLoad(`boot:pizzax:${this.key}`, (signal) => runRemoteSync(signal));
		});
	}

	private captureUnknownKeys(raw: Record<string, unknown>): Record<string, unknown> | null {
		let captured: Record<string, unknown> | null = null;
		for (const k of Object.keys(raw)) {
			if (!Object.prototype.hasOwnProperty.call(this.def, k)) {
				if (captured === null) captured = {};
				captured[k] = raw[k];
			}
		}
		return captured;
	}

	private buildPersistedPartition(where: 'device' | 'deviceAccount'): Record<string, unknown> {
		const unknown = where === 'device' ? this.unknownDeviceState : this.unknownDeviceAccountState;
		const out: Record<string, unknown> = unknown ? { ...unknown } : {};
		for (const [k, v] of Object.entries(this.def) as [keyof T, T[keyof T]['default']][]) {
			if (v.where === where) {
				out[k as string] = this.s[k];
			}
		}
		return out;
	}

	private buildPersistedAccountCache(): Partial<T> {
		const cache: Partial<T> = {};
		for (const [k, v] of Object.entries(this.def) as [keyof T, T[keyof T]['default']][]) {
			if (v.where === 'account' && this.cachedAccountKeys.has(k)) {
				cache[k] = this.s[k];
			}
		}
		return cache;
	}

	public set<K extends keyof T>(key: K, value: T[K]['default']): Promise<void> {
		const rawValue = deepClone(value);

		this.r[key].value = this.s[key] = rawValue;
		if (!this.initialized) {
			this.preInitWrittenKeys.add(key);
		}
		if (this.def[key].where === 'account') {
			this.dirtyAccountKeys.add(key);
			this.cachedAccountKeys.add(key);
		}

		return this.addIdbSetJob(async () => {
			await this.ready;
			switch (this.def[key].where) {
				case 'device': {
					this.pizzaxChannel.postMessage({
						where: 'device',
						key,
						value: rawValue,
					});
					await set(this.deviceStateKeyName, this.buildPersistedPartition('device'));
					break;
				}
				case 'deviceAccount': {
					if ($i == null) break;
					this.pizzaxChannel.postMessage({
						where: 'deviceAccount',
						key,
						value: rawValue,
						userId: $i.id,
					});
					await set(this.deviceAccountStateKeyName, this.buildPersistedPartition('deviceAccount'));
					break;
				}
				case 'account': {
					if ($i == null) break;
					await set(this.registryCacheKeyName, this.buildPersistedAccountCache());
					await misskeyApi('i/registry/set', {
						scope: ['client', this.key],
						key: key.toString(),
						value: rawValue,
					});
					break;
				}
			}
		});
	}

	public push<K extends keyof T>(key: K, value: ArrayElement<T[K]['default']>): void {
		const currentState = this.s[key];
		this.set(key, [...currentState, value]);
	}

	public reset(key: keyof T) {
		const defaultValue = deepClone(this.def[key].default);
		this.set(key, defaultValue);
		return defaultValue;
	}

	public model<K extends keyof T, R = T[K]['default']>(
		key: K,
	): Ref<R>;
	public model<K extends keyof T, R extends Exclude<any, T[K]['default']>>(
		key: K,
		getter: (v: T[K]['default']) => R,
		setter: (v: R) => T[K]['default'],
	): Ref<R>;

	public model<K extends keyof T, R>(
		key: K,
		getter?: (v: T[K]['default']) => R,
		setter?: (v: R) => T[K]['default'],
	): Ref<R> {
		return customRef<R>((track, trigger) => {
			const watchStop = watch(this.r[key], () => {
				trigger();
			});

			onScopeDispose(() => {
				watchStop();
			}, true);

			return {
				get: () => {
					track();
					return (getter != null ? getter(this.s[key]) : this.s[key]) as R;
				},
				set: (value) => {
					const val = setter != null ? setter(value) : value;
					this.set(key, val as T[K]['default']);
				},
			};
		});
	}

	private async migrate() {
		const deviceState = localStorage.getItem(this.deviceStateKeyName);
		if (deviceState) {
			await set(this.deviceStateKeyName, JSON.parse(deviceState));
			localStorage.removeItem(this.deviceStateKeyName);
		}

		const deviceAccountState = $i && localStorage.getItem(this.deviceAccountStateKeyName);
		if ($i && deviceAccountState) {
			await set(this.deviceAccountStateKeyName, JSON.parse(deviceAccountState));
			localStorage.removeItem(this.deviceAccountStateKeyName);
		}

		const registryCache = $i && localStorage.getItem(this.registryCacheKeyName);
		if ($i && registryCache) {
			await set(this.registryCacheKeyName, JSON.parse(registryCache));
			localStorage.removeItem(this.registryCacheKeyName);
		}
	}
}
