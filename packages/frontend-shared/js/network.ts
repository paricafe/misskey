/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	recordApiDedupSaved,
	recordApiTelemetry,
	recordChunkTelemetry,
} from './telemetry/index.js';
import type { ApiRetryReason } from './telemetry/protocol.js';

export const DEFAULT_API_TIMEOUT_MS = 20_000;
export const SLOW_API_TIMEOUT_MS = 35_000;
export const BACKGROUND_API_TIMEOUT_MS = 15_000;
export const BOOT_CHECK_TIMEOUT_MS = 8_000;
export const CHUNK_IMPORT_TIMEOUT_MS = 25_000;

const IDEMPOTENT_FAST_TIMEOUT_STEPS_MS = [4_500, 6_000, 8_000, 10_000] as const;
const PERSISTENT_BACKOFF_STEPS_MS = [400, 1_200, 3_000, 8_000, 20_000, 60_000] as const;

export function generateIdempotencyKey(): string {
	if (typeof globalThis.crypto !== 'undefined') {
		if (typeof globalThis.crypto.randomUUID === 'function') {
			return globalThis.crypto.randomUUID();
		}
		if (typeof globalThis.crypto.getRandomValues === 'function') {
			const bytes = new Uint8Array(16);
			globalThis.crypto.getRandomValues(bytes);
			let hex = '';
			for (const b of bytes) {
				hex += b.toString(16).padStart(2, '0');
			}
			return `mk-${hex}`;
		}
	}
	return `mk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function canonicalizeSubmissionPayload(value: unknown): unknown {
	if (value === null || typeof value !== 'object') {
		return value;
	}
	if (Array.isArray(value)) {
		return value.map((item) => (item === undefined ? null : canonicalizeSubmissionPayload(item)));
	}
	const obj = value as Record<string, unknown>;
	const sorted: Record<string, unknown> = {};
	for (const k of Object.keys(obj).sort()) {
		const v = obj[k];
		if (v !== undefined) {
			sorted[k] = canonicalizeSubmissionPayload(v);
		}
	}
	return sorted;
}

export function buildSubmissionIdempotencyFingerprint(
	endpoint: string,
	payload: Record<string, unknown>,
	scopeKey = '',
): string {
	const sanitized: Record<string, unknown> = {};
	for (const k of Object.keys(payload).sort()) {
		if (k === 'i') continue;
		const v = payload[k];
		if (v !== undefined) {
			sanitized[k] = canonicalizeSubmissionPayload(v);
		}
	}
	return `${scopeKey}\0${endpoint}\0${JSON.stringify(sanitized)}`;
}

export function isIdempotencyKeyTerminalError(error: unknown): boolean {
	if (!error || typeof error !== 'object' || !('code' in error)) return false;
	const code = (error as { code?: unknown }).code;
	return code === 'IDEMPOTENCY_KEY_CONFLICT' || code === 'INVALID_IDEMPOTENCY_KEY';
}

export type ResolvedIdempotentSubmission<TPayload extends Record<string, unknown>> = {
	idempotencyKey: string;
	payload: TPayload;
};

export type SubmissionIdempotencyTracker = {
	resolveKey: (endpoint: string, payload: Record<string, unknown>, scopeKey?: string) => string;
	resolveSubmission: <TPayload extends Record<string, unknown>>(
		endpoint: string,
		payload: TPayload,
		scopeKey?: string,
		intentPayload?: Record<string, unknown>,
	) => ResolvedIdempotentSubmission<TPayload>;
	reset: () => void;
};

export function createSubmissionIdempotencyTracker(
	keyFactory: () => string = generateIdempotencyKey,
): SubmissionIdempotencyTracker {
	let active: { fingerprint: string; key: string; payload: Record<string, unknown> } | null = null;
	return {
		resolveKey(endpoint: string, payload: Record<string, unknown>, scopeKey = ''): string {
			return this.resolveSubmission(endpoint, payload, scopeKey).idempotencyKey;
		},
		resolveSubmission<TPayload extends Record<string, unknown>>(
			endpoint: string,
			payload: TPayload,
			scopeKey = '',
			intentPayload?: Record<string, unknown>,
		): ResolvedIdempotentSubmission<TPayload> {
			const fingerprint = buildSubmissionIdempotencyFingerprint(endpoint, intentPayload ?? payload, scopeKey);
			if (active && active.fingerprint === fingerprint) {
				return {
					idempotencyKey: active.key,
					payload: active.payload as TPayload,
				};
			}
			const key = keyFactory();
			const frozenPayload = { ...payload };
			active = { fingerprint, key, payload: frozenPayload };
			return {
				idempotencyKey: key,
				payload: frozenPayload,
			};
		},
		reset(): void {
			active = null;
		},
	};
}

export function resolveIdempotentAttemptTimeoutMs(attempt: number): number {
	const idx = Math.max(0, Math.min(IDEMPOTENT_FAST_TIMEOUT_STEPS_MS.length - 1, Math.trunc(attempt)));
	return IDEMPOTENT_FAST_TIMEOUT_STEPS_MS[idx] ?? 10_000;
}

export function computePersistentBackoffMs(
	attempt: number,
	random: () => number = Math.random,
): number {
	const idx = Math.max(0, Math.min(PERSISTENT_BACKOFF_STEPS_MS.length - 1, Math.trunc(attempt)));
	const base = PERSISTENT_BACKOFF_STEPS_MS[idx] ?? 60_000;
	const factor = 0.8 + Math.min(1, Math.max(0, random())) * 0.4;
	return Math.max(200, Math.round(base * factor));
}

export class NetworkTimeoutError extends Error {
	public readonly code = 'NETWORK_TIMEOUT';
	public readonly isNetworkTimeout = true;
	public readonly timeoutMs: number;

	constructor(timeoutMs: number, label = 'Request') {
		super(`${label} timed out after ${timeoutMs}ms`);
		this.name = 'NetworkTimeoutError';
		this.timeoutMs = timeoutMs;
	}
}

export function isNetworkTimeoutError(error: unknown): error is NetworkTimeoutError {
	return Boolean(
		error
		&& typeof error === 'object'
		&& 'isNetworkTimeout' in error
		&& error.isNetworkTimeout === true,
	);
}

export class ResponseStreamReadError extends Error {
	public readonly code = 'RESPONSE_STREAM_READ_ERROR';
	public readonly isResponseStreamReadError = true;

	constructor(cause?: unknown) {
		const causeMsg = cause instanceof Error ? cause.message : String(cause ?? 'Response body stream interrupted');
		super(causeMsg || 'Response body stream interrupted', cause !== undefined ? { cause } : undefined);
		this.name = 'ResponseStreamReadError';
	}
}

export function isResponseStreamReadError(error: unknown): error is ResponseStreamReadError {
	return Boolean(
		error
		&& typeof error === 'object'
		&& 'isResponseStreamReadError' in error
		&& error.isResponseStreamReadError === true,
	);
}

const IDEMPOTENT_READ_ENDPOINTS: Record<string, true> = {
	'announcements': true,
	'announcements/show': true,
	'antennas/list': true,
	'antennas/notes': true,
	'antennas/show': true,
	'channels/featured': true,
	'channels/followed': true,
	'channels/owned': true,
	'channels/search': true,
	'channels/show': true,
	'channels/timeline': true,
	'chat/history': true,
	'chat/history-combined': true,
	'chat/messages/room-timeline': true,
	'chat/messages/show': true,
	'chat/messages/user-timeline': true,
	'chat/rooms/joining': true,
	'chat/rooms/owned': true,
	'chat/rooms/show': true,
	'clips/list': true,
	'clips/my-favorites': true,
	'clips/notes': true,
	'clips/show': true,
	'drive': true,
	'drive/files': true,
	'drive/files/attached-notes': true,
	'drive/files/check-existence': true,
	'drive/files/find': true,
	'drive/files/show': true,
	'drive/folders': true,
	'drive/folders/find': true,
	'drive/folders/show': true,
	'drive/stream': true,
	'emoji': true,
	'emojis': true,
	'endpoints': true,
	'federation/followers': true,
	'federation/following': true,
	'federation/instances': true,
	'federation/show-instance': true,
	'federation/stats': true,
	'federation/users': true,
	'flash/featured': true,
	'flash/my': true,
	'flash/my-likes': true,
	'flash/show': true,
	'gallery/featured': true,
	'gallery/popular': true,
	'gallery/posts': true,
	'gallery/posts/show': true,
	'hashtags/list': true,
	'hashtags/search': true,
	'hashtags/show': true,
	'hashtags/trend': true,
	'hashtags/users': true,
	'i': true,
	'i/authorized-apps': true,
	'i/favorites': true,
	'i/gallery/likes': true,
	'i/notifications': true,
	'i/notifications-grouped': true,
	'i/page-likes': true,
	'i/registry/get': true,
	'i/registry/get-all': true,
	'i/registry/get-all-bulk': true,
	'i/registry/get-detail': true,
	'i/registry/keys': true,
	'i/registry/keys-with-type': true,
	'i/registry/scopes-with-domain': true,
	'i/webhooks/list': true,
	'meta': true,
	'notes/children': true,
	'notes/clips': true,
	'notes/conversation': true,
	'notes/detail': true,
	'notes/featured': true,
	'notes/global-timeline': true,
	'notes/hybrid-timeline': true,
	'notes/local-timeline': true,
	'notes/mentions': true,
	'notes/polls/recommendation': true,
	'notes/reactions': true,
	'notes/renotes': true,
	'notes/replies': true,
	'notes/search': true,
	'notes/search-by-tag': true,
	'notes/show': true,
	'notes/timeline': true,
	'notes/user-list-timeline': true,
	'pages/featured': true,
	'pages/show': true,
	'ping': true,
	'pinned-users': true,
	'retention': true,
	'reversi/games': true,
	'reversi/invitations': true,
	'reversi/show-game': true,
	'roles/list': true,
	'roles/notes': true,
	'roles/show': true,
	'roles/users': true,
	'server-info': true,
	'stats': true,
	'users/achievements': true,
	'users/clips': true,
	'users/detail': true,
	'users/featured-notes': true,
	'users/flashs': true,
	'users/followers': true,
	'users/following': true,
	'users/gallery/posts': true,
	'users/get-frequently-replied-users': true,
	'users/lists/list': true,
	'users/lists/show': true,
	'users/notes': true,
	'users/pages': true,
	'users/reactions': true,
	'users/recommendation': true,
	'users/search': true,
	'users/search-by-username-and-host': true,
	'users/show': true,
};

const BACKGROUND_ENDPOINTS: Record<string, true> = {
	'emojis': true,
	'i/claim-achievement': true,
	'i/registry/get-all': true,
	'i/registry/get-all-bulk': true,
	'i/registry/keys': true,
};

export function isIdempotentMisskeyReadEndpoint(endpoint: string): boolean {
	return Object.hasOwn(IDEMPOTENT_READ_ENDPOINTS, endpoint) || endpoint.startsWith('charts/');
}

export function isBackgroundMisskeyEndpoint(endpoint: string): boolean {
	return Object.hasOwn(BACKGROUND_ENDPOINTS, endpoint);
}

export function resolveMisskeyApiTimeoutMs(endpoint: string): number {
	if (
		endpoint.startsWith('federation/')
		|| endpoint.startsWith('notes/search')
		|| endpoint.startsWith('users/search')
		|| endpoint.startsWith('admin/')
	) {
		return SLOW_API_TIMEOUT_MS;
	}
	if (Object.hasOwn(BACKGROUND_ENDPOINTS, endpoint)) {
		return BACKGROUND_API_TIMEOUT_MS;
	}
	return DEFAULT_API_TIMEOUT_MS;
}

export function isNavigatorOnline(): boolean {
	if (typeof navigator === 'undefined' || typeof navigator.onLine !== 'boolean') {
		return true;
	}
	return navigator.onLine;
}

export function isTransientProxyStatus(status: number): boolean {
	return (
		status === 408
		|| status === 425
		|| status === 502
		|| status === 503
		|| status === 504
		|| (status >= 520 && status <= 527)
	);
}

function isFakeTimerActive(): boolean {
	const timerFn: object = globalThis.setTimeout;
	return (
		('clock' in timerFn && timerFn.clock !== undefined)
		|| ('_isMockFunction' in timerFn && timerFn._isMockFunction === true)
	);
}

export function isTransientFetchFailure(error: unknown, externalSignal?: AbortSignal): boolean {
	if (externalSignal?.aborted) return false;
	if (!isNavigatorOnline()) return false;
	if (isNetworkTimeoutError(error) || isResponseStreamReadError(error)) return true;
	if (error instanceof TypeError) return true;
	if (error && typeof error === 'object' && 'name' in error) {
		const name = String(error.name);
		if (name === 'AbortError') return false;
		if (name === 'TypeError' || name === 'NetworkError') return true;
	}
	return false;
}

export type ExtendedRequestInit = RequestInit & {
	priority?: 'high' | 'low' | 'auto';
};

type ResponseAbortGuard = {
	signal: AbortSignal;
	externalSignal?: AbortSignal;
	isTimedOut: () => boolean;
	timeoutMs: number;
	cleanup: () => void;
};

const responseAbortGuards = new WeakMap<Response, ResponseAbortGuard>();

function isAbortLikeError(error: unknown): boolean {
	if (isNetworkTimeoutError(error)) return true;
	if (error && typeof error === 'object' && 'name' in error && String(error.name) === 'AbortError') {
		return true;
	}
	return false;
}

function normalizeGuardAbortError(error: unknown, guard: ResponseAbortGuard): unknown {
	if (guard.isTimedOut() && !guard.externalSignal?.aborted) {
		return new NetworkTimeoutError(guard.timeoutMs);
	}
	if (guard.externalSignal?.aborted) {
		return guard.externalSignal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
	}
	return error;
}

function attachResponseAbortGuard(res: Response, guard: ResponseAbortGuard): Response {
	if (res.status === 204 || res.status === 205 || res.status === 304) {
		guard.cleanup();
		return res;
	}
	responseAbortGuards.set(res, guard);

	const wrapBodyMethod = (method: 'text' | 'json' | 'arrayBuffer' | 'blob' | 'bytes') => {
		const record = res as unknown as Record<string, unknown>;
		const original = record[method];
		if (typeof original !== 'function') return;
		const wrapped = async function (this: Response): Promise<unknown> {
			if (guard.signal.aborted) {
				guard.cleanup();
				void this.body?.cancel().catch(() => undefined);
				throw normalizeGuardAbortError(
					guard.signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'),
					guard,
				);
			}
			let onAbort: (() => void) | null = null;
			const abortPromise = new Promise<never>((_resolve, rejectOnAbort) => {
				onAbort = () => {
					void this.body?.cancel().catch(() => undefined);
					rejectOnAbort(normalizeGuardAbortError(
						guard.signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'),
						guard,
					));
				};
				guard.signal.addEventListener('abort', onAbort, { once: true });
			});
			const rawPromise = Promise.resolve((original as (this: Response) => unknown).call(this));
			rawPromise.catch(() => {});
			try {
				return await Promise.race([rawPromise, abortPromise]);
			} catch (err) {
				if (guard.signal.aborted) {
					throw normalizeGuardAbortError(err, guard);
				}
				throw err;
			} finally {
				if (onAbort) {
					guard.signal.removeEventListener('abort', onAbort);
				}
				guard.cleanup();
			}
		};
		try {
			Object.defineProperty(res, method, {
				configurable: true,
				writable: true,
				value: wrapped,
			});
		} catch {
		}
	};

	wrapBodyMethod('text');
	wrapBodyMethod('json');
	wrapBodyMethod('arrayBuffer');
	wrapBodyMethod('blob');
	wrapBodyMethod('bytes');
	return res;
}

export async function fetchWithTimeout(
	input: RequestInfo | URL,
	init: ExtendedRequestInit | undefined,
	timeoutMs: number,
	fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<Response> {
	const externalSignal = init?.signal ?? undefined;
	if (externalSignal?.aborted) {
		throw externalSignal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
	}
	if (!(timeoutMs > 0)) {
		return await fetchImpl(input, init);
	}

	const controller = new AbortController();
	let timedOut = false;
	let cleanedUp = false;

	const onExternalAbort = () => {
		cleanup();
		controller.abort(externalSignal?.reason);
	};
	if (externalSignal) {
		externalSignal.addEventListener('abort', onExternalAbort, { once: true });
	}
	const timer = globalThis.setTimeout(() => {
		timedOut = true;
		cleanup();
		controller.abort(new NetworkTimeoutError(timeoutMs));
	}, timeoutMs);

	const cleanup = () => {
		if (cleanedUp) return;
		cleanedUp = true;
		globalThis.clearTimeout(timer);
		if (externalSignal) {
			externalSignal.removeEventListener('abort', onExternalAbort);
		}
	};

	try {
		const res = await fetchImpl(input, {
			...init,
			signal: controller.signal,
		});
		return attachResponseAbortGuard(res, {
			signal: controller.signal,
			externalSignal,
			isTimedOut: () => timedOut,
			timeoutMs,
			cleanup,
		});
	} catch (err) {
		cleanup();
		if (timedOut && !externalSignal?.aborted) {
			throw new NetworkTimeoutError(timeoutMs);
		}
		throw err;
	}
}

export function computeRetryBackoffMs(
	attempt: number,
	baseDelayMs = 200,
	maxDelayMs = 1_600,
	random: () => number = Math.random,
): number {
	const exp = Math.min(maxDelayMs, baseDelayMs * (2 ** Math.max(0, attempt)));
	const jitter = Math.floor(random() * Math.max(40, Math.floor(exp * 0.35)));
	return Math.min(maxDelayMs, Math.floor(exp * 0.65) + jitter);
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) {
		return Promise.reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
	}
	return new Promise<void>((resolve, reject) => {
		const onAbort = () => {
			globalThis.clearTimeout(timer);
			reject(signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
		};
		const timer = globalThis.setTimeout(() => {
			signal?.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
		signal?.addEventListener('abort', onAbort, { once: true });
	});
}

export type FetchWithRetryOptions = {
	timeoutMs?: number;
	retryable?: boolean;
	maxRetries?: number;
	baseDelayMs?: number;
	allowUnderFakeTimers?: boolean;
	fetchImpl?: typeof fetch;
};

function extractApiEndpointFromInput(input: RequestInfo | URL): string | null {
	const raw = typeof input === 'string'
		? input
		: (input instanceof URL ? input.href : (typeof Request !== 'undefined' && input instanceof Request ? input.url : ''));
	if (!raw) return null;
	const idx = raw.indexOf('/api/');
	if (idx === -1) return null;
	const ep = raw.slice(idx + 5).split('?', 1)[0];
	if (!ep || ep === 'telemetry/ingest') return null;
	return ep;
}

function transportFailureReason(err: unknown): ApiRetryReason {
	if (isNetworkTimeoutError(err)) return 'timeout';
	return isResponseStreamReadError(err) ? 'stream' : 'network';
}

function recordApiFailure(endpoint: string, startedAt: number, retries: number, firstRetryReason: ApiRetryReason | undefined, err: unknown): void {
	const reason = transportFailureReason(err);
	recordApiTelemetry({
		endpoint,
		durationMs: Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt),
		retries,
		firstRetryReason,
		timedOut: reason === 'timeout',
		streamError: reason === 'stream',
		networkError: reason === 'network',
		failed: true,
	});
}

export async function fetchWithRetry(
	input: RequestInfo | URL,
	init?: ExtendedRequestInit,
	options: FetchWithRetryOptions = {},
): Promise<Response> {
	const {
		timeoutMs = DEFAULT_API_TIMEOUT_MS,
		retryable = false,
		maxRetries = 2,
		baseDelayMs = 200,
		allowUnderFakeTimers = false,
		fetchImpl = globalThis.fetch.bind(globalThis),
	} = options;
	const externalSignal = init?.signal ?? undefined;
	const canRetry = retryable && maxRetries > 0 && (allowUnderFakeTimers || !isFakeTimerActive());
	const telemetryEndpoint = extractApiEndpointFromInput(input);
	const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

	let attempt = 0;
	let firstRetryReason: ApiRetryReason | undefined;
	for (;;) {
		try {
			const res = await fetchWithTimeout(input, init, timeoutMs, fetchImpl);
			if (canRetry && attempt < maxRetries && isTransientProxyStatus(res.status) && !externalSignal?.aborted && isNavigatorOnline()) {
				firstRetryReason ??= 'gateway';
				responseAbortGuards.get(res)?.cleanup();
				void res.body?.cancel().catch(() => undefined);
				const delay = computeRetryBackoffMs(attempt, baseDelayMs);
				attempt += 1;
				await sleepWithAbort(delay, externalSignal);
				continue;
			}
			if (telemetryEndpoint) {
				const dur = Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt);
				recordApiTelemetry({
					endpoint: telemetryEndpoint,
					durationMs: dur,
					status: res.status,
					retries: attempt,
					firstRetryReason,
				});
			}
			return res;
		} catch (err) {
			const allowedAttempts = Math.min(1, maxRetries);
			if (canRetry && attempt < allowedAttempts && isTransientFetchFailure(err, externalSignal)) {
				firstRetryReason ??= transportFailureReason(err);
				const delay = computeRetryBackoffMs(attempt, baseDelayMs);
				attempt += 1;
				await sleepWithAbort(delay, externalSignal);
				continue;
			}
			if (telemetryEndpoint && !externalSignal?.aborted) {
				recordApiFailure(telemetryEndpoint, startedAt, attempt, firstRetryReason, err);
			}
			throw err;
		}
	}
}

export type ParsedApiBody =
	| { kind: 'empty' }
	| { kind: 'json'; data: unknown }
	| { kind: 'invalid-json'; snippet: string };

export async function parseJsonResponseSafe(res: Response): Promise<ParsedApiBody> {
	const guard = responseAbortGuards.get(res);
	if (res.status === 204 || res.status === 304) {
		guard?.cleanup();
		return { kind: 'empty' };
	}
	if (typeof res.text !== 'function' && typeof res.json === 'function') {
		try {
			const data = await res.json();
			return { kind: 'json', data };
		} catch (err) {
			const normalizedErr = guard?.signal.aborted ? normalizeGuardAbortError(err, guard) : err;
			if (!res.ok) {
				if (guard?.externalSignal?.aborted || (!guard && isAbortLikeError(normalizedErr) && !isNetworkTimeoutError(normalizedErr))) {
					throw normalizedErr;
				}
				return { kind: 'empty' };
			}
			if (guard?.signal.aborted || isAbortLikeError(normalizedErr)) {
				throw normalizedErr;
			}
			if (err instanceof SyntaxError || (err && typeof err === 'object' && 'name' in err && err.name === 'SyntaxError')) {
				return { kind: 'invalid-json', snippet: '' };
			}
			throw new ResponseStreamReadError(err);
		}
	}
	let rawText = '';
	try {
		rawText = await res.text();
	} catch (err) {
		const normalizedErr = guard?.signal.aborted ? normalizeGuardAbortError(err, guard) : err;
		if (!res.ok) {
			if (guard?.externalSignal?.aborted || (!guard && isAbortLikeError(normalizedErr) && !isNetworkTimeoutError(normalizedErr))) {
				throw normalizedErr;
			}
			return { kind: 'empty' };
		}
		if (guard?.signal.aborted || isAbortLikeError(normalizedErr)) {
			throw normalizedErr;
		}
		throw new ResponseStreamReadError(err);
	}
	const trimmed = rawText.trim();
	if (trimmed.length === 0) {
		return { kind: 'empty' };
	}
	try {
		return { kind: 'json', data: JSON.parse(trimmed) };
	} catch {
		return { kind: 'invalid-json', snippet: trimmed.slice(0, 120) };
	}
}

export async function fetchJsonWithRetry(
	input: RequestInfo | URL,
	init?: ExtendedRequestInit,
	options: FetchWithRetryOptions = {},
): Promise<{ res: Response; parsed: ParsedApiBody }> {
	const {
		timeoutMs = DEFAULT_API_TIMEOUT_MS,
		retryable = false,
		maxRetries = 2,
		baseDelayMs = 200,
		allowUnderFakeTimers = false,
		fetchImpl = globalThis.fetch.bind(globalThis),
	} = options;
	const externalSignal = init?.signal ?? undefined;
	const canRetry = retryable && maxRetries > 0 && (allowUnderFakeTimers || !isFakeTimerActive());
	const telemetryEndpoint = extractApiEndpointFromInput(input);
	const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

	let attempt = 0;
	let firstRetryReason: ApiRetryReason | undefined;
	for (;;) {
		try {
			const res = await fetchWithTimeout(input, init, timeoutMs, fetchImpl);
			if (canRetry && attempt < maxRetries && isTransientProxyStatus(res.status) && !externalSignal?.aborted && isNavigatorOnline()) {
				firstRetryReason ??= 'gateway';
				responseAbortGuards.get(res)?.cleanup();
				void res.body?.cancel().catch(() => undefined);
				const delay = computeRetryBackoffMs(attempt, baseDelayMs);
				attempt += 1;
				await sleepWithAbort(delay, externalSignal);
				continue;
			}
			const parsed = await parseJsonResponseSafe(res);
			if (telemetryEndpoint) {
				const dur = Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt);
				recordApiTelemetry({
					endpoint: telemetryEndpoint,
					durationMs: dur,
					status: res.status,
					responseValid: res.status === 204 || res.status === 304 || parsed.kind === 'json',
					retries: attempt,
					firstRetryReason,
				});
			}
			return { res, parsed };
		} catch (err) {
			const allowedAttempts = Math.min(1, maxRetries);
			if (canRetry && attempt < allowedAttempts && isTransientFetchFailure(err, externalSignal)) {
				firstRetryReason ??= transportFailureReason(err);
				const delay = computeRetryBackoffMs(attempt, baseDelayMs);
				attempt += 1;
				await sleepWithAbort(delay, externalSignal);
				continue;
			}
			if (telemetryEndpoint && !externalSignal?.aborted) {
				recordApiFailure(telemetryEndpoint, startedAt, attempt, firstRetryReason, err);
			}
			throw err;
		}
	}
}

export type NormalizedMisskeyError = {
	id: string;
	code: string;
	message: string;
	kind: 'client' | 'server';
	info: Record<string, unknown>;
	httpStatus: number;
};

export type ApiSyncErrorKind = 'server' | 'offline' | 'error';

export function extractApiErrorStatusAndCode(error: unknown): {
	httpStatus: number | null;
	errorCode: string | null;
} {
	if (!error || typeof error !== 'object') {
		return { httpStatus: null, errorCode: null };
	}
	const candidate = error as {
		httpStatus?: unknown;
		status?: unknown;
		statusCode?: unknown;
		httpStatusCode?: unknown;
		code?: unknown;
		info?: {
			httpStatus?: unknown;
			httpStatusCode?: unknown;
			code?: unknown;
		};
	};
	const rawStatus = candidate.httpStatus
		?? candidate.status
		?? candidate.statusCode
		?? candidate.httpStatusCode
		?? candidate.info?.httpStatus
		?? candidate.info?.httpStatusCode;
	const rawCode = typeof candidate.code === 'string'
		? candidate.code
		: (typeof candidate.info?.code === 'string' ? candidate.info.code : null);
	return {
		httpStatus: typeof rawStatus === 'number' && Number.isFinite(rawStatus) ? rawStatus : null,
		errorCode: rawCode,
	};
}

export function isCallerAbortError(error: unknown, externalSignal?: AbortSignal): boolean {
	if (isNetworkTimeoutError(error)) return false;
	if (externalSignal?.aborted) return true;
	return Boolean(
		error
		&& typeof error === 'object'
		&& 'name' in error
		&& String((error as { name?: unknown }).name) === 'AbortError',
	);
}

export function isMissingApiEndpointError(error: unknown): boolean {
	const { errorCode } = extractApiErrorStatusAndCode(error);
	return errorCode === 'NO_SUCH_ENDPOINT' || errorCode === 'UNKNOWN_API_ENDPOINT';
}

export function classifyApiSyncError(
	httpStatus: number | null | undefined,
	errorCode?: string | null,
	online: boolean = isNavigatorOnline(),
): ApiSyncErrorKind {
	if (httpStatus != null && httpStatus >= 500) {
		return 'server';
	}
	if (!online) {
		return 'offline';
	}
	if (
		httpStatus == null
		|| httpStatus <= 0
		|| httpStatus === 408
		|| errorCode === 'NETWORK_TIMEOUT'
		|| errorCode === 'RESPONSE_STREAM_READ_ERROR'
		|| errorCode === 'INTERNAL_ERROR'
		|| errorCode === 'PROXY_GATEWAY_ERROR'
	) {
		return 'server';
	}
	return 'error';
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function normalizeMisskeyErrorPayload(
	status: number,
	parsed: ParsedApiBody,
): NormalizedMisskeyError {
	if (parsed.kind === 'json' && isPlainRecord(parsed.data) && 'error' in parsed.data && isPlainRecord(parsed.data.error)) {
		const errObj = parsed.data.error;
		return {
			...errObj,
			id: typeof errObj.id === 'string' ? errObj.id : '00000000-0000-0000-0000-000000000000',
			code: typeof errObj.code === 'string' ? errObj.code : `HTTP_${status}`,
			message: typeof errObj.message === 'string' ? errObj.message : `HTTP ${status}`,
			kind: errObj.kind === 'client' ? 'client' : (status >= 400 && status < 500 ? 'client' : 'server'),
			info: isPlainRecord(errObj.info) ? errObj.info : { httpStatus: status },
			httpStatus: status,
		};
	}

	const isGateway = isTransientProxyStatus(status);
	const fallbackMessage = parsed.kind === 'invalid-json' && status >= 200 && status < 300
		? 'Unexpected non-JSON response from proxy or gateway'
		: isGateway
			? `Upstream gateway or proxy error (HTTP ${status})`
			: `HTTP error ${status}`;

	return {
		id: '00000000-0000-0000-0000-000000000000',
		code: isGateway ? 'PROXY_GATEWAY_ERROR' : (status >= 200 && status < 300 ? 'INVALID_PROXY_RESPONSE' : `HTTP_${status}`),
		message: fallbackMessage,
		kind: status >= 400 && status < 500 && !isGateway ? 'client' : 'server',
		info: { httpStatus: status },
		httpStatus: status,
	};
}

export class InFlightRequestDeduplicator {
	private readonly inflight = new Map<string, Promise<unknown>>();

	public run<T>(key: string, factory: () => Promise<T>): Promise<T> {
		const existing = this.inflight.get(key) as Promise<T> | undefined;
		if (existing !== undefined) {
			if (key.startsWith('POST:')) {
				const secondColon = key.indexOf(':', 5);
				const ep = secondColon > 5 ? key.slice(5, secondColon) : key.slice(5);
				if (ep) recordApiDedupSaved(ep);
			} else if (key.startsWith('GET:')) {
				const ep = extractApiEndpointFromInput(key.slice(4));
				if (ep) recordApiDedupSaved(ep);
			}
			return existing;
		}
		const promise = factory().finally(() => {
			if (this.inflight.get(key) === promise) {
				this.inflight.delete(key);
			}
		});
		this.inflight.set(key, promise);
		return promise;
	}

	public get size(): number {
		return this.inflight.size;
	}

	public clear(): void {
		this.inflight.clear();
	}
}

export function isChunkLoadError(error: unknown): boolean {
	if (!error) return false;
	if (isNetworkTimeoutError(error)) return true;
	if (error instanceof TypeError) return true;
	const message = error instanceof Error
		? `${error.name}: ${error.message}`
		: typeof error === 'object' && 'message' in error
			? String(error.message)
			: String(error);
	return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|Load failed|NetworkError|fetch/i.test(message);
}

export async function retryDynamicImport<T>(
	loader: () => Promise<T>,
	options: {
		maxRetries?: number;
		baseDelayMs?: number;
		timeoutMs?: number;
		allowUnderFakeTimers?: boolean;
	} = {},
): Promise<T> {
	const {
		maxRetries = 2,
		baseDelayMs = 250,
		timeoutMs = CHUNK_IMPORT_TIMEOUT_MS,
		allowUnderFakeTimers = false,
	} = options;
	const fakeTimers = isFakeTimerActive();
	const canRetry = maxRetries > 0 && (allowUnderFakeTimers || !fakeTimers);
	const applyTimeout = timeoutMs > 0 && !fakeTimers;

	const runOnce = (): Promise<T> => {
		if (!applyTimeout) return loader();
		return new Promise<T>((resolve, reject) => {
			const timer = globalThis.setTimeout(() => {
				reject(new NetworkTimeoutError(timeoutMs, 'Chunk load'));
			}, timeoutMs);
			try {
				loader().then(
					(value) => {
						globalThis.clearTimeout(timer);
						resolve(value);
					},
					(err) => {
						globalThis.clearTimeout(timer);
						reject(err);
					},
				);
			} catch (err) {
				globalThis.clearTimeout(timer);
				reject(err);
			}
		});
	};

	const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
	let attempt = 0;
	for (;;) {
		try {
			const mod = await runOnce();
			const dur = Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt);
			recordChunkTelemetry({ durationMs: dur, retries: attempt });
			return mod;
		} catch (err) {
			if (!canRetry || attempt >= maxRetries || !isNavigatorOnline() || !isChunkLoadError(err)) {
				const dur = Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt);
				recordChunkTelemetry({ durationMs: dur, retries: attempt, failed: true });
				throw err;
			}
			const delay = computeRetryBackoffMs(attempt, baseDelayMs, 1_500);
			attempt += 1;
			await sleepWithAbort(delay);
		}
	}
}
