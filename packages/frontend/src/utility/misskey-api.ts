/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { ref } from 'vue';
import { apiUrl, host } from '@@/js/config.js';
import {
	isTimelineVisibilityMutatingEndpoint,
	purgeAccountTimelineSnapshots,
} from '@@/js/timeline-snapshot-cache.js';
import { PARI_CLIENT_HEADER, resolvePariClientHeader } from '@@/js/client-telemetry.js';
import { PARI_WIRE_HEADER, PARI_WIRE_VERSION, unpackPariWirePayload } from '@@/js/pari-wire.js';
import { recordApiResponseParseFailure } from '@@/js/telemetry/index.js';
import {
	fetchWithRetry,
	InFlightRequestDeduplicator,
	isBackgroundMisskeyEndpoint,
	isIdempotentMisskeyReadEndpoint,
	isNetworkTimeoutError,
	normalizeMisskeyErrorPayload,
	parseJsonResponseSafe,
	resolveMisskeyApiTimeoutMs,
} from '@@/js/network.js';
import { classicIntentPrefetchStore, registerClassicReadInvalidator } from '@/utility/intent-prefetch-store.js';
import { ingestClassicUsersFromPayload } from '@/cache.js';
import { $i } from '@/i.js';

export const pendingApiRequestsCount = ref(0);

const readDeduplicator = new InFlightRequestDeduplicator();
registerClassicReadInvalidator(() => readDeduplicator.clear());

export type MisskeyApiRequestOptions = {
	priority?: 'high' | 'low' | 'auto';
	silent?: boolean;
	idempotencyKey?: string;
	timeoutMs?: number;
	keepalive?: boolean;
};

export function misskeyApi<
	ResT = void,
	E extends keyof Misskey.Endpoints = keyof Misskey.Endpoints,
	P extends Misskey.Endpoints[E]['req'] = Misskey.Endpoints[E]['req'],
	_ResT = ResT extends void ? Misskey.api.SwitchCaseResponseType<E, P> : ResT,
