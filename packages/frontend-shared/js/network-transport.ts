/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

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

export function cleanupResponseTimeout(res: Response): void {
	responseAbortGuards.get(res)?.cleanup();
}
