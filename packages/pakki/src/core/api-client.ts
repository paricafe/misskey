/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { PARI_CLIENT_HEADER, resolvePariClientHeader } from '@@/js/client-telemetry.js';
import { createIntentDataPrefetchStore } from '@@/js/intent-data-prefetch.js';
import {
	fetchWithRetry,
	isBackgroundMisskeyEndpoint,
	isIdempotentMisskeyReadEndpoint,
	normalizeMisskeyErrorPayload,
	parseJsonResponseSafe,
	resolveMisskeyApiTimeoutMs,
} from '@@/js/network.js';
import { pakkiStorage } from './storage.js';
import type { Channels, IStream } from 'misskey-js';

export const pakkiIntentPrefetchStore = createIntentDataPrefetchStore();

export type PakkiChannelConnection = {
	on: (event: string, cb: (payload: unknown) => void) => void;
	off: (event: string, cb: (payload: unknown) => void) => void;
	send: (type: string, body?: unknown) => void;
	dispose: () => void;
	isReady?: () => boolean;
};

export type PakkiUploadProgress = {
	total: number;
	loaded: number;
};

export type PakkiUploadFileOptions = {
	name?: string;
	folderId?: string | null;
	isSensitive?: boolean;
	caption?: string | null;
	maxFileSize?: number;
	onProgress?: (progress: PakkiUploadProgress) => void;
	onError?: (error: Error) => void;
};

export type PakkiUploadHandle = {
	filePromise: Promise<Misskey.entities.DriveFile>;
	abort: () => void;
};

export class PakkiUploadAbortedError extends Error {
	constructor() {
		super('Upload aborted');
		this.name = 'PakkiUploadAbortedError';
	}
}

export type PakkiApiRequestOptions = {
	idempotencyKey?: string;
	timeoutMs?: number;
	maxRetries?: number;
	maxTransportRetries?: number;
	keepalive?: boolean;
	expectedAccountId?: string;
	priority?: 'high' | 'low' | 'auto';
	silent?: boolean;
	deferIngest?: boolean;
};

export type PakkiApiRuntime = {
	request: <T = unknown>(
		endpoint: string,
		params?: Record<string, unknown>,
		signal?: AbortSignal,
		tokenOverride?: string | null,
		options?: PakkiApiRequestOptions,
	) => Promise<T>;
	requestGet: <T = unknown>(
		endpoint: string,
		params?: Record<string, unknown>,
		signal?: AbortSignal,
		options?: PakkiApiRequestOptions,
	) => Promise<T>;
	uploadFile?: (file: File, folderId?: string | null) => Promise<Misskey.entities.DriveFile>;
	uploadFileWithProgress?: (file: File | Blob, options?: PakkiUploadFileOptions) => PakkiUploadHandle;
	connectChannel: (channel: string, params?: Record<string, unknown>) => PakkiChannelConnection;
	subscribeNote: (noteId: string, onUpdate: (type: string, body: unknown) => void) => () => void;
	sendStream?: (type: string, body?: Record<string, unknown>) => void;
	fetchCustomEmojis?: () => Promise<Misskey.entities.EmojiSimple[]>;
};

let customRuntime: PakkiApiRuntime | null = null;
let fallbackRuntime: PakkiApiRuntime | null = null;
let fallbackStream: IStream | null = null;
let fallbackToken: string | null = null;
let fallbackNoteSubs = new Map<string, Set<(type: string, body: unknown) => void>>();
let fallbackNoteListenerBound = false;
const runtimeResetListeners = new Set<() => void>();

export function onPakkiApiRuntimeReset(listener: () => void): () => void {
	runtimeResetListeners.add(listener);
	return () => {
		runtimeResetListeners.delete(listener);
	};
}

function readStoredToken(): string | null {
	const account = pakkiStorage.getJson<{ token?: unknown }>('account');
	return typeof account?.token === 'string' && account.token.length > 0 ? account.token : null;
}

function readStoredAccountId(): string | null {
	const account = pakkiStorage.getJson<{ id?: unknown }>('account');
	return typeof account?.id === 'string' && account.id.length > 0 ? account.id : null;
}

function getOrigin(): string {
	return typeof window !== 'undefined' && window.location?.origin
		? window.location.origin
		: 'http://localhost';
}

