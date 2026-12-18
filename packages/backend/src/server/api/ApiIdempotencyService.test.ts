/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { DI } from '@/di-symbols.js';
import { RoleService } from '@/core/RoleService.js';
import { TelemetryService } from '@/core/telemetry/TelemetryService.js';
import { ApiCallService } from './ApiCallService.js';
import { ApiLoggerService } from './ApiLoggerService.js';
import { AuthenticateService } from './AuthenticateService.js';
import { ApiError } from './error.js';
import { ApiIdempotencyService } from './ApiIdempotencyService.js';
import { RateLimiterService } from './RateLimiterService.js';

class FakeRedis {
	public readonly store = new Map<string, { value: string; ttlMs: number }>();
	public getCalls = 0;
	public setCalls = 0;

	public async get(key: string): Promise<string | null> {
		this.getCalls += 1;
		return this.store.get(key)?.value ?? null;
	}

	public async set(key: string, value: string, pxFlag?: string, ttlMs?: number, nxFlag?: string): Promise<'OK' | null> {
		this.setCalls += 1;
		if (nxFlag === 'NX' && this.store.has(key)) {
			return null;
		}
		this.store.set(key, {
			value,
			ttlMs: pxFlag === 'PX' && typeof ttlMs === 'number' ? ttlMs : 0,
		});
		return 'OK';
	}

	public async eval(
		script: string,
		_numKeys: number,
		key: string,
		expectedValue: string,
		nextValue?: string,
		ttlMsRaw?: string,
	): Promise<number | 'OK' | null> {
		const existing = this.store.get(key);
		if (script.includes('"SET"')) {
			if (!existing || existing.value !== expectedValue || nextValue === undefined) {
				return null;
			}
			this.setCalls += 1;
			this.store.set(key, {
				value: nextValue,
				ttlMs: ttlMsRaw !== undefined ? Number(ttlMsRaw) : 0,
			});
			return 'OK';
		}
		if (existing && existing.value === expectedValue) {
			this.store.delete(key);
			return 1;
		}
		return 0;
	}
}

function createReply() {
	const state: { statusCode: number; payload: unknown; headers: Record<string, string> } = {
		statusCode: 200,
		payload: undefined,
		headers: {},
	};
	const reply = {
		code(code: number) {
			state.statusCode = code;
			return reply;
		},
		header(name: string, value: string) {
			state.headers[name] = value;
			return reply;
		},
		send(payload?: unknown) {
			state.payload = payload;
			return reply;
		},
	};
	return { reply, state };
}

