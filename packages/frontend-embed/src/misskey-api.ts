/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { ref } from 'vue';
import { apiUrl } from '@@/js/config.js';
import {
	fetchWithRetry,
	InFlightRequestDeduplicator,
	isBackgroundMisskeyEndpoint,
	isIdempotentMisskeyReadEndpoint,
	normalizeMisskeyErrorPayload,
	parseJsonResponseSafe,
	resolveMisskeyApiTimeoutMs,
} from '@@/js/network.js';

export const pendingApiRequestsCount = ref(0);

const embedDeduplicator = new InFlightRequestDeduplicator();

export function misskeyApi<
	ResT = void,
	E extends keyof Misskey.Endpoints = keyof Misskey.Endpoints,
	P extends Misskey.Endpoints[E]['req'] = Misskey.Endpoints[E]['req'],
	_ResT = ResT extends void ? Misskey.api.SwitchCaseResponseType<E, P> : ResT,
>(
	endpoint: E,
	data: P = {} as any,
	signal?: AbortSignal,
): Promise<_ResT> {
	if (endpoint.includes('://')) throw new Error('invalid endpoint');

	const bodyText = JSON.stringify(data);
	const isReadOnly = isIdempotentMisskeyReadEndpoint(endpoint);
	const isBackground = isBackgroundMisskeyEndpoint(endpoint);

	const execute = async (): Promise<_ResT> => {
		pendingApiRequestsCount.value++;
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
					},
					signal,
					...(isBackground ? { priority: 'low' } : {}),
				},
				{
					timeoutMs: resolveMisskeyApiTimeoutMs(endpoint),
					retryable: isReadOnly,
					fetchImpl: (input, init) => window.fetch(input, init),
				},
			);
			const parsed = await parseJsonResponseSafe(res);
			if (res.status === 204) return undefined as _ResT;
			if (res.status === 200 && parsed.kind === 'json') return parsed.data as _ResT;
			throw normalizeMisskeyErrorPayload(res.status, parsed);
		} finally {
			pendingApiRequestsCount.value--;
		}
	};

	if (isReadOnly && signal == null) {
		return embedDeduplicator.run(`POST:${endpoint}:${bodyText}`, execute);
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
): Promise<_ResT> {
	if (endpoint.includes('://')) throw new Error('invalid endpoint');

	const query = new URLSearchParams(data as any);
	const queryStr = query.toString();
	const url = queryStr ? `${apiUrl}/${endpoint}?${queryStr}` : `${apiUrl}/${endpoint}`;
	const isBackground = isBackgroundMisskeyEndpoint(endpoint);

	return embedDeduplicator.run(`GET:${url}`, async () => {
		pendingApiRequestsCount.value++;
		try {
			const res = await fetchWithRetry(
				url,
				{
					method: 'GET',
					credentials: 'omit',
					cache: 'default',
					...(isBackground ? { priority: 'low' } : {}),
				},
				{
					timeoutMs: resolveMisskeyApiTimeoutMs(endpoint),
					retryable: true,
					fetchImpl: (input, init) => window.fetch(input, init),
				},
			);
			const parsed = await parseJsonResponseSafe(res);
			if (res.status === 204) return undefined as _ResT;
			if (res.status === 200 && parsed.kind === 'json') return parsed.data as _ResT;
			throw normalizeMisskeyErrorPayload(res.status, parsed);
		} finally {
			pendingApiRequestsCount.value--;
		}
	});
}
