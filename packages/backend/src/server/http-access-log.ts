/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Buffer } from 'node:buffer';
import { logManager } from '@/logging/logging-runtime.js';
import type { LogManager } from '@/logging/LogManager.js';
import type { LogTraceContext } from '@/logging/types.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';

declare module 'fastify' {
	interface FastifyContextConfig {
		getAccessLogRoute?: (request: FastifyRequest) => string | undefined;
	}
}

type AccessRequestState = { traceContext?: LogTraceContext; errorType?: string; requestBody?: unknown; responseBody?: unknown };

const getMediaType = (value: string | string[] | number | undefined): string | undefined => {
	const first = Array.isArray(value) ? value[0] : value;
	return typeof first === 'string' ? first.split(';', 1)[0].trim().toLowerCase() : undefined;
};

const isJsonMediaType = (value: string | undefined): boolean =>
	value === 'application/json' || (value?.startsWith('application/') === true && value.endsWith('+json'));

const isSupportedMediaType = (value: string | undefined): boolean =>
	isJsonMediaType(value) || value === 'application/x-www-form-urlencoded' || (value?.startsWith('text/') === true && value !== 'text/event-stream');

function isStream(value: unknown): boolean {
	if (typeof value !== 'object' || value === null) return false;
	try {
		const c = value as { pipe?: unknown; getReader?: unknown; [Symbol.asyncIterator]?: unknown };
		return typeof c.pipe === 'function' || typeof c.getReader === 'function' || typeof c[Symbol.asyncIterator] === 'function';
	} catch { return true; }
}

const parseJsonBody = (v: string): unknown => { try { return JSON.parse(v); } catch { return v; } };

function parseFormBody(value: string): Record<string, string | string[]> {
	const result = Object.create(null) as Record<string, string | string[]>;
	for (const [k, item] of new URLSearchParams(value)) {
		const prev = result[k];
		result[k] = prev === undefined ? item : Array.isArray(prev) ? [...prev, item] : [prev, item];
	}
	return result;
}

function captureBody(value: unknown, contentType: string | string[] | number | undefined): { value: unknown } | undefined {
	const mediaType = getMediaType(contentType);
	if (!isSupportedMediaType(mediaType) || isStream(value)) return undefined;
	const text = typeof value === 'string' ? value : Buffer.isBuffer(value) ? value.toString('utf8') : undefined;
	if (isJsonMediaType(mediaType)) return { value: text !== undefined ? parseJsonBody(text) : value };
	if (mediaType === 'application/x-www-form-urlencoded' && text !== undefined) return { value: parseFormBody(text) };
	if (text !== undefined) return { value: text };
	return typeof value === 'object' && value !== null ? { value } : undefined;
}

function getResponseSize(value: string | string[] | number | undefined): number | null {
	const first = Array.isArray(value) ? value[0] : value;
	const size = typeof first === 'number' ? first : typeof first === 'string' && /^\d+$/.test(first) ? Number(first) : NaN;
	return Number.isSafeInteger(size) && size >= 0 ? size : null;
}

export function registerHttpAccessLog(fastify: FastifyInstance, manager: LogManager = logManager): void {
	if (!manager.isAccessLogEnabled()) return;
	const states = new WeakMap<object, AccessRequestState>();

	fastify.addHook('onRequest', (request, _reply, done) => {
		states.set(request, { traceContext: manager.getActiveTraceContext() });
		done();
	});

	fastify.addHook('onError', (request, _reply, error, done) => {
		const state = states.get(request) ?? {};
		const name = typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined;
		state.errorType = typeof name === 'string' && name.length > 0 ? name : 'Error';
		states.set(request, state);
		done();
	});

	fastify.addHook('onSend', (request, reply, payload, done) => {
		if (!manager.shouldWriteAccess(reply.statusCode)) { done(null, payload); return; }
		const bodies = manager.getAccessLogConfiguration().bodies;
		const state = states.get(request) ?? {};
		if (bodies.request && !('requestBody' in state)) {
			const c = captureBody(request.body, request.headers['content-type']);
			if (c !== undefined) state.requestBody = c.value;
		}
		if (bodies.response && !('responseBody' in state)) {
			const c = captureBody(payload, reply.getHeader('content-type'));
			if (c !== undefined) state.responseBody = c.value;
		}
		states.set(request, state);
		done(null, payload);
	});

	fastify.addHook('onResponse', (request, reply, done) => {
		const state = states.get(request);
		const { config, url } = request.routeOptions;
		manager.writeAccess({
			method: request.method,
			route: config.getAccessLogRoute?.(request) ?? url ?? null,
			statusCode: reply.statusCode,
			durationMs: reply.elapsedTime,
			responseSizeBytes: getResponseSize(reply.getHeader('content-length')),
			...(state?.errorType !== undefined ? { errorType: state.errorType } : {}),
			...(state != null && 'requestBody' in state ? { requestBody: state.requestBody } : {}),
			...(state != null && 'responseBody' in state ? { responseBody: state.responseBody } : {}),
			...(state?.traceContext !== undefined ? { traceContext: state.traceContext } : {}),
		});
		states.delete(request);
		done();
	});
}
