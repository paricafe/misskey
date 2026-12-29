/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	compileCustomEmojiIndex,
	compileUnicodeEmojiIndex,
	parseMfmBatchItems,
	searchCompiledCustomEmojis,
	searchCompiledUnicodeEmojis,
	toCompactCustomEmojis,
	toCompactUnicodeEmojis,
} from './offthread-compute-core.js';
import type {
	CompactCustomEmojiItem,
	CompactUnicodeEmojiItem,
	CompiledCustomEmojiIndex,
	CompiledUnicodeEmojiIndex,
	MfmBatchParseItem,
	MfmBatchParseResult,
	WorkerRequestMessage,
	WorkerResponseMessage,
} from './offthread-compute-core.js';

const MAX_MFM_BATCH_TEXT_LEN = 8192;

export type OffthreadSearchOptions = {
	query: string;
	max?: number;
	customVersion?: number;
	customEmojis?: readonly { name: string; aliases?: readonly string[] }[];
	unicodeBase?: readonly { name: string; char: string }[];
	additionalUnicodeIndexes?: readonly Record<string, readonly string[]>[];
};

export type OffthreadSearchResult = {
	customIndices: number[];
	unicodeIndices: number[];
};

export type OffthreadComputeClient = {
	syncCustomCatalog: (version: number, emojis: readonly { name: string; aliases?: readonly string[] }[]) => void;
	syncUnicodeCatalog: (
		unicodeBase: readonly { name: string; char: string }[],
		additionalUnicodeIndexes?: readonly Record<string, readonly string[]>[],
	) => void;
	ensureWorkerReady: () => boolean;
	searchEmojis: (options: OffthreadSearchOptions) => Promise<OffthreadSearchResult | null>;
	searchEmojisSync: (options: OffthreadSearchOptions) => OffthreadSearchResult | null;
	parseMfmBatch: (
		items: readonly MfmBatchParseItem[],
		options?: { allowMainThreadFallback?: boolean },
	) => Promise<MfmBatchParseResult[]>;
	canUseWorker: () => boolean;
	isWorkerRunning: () => boolean;
	isUsingWorker: () => boolean;
	dispose: () => void;
};

type PendingSearch = {
	reqId: number;
	query: string;
	rawQuery: string;
	max: number;
	customVersion: number;
	unicodeBaseVersion: number;
	unicodeExtraVersion: number;
	includeCustom: boolean;
	includeUnicode: boolean;
	resolve: (value: OffthreadSearchResult | null) => void;
};

type PendingMfmBatch = {
	items: readonly MfmBatchParseItem[];
	allowMainThreadFallback: boolean;
	resolve: (results: MfmBatchParseResult[]) => void;
};

function toCompactAdditionalIndexes(
	raw: readonly Record<string, readonly string[]>[],
): Record<string, string[]>[] {
	const out: Record<string, string[]>[] = new Array(raw.length);
	for (let i = 0; i < raw.length; i++) {
		const src = raw[i]!;
		const copy: Record<string, string[]> = {};
		for (const [char, words] of Object.entries(src)) {
			copy[char] = Array.isArray(words) ? Array.from(words) : [];
		}
		out[i] = copy;
	}
	return out;
}

function defaultCreateWorker(): Worker | null {
	if (typeof Worker !== 'function') return null;
	try {
		return new Worker(new URL('./offthread-compute.worker.js', import.meta.url), { type: 'module' });
	} catch {
		return null;
	}
}

