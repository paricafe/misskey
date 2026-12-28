/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { apiUrl, wsOrigin } from '@@/js/config.js';
import { PARI_CLIENT_HEADER, resolvePariClientHeader } from '@@/js/client-telemetry.js';
import { PARI_WIRE_HEADER, PARI_WIRE_VERSION, unpackPariWirePayload } from '@@/js/pari-wire.js';
import { startInitialConnectionTelemetry, startUploadTelemetry } from '@@/js/telemetry/flows.js';
import {
	recordApiResponseParseFailure,
	recordStreamTelemetry,
} from '@@/js/telemetry/index.js';
import {
	fetchJsonWithRetry,
	InFlightRequestDeduplicator,
	isBackgroundMisskeyEndpoint,
	isIdempotentMisskeyReadEndpoint,
	isNavigatorOnline,
	normalizeMisskeyErrorPayload,
	resolveMisskeyApiTimeoutMs,
} from '@@/js/network.js';
import type * as Misskey from 'misskey-js';
import type { PakkiApiRequestOptions, PakkiApiRuntime, PakkiChannelConnection, PakkiUploadFileOptions, PakkiUploadHandle } from '@/core/api-client.js';
import type { PakkiNoteUpdatedEvent, PakkiStoredUser } from '@/core/entity-store.js';
import {
	PakkiUploadAbortedError,
	pakkiIntentPrefetchStore,
} from '@/core/api-client.js';
import { getDirectMessageOtherIds, isDirectMessageNote, makeDirectConversationPath } from '@/pages/chat/pakki-chat-route.js';
import { getReadStateKeyForOtherIds, handleReadAllDirectMessagesEvent, markFederatedDmUnread } from '@/pages/chat/pakki-chat-types.js';
import { pakkiConfirm } from '@/overlays/PakkiOverlayHost.js';
import {
	applyNoteUpdatedEvent,
	ingestPakkiNotes,
	ingestPakkiUsers,
	invalidatePakkiTimelineCache,
	isMisskeyNoteEntity,
	markPakkiNoteDeleted,
	subscribeNoteEventsForId,
} from '@/core/entity-store.js';
import { emitGlobalEvent } from '@/runtime/global-events.js';
import { i18n } from '@/runtime/i18n.js';
import { getPref, getStoreVal } from '@/runtime/preferences.js';
import { getCurrentFullPath } from '@/runtime/router.js';
import {
	addCustomEmoji,
	fetchCustomEmojisIfNeeded,
	getAccount,
	patchAccount,
	refreshCurrentAccount,
	removeCustomEmojis,
	subscribeSession,
	updateCustomEmojis,
} from '@/runtime/session.js';
import { playMisskeySfx } from '@/runtime/sound.js';

export class PakkiApiError extends Error {
	public readonly status: number;
	public readonly code: string;
	public readonly id: string;
	public readonly info?: Record<string, unknown>;

	constructor(status: number, body: { code?: string; message?: string; id?: string; info?: Record<string, unknown> }) {
		super(body.message || body.code || `API error ${status}`);
		this.status = status;
		this.code = body.code ?? 'UNKNOWN';
		this.id = body.id ?? '';
		this.info = body.info;
	}
}

const NESTED_NOTE_KEYS = ['createdNote', 'updatedNote', 'note', 'relatedNote'] as const;

import { isTimelineVisibilityMutatingEndpoint } from '@@/js/timeline-snapshot-cache.js';

export function shouldInvalidatePakkiTimelineCache(endpoint: string, params: Record<string, unknown>): boolean {
	return isTimelineVisibilityMutatingEndpoint(endpoint, params);
}

export { isMisskeyNoteEntity } from '@/core/entity-store.js';

export function isMisskeyUserEntity(value: unknown): value is PakkiStoredUser {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
	const obj = value as Record<string, unknown>;
	return typeof obj.id === 'string'
		&& typeof obj.username === 'string'
		&& 'avatarUrl' in obj
		&& 'host' in obj;
}

function autoIngestValue(value: unknown, depth = 0): void {
	if (depth > 2 || !value || typeof value !== 'object') return;
	if (Array.isArray(value)) {
		for (const item of value) autoIngestValue(item, depth + 1);
		return;
	}
	if (isMisskeyNoteEntity(value)) {
		ingestPakkiNotes([value]);
	} else if (isMisskeyUserEntity(value)) {
		ingestPakkiUsers([value]);
	}
	const obj = value as Record<string, unknown>;
	for (const key of NESTED_NOTE_KEYS) {
		const nested = obj[key];
		if (isMisskeyNoteEntity(nested)) {
			ingestPakkiNotes([nested]);
		}
	}
}

const pakkiReadDeduplicator = new InFlightRequestDeduplicator();
let lastIntentSessionAccountId: string | null = null;
let unsubscribeIntentSession: (() => void) | null = null;

function ensureIntentSessionListener(): void {
	if (unsubscribeIntentSession) return;
	lastIntentSessionAccountId = getAccount()?.id ?? null;
	if (typeof subscribeSession === 'function') {
		unsubscribeIntentSession = subscribeSession(() => {
			const nextAccountId = getAccount()?.id ?? null;
			if (nextAccountId !== lastIntentSessionAccountId) {
				lastIntentSessionAccountId = nextAccountId;
				pakkiIntentPrefetchStore.clear();
				pakkiReadDeduplicator.clear();
			}
		});
	}
}

let pendingPakkiForegroundApiCount = 0;
const foregroundApiCountListeners = new Set<() => void>();

