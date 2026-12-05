/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import type { Channels, IStream } from 'misskey-js';
import { pakkiStorage } from './storage.js';

export type PakkiChannelConnection = {
	on: (event: string, cb: (payload: unknown) => void) => void;
	off: (event: string, cb: (payload: unknown) => void) => void;
	send: (type: string, body?: Record<string, unknown>) => void;
	dispose: () => void;
};

export type PakkiApiRuntime = {
	request: <T = unknown>(endpoint: string, params?: Record<string, unknown>, signal?: AbortSignal) => Promise<T>;
	requestGet: <T = unknown>(endpoint: string, params?: Record<string, unknown>, signal?: AbortSignal) => Promise<T>;
	uploadFile?: (file: File, folderId?: string | null) => Promise<Misskey.entities.DriveFile>;
	connectChannel: (channel: string, params?: Record<string, unknown>) => PakkiChannelConnection;
	subscribeNote: (noteId: string, onUpdate: (type: string, body: unknown) => void) => () => void;
};

let customRuntime: PakkiApiRuntime | null = null;
let fallbackRuntime: PakkiApiRuntime | null = null;
let fallbackStream: IStream | null = null;
let fallbackToken: string | null = null;
let fallbackNoteSubs = new Map<string, Set<(type: string, body: unknown) => void>>();
let fallbackNoteListenerBound = false;

function readStoredToken(): string | null {
	const account = pakkiStorage.getJson<{ token?: unknown }>('account');
	return typeof account?.token === 'string' && account.token.length > 0 ? account.token : null;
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
	const resolveApiClient = (): Misskey.api.APIClient => (
		new Misskey.api.APIClient({
			origin: getOrigin(),
			credential: readStoredToken(),
			fetch: (input, init) => window.fetch(input, init),
		})
	);

	return {
		request: async <T = unknown>(
			endpoint: string,
			params: Record<string, unknown> = {},
			signal?: AbortSignal,
		): Promise<T> => {
			if (endpoint.includes('://')) {
				throw new Error('invalid endpoint');
			}
			if (signal) {
				const token = readStoredToken();
				const body: Record<string, unknown> = { ...params };
				if (token != null) body.i = token;
				const res = await window.fetch(`${getOrigin()}/api/${endpoint}`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(body),
					credentials: 'omit',
					cache: 'no-cache',
					signal,
				});
				if (res.status === 204) return undefined as T;
				const parsed = await res.json().catch(() => null) as { error?: unknown } | null;
				if (!res.ok) {
					throw parsed?.error ?? new Error(`API error ${res.status}`);
				}
				return parsed as T;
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
		): Promise<T> => {
			if (endpoint.includes('://')) {
				throw new Error('invalid endpoint');
			}
			const query = new URLSearchParams();
			for (const [k, v] of Object.entries(params)) {
				if (v != null) query.set(k, String(v));
			}
			const qs = query.toString();
			const res = await window.fetch(`${getOrigin()}/api/${endpoint}${qs ? `?${qs}` : ''}`, {
				method: 'GET',
				credentials: 'omit',
				cache: 'default',
				signal,
			});
			if (res.status === 204) return undefined as T;
			const parsed = await res.json().catch(() => null) as { error?: unknown } | null;
			if (!res.ok) {
				throw parsed?.error ?? new Error(`API error ${res.status}`);
			}
			return parsed as T;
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
	};
}

export function setPakkiApiRuntime(runtime: PakkiApiRuntime | null): void {
	customRuntime = runtime;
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
	disposeFallbackStream();
}

export function pakkiApi<T = unknown>(
	endpoint: string,
	params?: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<T> {
	return getPakkiApiRuntime().request<T>(endpoint, params, signal);
}

export function pakkiApiGet<T = unknown>(
	endpoint: string,
	params?: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<T> {
	return getPakkiApiRuntime().requestGet<T>(endpoint, params, signal);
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