export function createOffthreadComputeClient(options: {
	createWorker?: () => Worker | null;
} = {}): OffthreadComputeClient {
	const createWorker = options.createWorker ?? defaultCreateWorker;
	let worker: Worker | null = null;
	let workerAttempted = false;
	let workerFailed = false;
	let disposed = false;

	let nextReqId = 1;
	let latestSearchReqId = 0;

	let latestCustomVersion = -1;
	let latestCustomSource: readonly { name: string; aliases?: readonly string[] }[] | null = null;
	let latestCustomCompact: CompactCustomEmojiItem[] | null = null;
	let workerCustomVersion = -1;
	let fallbackCustomVersion = -1;
	let fallbackCustomIndex: CompiledCustomEmojiIndex | null = null;

	const unicodeBaseVersions = new WeakMap<readonly { name: string; char: string }[], number>();
	let nextUnicodeBaseVersion = 1;
	let latestUnicodeBaseVersion = -1;
	let latestUnicodeBaseSource: readonly { name: string; char: string }[] | null = null;
	let latestUnicodeBaseCompact: CompactUnicodeEmojiItem[] | null = null;
	let lastExtraRefs: readonly Record<string, readonly string[]>[] = [];
	let latestUnicodeExtraCompact: Record<string, string[]>[] | null = null;
	let latestUnicodeExtraVersion = 0;
	let workerUnicodeBaseVersion = -1;
	let workerUnicodeExtraVersion = -1;
	let fallbackUnicodeBaseVersion = -1;
	let fallbackUnicodeExtraVersion = -1;
	let fallbackUnicodeIndex: CompiledUnicodeEmojiIndex | null = null;

	let pendingSearch: PendingSearch | null = null;
	const pendingMfmBatches = new Map<number, PendingMfmBatch>();

	const getUnicodeBaseVersion = (base: readonly { name: string; char: string }[]): number => {
		const existing = unicodeBaseVersions.get(base);
		if (existing !== undefined) return existing;
		const assigned = nextUnicodeBaseVersion++;
		unicodeBaseVersions.set(base, assigned);
		return assigned;
	};

	const resolveExtraVersion = (extra: readonly Record<string, readonly string[]>[]): number => {
		if (extra.length === lastExtraRefs.length) {
			let same = true;
			for (let i = 0; i < extra.length; i++) {
				if (extra[i] !== lastExtraRefs[i]) {
					same = false;
					break;
				}
			}
			if (same) return latestUnicodeExtraVersion;
		}
		lastExtraRefs = [...extra];
		latestUnicodeExtraCompact = null;
		latestUnicodeExtraVersion += 1;
		return latestUnicodeExtraVersion;
	};

	const executeSearchSyncOrFallback = (req: PendingSearch): OffthreadSearchResult | null => {
		if (disposed || req.reqId !== latestSearchReqId) return null;
		return computeFallbackSearch(req.query, req.rawQuery, req.max, req.includeCustom, req.includeUnicode);
	};

	const computeFallbackSearch = (
		query: string,
		rawQuery: string,
		max: number,
		includeCustom: boolean,
		includeUnicode: boolean,
	): OffthreadSearchResult => {
		let customIndices: number[] = [];
		if (includeCustom && latestCustomSource) {
			if (!fallbackCustomIndex || fallbackCustomVersion !== latestCustomVersion) {
				latestCustomCompact ??= toCompactCustomEmojis(latestCustomSource);
				fallbackCustomIndex = compileCustomEmojiIndex(latestCustomCompact);
				fallbackCustomVersion = latestCustomVersion;
				latestCustomCompact = null;
			}
			customIndices = searchCompiledCustomEmojis(fallbackCustomIndex, query, max, rawQuery);
		}
		let unicodeIndices: number[] = [];
		if (includeUnicode && latestUnicodeBaseSource) {
			if (
				!fallbackUnicodeIndex
				|| fallbackUnicodeBaseVersion !== latestUnicodeBaseVersion
				|| fallbackUnicodeExtraVersion !== latestUnicodeExtraVersion
			) {
				latestUnicodeBaseCompact ??= toCompactUnicodeEmojis(latestUnicodeBaseSource);
				latestUnicodeExtraCompact ??= toCompactAdditionalIndexes(lastExtraRefs);
				fallbackUnicodeIndex = compileUnicodeEmojiIndex(latestUnicodeBaseCompact, latestUnicodeExtraCompact);
				fallbackUnicodeBaseVersion = latestUnicodeBaseVersion;
				fallbackUnicodeExtraVersion = latestUnicodeExtraVersion;
				latestUnicodeBaseCompact = null;
				latestUnicodeExtraCompact = null;
			}
			unicodeIndices = searchCompiledUnicodeEmojis(fallbackUnicodeIndex, query, max);
		}
		return { customIndices, unicodeIndices };
	};

	const runFallbackSearch = executeSearchSyncOrFallback;

	const degradeToFallback = () => {
		if (workerFailed) return;
		workerFailed = true;
		if (worker) {
			try {
				worker.terminate();
			} catch {
			}
			worker = null;
		}
		workerCustomVersion = -1;
		workerUnicodeBaseVersion = -1;
		workerUnicodeExtraVersion = -1;

		const inflightSearch = pendingSearch;
		pendingSearch = null;
		if (inflightSearch && inflightSearch.reqId === latestSearchReqId) {
			Promise.resolve().then(() => {
				inflightSearch.resolve(runFallbackSearch(inflightSearch));
			});
		} else if (inflightSearch) {
			inflightSearch.resolve(null);
		}

		if (pendingMfmBatches.size > 0) {
			const batches = [...pendingMfmBatches.values()];
			pendingMfmBatches.clear();
			Promise.resolve().then(() => {
				for (const batch of batches) {
					batch.resolve(disposed || !batch.allowMainThreadFallback ? [] : parseMfmBatchItems(batch.items));
				}
			});
		}
	};

	const postMessageSafe = (target: Worker, message: WorkerRequestMessage): boolean => {
		try {
			target.postMessage(message);
			return true;
		} catch {
			degradeToFallback();
			return false;
		}
	};

	const syncCustomIfNeeded = (target: Worker) => {
		if (latestCustomSource === null || workerCustomVersion === latestCustomVersion) return;
		latestCustomCompact ??= toCompactCustomEmojis(latestCustomSource);
		if (postMessageSafe(target, {
			type: 'sync-custom',
			version: latestCustomVersion,
			emojis: latestCustomCompact,
		})) {
			workerCustomVersion = latestCustomVersion;
			latestCustomCompact = null;
		}
	};

	const syncUnicodeIfNeeded = (target: Worker) => {
		if (
			latestUnicodeBaseSource === null
			|| (workerUnicodeBaseVersion === latestUnicodeBaseVersion && workerUnicodeExtraVersion === latestUnicodeExtraVersion)
		) {
			return;
		}
		const sendBase = workerUnicodeBaseVersion !== latestUnicodeBaseVersion;
		if (sendBase) {
			latestUnicodeBaseCompact ??= toCompactUnicodeEmojis(latestUnicodeBaseSource);
		}
		latestUnicodeExtraCompact ??= toCompactAdditionalIndexes(lastExtraRefs);
		if (postMessageSafe(target, {
			type: 'sync-unicode',
			baseVersion: latestUnicodeBaseVersion,
			extraVersion: latestUnicodeExtraVersion,
			...(sendBase ? { base: latestUnicodeBaseCompact! } : {}),
			additionalIndexes: latestUnicodeExtraCompact,
		})) {
			workerUnicodeBaseVersion = latestUnicodeBaseVersion;
			workerUnicodeExtraVersion = latestUnicodeExtraVersion;
			latestUnicodeBaseCompact = null;
			latestUnicodeExtraCompact = null;
		}
	};

	const ensureWorker = (): Worker | null => {
		if (disposed || workerFailed) return null;
		if (workerAttempted) return worker;
		workerAttempted = true;
		const created = createWorker();
		if (!created) {
			workerFailed = true;
			return null;
		}
		worker = created;
		worker.onmessage = (event: MessageEvent<WorkerResponseMessage>) => {
			if (disposed) return;
			const msg = event.data;
			if (!msg || typeof msg !== 'object') return;
			if (msg.type === 'search-result') {
				if (pendingSearch && msg.reqId === pendingSearch.reqId) {
					const active = pendingSearch;
					pendingSearch = null;
					const stale = msg.reqId !== latestSearchReqId
						|| (active.includeCustom && msg.customVersion !== latestCustomVersion)
						|| (active.includeUnicode && (msg.unicodeBaseVersion !== latestUnicodeBaseVersion || msg.unicodeExtraVersion !== latestUnicodeExtraVersion));
					active.resolve(stale ? null : {
						customIndices: msg.customIndices,
						unicodeIndices: msg.unicodeIndices,
					});
				}
			} else if (msg.type === 'parse-mfm-batch-result') {
				const pending = pendingMfmBatches.get(msg.reqId);
				if (pending) {
					pendingMfmBatches.delete(msg.reqId);
					pending.resolve(msg.results);
				}
			}
		};
		worker.onerror = () => {
			degradeToFallback();
		};
		syncCustomIfNeeded(created);
		if (!workerFailed) {
			syncUnicodeIfNeeded(created);
		}
		return workerFailed ? null : worker;
	};

	const recordCustomCatalog = (version: number, emojis: readonly { name: string; aliases?: readonly string[] }[]) => {
		if (latestCustomVersion === version && latestCustomSource === emojis) return;
		latestCustomVersion = version;
		latestCustomSource = emojis;
		latestCustomCompact = null;
	};

	const recordUnicodeCatalog = (
		unicodeBase: readonly { name: string; char: string }[],
		additionalUnicodeIndexes: readonly Record<string, readonly string[]>[],
	) => {
		const baseVer = getUnicodeBaseVersion(unicodeBase);
		if (baseVer !== latestUnicodeBaseVersion || latestUnicodeBaseSource !== unicodeBase) {
			latestUnicodeBaseVersion = baseVer;
			latestUnicodeBaseSource = unicodeBase;
			latestUnicodeBaseCompact = null;
		}
		resolveExtraVersion(additionalUnicodeIndexes);
	};

	return {
		syncCustomCatalog(version, emojis) {
			if (disposed) return;
			recordCustomCatalog(version, emojis);
			if (worker !== null && !workerFailed) {
				syncCustomIfNeeded(worker);
			}
		},

		syncUnicodeCatalog(unicodeBase, additionalUnicodeIndexes = []) {
			if (disposed) return;
			recordUnicodeCatalog(unicodeBase, additionalUnicodeIndexes);
			if (worker !== null && !workerFailed) {
				syncUnicodeIfNeeded(worker);
			}
		},

		ensureWorkerReady() {
			const active = ensureWorker();
			return active !== null && !workerFailed;
		},

		searchEmojisSync(opts) {
			if (disposed) return null;
			const rawQuery = opts.query.replace(/:/g, '');
			const normalized = rawQuery.toLowerCase();
			if (normalized === '') return { customIndices: [], unicodeIndices: [] };
			const max = opts.max ?? 100;
			const includeCustom = Boolean(opts.customEmojis && opts.customEmojis.length > 0 && opts.customVersion !== undefined);
			const includeUnicode = Boolean(opts.unicodeBase && opts.unicodeBase.length > 0);
			if (includeCustom && opts.customEmojis && opts.customVersion !== undefined) {
				recordCustomCatalog(opts.customVersion, opts.customEmojis);
			}
			if (includeUnicode && opts.unicodeBase) {
				const baseVer = getUnicodeBaseVersion(opts.unicodeBase);
				if (baseVer !== latestUnicodeBaseVersion || latestUnicodeBaseSource !== opts.unicodeBase) {
					latestUnicodeBaseVersion = baseVer;
					latestUnicodeBaseSource = opts.unicodeBase;
					latestUnicodeBaseCompact = null;
				}
				resolveExtraVersion(opts.additionalUnicodeIndexes ?? []);
			}
			return computeFallbackSearch(normalized, rawQuery, max, includeCustom, includeUnicode);
		},

		searchEmojis(opts) {
			if (disposed) return Promise.resolve(null);
			const rawQuery = opts.query.replace(/:/g, '');
			const normalized = rawQuery.toLowerCase();
			if (normalized === '') {
				if (pendingSearch) {
					const superseded = pendingSearch;
					pendingSearch = null;
					superseded.resolve(null);
				}
				latestSearchReqId = ++nextReqId;
				return Promise.resolve({ customIndices: [], unicodeIndices: [] });
			}
			const max = opts.max ?? 100;
			const includeCustom = Boolean(opts.customEmojis && opts.customEmojis.length > 0 && opts.customVersion !== undefined);
			const includeUnicode = Boolean(opts.unicodeBase && opts.unicodeBase.length > 0);
			if (includeCustom && opts.customEmojis && opts.customVersion !== undefined) {
				recordCustomCatalog(opts.customVersion, opts.customEmojis);
			}
			if (includeUnicode && opts.unicodeBase) {
				const baseVer = getUnicodeBaseVersion(opts.unicodeBase);
				if (baseVer !== latestUnicodeBaseVersion || latestUnicodeBaseSource !== opts.unicodeBase) {
					latestUnicodeBaseVersion = baseVer;
					latestUnicodeBaseSource = opts.unicodeBase;
					latestUnicodeBaseCompact = null;
				}
				resolveExtraVersion(opts.additionalUnicodeIndexes ?? []);
			}

			if (pendingSearch) {
				const superseded = pendingSearch;
				pendingSearch = null;
				superseded.resolve(null);
			}

			const reqId = ++nextReqId;
			latestSearchReqId = reqId;
			const req: PendingSearch = {
				reqId,
				query: normalized,
				rawQuery,
				max,
				customVersion: latestCustomVersion,
				unicodeBaseVersion: latestUnicodeBaseVersion,
				unicodeExtraVersion: latestUnicodeExtraVersion,
				includeCustom,
				includeUnicode,
				resolve: () => {},
			};

			const promise = new Promise<OffthreadSearchResult | null>((resolve) => {
				req.resolve = resolve;
			});
			pendingSearch = req;

			const activeWorker = ensureWorker();
			if (!activeWorker) {
				Promise.resolve().then(() => {
					if (pendingSearch === req) pendingSearch = null;
					req.resolve(runFallbackSearch(req));
				});
				return promise;
			}

			if (includeCustom) syncCustomIfNeeded(activeWorker);
			if (includeUnicode && !workerFailed) syncUnicodeIfNeeded(activeWorker);
			if (!workerFailed) {
				postMessageSafe(activeWorker, {
					type: 'search',
					reqId,
					query: normalized,
					rawQuery,
					max,
					customVersion: req.customVersion,
					unicodeBaseVersion: req.unicodeBaseVersion,
					unicodeExtraVersion: req.unicodeExtraVersion,
					includeCustom,
					includeUnicode,
				});
			}
			return promise;
		},

		parseMfmBatch(items, batchOptions) {
			const allowMainThreadFallback = batchOptions?.allowMainThreadFallback ?? true;
			if (disposed || items.length === 0) return Promise.resolve([]);
			const seen = new Set<string>();
			const filtered: MfmBatchParseItem[] = [];
			for (let i = 0; i < items.length; i++) {
				const item = items[i]!;
				if (!item.text || item.text.length > MAX_MFM_BATCH_TEXT_LEN) continue;
				const key = `${item.mode === 'simple' ? '1' : '0'}:${item.text}`;
				if (seen.has(key)) continue;
				seen.add(key);
				filtered.push(item);
			}
			if (filtered.length === 0) return Promise.resolve([]);

			const activeWorker = ensureWorker();
			if (!activeWorker) {
				if (!allowMainThreadFallback) return Promise.resolve([]);
				return Promise.resolve().then(() => (disposed ? [] : parseMfmBatchItems(filtered)));
			}
			const reqId = ++nextReqId;
			return new Promise<MfmBatchParseResult[]>((resolve) => {
				pendingMfmBatches.set(reqId, { items: filtered, allowMainThreadFallback, resolve });
				postMessageSafe(activeWorker, {
					type: 'parse-mfm-batch',
					reqId,
					items: filtered,
				});
			});
		},

		canUseWorker() {
			if (disposed || workerFailed) return false;
			if (workerAttempted) return worker !== null;
			return options.createWorker ? true : typeof Worker === 'function';
		},

		isWorkerRunning() {
			return worker !== null && !workerFailed && !disposed;
		},

		isUsingWorker() {
			return worker !== null && !workerFailed && !disposed;
		},

		dispose() {
			disposed = true;
			if (worker) {
				try {
					worker.terminate();
				} catch {
				}
				worker = null;
			}
			if (pendingSearch) {
				const active = pendingSearch;
				pendingSearch = null;
				active.resolve(null);
			}
			for (const pending of pendingMfmBatches.values()) {
				pending.resolve([]);
			}
			pendingMfmBatches.clear();
			latestCustomSource = null;
			latestCustomCompact = null;
			fallbackCustomIndex = null;
			latestUnicodeBaseSource = null;
			latestUnicodeBaseCompact = null;
			lastExtraRefs = [];
			latestUnicodeExtraCompact = null;
			fallbackUnicodeIndex = null;
		},
	};
}

let sharedClient: OffthreadComputeClient | null = null;

export function getSharedOffthreadComputeClient(): OffthreadComputeClient {
	if (!sharedClient) {
		sharedClient = createOffthreadComputeClient();
	}
	return sharedClient;
}

export function disposeOffthreadComputeClientForTest(): void {
	sharedClient?.dispose();
	sharedClient = null;
}