>(
	endpoint: E,
	data: P & { i?: string | null; } = {} as any,
	token?: string | null | undefined,
	signal?: AbortSignal,
	options?: MisskeyApiRequestOptions,
): Promise<_ResT> {
	if (endpoint.includes('://')) throw new Error('invalid endpoint');

	const payload: Record<string, unknown> = { ...(data as Record<string, unknown>) };
	if ($i) payload.i = $i.token;
	if (token !== undefined) payload.i = token;

	const bodyText = JSON.stringify(payload);
	const isReadOnly = isIdempotentMisskeyReadEndpoint(endpoint);
	if (!isReadOnly) {
		classicIntentPrefetchStore.clear();
		readDeduplicator.clear();
	}
	const isBackground = options?.priority === 'low' || (options?.priority === undefined && isBackgroundMisskeyEndpoint(endpoint));
	const trackPending = options?.silent !== true && !isBackground;

	const execute = async (): Promise<_ResT> => {
		if (trackPending) pendingApiRequestsCount.value++;
		try {
			const res = await fetchWithRetry(
				`${apiUrl}/${endpoint}`,
				{
					method: 'POST',
					body: bodyText,
					credentials: 'omit',
					cache: 'no-cache',
					headers: {
						'Content-Type': 'application/json',
						[PARI_WIRE_HEADER]: PARI_WIRE_VERSION,
						...(typeof payload.i === 'string' && payload.i.length > 0 ? { [PARI_CLIENT_HEADER]: resolvePariClientHeader('classic') } : {}),
						...(options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
					},
					signal,
					...(options?.keepalive ? { keepalive: true } : {}),
					...(isBackground ? { priority: 'low' } : options?.priority ? { priority: options.priority } : {}),
				},
				{
					timeoutMs: options?.timeoutMs ?? resolveMisskeyApiTimeoutMs(endpoint),
					retryable: isReadOnly,
					fetchImpl: (input, init) => window.fetch(input, init),
				},
			);

			let parsed;
			try {
				parsed = await parseJsonResponseSafe(res);
			} catch (err) {
				if (!signal?.aborted) {
					recordApiResponseParseFailure(endpoint, res.status, isNetworkTimeoutError(err) ? 'timeout' : 'network');
				}
				throw err;
			}
			if (res.status === 204) {
				if (isTimelineVisibilityMutatingEndpoint(endpoint, payload)) {
					void purgeAccountTimelineSnapshots(host, $i?.id ?? null);
				}
				return undefined as _ResT;
			}
			if (res.status === 200 && parsed.kind === 'json') {
				let responseData: unknown = parsed.data;
				try {
					responseData = unpackPariWirePayload(parsed.data, res.headers.get(PARI_WIRE_HEADER));
				} catch (err) {
					recordApiResponseParseFailure(endpoint, res.status, 'invalid_json');
					throw err;
				}
				if (isTimelineVisibilityMutatingEndpoint(endpoint, payload)) {
					void purgeAccountTimelineSnapshots(host, $i?.id ?? null);
				}
				if (isReadOnly && endpoint !== 'emojis') {
					ingestClassicUsersFromPayload(responseData);
				}
				return responseData as _ResT;
			}
			if (parsed.kind === 'invalid-json') {
				recordApiResponseParseFailure(endpoint, res.status, 'invalid_json');
			}
			throw normalizeMisskeyErrorPayload(res.status, parsed);
		} finally {
			if (trackPending) pendingApiRequestsCount.value--;
		}
	};

	if (isReadOnly && signal == null) {
		return readDeduplicator.run(`POST:${endpoint}:${bodyText}`, execute);
	}
	return execute();
}

export function misskeyApiGet<
	ResT = void,
	E extends keyof Misskey.Endpoints = keyof Misskey.Endpoints,
	P extends Misskey.Endpoints[E]['req'] = Misskey.Endpoints[E]['req'],
	_ResT = ResT extends void ? Misskey.api.SwitchCaseResponseType<E, P> : ResT,
>(
	endpoint: E,
	data: P = {} as any,
	options?: MisskeyApiRequestOptions,
): Promise<_ResT> {
	if (endpoint.includes('://')) throw new Error('invalid endpoint');

	const query = new URLSearchParams(data as any);
	const queryStr = query.toString();
	const url = queryStr ? `${apiUrl}/${endpoint}?${queryStr}` : `${apiUrl}/${endpoint}`;
	const isBackground = options?.priority === 'low' || (options?.priority === undefined && isBackgroundMisskeyEndpoint(endpoint));
	const trackPending = options?.silent !== true && !isBackground;

	const execute = async (): Promise<_ResT> => {
		if (trackPending) pendingApiRequestsCount.value++;
		try {
			const res = await fetchWithRetry(
				url,
				{
					method: 'GET',
					credentials: 'omit',
					cache: 'default',
					...(isBackground ? { priority: 'low' } : options?.priority ? { priority: options.priority } : {}),
				},
				{
					timeoutMs: resolveMisskeyApiTimeoutMs(endpoint),
					retryable: true,
					fetchImpl: (input, init) => window.fetch(input, init),
				},
			);

			let parsed;
			try {
				parsed = await parseJsonResponseSafe(res);
			} catch (err) {
				recordApiResponseParseFailure(endpoint, res.status, isNetworkTimeoutError(err) ? 'timeout' : 'network');
				throw err;
			}
			if (res.status === 204) {
				return undefined as _ResT;
			}
			if (res.status === 200 && parsed.kind === 'json') {
				return parsed.data as _ResT;
			}
			if (parsed.kind === 'invalid-json') {
				recordApiResponseParseFailure(endpoint, res.status, 'invalid_json');
			}
			throw normalizeMisskeyErrorPayload(res.status, parsed);
		} finally {
			if (trackPending) pendingApiRequestsCount.value--;
		}
	};

	return readDeduplicator.run(`GET:${url}`, execute);
}

export type ConditionalGetResult<T> =
	| { notModified: true; etag: string | null }
	| { notModified: false; data: T; etag: string | null };

export function misskeyApiGetConditional<
	ResT = void,
	E extends keyof Misskey.Endpoints = keyof Misskey.Endpoints,
	P extends Misskey.Endpoints[E]['req'] = Misskey.Endpoints[E]['req'],
	_ResT = ResT extends void ? Misskey.api.SwitchCaseResponseType<E, P> : ResT,
>(
	endpoint: E,
	data: P = {} as any,
	etag: string | null | undefined = null,
	options?: MisskeyApiRequestOptions,
): Promise<ConditionalGetResult<_ResT>> {
	if (endpoint.includes('://')) throw new Error('invalid endpoint');

	const query = new URLSearchParams(data as any);
	const queryStr = query.toString();
	const url = queryStr ? `${apiUrl}/${endpoint}?${queryStr}` : `${apiUrl}/${endpoint}`;
	const isBackground = options?.priority === 'low' || (options?.priority === undefined && isBackgroundMisskeyEndpoint(endpoint));
	const trackPending = options?.silent !== true && !isBackground;
	const cleanEtag = typeof etag === 'string' && etag.trim().length > 0 ? etag.trim() : null;

	const execute = async (): Promise<ConditionalGetResult<_ResT>> => {
		if (trackPending) pendingApiRequestsCount.value++;
		try {
			const res = await fetchWithRetry(
				url,
				{
					method: 'GET',
					credentials: 'omit',
					cache: cleanEtag ? 'no-cache' : 'default',
					...(cleanEtag ? { headers: { 'If-None-Match': cleanEtag } } : {}),
					...(isBackground ? { priority: 'low' } : options?.priority ? { priority: options.priority } : {}),
				},
				{
					timeoutMs: options?.timeoutMs ?? resolveMisskeyApiTimeoutMs(endpoint),
					retryable: true,
					fetchImpl: (input, init) => window.fetch(input, init),
				},
			);

			const nextEtag = res.headers.get('etag') ?? cleanEtag;
			if (res.status === 304) {
				return { notModified: true, etag: nextEtag };
			}

			let parsed;
			try {
				parsed = await parseJsonResponseSafe(res);
			} catch (err) {
				recordApiResponseParseFailure(endpoint, res.status, isNetworkTimeoutError(err) ? 'timeout' : 'network');
				throw err;
			}
			if (res.status === 200 && parsed.kind === 'json') {
				return { notModified: false, data: parsed.data as _ResT, etag: nextEtag };
			}
			if (parsed.kind === 'invalid-json') {
				recordApiResponseParseFailure(endpoint, res.status, 'invalid_json');
			}
			throw normalizeMisskeyErrorPayload(res.status, parsed);
		} finally {
			if (trackPending) pendingApiRequestsCount.value--;
		}
	};

	return readDeduplicator.run(`GET_COND:${url}:${cleanEtag ?? ''}`, execute);
}
