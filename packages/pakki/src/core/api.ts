/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { endpointReqTypes } from 'misskey-js/autogen/endpoint.js';
import type { Endpoints, entities } from 'misskey-js';
import type { SwitchCaseResponseType } from 'misskey-js/api.js';

export type PakkiRequestOptions = {
	signal?: AbortSignal;
	credential?: string | null;
};

export type PakkiUrlPreview = {
	title: string | null;
	icon: string | null;
	description: string | null;
	thumbnail: string | null;
	player: {
		url: string | null;
		width: number | null;
		height: number | null;
		allow: string[];
	};
	sitename: string | null;
	sensitive: boolean;
	url: string;
};

export type PakkiParsedApiError = {
	id?: string;
	code?: string;
	message: string;
	aborted: boolean;
};

const SIGNIN_ERROR_IDS: Record<string, string> = {
	'6cc57927-4175-470c-a59b-01367f984540': 'Incorrect username or password.',
	'4e4b5f9a-d48e-4822-b48c-823a0f7b3771': 'Account is suspended.',
};

export type PakkiApiClientLike = {
	origin: string;
	credential: string | null | undefined;
	request: <E extends keyof Endpoints, P extends Endpoints[E]['req']>(
		endpoint: E,
		params?: P,
		opts?: PakkiRequestOptions | string | null,
	) => Promise<SwitchCaseResponseType<E, P>>;
	requestGet: <T = unknown>(
		endpoint: string,
		params?: Record<string, string | number | boolean>,
		opts?: { signal?: AbortSignal },
	) => Promise<T>;
	requestSigninFlow: (req: entities.SigninFlowRequest, signal?: AbortSignal) => Promise<entities.SigninFlowResponse>;
	fetchUrlPreview: (targetUrl: string, lang?: string | null, signal?: AbortSignal) => Promise<PakkiUrlPreview | null>;
};

export function parseApiError(err: unknown, fallbackMessage = 'Request failed'): PakkiParsedApiError {
	if (err instanceof Error) {
		return {
			message: err.message || fallbackMessage,
			aborted: err.name === 'AbortError',
		};
	}
	if (err != null && typeof err === 'object') {
		const record = err as Record<PropertyKey, unknown>;
		if (Misskey.api.isAPIError(record)) {
			return {
				id: typeof record.id === 'string' ? record.id : undefined,
				code: typeof record.code === 'string' ? record.code : undefined,
				message: (typeof record.message === 'string' && record.message.length > 0)
					? record.message
					: (typeof record.id === 'string' && SIGNIN_ERROR_IDS[record.id]) || fallbackMessage,
				aborted: false,
			};
		}
		const id = typeof record.id === 'string' ? record.id : undefined;
		const code = typeof record.code === 'string' ? record.code : undefined;
		const msg = typeof record.message === 'string' && record.message.length > 0
			? record.message
			: (id ? SIGNIN_ERROR_IDS[id] : undefined);
		return {
			id,
			code,
			message: msg ?? fallbackMessage,
			aborted: record.name === 'AbortError',
		};
	}
	return {
		message: fallbackMessage,
		aborted: false,
	};
}

function createApiErrorPayload(rawError: unknown, status: number): Record<string, unknown> {
	const base = (rawError != null && typeof rawError === 'object') ? (rawError as Record<string, unknown>) : {};
	const id = typeof base.id === 'string' ? base.id : undefined;
	return {
		...base,
		code: typeof base.code === 'string' ? base.code : `HTTP_${status}`,
		message: (typeof base.message === 'string' && base.message.length > 0)
			? base.message
			: (id ? SIGNIN_ERROR_IDS[id] : undefined) ?? `Request failed (${status})`,
	};
}

function buildFormDataPayload(params: unknown, credential: string | null | undefined): FormData {
	const form = new FormData();
	if (credential != null) {
		form.append('i', credential);
	}
	if (params != null && typeof params === 'object' && !Array.isArray(params)) {
		for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
			if (value == null) continue;
			if (value instanceof File || value instanceof Blob) {
				form.append(key, value);
			} else if (typeof value === 'object') {
				form.append(key, JSON.stringify(value));
			} else {
				form.append(key, String(value));
			}
		}
	}
	return form;
}