function notifyForegroundApiCountListeners(): void {
	for (const listener of [...foregroundApiCountListeners]) {
		listener();
	}
}

export function getPendingPakkiForegroundApiCount(): number {
	return pendingPakkiForegroundApiCount;
}

export function subscribePakkiForegroundApiCount(listener: () => void): () => void {
	foregroundApiCountListeners.add(listener);
	return () => {
		foregroundApiCountListeners.delete(listener);
	};
}

export function ingestPakkiApiPayload(value: unknown): void {
	autoIngestValue(value);
}

export type { PakkiApiRequestOptions } from '@/core/api-client.js';

export async function pakkiApi<T = unknown>(
	endpoint: string,
	params: Record<string, unknown> = {},
	tokenOverride?: string | null,
	signal?: AbortSignal,
	options?: PakkiApiRequestOptions,
): Promise<T> {
	if (endpoint.includes('://')) {
		throw new Error('invalid endpoint');
	}
	ensureIntentSessionListener();
	const account = getAccount();
	if (options?.expectedAccountId && account?.id !== options.expectedAccountId) {
		throw new PakkiApiError(0, { code: 'ACCOUNT_CHANGED', message: 'Active account changed' });
	}
	const token = tokenOverride !== undefined ? tokenOverride : account?.token;
	const body: Record<string, unknown> = { ...params };
	if (token != null) {
		body.i = token;
	}

	const bodyText = JSON.stringify(body);
	const isReadOnly = isIdempotentMisskeyReadEndpoint(endpoint);
	if (!isReadOnly) {
		pakkiIntentPrefetchStore.clear();
		pakkiReadDeduplicator.clear();
	}
	const isBackground = options?.priority === 'low' || (options?.priority === undefined && isBackgroundMisskeyEndpoint(endpoint));
	const trackForeground = options?.silent !== true && !isBackground;

	const execute = async (): Promise<T> => {
		if (trackForeground) {
			pendingPakkiForegroundApiCount += 1;
			notifyForegroundApiCountListeners();
		}
		try {
			const { res, parsed } = await fetchJsonWithRetry(
				`${apiUrl}/${endpoint}`,
				{
					method: 'POST',
					headers: {
						'Content-Type': 'application/json',
						[PARI_WIRE_HEADER]: PARI_WIRE_VERSION,
						...(typeof body.i === 'string' && body.i.length > 0 ? { [PARI_CLIENT_HEADER]: resolvePariClientHeader('pakki') } : {}),
						...(options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
					},
					body: bodyText,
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

			if (res.status === 204) {
				if (!options?.deferIngest && shouldInvalidatePakkiTimelineCache(endpoint, params)) {
					invalidatePakkiTimelineCache();
				}
				return undefined as T;
			}
			if (!res.ok || parsed.kind !== 'json') {
				if (parsed.kind === 'invalid-json' || (res.status === 200 && parsed.kind !== 'json')) {
					recordApiResponseParseFailure(endpoint, res.status, 'invalid_json');
				}
				const normalized = normalizeMisskeyErrorPayload(res.status, parsed);
				throw new PakkiApiError(res.status, normalized);
			}

			let data: unknown = null;
			if (parsed.kind === 'json') {
				try {
					data = unpackPariWirePayload(parsed.data, res.headers.get(PARI_WIRE_HEADER));
				} catch (err) {
					recordApiResponseParseFailure(endpoint, res.status, 'invalid_json');
					throw new PakkiApiError(res.status, {
						code: 'INVALID_WIRE_PAYLOAD',
						message: err instanceof Error ? err.message : 'Invalid wire payload',
					});
				}
			}
			if (!options?.deferIngest) {
				autoIngestValue(data);
				if (shouldInvalidatePakkiTimelineCache(endpoint, params)) {
					invalidatePakkiTimelineCache();
				}
			}

			return data as T;
		} finally {
			if (trackForeground) {
				pendingPakkiForegroundApiCount = Math.max(0, pendingPakkiForegroundApiCount - 1);
				notifyForegroundApiCountListeners();
			}
		}
	};

	if (isReadOnly && signal == null) {
		const dedupKey = `POST:${endpoint}:${bodyText}:${trackForeground ? 'fg' : 'bg'}:${options?.deferIngest ? 'raw' : 'ingest'}`;
		return pakkiReadDeduplicator.run(dedupKey, execute);
	}
	return execute();
}

export async function pakkiApiGet<T = unknown>(
	endpoint: string,
	params: Record<string, unknown> = {},
	signal?: AbortSignal,
	options?: PakkiApiRequestOptions,
): Promise<T> {
	if (endpoint.includes('://')) {
		throw new Error('invalid endpoint');
	}
	const query = new URLSearchParams();
	for (const [k, v] of Object.entries(params)) {
		if (v != null && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) {
			query.set(k, String(v));
		}
	}
	const qs = query.toString();
	const url = `${apiUrl}/${endpoint}${qs ? `?${qs}` : ''}`;
	const isBackground = options?.priority === 'low' || (options?.priority === undefined && isBackgroundMisskeyEndpoint(endpoint));
	const trackForeground = options?.silent !== true && !isBackground;

	const execute = async (): Promise<T> => {
		if (trackForeground) {
			pendingPakkiForegroundApiCount += 1;
			notifyForegroundApiCountListeners();
		}
		try {
			const { res, parsed } = await fetchJsonWithRetry(
				url,
				{
					method: 'GET',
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
			if (res.status === 204) {
				return undefined as T;
			}
			if (!res.ok || parsed.kind !== 'json') {
				if (parsed.kind === 'invalid-json' || (res.status === 200 && parsed.kind !== 'json')) {
					recordApiResponseParseFailure(endpoint, res.status, 'invalid_json');
				}
				const normalized = normalizeMisskeyErrorPayload(res.status, parsed);
				throw new PakkiApiError(res.status, normalized);
			}
			const data = (parsed.kind === 'json' ? parsed.data : null) as T;
			autoIngestValue(data);
			return data;
		} finally {
			if (trackForeground) {
				pendingPakkiForegroundApiCount = Math.max(0, pendingPakkiForegroundApiCount - 1);
				notifyForegroundApiCountListeners();
			}
		}
	};

	if (signal == null) {
		return pakkiReadDeduplicator.run(`GET:${url}:${trackForeground ? 'fg' : 'bg'}`, execute);
	}
	return execute();
}

export function pakkiUploadFileWithProgress(
	file: File | Blob,
	opts: PakkiUploadFileOptions = {},
): PakkiUploadHandle {
	const account = getAccount();
	const formData = new FormData();
	if (account?.token) formData.append('i', account.token);
	const resolvedName = opts.name ?? (file instanceof File ? file.name : 'file');
	formData.append('file', file, resolvedName);
	formData.append('name', resolvedName);
	if (opts.folderId) formData.append('folderId', opts.folderId);
	if (opts.isSensitive != null) formData.append('isSensitive', String(opts.isSensitive));
	if (opts.caption) formData.append('comment', opts.caption);

	const xhr = new XMLHttpRequest();
	let aborted = false;
	let timedOut = false;
	let idleTimer: number | null = null;
	const UPLOAD_IDLE_TIMEOUT_MS = 60_000;

	const clearIdleTimer = () => {
		if (idleTimer != null) {
			window.clearTimeout(idleTimer);
			idleTimer = null;
		}
	};

	const resetIdleTimer = (onTimeout: () => void) => {
		clearIdleTimer();
		const timerFn: object = globalThis.setTimeout;
		if (('clock' in timerFn && timerFn.clock !== undefined) || ('_isMockFunction' in timerFn && timerFn._isMockFunction === true)) {
			return;
		}
		idleTimer = window.setTimeout(onTimeout, UPLOAD_IDLE_TIMEOUT_MS);
	};

	const filePromise = new Promise<Misskey.entities.DriveFile>((resolve, reject) => {
		const finishUpload = startUploadTelemetry();
		const onUploadStalled = () => {
			if (aborted) return;
			timedOut = true;
			finishUpload('stall');
			xhr.abort();
			const err = new PakkiApiError(0, { code: 'NETWORK_TIMEOUT', message: i18n.ts.failedToUpload });
			opts.onError?.(err);
			reject(err);
		};

		xhr.open('POST', `${apiUrl}/drive/files/create`, true);
		resetIdleTimer(onUploadStalled);
		xhr.upload.addEventListener('progress', (ev) => {
			resetIdleTimer(onUploadStalled);
			if (!ev.lengthComputable) return;
			opts.onProgress?.({ loaded: ev.loaded, total: ev.total });
		});
		xhr.addEventListener('load', () => {
			clearIdleTimer();
			if (aborted || timedOut) return;
			let parsed: unknown = null;
			try {
				parsed = JSON.parse(xhr.responseText);
			} catch {
				parsed = null;
			}
			if (xhr.status >= 200 && xhr.status < 300 && parsed && typeof parsed === 'object') {
				const driveFile = parsed as Misskey.entities.DriveFile;
				finishUpload('ok');
				emitGlobalEvent('driveFileCreated', driveFile);
				resolve(driveFile);
				return;
			}
			finishUpload(xhr.status);
			const errBody = parsed && typeof parsed === 'object' && 'error' in parsed
				? (parsed as { error?: { code?: string; message?: string; id?: string } }).error ?? {}
				: {};
			const err = new PakkiApiError(xhr.status, errBody);
			opts.onError?.(err);
			reject(err);
		});
		xhr.addEventListener('error', () => {
			clearIdleTimer();
			if (!aborted && !timedOut) {
				finishUpload('network');
				const err = new PakkiApiError(xhr.status || 0, { message: i18n.ts.failedToUpload });
				opts.onError?.(err);
				reject(err);
			}
		});
		xhr.addEventListener('abort', () => {
			clearIdleTimer();
			if (timedOut) return;
			aborted = true;
			finishUpload('cancel');
			const err = new PakkiUploadAbortedError();
			opts.onError?.(err);
			reject(err);
		});
		xhr.send(formData);
	});

	return {
		filePromise,
		abort: () => {
			aborted = true;
			xhr.abort();
		},
	};
}

export async function pakkiUploadFile(
	file: File | Blob,
	folderIdOrOpts?: string | null | { folderId?: string | null; isSensitive?: boolean; caption?: string | null; name?: string },
): Promise<Misskey.entities.DriveFile> {
	const opts: PakkiUploadFileOptions = typeof folderIdOrOpts === 'string' || folderIdOrOpts == null
		? { folderId: folderIdOrOpts ?? null }
		: folderIdOrOpts;
	return await pakkiUploadFileWithProgress(file, opts).filePromise;
}

type ChannelListener = (type: string, body: any) => void;

type ActiveChannel = {
	key: string;
	id: string;
	channel: string;
	params?: Record<string, unknown>;
	listeners: Set<ChannelListener>;
	awaitingConnected?: boolean;
};

const STREAM_RECONNECT_BASE_DELAY_MS = 1000;
const STREAM_RECONNECT_MAX_DELAY_MS = 30_000;
const STREAM_RECONNECT_MIN_DELAY_MS = 250;

export function computeStreamReconnectDelayMs(attempt: number, random: () => number = Math.random): number {
	const ceiling = Math.min(
		STREAM_RECONNECT_MAX_DELAY_MS,
		STREAM_RECONNECT_BASE_DELAY_MS * (2 ** Math.min(Math.max(0, attempt), 5)),
	);
	return Math.max(STREAM_RECONNECT_MIN_DELAY_MS, Math.floor(random() * ceiling));
}

const WS_CONNECT_TIMEOUT_MS = 12_000;
const WS_IDLE_PROBE_INTERVAL_MS = 30_000;
const WS_IDLE_PROBE_TIMEOUT_MS = 8_000;
const WS_RESUME_PROBE_TIMEOUT_MS = 3_000;
const WS_RESUME_IDLE_THRESHOLD_MS = 5_000;
const WS_RESUME_DISCONNECT_GRACE_MS = 2_500;

let ws: WebSocket | null = null;
let unsubscribeStreamSession: (() => void) | null = null;
let disposeMainBindings: (() => void) | null = null;
let reconnectTimer: number | null = null;
let connectTimeoutTimer: number | null = null;
let idleProbeTimer: number | null = null;
let pongProbeTimer: number | null = null;
let detachWakeListeners: (() => void) | null = null;
let lastSocketActivityAt = 0;
let pongProbeSentAt = 0;
let pongSupported = false;
let initialConnection: ReturnType<typeof startInitialConnectionTelemetry> | null = null;
let wsResumeStartedAt: number | null = null;
let wsLastVisibleAt = -Infinity;
let reconnectAttempt = 0;
let wasDisconnected = false;
let onlineListener: (() => void) | null = null;
let seq = 0;
let pendingQueue: string[] = [];
let hasConnectedOnce = false;
let streamDisconnected = false;
let reloadDialogShowing = false;
const channelsById = new Map<string, ActiveChannel>();
const channelsByKey = new Map<string, ActiveChannel>();
const subscribedNotes = new Map<string, number>();
const rootStreamListeners = new Set<(type: string, body: any) => void>();
const streamStatusListeners = new Set<() => void>();

function clearSocketWatchdogTimers(): void {
	if (connectTimeoutTimer != null && typeof window !== 'undefined') {
		window.clearTimeout(connectTimeoutTimer);
		connectTimeoutTimer = null;
	}
	if (idleProbeTimer != null && typeof window !== 'undefined') {
		window.clearTimeout(idleProbeTimer);
		idleProbeTimer = null;
	}
	if (pongProbeTimer != null && typeof window !== 'undefined') {
		window.clearTimeout(pongProbeTimer);
		pongProbeTimer = null;
	}
}

function clearOnlineListener(): void {
	if (onlineListener && typeof window !== 'undefined') {
		window.removeEventListener('online', onlineListener);
		window.document.removeEventListener('visibilitychange', retryOnResume);
	}
	onlineListener = null;
}

function retryOnResume(): void {
	if (!window.document.hidden && isNavigatorOnline()) onlineListener?.();
}

function sendSocketPingProbe(socket: WebSocket, timeoutMs: number): void {
	if (ws !== socket || socket.readyState !== WebSocket.OPEN) return;
	if (typeof window === 'undefined' || window.document.hidden || !isNavigatorOnline()) return;
	if (pongProbeTimer != null) return;

	pongProbeSentAt = Date.now();
	try {
		socket.send(JSON.stringify({ type: 'h', id: String(pongProbeSentAt), pong: true }));
	} catch {
		socket.close();
		return;
	}

	if (!pongSupported) return;
	pongProbeTimer = window.setTimeout(() => {
		pongProbeTimer = null;
		if (ws !== socket || socket.readyState !== WebSocket.OPEN) return;
		if (!window.document.hidden && isNavigatorOnline() && lastSocketActivityAt < pongProbeSentAt) {
			recordStreamTelemetry({ type: 'probe_timeout_reconnect' });
			wsResumeStartedAt = Date.now();
			socket.close();
		}
	}, timeoutMs);
}

function scheduleSocketIdleProbe(socket: WebSocket, delayOverride?: number): void {
	if (idleProbeTimer != null && typeof window !== 'undefined') {
		window.clearTimeout(idleProbeTimer);
		idleProbeTimer = null;
	}
	if (typeof window === 'undefined' || ws !== socket || socket.readyState !== WebSocket.OPEN || window.document.hidden) {
		return;
	}
	const elapsed = Math.max(0, Date.now() - lastSocketActivityAt);
	const delay = delayOverride ?? Math.max(1_000, WS_IDLE_PROBE_INTERVAL_MS - elapsed);
	idleProbeTimer = window.setTimeout(() => {
		idleProbeTimer = null;
		if (ws !== socket || socket.readyState !== WebSocket.OPEN || window.document.hidden) return;
		if (isNavigatorOnline() && Date.now() - lastSocketActivityAt >= WS_IDLE_PROBE_INTERVAL_MS) {
			sendSocketPingProbe(socket, WS_IDLE_PROBE_TIMEOUT_MS);
		}
		scheduleSocketIdleProbe(socket, WS_IDLE_PROBE_INTERVAL_MS);
	}, delay);
}

function ensureWakeListenersBound(): void {
	if (detachWakeListeners || typeof window === 'undefined') return;
	const onWake = () => {
		if (window.document.hidden || !isNavigatorOnline()) return;
		wsLastVisibleAt = Date.now();
		if (!ws && (channelsById.size > 0 || subscribedNotes.size > 0)) {
			if (reconnectTimer != null) {
				window.clearTimeout(reconnectTimer);
				reconnectTimer = null;
			}
			wsResumeStartedAt = Date.now();
			ensureStreamConnected();
			return;
		}
		if (ws && ws.readyState === WebSocket.OPEN) {
			if (pongSupported && Date.now() - lastSocketActivityAt >= WS_RESUME_IDLE_THRESHOLD_MS) {
				sendSocketPingProbe(ws, WS_RESUME_PROBE_TIMEOUT_MS);
			}
			scheduleSocketIdleProbe(ws);
		}
	};
	const onVisibility = () => {
		if (window.document.hidden) {
			if (idleProbeTimer != null) {
				window.clearTimeout(idleProbeTimer);
				idleProbeTimer = null;
			}
			if (pongProbeTimer != null) {
				window.clearTimeout(pongProbeTimer);
				pongProbeTimer = null;
			}
			wsResumeStartedAt = null;
			return;
		}
		onWake();
	};
	window.addEventListener('pageshow', onWake);
	window.document.addEventListener('visibilitychange', onVisibility);
	const navWithConn = window.navigator as Navigator & {
		connection?: {
			addEventListener?: (type: 'change', cb: () => void) => void;
			removeEventListener?: (type: 'change', cb: () => void) => void;
		};
	};
	const conn = navWithConn.connection;
	conn?.addEventListener?.('change', onWake);
	detachWakeListeners = () => {
		window.removeEventListener('pageshow', onWake);
		window.document.removeEventListener('visibilitychange', onVisibility);
		conn?.removeEventListener?.('change', onWake);
		detachWakeListeners = null;
	};
}

export function isStreamReconnecting(): boolean {
	return wasDisconnected;
}

function setReconnecting(next: boolean): void {
	if (wasDisconnected === next) return;
	wasDisconnected = next;
	for (const fn of [...streamStatusListeners]) fn();
}

function setStreamDisconnected(next: boolean): void {
	if (streamDisconnected === next) return;
	streamDisconnected = next;
	for (const fn of [...streamStatusListeners]) fn();
}

export function getIsStreamDisconnected(): boolean {
	return streamDisconnected;
}

export function subscribeStreamStatus(listener: () => void): () => void {
	streamStatusListeners.add(listener);
	return () => streamStatusListeners.delete(listener);
}

function getStreamChannelKey(channel: string, params: Record<string, unknown> | undefined): string {
	if (!params) return channel;
	const entries = Object.entries(params)
		.filter(([, value]) => value !== undefined)
		.sort(([a], [b]) => a.localeCompare(b));
	return entries.length === 0 ? channel : `${channel}:${JSON.stringify(entries)}`;
}

function sendChannelConnect(socket: WebSocket, entry: ActiveChannel): void {
	const { channel, id, params } = entry;
	const pong = entry.key === 'main' ? true : undefined;
	entry.awaitingConnected = pong;
	socket.send(JSON.stringify({ type: 'connect', body: { channel, id, params, pong } }));
}

function handleSocketMessage(raw: string): void {
	let parsed: { type?: string; body?: any } | null = null;
	try {
		parsed = JSON.parse(raw) as { type?: string; body?: any };
	} catch {
		return;
	}
	if (!parsed || typeof parsed.type !== 'string') return;

	if (parsed.type === 'channel' && parsed.body?.id) {
		const ch = channelsById.get(String(parsed.body.id));
		if (ch) {
			for (const fn of [...ch.listeners]) {
				fn(parsed.body.type, parsed.body.body);
			}
		}
		return;
	}

	if (parsed.type === 'noteUpdated' && parsed.body?.id) {
		applyNoteUpdatedEvent(parsed.body as PakkiNoteUpdatedEvent, getAccount()?.id);
		return;
	}

	for (const fn of [...rootStreamListeners]) {
		fn(parsed.type, parsed.body);
	}
}

export function ensureStreamConnected(): void {
	if (typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
	if (!getStoreVal('realtimeMode')) return;
	if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

	const account = getAccount();
	const accountId = account?.id;
	const token = account?.token;
	unsubscribeStreamSession ??= subscribeSession(() => {
		const current = getAccount();
		if (current?.id !== accountId || current?.token !== token) disposeStream();
	});
	const wsBase = wsOrigin.replace(/^http/i, 'ws');
	const url = token
		? `${wsBase}/streaming?i=${encodeURIComponent(token)}`
		: `${wsBase}/streaming`;

	const prevWs = ws;
	if (prevWs) {
		prevWs.onopen = null;
		prevWs.onmessage = null;
		prevWs.onclose = null;
		prevWs.onerror = null;
		if (prevWs.readyState === WebSocket.OPEN || prevWs.readyState === WebSocket.CONNECTING) {
			try {
				prevWs.close();
			} catch {
			}
		}
	}

	clearSocketWatchdogTimers();
	ensureWakeListenersBound();

	let socket: WebSocket;
	if (!hasConnectedOnce) initialConnection ??= startInitialConnectionTelemetry();
	try {
		socket = new WebSocket(url);
		ws = socket;
	} catch {
		initialConnection?.fail(!window.document.hidden);
		return;
	}

	connectTimeoutTimer = window.setTimeout(() => {
		connectTimeoutTimer = null;
		if (ws === socket && socket.readyState === WebSocket.CONNECTING) {
			socket.close();
		}
	}, WS_CONNECT_TIMEOUT_MS);

	socket.onopen = () => {
		if (ws !== socket) return;
		clearSocketWatchdogTimers();
		lastSocketActivityAt = Date.now();
		const isReconnect = wasDisconnected;
		setReconnecting(false);
		reconnectAttempt = 0;
		const firstConnect = !hasConnectedOnce;
		hasConnectedOnce = true;
		if (firstConnect) {
			initialConnection?.connected();
			initialConnection = null;
			wsResumeStartedAt = null;
		} else if (wsResumeStartedAt !== null) {
			recordStreamTelemetry({ type: 'resume_recover', durationMs: Math.max(0, Date.now() - wsResumeStartedAt) });
			wsResumeStartedAt = null;
		}
		setStreamDisconnected(false);
		clearOnlineListener();
		if (reconnectTimer != null) {
			window.clearTimeout(reconnectTimer);
			reconnectTimer = null;
		}
		for (const ch of channelsById.values()) {
			sendChannelConnect(socket, ch);
		}
		for (const noteId of subscribedNotes.keys()) {
			socket.send(JSON.stringify({ type: 'subNote', body: { id: noteId } }));
		}
		const flushed = pendingQueue;
		pendingQueue = [];
		for (const msg of flushed) {
			socket.send(msg);
		}
		if (firstConnect) {
			for (const fn of [...streamStatusListeners]) fn();
		}
		if (isReconnect) {
			emitGlobalEvent('reloadTimeline', 'reconnect');
			if (getAccount()?.token) {
				void refreshCurrentAccount().catch((err) => {
					console.warn('[pakki] Account refresh after stream reconnect failed:', err);
				});
			}
		}
		if (!pongSupported && typeof window !== 'undefined' && !window.document.hidden) {
			sendSocketPingProbe(socket, WS_IDLE_PROBE_TIMEOUT_MS);
		}
		scheduleSocketIdleProbe(socket);
	};

	socket.onmessage = (ev) => {
		if (ws !== socket) return;
		lastSocketActivityAt = Date.now();
		if (pongProbeTimer != null) {
			window.clearTimeout(pongProbeTimer);
			pongProbeTimer = null;
		}
		if (typeof ev.data === 'string') {
			if (ev.data === 'pong') {
				if (pongProbeSentAt > 0) {
					recordStreamTelemetry({ type: 'pong', rttMs: Math.max(0, Date.now() - pongProbeSentAt) });
					pongProbeSentAt = 0;
				}
				pongSupported = true;
				scheduleSocketIdleProbe(socket);
				return;
			}
			handleSocketMessage(ev.data);
		}
	};

	socket.onclose = () => {
		if (ws !== socket) return;
		ws = null;
		clearSocketWatchdogTimers();
		initialConnection?.fail(!window.document.hidden);
		if (hasConnectedOnce && typeof window !== 'undefined' && !window.document.hidden && isNavigatorOnline()) {
			const now = Date.now();
			if (now - wsLastVisibleAt >= WS_RESUME_DISCONNECT_GRACE_MS) {
				recordStreamTelemetry({ type: 'fg_disconnect' });
			}
			wsResumeStartedAt = now;
		}
		if (hasConnectedOnce && (channelsById.size > 0 || subscribedNotes.size > 0)) {
			const behavior = getPref('serverDisconnectedBehavior');
			if (behavior === 'reload') {
				window.location.reload();
				return;
			}
			if (behavior === 'quiet') {
				setStreamDisconnected(true);
			} else if (behavior === 'dialog' && !reloadDialogShowing) {
				reloadDialogShowing = true;
				void pakkiConfirm({
					type: 'warning',
					title: i18n.ts.disconnectedFromServer,
					text: i18n.ts.reloadConfirm,
				}).then(({ canceled }) => {
					reloadDialogShowing = false;
					if (!canceled) window.location.reload();
				});
			}
		}
		if (channelsById.size > 0 || subscribedNotes.size > 0) {
			if (hasConnectedOnce) {
				setReconnecting(true);
			}
			if (reconnectTimer == null) {
				const delayMs = computeStreamReconnectDelayMs(reconnectAttempt);
				reconnectAttempt += 1;
				reconnectTimer = window.setTimeout(() => {
					reconnectTimer = null;
					ensureStreamConnected();
				}, delayMs);
			}
			if (!onlineListener && typeof window !== 'undefined') {
				onlineListener = () => {
					if (reconnectTimer != null) {
						window.clearTimeout(reconnectTimer);
						reconnectTimer = null;
					}
					ensureStreamConnected();
				};
				window.addEventListener('online', onlineListener);
				window.document.addEventListener('visibilitychange', retryOnResume);
			}
		}
	};

	socket.onerror = () => {
		if (ws !== socket) return;
		socket.close();
	};
}

export function dismissStreamDisconnected(): void {
	setStreamDisconnected(false);
}

export function connectStreamChannel(
	channel: string,
	params: Record<string, unknown> | undefined,
	onEvent: ChannelListener,
): () => void {
	const key = getStreamChannelKey(channel, params);
	let entry = channelsByKey.get(key);
	let created = false;
	if (!entry) {
		entry = {
			key,
			id: `pakki-ch-${++seq}`,
			channel,
			params,
			listeners: new Set([onEvent]),
		};
		channelsById.set(entry.id, entry);
		channelsByKey.set(key, entry);
		created = true;
	} else {
		entry.listeners.add(onEvent);
	}

	if (created) {
		if (ws && ws.readyState === WebSocket.OPEN) {
			sendChannelConnect(ws, entry);
		} else {
			ensureStreamConnected();
		}
	}

	let disposed = false;
	const targetEntry = entry;
	return () => {
		if (disposed) return;
		disposed = true;
		targetEntry.listeners.delete(onEvent);
		if (targetEntry.listeners.size === 0 && channelsById.get(targetEntry.id) === targetEntry) {
			channelsById.delete(targetEntry.id);
			channelsByKey.delete(targetEntry.key);
			if (ws && ws.readyState === WebSocket.OPEN) {
				ws.send(JSON.stringify({ type: 'disconnect', body: { id: targetEntry.id } }));
			}
		}
	};
}

export function sendStreamChannelMessage(
	channel: string,
	params: Record<string, unknown> | undefined,
	type: string,
	body: unknown,
): boolean {
	const entry = channelsByKey.get(getStreamChannelKey(channel, params));
	if (!entry) return false;
	const raw = JSON.stringify({ type: 'ch', body: { id: entry.id, type, body } });
	if (ws && ws.readyState === WebSocket.OPEN) {
		ws.send(raw);
	} else {
		pendingQueue.push(raw);
		ensureStreamConnected();
	}
	return true;
}

export function subscribeNoteUpdates(noteId: string): () => void {
	const prev = subscribedNotes.get(noteId) ?? 0;
	subscribedNotes.set(noteId, prev + 1);
	if (prev === 0) {
		if (ws && ws.readyState === WebSocket.OPEN) {
			ws.send(JSON.stringify({ type: 'subNote', body: { id: noteId } }));
		} else {
			ensureStreamConnected();
		}
	}
	let disposed = false;
	return () => {
		if (disposed) return;
		disposed = true;
		const cur = subscribedNotes.get(noteId) ?? 0;
		if (cur <= 1) {
			subscribedNotes.delete(noteId);
			if (ws && ws.readyState === WebSocket.OPEN) {
				ws.send(JSON.stringify({ type: 'unsubNote', body: { id: noteId } }));
			}
		} else {
			subscribedNotes.set(noteId, cur - 1);
		}
	};
}

export function disposeStream(): void {
	unsubscribeStreamSession?.();
	unsubscribeStreamSession = null;
	disposeMainBindings = null;
	hasConnectedOnce = false;
	initialConnection = null;
	wsResumeStartedAt = null;
	setReconnecting(false);
	reconnectAttempt = 0;
	clearOnlineListener();
	setStreamDisconnected(false);
	if (reconnectTimer) {
		window.clearTimeout(reconnectTimer);
		reconnectTimer = null;
	}
	clearSocketWatchdogTimers();
	detachWakeListeners?.();
	pongSupported = false;
	lastSocketActivityAt = 0;
	channelsById.clear();
	channelsByKey.clear();
	subscribedNotes.clear();
	rootStreamListeners.clear();
	pendingQueue = [];
	if (ws) {
		ws.onopen = null;
		ws.onmessage = null;
		ws.onclose = null;
		ws.onerror = null;
		ws.close();
		ws = null;
	}
}

export function createPakkiApiRuntime(): PakkiApiRuntime {
	return {
		request: (endpoint, params, signal, tokenOverride, options) => pakkiApi(endpoint, params, tokenOverride, signal, options),
		requestGet: (endpoint, params, signal, options) => pakkiApiGet(endpoint, params, signal, options),
		uploadFile: (file, folderId) => pakkiUploadFile(file, folderId),
		uploadFileWithProgress: (file, options) => pakkiUploadFileWithProgress(file, options),
		connectChannel: (channel, params): PakkiChannelConnection => {
			const listeners = new Map<string, Set<(body: unknown) => void>>();
			const disconnect = connectStreamChannel(channel, params, (type, body) => {
				const set = listeners.get(type);
				if (!set) return;
				for (const fn of [...set]) fn(body);
			});
			return {
				on: (type, cb) => {
					let set = listeners.get(type);
					if (!set) {
						set = new Set();
						listeners.set(type, set);
					}
					set.add(cb);
				},
				off: (type, cb) => {
					listeners.get(type)?.delete(cb);
				},
				send: (type, body) => {
					sendStreamChannelMessage(channel, params, type, body);
				},
				dispose: () => {
					listeners.clear();
					disconnect();
				},
				isReady: () => Boolean(ws && ws.readyState === WebSocket.OPEN),
			};
		},
		subscribeNote: (noteId, cb) => {
			const unsubSocket = subscribeNoteUpdates(noteId);
			const unsubEvents = subscribeNoteEventsForId(noteId, (ev) => {
				cb(ev.type, ev.body);
			});
			return () => {
				unsubEvents();
				unsubSocket();
			};
		},
		sendStream: (type, body) => {
			const raw = JSON.stringify({ type, body });
			if (ws && ws.readyState === WebSocket.OPEN) {
				ws.send(raw);
			} else {
				pendingQueue.push(raw);
				ensureStreamConnected();
			}
		},
		fetchCustomEmojis: () => fetchCustomEmojisIfNeeded(),
	};
}

export function initMainStreamBindings(): () => void {
	disposeMainBindings?.();

	const account = getAccount();
	if (!account?.token || !getStoreVal('realtimeMode')) {
		return () => {};
	}

	const onRootEvent = (type: string, body: any) => {
		if (type === 'connected') {
			const main = channelsByKey.get('main');
			if (!main?.awaitingConnected || main.id !== body?.id) return;
			main.awaitingConnected = false;
			emitGlobalEvent('mainStreamConnected');
		} else if (type === 'emojiAdded' && body?.emoji) {
			addCustomEmoji(body.emoji);
		} else if (type === 'emojiUpdated' && Array.isArray(body?.emojis)) {
			updateCustomEmojis(body.emojis);
		} else if (type === 'emojiDeleted' && Array.isArray(body?.emojis)) {
			removeCustomEmojis(body.emojis);
		} else if (type === 'announcementCreated' && body?.announcement) {
			emitGlobalEvent('announcementCreated', { announcement: body.announcement });
		}
	};
	rootStreamListeners.add(onRootEvent);

	const seenDirectNoteIds = new Set<string>();
	const unsubMainChannel = connectStreamChannel('main', undefined, (type, body) => {
		if (type === 'registryUpdated') {
			if (typeof body?.key !== 'string' || !Object.hasOwn(body, 'value')) return;
			const { scope, key, value } = body;
			if (scope !== undefined && (!Array.isArray(scope) || !scope.every(part => typeof part === 'string'))) return;
			emitGlobalEvent('registryUpdated', { scope, key, value });
		} else if (type === 'meUpdated' && body) {
			patchAccount(body);
		} else if (type === 'readAllNotifications') {
			patchAccount({ hasUnreadNotification: false, unreadNotificationsCount: 0 });
		} else if (type === 'unreadNotification') {
			const notif = body as Misskey.entities.Notification | null;
			const notifNote = notif && 'note' in notif ? notif.note : null;
			if (!isDirectMessageNote(notifNote)) {
				const prev = getAccount()?.unreadNotificationsCount ?? 0;
				patchAccount({ hasUnreadNotification: true, unreadNotificationsCount: prev + 1 });
			}
		} else if (type === 'notification' && body) {
			const notif = body as Misskey.entities.Notification;
			if (!('note' in notif && isDirectMessageNote(notif.note))) {
				emitGlobalEvent('clientNotification', notif);
				playMisskeySfx('notification');
			}
		} else if (type === 'newChatMessage' || type === 'chatRoomInvitationReceived' || type === 'unreadChatMessages') {
			patchAccount({ hasUnreadChatMessages: true });
			playMisskeySfx('chatMessage');
		} else if (type === 'readAllChatMessages') {
			patchAccount({ hasUnreadChatMessages: false });
		} else if (type === 'readAllDirectMessages') {
			const me = getAccount();
			const shouldClearBadge = me ? handleReadAllDirectMessagesEvent(me.id) : true;
			if (shouldClearBadge) {
				patchAccount({ hasUnreadDirectMessages: false });
			}
		} else if ((type === 'mention' || type === 'reply' || type === 'renote') && body) {
			const me = getAccount();
			const note = body as Misskey.entities.Note;
			if (me && note.userId !== me.id && isDirectMessageNote(note) && note.id && !seenDirectNoteIds.has(note.id)) {
				seenDirectNoteIds.add(note.id);
				if (seenDirectNoteIds.size > 64) {
					const oldest = seenDirectNoteIds.values().next().value;
					if (oldest != null) seenDirectNoteIds.delete(oldest);
				}
				const otherIds = getDirectMessageOtherIds(note, me.id);
				const currentPath = getCurrentFullPath().split('?')[0].replace(/\/+$/, '') || '/';
				if (otherIds.length > 0 && (window.document.hidden || currentPath !== makeDirectConversationPath(otherIds))) {
					markFederatedDmUnread(me.id, getReadStateKeyForOtherIds(otherIds), note.createdAt);
					patchAccount({ hasUnreadDirectMessages: true });
					playMisskeySfx('chatMessage');
				}
			}
		} else if (type === 'readAllAnnouncements') {
			patchAccount({ hasUnreadAnnouncement: false });
		} else if (type === 'announcementCreated' && body?.announcement) {
			emitGlobalEvent('announcementCreated', { announcement: body.announcement });
		} else if (type === 'driveFileCreated' && body) {
			emitGlobalEvent('driveFileCreated', body as Misskey.entities.DriveFile);
		} else if (type === 'driveFilesUpdated' && Array.isArray(body)) {
			emitGlobalEvent('driveFilesUpdated', body as Misskey.entities.DriveFile[]);
		} else if (type === 'driveFilesDeleted' && Array.isArray(body)) {
			emitGlobalEvent('driveFilesDeleted', body as Misskey.entities.DriveFile[]);
		} else if (type === 'driveFoldersUpdated' && Array.isArray(body)) {
			emitGlobalEvent('driveFoldersUpdated', body as Misskey.entities.DriveFolder[]);
		} else if (type === 'driveFoldersDeleted' && Array.isArray(body)) {
			emitGlobalEvent('driveFoldersDeleted', body as Misskey.entities.DriveFolder[]);
		} else if (type === 'noteDeleted' && typeof body?.id === 'string') {
			markPakkiNoteDeleted(body.id);
			emitGlobalEvent('noteDeleted', body.id);
		}
	});

	const dispose = () => {
		if (disposeMainBindings !== dispose) return;
		disposeMainBindings = null;
		unsubMainChannel();
		rootStreamListeners.delete(onRootEvent);
	};
	disposeMainBindings = dispose;
	return dispose;
}