function disposeFallbackStream(): void {
	if (fallbackStream) {
		try {
			fallbackStream.close();
		} catch {
		}
		fallbackStream = null;
	}
	fallbackToken = null;
	fallbackNoteSubs = new Map();
	fallbackNoteListenerBound = false;
}

function getOrCreateFallbackStream(): IStream {
	const token = readStoredToken();
	if (fallbackStream && fallbackToken !== token) {
		disposeFallbackStream();
	}
	if (!fallbackStream) {
		fallbackToken = token;
		fallbackStream = new Misskey.Stream(getOrigin(), token ? { token } : null);
	}
	return fallbackStream;
}

function ensureFallbackNoteBindings(stream: IStream): void {
	if (fallbackNoteListenerBound) return;
	fallbackNoteListenerBound = true;
	stream.on('noteUpdated', (data) => {
		const noteId = typeof data?.id === 'string' ? data.id : null;
		if (!noteId) return;
		const listeners = fallbackNoteSubs.get(noteId);
		if (!listeners) return;
		for (const fn of [...listeners]) {
			fn(data.type, data.body);
		}
	});
	stream.on('_connected_', () => {
		for (const noteId of fallbackNoteSubs.keys()) {
			stream.send('sr', { id: noteId });
		}
	});
}

function createNativeFallbackRuntime(): PakkiApiRuntime {
	const resolveApiClient = (): Misskey.api.APIClient => {
		const token = readStoredToken();
		return new Misskey.api.APIClient({
			origin: getOrigin(),
			credential: token,
			fetch: (input, init) => {
				if (!token) return window.fetch(input, init);
				const headers = new Headers(init?.headers);
				if (!headers.has(PARI_CLIENT_HEADER)) {
					headers.set(PARI_CLIENT_HEADER, resolvePariClientHeader('pakki'));
				}
				return window.fetch(input, { ...init, headers });
			},
		});
	};

	return {
		request: async <T = unknown>(
			endpoint: string,
			params: Record<string, unknown> = {},
			signal?: AbortSignal,
			tokenOverride?: string | null,
			options?: PakkiApiRequestOptions,
		): Promise<T> => {
			if (endpoint.includes('://')) {
				throw new Error('invalid endpoint');
			}
			if (signal || tokenOverride !== undefined || options !== undefined) {
				if (options?.expectedAccountId && readStoredAccountId() !== options.expectedAccountId) {
					const err = new Error('Active account changed') as Error & { code: string; httpStatus: number };
					err.code = 'ACCOUNT_CHANGED';
					err.httpStatus = 0;
					throw err;
				}
				const token = tokenOverride !== undefined ? tokenOverride : readStoredToken();
				const body: Record<string, unknown> = { ...params };
				if (token != null && token !== '') {
					body.i = token;
				} else if (tokenOverride === null) {
					delete body.i;
				}
				const res = await fetchWithRetry(
					`${getOrigin()}/api/${endpoint}`,
					{
						method: 'POST',
						headers: {
							'Content-Type': 'application/json',
							...(typeof body.i === 'string' && body.i.length > 0 ? { [PARI_CLIENT_HEADER]: resolvePariClientHeader('pakki') } : {}),
							...(options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
						},
						body: JSON.stringify(body),
						credentials: 'omit',
						cache: 'no-cache',
						signal,
						...(options?.keepalive ? { keepalive: true } : {}),
						...(options?.priority === 'low' || (options?.priority === undefined && isBackgroundMisskeyEndpoint(endpoint))
							? { priority: 'low' }
							: options?.priority
								? { priority: options.priority }
								: {}),
					},
					{
						timeoutMs: options?.timeoutMs ?? resolveMisskeyApiTimeoutMs(endpoint),
						retryable: isIdempotentMisskeyReadEndpoint(endpoint) || Boolean(options?.idempotencyKey && !options?.keepalive),
						...(!isIdempotentMisskeyReadEndpoint(endpoint) && options?.idempotencyKey && !options?.keepalive
							? { maxRetries: 2, maxTransportRetries: 2, baseDelayMs: 180 }
							: {}),
						...(options?.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
						...(options?.maxTransportRetries !== undefined ? { maxTransportRetries: options.maxTransportRetries } : {}),
						fetchImpl: (input, init) => window.fetch(input, init),
					},
				);
				if (res.status === 204) return undefined as T;
				const parsed = await parseJsonResponseSafe(res);
				if (!res.ok || parsed.kind === 'invalid-json') {
					throw normalizeMisskeyErrorPayload(res.status, parsed);
				}
				return (parsed.kind === 'json' ? parsed.data : null) as T;
			}
			const client = resolveApiClient();
			const invokeRequest = client.request as unknown as (
				ep: string,
				reqParams?: Record<string, unknown>,
			) => Promise<unknown>;
			return await invokeRequest(endpoint, params) as T;
		},

		requestGet: async <T = unknown>(
			endpoint: string,
			params: Record<string, unknown> = {},
			signal?: AbortSignal,
			options?: PakkiApiRequestOptions,
		): Promise<T> => {
			if (endpoint.includes('://')) {
				throw new Error('invalid endpoint');
			}
			const query = new URLSearchParams();
			for (const [k, v] of Object.entries(params)) {
				if (v != null) query.set(k, String(v));
			}
			const qs = query.toString();
			const isBackground = options?.priority === 'low' || (options?.priority === undefined && isBackgroundMisskeyEndpoint(endpoint));
			const res = await fetchWithRetry(
				`${getOrigin()}/api/${endpoint}${qs ? `?${qs}` : ''}`,
				{
					method: 'GET',
					credentials: 'omit',
					cache: 'default',
					signal,
					...(isBackground ? { priority: 'low' } : options?.priority ? { priority: options.priority } : {}),
				},
				{
					timeoutMs: resolveMisskeyApiTimeoutMs(endpoint),
					retryable: true,
					fetchImpl: (input, init) => window.fetch(input, init),
				},
			);
			if (res.status === 204) return undefined as T;
			const parsed = await parseJsonResponseSafe(res);
			if (!res.ok || parsed.kind === 'invalid-json') {
				throw normalizeMisskeyErrorPayload(res.status, parsed);
			}
			return (parsed.kind === 'json' ? parsed.data : null) as T;
		},

		uploadFile: async (file: File, folderId?: string | null): Promise<Misskey.entities.DriveFile> => {
			const token = readStoredToken();
			const formData = new FormData();
			if (token != null) formData.append('i', token);
			formData.append('file', file);
			formData.append('name', file.name);
			if (folderId) formData.append('folderId', folderId);
			const res = await window.fetch(`${getOrigin()}/api/drive/files/create`, {
				method: 'POST',
				body: formData,
				credentials: 'omit',
			});
			const parsed = await res.json().catch(() => null) as { error?: unknown } | null;
			if (!res.ok) {
				throw parsed?.error ?? new Error(`Upload failed (${res.status})`);
			}
			return parsed as Misskey.entities.DriveFile;
		},

		connectChannel: (channel: string, params?: Record<string, unknown>): PakkiChannelConnection => {
			const stream = getOrCreateFallbackStream();
			const conn = stream.useChannel(
				channel as keyof Channels,
				params as never,
			);
			const listeners = new Map<(payload: unknown) => void, (...args: unknown[]) => void>();
			return {
				on(event, cb) {
					if (listeners.has(cb)) return;
					const wrapped = (payload: unknown) => cb(payload);
					listeners.set(cb, wrapped);
					(conn.on as (ev: string, fn: (...args: unknown[]) => void) => void)(event, wrapped);
				},
				off(event, cb) {
					const wrapped = listeners.get(cb);
					if (!wrapped) return;
					listeners.delete(cb);
					(conn.off as (ev: string, fn: (...args: unknown[]) => void) => void)(event, wrapped);
				},
				send(type, body) {
					(conn.send as (t: string, b?: unknown) => void)(type, body);
				},
				dispose() {
					listeners.clear();
					conn.dispose();
				},
			};
		},

		subscribeNote: (noteId: string, onUpdate: (type: string, body: unknown) => void): () => void => {
			const stream = getOrCreateFallbackStream();
			ensureFallbackNoteBindings(stream);
			let set = fallbackNoteSubs.get(noteId);
			const isFirst = set == null || set.size === 0;
			if (!set) {
				set = new Set();
				fallbackNoteSubs.set(noteId, set);
			}
			set.add(onUpdate);
			if (isFirst) {
				stream.send('sr', { id: noteId });
			}
			let disposed = false;
			return () => {
				if (disposed) return;
				disposed = true;
				const current = fallbackNoteSubs.get(noteId);
				if (!current) return;
				current.delete(onUpdate);
				if (current.size === 0) {
					fallbackNoteSubs.delete(noteId);
					stream.send('un', { id: noteId });
				}
			};
		},

		sendStream: (type: string, body?: Record<string, unknown>): void => {
			const stream = getOrCreateFallbackStream();
			stream.send(type as never, body as never);
		},
	};
}

export function setPakkiApiRuntime(runtime: PakkiApiRuntime | null): void {
	customRuntime = runtime;
	pakkiIntentPrefetchStore.clear();
}

export function hasCustomPakkiApiRuntime(): boolean {
	return customRuntime !== null;
}

export function getPakkiApiRuntime(): PakkiApiRuntime {
	if (customRuntime) return customRuntime;
	if (!fallbackRuntime) {
		fallbackRuntime = createNativeFallbackRuntime();
	}
	return fallbackRuntime;
}

export function resetPakkiApiRuntime(): void {
	customRuntime = null;
	fallbackRuntime = null;
	pakkiIntentPrefetchStore.clear();
	disposeFallbackStream();
	for (const fn of [...runtimeResetListeners]) {
		fn();
	}
}

export function pakkiApi<T = unknown>(
	endpoint: string,
	params?: Record<string, unknown>,
	signal?: AbortSignal,
	tokenOverride?: string | null,
	options?: PakkiApiRequestOptions,
): Promise<T> {
	if (!isIdempotentMisskeyReadEndpoint(endpoint)) {
		pakkiIntentPrefetchStore.clear();
	}
	const runtime = getPakkiApiRuntime();
	if (options !== undefined) {
		return runtime.request<T>(endpoint, params, signal, tokenOverride, options);
	}
	return tokenOverride !== undefined
		? runtime.request<T>(endpoint, params, signal, tokenOverride)
		: runtime.request<T>(endpoint, params, signal);
}

export function pakkiApiGet<T = unknown>(
	endpoint: string,
	params?: Record<string, unknown>,
	signal?: AbortSignal,
	options?: PakkiApiRequestOptions,
): Promise<T> {
	const runtime = getPakkiApiRuntime();
	return options !== undefined
		? runtime.requestGet<T>(endpoint, params, signal, options)
		: runtime.requestGet<T>(endpoint, params, signal);
}

export function pakkiUploadFileWithProgress(
	file: File | Blob,
	options: PakkiUploadFileOptions = {},
): PakkiUploadHandle {
	const runtime = getPakkiApiRuntime();
	if (runtime.uploadFileWithProgress) {
		return runtime.uploadFileWithProgress(file, options);
	}
	if (customRuntime?.uploadFile && file instanceof File) {
		let aborted = false;
		const filePromise = customRuntime.uploadFile(file, options.folderId).then((driveFile) => {
			if (aborted) throw new PakkiUploadAbortedError();
			options.onProgress?.({ total: file.size, loaded: file.size });
			return driveFile;
		});
		return {
			filePromise,
			abort: () => {
				aborted = true;
			},
		};
	}

	const xhr = typeof XMLHttpRequest !== 'undefined' ? new XMLHttpRequest() : null;
	const abortController = new AbortController();
	const { signal } = abortController;

	const filePromise = new Promise<Misskey.entities.DriveFile>((resolve, reject) => {
		const reportFailure = (message: string): void => {
			const error = new Error(message);
			options.onError?.(error);
			reject(error);
		};

		if (options.maxFileSize != null && file.size > options.maxFileSize) {
			reportFailure('Exceeded file size limit');
			return;
		}

		signal.addEventListener('abort', () => {
			reject(new PakkiUploadAbortedError());
		}, { once: true });

		if (!xhr) {
			const formData = new FormData();
			const token = readStoredToken();
			if (token != null) formData.append('i', token);
			formData.append('force', 'true');
			formData.append('file', file);
			formData.append('name', options.name ?? (file instanceof File ? file.name : 'untitled'));
			formData.append('isSensitive', options.isSensitive ? 'true' : 'false');
			if (options.caption != null) formData.append('comment', options.caption);
			if (options.folderId) formData.append('folderId', options.folderId);
			void window.fetch(`${getOrigin()}/api/drive/files/create`, {
				method: 'POST',
				body: formData,
				credentials: 'include',
				signal,
			}).then(async (res) => {
				if (!res.ok) {
					reportFailure(`Upload failed (${res.status})`);
					return;
				}
				const json = await res.json() as Misskey.entities.DriveFile;
				resolve(json);
			}).catch((err) => {
				if (signal.aborted) {
					reject(new PakkiUploadAbortedError());
				} else {
					reportFailure(err instanceof Error ? err.message : 'Failed to upload');
				}
			});
			return;
		}

		xhr.open('POST', `${getOrigin()}/api/drive/files/create`, true);
		xhr.onerror = () => reportFailure('Server is dead');
		xhr.ontimeout = () => reportFailure('Server is dead');
		xhr.onabort = () => reject(new PakkiUploadAbortedError());
		xhr.onload = (ev) => {
			const target = ev.target as XMLHttpRequest | null;
			let response: Record<string, unknown> | null = null;
			try {
				if (xhr.status !== 413 && target?.response != null) {
					response = JSON.parse(String(target.response)) as Record<string, unknown>;
				}
			} catch {
				reportFailure(`Something happened (HTTP ${xhr.status})`);
				return;
			}

			if (xhr.status !== 200 || target == null || target.response == null) {
				if (xhr.status === 413) {
					reportFailure('Cannot upload because exceeds file size limit');
					return;
				}
				const errObj = response?.error as { id?: string; message?: string; code?: string } | undefined;
				if (errObj?.id === 'bec5bd69-fba3-43c9-b4fb-2894b66ad5d2') {
					reportFailure('Cannot upload because inappropriate');
				} else if (errObj?.id === 'd08dbc37-a6a9-463a-8c47-96c32ab5f064') {
					reportFailure('Cannot upload because no free space');
				} else if (errObj?.id === '4becd248-7f2c-48c4-a9f0-75edc4f9a1ea') {
					reportFailure('Cannot upload because unallowed file type');
				} else if (errObj?.id === 'b9adda75-abe9-4c6d-bf12-b5575833960d') {
					reportFailure('Cannot upload because no such folder');
				} else if (errObj) {
					reportFailure(`${errObj.message ?? ''}\n${errObj.code ?? ''}\n${errObj.id ?? ''}`.trim());
				} else {
					reportFailure(`Failed to upload (HTTP ${xhr.status})`);
				}
				return;
			}

			if (
				response == null
				|| typeof response !== 'object'
				|| Array.isArray(response)
				|| typeof response.id !== 'string'
				|| response.id.length === 0
			) {
				reportFailure(`Something happened (HTTP ${xhr.status})`);
				return;
			}

			resolve(response as unknown as Misskey.entities.DriveFile);
		};

		if (options.onProgress) {
			xhr.upload.onprogress = (ev) => {
				if (ev.lengthComputable) {
					options.onProgress?.({ total: ev.total, loaded: ev.loaded });
				}
			};
		}

		const formData = new FormData();
		const token = readStoredToken();
		if (token != null) formData.append('i', token);
		formData.append('force', 'true');
		formData.append('file', file);
		formData.append('name', options.name ?? (file instanceof File ? file.name : 'untitled'));
		formData.append('isSensitive', options.isSensitive ? 'true' : 'false');
		if (options.caption != null) formData.append('comment', options.caption);
		if (options.folderId) formData.append('folderId', options.folderId);

		xhr.send(formData);
	});

	return {
		filePromise,
		abort: () => {
			xhr?.abort();
			abortController.abort();
		},
	};
}

export async function pakkiUploadFile(
	file: File,
	folderId?: string | null,
): Promise<Misskey.entities.DriveFile> {
	const runtime = getPakkiApiRuntime();
	if (runtime.uploadFile) {
		return await runtime.uploadFile(file, folderId);
	}
	return await createNativeFallbackRuntime().uploadFile!(file, folderId);
}

export function connectPakkiChannel(
	channel: string,
	params?: Record<string, unknown>,
): PakkiChannelConnection {
	return getPakkiApiRuntime().connectChannel(channel, params);
}

export function subscribePakkiNote(
	noteId: string,
	onUpdate: (type: string, body: unknown) => void,
): () => void {
	return getPakkiApiRuntime().subscribeNote(noteId, onUpdate);
}

export function sendPakkiStream(
	type: string,
	body?: Record<string, unknown>,
): void {
	getPakkiApiRuntime().sendStream?.(type, body);
}