export function createPakkiApiClient(origin: string, credential: string | null): PakkiApiClientLike {
	const normalizedOrigin = origin.replace(/\/$/, '');
	const raw = new Misskey.api.APIClient({ origin: normalizedOrigin, credential });
	const rawRequest = raw.request.bind(raw) as <E extends keyof Endpoints, P extends Endpoints[E]['req']>(
		endpoint: E,
		params?: P,
		credential?: string | null,
	) => Promise<SwitchCaseResponseType<E, P>>;

	const request = async <E extends keyof Endpoints, P extends Endpoints[E]['req']>(
		endpoint: E,
		params?: P,
		opts?: PakkiRequestOptions | string | null,
	): Promise<SwitchCaseResponseType<E, P>> => {
		const options: PakkiRequestOptions = (typeof opts === 'string' || opts === null || opts === undefined)
			? { credential: opts }
			: opts;

		if (!options.signal) {
			return rawRequest(endpoint, (params ?? {}) as P, options.credential);
		}

		const epKey = endpoint as keyof typeof endpointReqTypes;
		const mediaType = epKey in endpointReqTypes ? endpointReqTypes[epKey] : 'application/json';
		const token = options.credential !== undefined ? options.credential : raw.credential;
		const body = mediaType === 'multipart/form-data'
			? buildFormDataPayload(params, token)
			: JSON.stringify({
				...(params != null && typeof params === 'object' && !Array.isArray(params) ? params : {}),
				i: token,
			});

		const res = await window.fetch(`${normalizedOrigin}/api/${String(endpoint)}`, {
			method: 'POST',
			body,
			headers: mediaType === 'multipart/form-data' ? {} : { 'Content-Type': mediaType },
			credentials: 'omit',
			cache: 'no-cache',
			signal: options.signal,
		});
		const parsed = res.status === 204 ? null : await res.json();
		if (res.status === 200 || res.status === 204) {
			return parsed as SwitchCaseResponseType<E, P>;
		}
		const errBody = (parsed != null && typeof parsed === 'object' && 'error' in parsed)
			? (parsed as { error?: unknown }).error
			: null;
		throw createApiErrorPayload(errBody, res.status);
	};

	const requestGet = async <T = unknown>(
		endpoint: string,
		params?: Record<string, string | number | boolean>,
		opts?: { signal?: AbortSignal },
	): Promise<T> => {
		const url = new URL(`${normalizedOrigin}/api/${endpoint}`);
		if (params) {
			for (const [k, v] of Object.entries(params)) {
				url.searchParams.set(k, String(v));
			}
		}
		const res = await window.fetch(url.toString(), {
			method: 'GET',
			credentials: 'omit',
			signal: opts?.signal,
		});
		const parsed = res.status === 204 ? null : await res.json();
		if (res.status === 200 || res.status === 204) {
			return parsed as T;
		}
		const errBody = (parsed != null && typeof parsed === 'object' && 'error' in parsed)
			? (parsed as { error?: unknown }).error
			: null;
		throw createApiErrorPayload(errBody, res.status);
	};

	const requestSigninFlow = async (
		req: entities.SigninFlowRequest,
		signal?: AbortSignal,
	): Promise<entities.SigninFlowResponse> => {
		const res = await window.fetch(`${normalizedOrigin}/api/signin-flow`, {
			method: 'POST',
			body: JSON.stringify(req),
			headers: {
				'Content-Type': 'application/json',
			},
			credentials: 'omit',
			cache: 'no-cache',
			signal,
		});
		const body = res.status === 204 ? null : await res.json();
		if (res.status === 200) {
			return body as entities.SigninFlowResponse;
		}
		const errObj = (body != null && typeof body === 'object' && 'error' in body)
			? (body as { error?: unknown }).error
			: null;
		throw createApiErrorPayload(errObj, res.status);
	};

	const fetchUrlPreview = async (
		targetUrl: string,
		lang?: string | null,
		signal?: AbortSignal,
	): Promise<PakkiUrlPreview | null> => {
		try {
			const url = new URL(`${normalizedOrigin}/url`);
			url.searchParams.set('url', targetUrl);
			if (lang) {
				url.searchParams.set('lang', lang);
			}
			const res = await window.fetch(url.toString(), {
				method: 'GET',
				credentials: 'omit',
				signal,
			});
			if (res.status !== 200) return null;
			return (await res.json()) as PakkiUrlPreview;
		} catch {
			return null;
		}
	};

	return {
		origin: normalizedOrigin,
		get credential() {
			return raw.credential;
		},
		set credential(value: string | null | undefined) {
			raw.credential = value;
		},
		request,
		requestGet,
		requestSigninFlow,
		fetchUrlPreview,
	};
}