describe('ApiCallService + ApiIdempotencyService Redis Idempotency-Key gateway', () => {
	const services: ApiCallService[] = [];

	afterEach(() => {
		while (services.length > 0) {
			services.pop()?.onApplicationShutdown();
		}
	});

	function setup(options?: {
		user?: Record<string, unknown> | null;
		rateLimitFn?: () => Promise<unknown>;
		waitTimeoutMs?: number;
		pollIntervalMs?: number;
	}) {
		const redis = new FakeRedis();
		const logger = { warn: vi.fn(), write: vi.fn(), debug: vi.fn() };
		const idempotency = new ApiIdempotencyService(
			redis as never,
			{ logger } as never,
		).configureTimingsForTest({
			waitTimeoutMs: options?.waitTimeoutMs ?? 240,
			pollIntervalMs: options?.pollIntervalMs ?? 20,
		});
		const limitMock = vi.fn(options?.rateLimitFn ?? (async () => null));
		const user = options && 'user' in options
			? options.user
			: { id: 'user-1', isSuspended: false, isDeleted: false };
		const service = new ApiCallService(
			{ enableIpLogging: false, rootUserId: 'root' } as never,
			{ enableIpRateLimit: false } as never,
			{} as never,
			{ authenticate: vi.fn().mockResolvedValue([user, null]) } as never,
			{ limit: limitMock } as never,
			{ getUserPolicy: vi.fn().mockResolvedValue(1), getUserRoles: vi.fn().mockResolvedValue([]) } as never,
			{ logger } as never,
			{ startSpan: (_name: string, fn: () => unknown) => fn(), captureMessage: vi.fn() } as never,
			idempotency,
		);
		services.push(service);
		return { redis, idempotency, limitMock, service };
	}

	test('resolves ApiIdempotencyService and ApiCallService cleanly through NestJS TestingModule DI container', async () => {
		const logger = { warn: vi.fn(), write: vi.fn(), debug: vi.fn() };
		const moduleRef = await Test.createTestingModule({
			providers: [
				ApiIdempotencyService,
				ApiCallService,
				{ provide: DI.redis, useValue: new FakeRedis() },
				{ provide: DI.meta, useValue: { enableIpLogging: false, rootUserId: 'root' } },
				{ provide: DI.config, useValue: { enableIpRateLimit: false } },
				{ provide: DI.userIpsRepository, useValue: {} },
				{ provide: ApiLoggerService, useValue: { logger } },
				{ provide: AuthenticateService, useValue: { authenticate: vi.fn() } },
				{ provide: RateLimiterService, useValue: { limit: vi.fn() } },
				{ provide: RoleService, useValue: { getUserPolicy: vi.fn(), getUserRoles: vi.fn() } },
				{ provide: TelemetryService, useValue: { startSpan: (_n: string, fn: () => unknown) => fn(), captureMessage: vi.fn() } },
			],
		}).compile();

		try {
			const idempotency = moduleRef.get(ApiIdempotencyService);
			const apiCall = moduleRef.get(ApiCallService);
			expect(idempotency).toBeInstanceOf(ApiIdempotencyService);
			expect(apiCall).toBeInstanceOf(ApiCallService);
		} finally {
			await moduleRef.close();
		}
	});

	test('touches zero Redis keys when Idempotency-Key header is absent and rejects malformed keys with 422', async () => {
		const { redis, service } = setup();
		const ep = {
			name: 'notes/reactions/create',
			meta: { requireCredential: true },
			params: { type: 'object', properties: {}, required: [] },
			exec: vi.fn().mockResolvedValue(undefined),
		};

		const normal = createReply();
		await service.handleRequest(
			ep as never,
			{ method: 'POST', headers: {}, body: { noteId: 'n1', reaction: '❤️' }, query: {}, ip: '127.0.0.1' } as never,
			normal.reply as never,
		);
		expect(normal.state.statusCode).toBe(204);
		expect(redis.getCalls).toBe(0);
		expect(redis.setCalls).toBe(0);

		for (const badKey of ['', 'bad key with spaces', 'a'.repeat(65), ['dup1', 'dup2']]) {
			const bad = createReply();
			await service.handleRequest(
				ep as never,
				{ method: 'POST', headers: { 'idempotency-key': badKey }, body: { noteId: 'n1', reaction: '❤️' }, query: {}, ip: '127.0.0.1' } as never,
				bad.reply as never,
			);
			expect(bad.state.statusCode).toBe(422);
			expect((bad.state.payload as { error: { code: string } }).error.code).toBe('INVALID_IDEMPOTENCY_KEY');
		}
		expect(ep.exec).toHaveBeenCalledTimes(1);
	});

	test('replays 204 and 200 responses with 24h TTL without re-executing or re-consuming minInterval rate limit', async () => {
		let limitCalls = 0;
		const { redis, limitMock, service } = setup({
			rateLimitFn: async () => {
				limitCalls += 1;
				if (limitCalls > 1) {
					return { code: 'BRIEF_REQUEST_INTERVAL', info: { remaining: 0, resetMs: Date.now() + 3000, total: 1 } };
				}
				return null;
			},
		});

		const deleteEp = {
			name: 'notes/reactions/delete',
			meta: { requireCredential: true, limit: { minInterval: 3000, duration: 3600000, max: 60 } },
			params: { type: 'object', properties: {}, required: [] },
			exec: vi.fn().mockResolvedValue(undefined),
		};

		const first = createReply();
		await service.handleRequest(
			deleteEp as never,
			{
				method: 'POST',
				headers: { 'idempotency-key': 'k-del-1' },
				body: { noteId: 'note-42', i: 'token-a' },
				query: {},
				ip: '127.0.0.1',
			} as never,
			first.reply as never,
		);
		expect(first.state.statusCode).toBe(204);
		expect(deleteEp.exec).toHaveBeenCalledTimes(1);
		expect(limitMock).toHaveBeenCalledTimes(1);
		expect(redis.store.get('idemp:user-1:k-del-1')?.ttlMs).toBe(24 * 60 * 60 * 1000);

		// Retry with rotated token 'i' in body -> digest ignores 'i', hits DONE before rateLimiter (no 429!), no re-exec
		const replay = createReply();
		await service.handleRequest(
			deleteEp as never,
			{
				method: 'POST',
				headers: { 'idempotency-key': 'k-del-1' },
				body: { noteId: 'note-42', i: 'token-b' },
				query: {},
				ip: '127.0.0.1',
			} as never,
			replay.reply as never,
		);
		expect(replay.state.statusCode).toBe(204);
		expect(deleteEp.exec).toHaveBeenCalledTimes(1);
		expect(limitMock).toHaveBeenCalledTimes(1);

		// Also verify 200 JSON payload replay & parameter conflict detection
		const createNoteEp = {
			name: 'notes/create',
			meta: { requireCredential: true },
			params: { type: 'object', properties: {}, required: [] },
			exec: vi.fn().mockResolvedValue({ createdNote: { id: 'new-note-1', text: 'hello' } }),
		};
		const created1 = createReply();
		await service.handleRequest(
			createNoteEp as never,
			{ method: 'POST', headers: { 'idempotency-key': 'k-note-1' }, body: { text: 'hello' }, query: {}, ip: '127.0.0.1' } as never,
			created1.reply as never,
		);
		expect(created1.state.statusCode).toBe(200);
		expect(created1.state.payload).toEqual({ createdNote: { id: 'new-note-1', text: 'hello' } });

		const created2 = createReply();
		await service.handleRequest(
			createNoteEp as never,
			{ method: 'POST', headers: { 'idempotency-key': 'k-note-1' }, body: { text: 'hello' }, query: {}, ip: '127.0.0.1' } as never,
			created2.reply as never,
		);
		expect(created2.state.statusCode).toBe(200);
		expect(created2.state.payload).toEqual({ createdNote: { id: 'new-note-1', text: 'hello' } });
		expect(createNoteEp.exec).toHaveBeenCalledTimes(1);

		// Reusing same key with modified body or different endpoint returns 422 IDEMPOTENCY_KEY_CONFLICT
		const conflict = createReply();
		await service.handleRequest(
			createNoteEp as never,
			{ method: 'POST', headers: { 'idempotency-key': 'k-note-1' }, body: { text: 'tampered' }, query: {}, ip: '127.0.0.1' } as never,
			conflict.reply as never,
		);
		expect(conflict.state.statusCode).toBe(422);
		expect((conflict.state.payload as { error: { code: string } }).error.code).toBe('IDEMPOTENCY_KEY_CONFLICT');
	});

	test('coalesces concurrent in-flight twin requests, returns 409 on prolonged lock, and unlocks on errors', async () => {
		const { redis, service } = setup({ waitTimeoutMs: 120, pollIntervalMs: 15 });

		let resolveFirst!: (val: unknown) => void;
		const slowEp = {
			name: 'notes/reactions/create',
			meta: { requireCredential: true },
			params: { type: 'object', properties: {}, required: [] },
			exec: vi.fn().mockImplementation(() => new Promise((resolve) => {
				resolveFirst = resolve;
			})),
		};

		const r1 = createReply();
		const r2 = createReply();
		const p1 = service.handleRequest(
			slowEp as never,
			{ method: 'POST', headers: { 'idempotency-key': 'k-concurrent' }, body: { noteId: 'n1', reaction: '👍' }, query: {}, ip: '127.0.0.1' } as never,
			r1.reply as never,
		);
		await new Promise((r) => setTimeout(r, 10));
		const p2 = service.handleRequest(
			slowEp as never,
			{ method: 'POST', headers: { 'idempotency-key': 'k-concurrent' }, body: { noteId: 'n1', reaction: '👍' }, query: {}, ip: '127.0.0.1' } as never,
			r2.reply as never,
		);

		setTimeout(() => resolveFirst(undefined), 35);
		await Promise.all([p1, p2]);
		expect(r1.state.statusCode).toBe(204);
		expect(r2.state.statusCode).toBe(204);
		expect(slowEp.exec).toHaveBeenCalledTimes(1);

		// Prolonged in-flight beyond waitTimeoutMs returns 409 with Retry-After: 1
		let releaseStuck!: () => void;
		const stuckEp = {
			name: 'notes/reactions/create',
			meta: { requireCredential: true },
			params: { type: 'object', properties: {}, required: [] },
			exec: vi.fn().mockImplementation(() => new Promise<void>((resolve) => {
				releaseStuck = resolve;
			})),
		};
		const s1 = createReply();
		const s2 = createReply();
		const sp1 = service.handleRequest(
			stuckEp as never,
			{ method: 'POST', headers: { 'idempotency-key': 'k-stuck' }, body: { noteId: 'n2', reaction: '👍' }, query: {}, ip: '127.0.0.1' } as never,
			s1.reply as never,
		);
		await new Promise((r) => setTimeout(r, 10));
		await service.handleRequest(
			stuckEp as never,
			{ method: 'POST', headers: { 'idempotency-key': 'k-stuck' }, body: { noteId: 'n2', reaction: '👍' }, query: {}, ip: '127.0.0.1' } as never,
			s2.reply as never,
		);
		expect(s2.state.statusCode).toBe(409);
		expect(s2.state.headers['Retry-After']).toBe('1');
		expect((s2.state.payload as { error: { code: string } }).error.code).toBe('IDEMPOTENCY_IN_PROGRESS');
		releaseStuck();
		await sp1;

		// Error in ep.exec releases IN_FLIGHT lock and never caches failures
		let failOnce = true;
		const flakyEp = {
			name: 'notes/reactions/create',
			meta: { requireCredential: true },
			params: { type: 'object', properties: {}, required: [] },
			exec: vi.fn().mockImplementation(async () => {
				if (failOnce) {
					failOnce = false;
					throw new ApiError({ message: 'Transient DB failure', code: 'INTERNAL_ERROR', id: '5d37dbcb-891e-41ca-a3d6-e690c97775ac', kind: 'server', httpStatusCode: 500 });
				}
				return undefined;
			}),
		};
		const f1 = createReply();
		await service.handleRequest(
			flakyEp as never,
			{ method: 'POST', headers: { 'idempotency-key': 'k-flaky' }, body: { noteId: 'n3', reaction: '🎉' }, query: {}, ip: '127.0.0.1' } as never,
			f1.reply as never,
		);
		expect(f1.state.statusCode).toBe(500);
		expect(redis.store.has('idemp:user-1:k-flaky')).toBe(false);

		const f2 = createReply();
		await service.handleRequest(
			flakyEp as never,
			{ method: 'POST', headers: { 'idempotency-key': 'k-flaky' }, body: { noteId: 'n3', reaction: '🎉' }, query: {}, ip: '127.0.0.1' } as never,
			f2.reply as never,
		);
		expect(f2.state.statusCode).toBe(204);
		expect(flakyEp.exec).toHaveBeenCalledTimes(2);
	});

	test('coalesces simultaneous concurrent twins before minInterval rate limiting and guards complete() with flightRaw CAS', async () => {
		let rateSlotsUsed = 0;
		const { redis, idempotency, service } = setup({
			waitTimeoutMs: 200,
			pollIntervalMs: 10,
			rateLimitFn: async () => {
				rateSlotsUsed += 1;
				if (rateSlotsUsed > 1) {
					return { code: 'BRIEF_REQUEST_INTERVAL', info: { remaining: 0, resetMs: Date.now() + 3000, total: 1 } };
				}
				return null;
			},
		});

		const execGate = Promise.withResolvers<void>();
		const execStarted = Promise.withResolvers<void>();
		const minIntervalEp = {
			name: 'notes/reactions/delete',
			meta: { requireCredential: true, limit: { minInterval: 3000, duration: 3600000, max: 60 } },
			params: { type: 'object', properties: {}, required: [] },
			exec: vi.fn().mockImplementation(async () => {
				execStarted.resolve();
				await execGate.promise;
				return undefined;
			}),
		};

		const twin1 = createReply();
		const twin2 = createReply();
		const p1 = service.handleRequest(
			minIntervalEp as never,
			{ method: 'POST', headers: { 'idempotency-key': 'k-min-interval-twins' }, body: { noteId: 'n1' }, query: {}, ip: '127.0.0.1' } as never,
			twin1.reply as never,
		);
		const p2 = service.handleRequest(
			minIntervalEp as never,
			{ method: 'POST', headers: { 'idempotency-key': 'k-min-interval-twins' }, body: { noteId: 'n1' }, query: {}, ip: '127.0.0.1' } as never,
			twin2.reply as never,
		);
		await execStarted.promise;
		execGate.resolve();
		await Promise.all([p1, p2]);

		expect(twin1.state.statusCode).toBe(204);
		expect(twin2.state.statusCode).toBe(204);
		expect(rateSlotsUsed).toBe(1);
		expect(minIntervalEp.exec).toHaveBeenCalledTimes(1);

		// Late complete() with stale flightRaw must not overwrite a newer owner's flight/done entry
		await redis.set('idemp:user-1:k-cas', JSON.stringify({ s: 'flight', d: 'new-digest', o: 'owner-2' }), 'PX', 30_000);
		await idempotency.complete(
			'user-1' as never,
			'k-cas',
			JSON.stringify({ s: 'flight', d: 'new-digest', o: 'stale-owner-1' }),
			'new-digest',
			{ stale: true },
		);
		expect(await redis.get('idemp:user-1:k-cas')).toBe(JSON.stringify({ s: 'flight', d: 'new-digest', o: 'owner-2' }));
	});
});
