/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const SW_BOOT_DESCRIPTOR_IDB_KEY = 'pari::swBootDescriptor';
export const SW_BOOT_PREFETCH_PATH = '/_sw_boot_prefetch_';
export const SW_BOOT_PREFETCH_STATUS_HEADER = 'x-mk-sw-prefetch';
export const SW_BOOT_PREFETCH_TTL_MS = 15_000;

export const ALLOWED_SW_BOOT_TIMELINE_ENDPOINTS = new Set<string>([
	'notes/timeline',
	'notes/local-timeline',
	'notes/hybrid-timeline',
	'notes/global-timeline',
	'notes/user-list-timeline',
	'antennas/notes',
	'channels/timeline',
]);

export type SwBootTimelineSpec = {
	endpoint: string;
	body: Record<string, unknown>;
	key: string;
	supportsRootPath: boolean;
};

export type SwBootPrefetchDescriptor = {
	v: 1;
	host: string;
	ui: 'classic' | 'pakki';
	accountId: string | null;
	token: string | null;
	clientHeader: string | null;
	timeline: SwBootTimelineSpec | null;
	updatedAt: number;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
	const proto: unknown = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

export function isValidSwBootPrefetchDescriptor(
	raw: unknown,
	expectedHost: string,
): raw is SwBootPrefetchDescriptor {
	if (!isPlainObject(raw)) return false;
	if (raw.v !== 1) return false;
	if (typeof raw.host !== 'string' || raw.host !== expectedHost) return false;
	if (raw.ui !== 'classic' && raw.ui !== 'pakki') return false;
	if (raw.accountId !== null && typeof raw.accountId !== 'string') return false;
	if (raw.token !== null && (typeof raw.token !== 'string' || raw.token.length === 0)) return false;
	if (raw.clientHeader !== null && typeof raw.clientHeader !== 'string') return false;
	if (typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt)) return false;

	if (raw.timeline === null) return true;
	if (!isPlainObject(raw.timeline)) return false;
	const { endpoint, body, key, supportsRootPath } = raw.timeline;
	if (typeof endpoint !== 'string' || !ALLOWED_SW_BOOT_TIMELINE_ENDPOINTS.has(endpoint)) return false;
	if (!isPlainObject(body) || Object.hasOwn(body, 'i')) return false;
	if (typeof supportsRootPath !== 'boolean') return false;
	if (typeof key !== 'string' || key.length === 0) return false;
	const expectedPrefix = `${raw.ui}:${raw.accountId ?? ''}:${endpoint}:`;
	if (!key.startsWith(expectedPrefix)) return false;
	return true;
}

export type SwBootTimelinePrefetchClaimResult<TItem> =
	| { status: 'hit'; items: TItem[] }
	| { status: 'attempt-failed'; reason: 'timeout' | 'failed' }
	| { status: 'miss' };

export async function claimSwBootTimelinePrefetchDetailed<TItem>(opts: {
	key: string;
	signal?: AbortSignal;
	fetchImpl?: typeof fetch;
	onIngest?: (data: unknown) => void;
}): Promise<SwBootTimelinePrefetchClaimResult<TItem>> {
	if (typeof navigator === 'undefined' || !navigator.serviceWorker?.controller) {
		return { status: 'miss' };
	}
	if (opts.signal?.aborted) {
		throw opts.signal.reason ?? new DOMException('Aborted', 'AbortError');
	}
	const doFetch = opts.fetchImpl ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
	try {
		const res = await doFetch(`${SW_BOOT_PREFETCH_PATH}?key=${encodeURIComponent(opts.key)}`, {
			method: 'GET',
			credentials: 'same-origin',
			cache: 'no-store',
			signal: opts.signal,
		});
		if (res.status === 204) {
			const header = (res.headers.get(SW_BOOT_PREFETCH_STATUS_HEADER) ?? '').toLowerCase();
			if (header === 'timeout' || header === 'failed') {
				return { status: 'attempt-failed', reason: header };
			}
			return { status: 'miss' };
		}
		if (res.status !== 200) return { status: 'miss' };
		if (res.headers.get('x-pari-wire') !== null) return { status: 'miss' };
		const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
		if (!contentType.includes('application/json')) return { status: 'miss' };
		const rawJson: unknown = await res.json();
		if (!Array.isArray(rawJson)) return { status: 'miss' };
		opts.onIngest?.(rawJson);
		return { status: 'hit', items: rawJson as TItem[] };
	} catch (error) {
		if (opts.signal?.aborted) {
			throw error;
		}
		return { status: 'miss' };
	}
}

export async function claimSwBootTimelinePrefetch<TItem>(opts: {
	key: string;
	signal?: AbortSignal;
	fetchImpl?: typeof fetch;
	onIngest?: (data: unknown) => void;
}): Promise<TItem[] | null> {
	const result = await claimSwBootTimelinePrefetchDetailed<TItem>(opts);
	return result.status === 'hit' ? result.items : null;
}
