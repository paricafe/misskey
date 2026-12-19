/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import {
	CLIENT_STATS_THROTTLE_MS,
	CLIENT_WINDOW_DAU_MS,
	CLIENT_WINDOW_ONLINE_MS,
	CLIENT_WINDOW_WAU_MS,
	ClientUsageStatsService,
	classifyClientBucket,
} from './ClientUsageStatsService.js';
import { ApiCallService } from '@/server/api/ApiCallService.js';

type MockZsetStore = Map<string, Map<string, number>>;

function createMockRedis(options?: { failExec?: boolean; tupleError?: Error }) {
	const zsets: MockZsetStore = new Map();
	const opsLog: Array<{ cmd: string; args: unknown[] }> = [];

	const redis = {
		pipeline: () => {
			const queued: Array<() => [Error | null, unknown]> = [];
			const pipe = {
				zadd(key: string, score: number, member: string) {
					opsLog.push({ cmd: 'zadd', args: [key, score, member] });
					queued.push(() => {
						if (options?.tupleError) return [options.tupleError, null];
						let set = zsets.get(key);
						if (!set) {
							set = new Map();
							zsets.set(key, set);
						}
						set.set(member, score);
						return [null, 1];
					});
					return pipe;
				},
				zremrangebyscore(key: string, _min: string | number, max: number) {
					opsLog.push({ cmd: 'zremrangebyscore', args: [key, max] });
					queued.push(() => {
						const set = zsets.get(key);
						let removed = 0;
						if (set) {
							for (const [member, score] of set.entries()) {
								if (score <= max) {
									set.delete(member);
									removed += 1;
								}
							}
						}
						return [null, removed];
					});
					return pipe;
				},
				zrangebyscore(key: string, min: number, _max: string, _withScores: string) {
					opsLog.push({ cmd: 'zrangebyscore', args: [key, min] });
					queued.push(() => {
						const set = zsets.get(key);
						const flat: string[] = [];
						if (set) {
							for (const [member, score] of set.entries()) {
								if (score >= min) {
									flat.push(member, String(score));
								}
							}
						}
						return [null, flat];
					});
					return pipe;
				},
				async exec() {
					if (options?.failExec) {
						throw new Error('redis connection lost');
					}
					return queued.map((fn) => fn());
				},
			};
			return pipe;
		},
	};

	return { redis, zsets, opsLog };
}

function createLoggerService() {
	const warn = vi.fn();
	return {
		warn,
		loggerService: {
			getLogger: () => ({ warn }),
		},
	};
}

describe('ClientUsageStatsService', () => {
	test('classifyClientBucket classifies OAuth/MiAuth app tokens, 8-way and legacy 4-way Web/PWA headers, and ignores unknown or missing native headers', () => {
		expect(classifyClientBucket(true, undefined)).toBe('app');
		expect(classifyClientBucket(true, 'pakki-web-pc')).toBe('app');

		expect(classifyClientBucket(false, 'pakki-web-pc')).toBe('pakki:web:pc');
		expect(classifyClientBucket(false, 'pakki-web-mobile')).toBe('pakki:web:mobile');
		expect(classifyClientBucket(false, 'pakki-pwa-pc')).toBe('pakki:pwa:pc');
		expect(classifyClientBucket(false, 'pakki-pwa-mobile')).toBe('pakki:pwa:mobile');
		expect(classifyClientBucket(false, 'classic-web-pc')).toBe('classic:web:pc');
		expect(classifyClientBucket(false, 'classic-web-mobile')).toBe('classic:web:mobile');
		expect(classifyClientBucket(false, 'classic-pwa-pc')).toBe('classic:pwa:pc');
		expect(classifyClientBucket(false, 'classic-pwa-mobile')).toBe('classic:pwa:mobile');
		expect(classifyClientBucket(false, ['  Pakki-PWA-Mobile '])).toBe('pakki:pwa:mobile');

		// Legacy 4-way headers remain supported during rollout
		expect(classifyClientBucket(false, 'pakki-web')).toBe('pakki:web');
		expect(classifyClientBucket(false, 'pakki-pwa')).toBe('pakki:pwa');
		expect(classifyClientBucket(false, 'classic-web')).toBe('classic:web');
		expect(classifyClientBucket(false, 'classic-pwa')).toBe('classic:pwa');

		expect(classifyClientBucket(false, undefined)).toBeNull();
		expect(classifyClientBucket(false, '')).toBeNull();
		expect(classifyClientBucket(false, 'unknown-client')).toBeNull();
		expect(classifyClientBucket(false, '__proto__')).toBeNull();
		expect(classifyClientBucket(false, 'constructor')).toBeNull();
	});

	test('recordRequest filters bots and remote users, throttles per (user, bucket) for 5 minutes, and rolls back throttle on Redis failure', async () => {
		const { redis, opsLog } = createMockRedis();
		const { loggerService } = createLoggerService();
		const service = new ClientUsageStatsService(redis as never, loggerService as never);
		const t0 = 1_700_000_000_000;

		service.recordRequest({ id: '', host: null, isBot: false }, false, 'pakki-web', t0);
		service.recordRequest({ id: 'bot-1', host: null, isBot: true }, false, 'pakki-web', t0);
		service.recordRequest({ id: 'remote-1', host: 'remote.example', isBot: false }, true, undefined, t0);
		service.recordRequest({ id: 'old-tab-1', host: null, isBot: false }, false, undefined, t0);
		expect(opsLog).toHaveLength(0);

		service.recordRequest({ id: 'u1', host: null, isBot: false }, false, 'pakki-web-pc', t0);
		expect(opsLog.filter((op) => op.cmd === 'zadd')).toHaveLength(1);
		expect(opsLog.filter((op) => op.cmd === 'zremrangebyscore')).toHaveLength(13);

		service.recordRequest({ id: 'u1', host: null, isBot: false }, false, 'pakki-web-pc', t0 + 60_000);
		expect(opsLog.filter((op) => op.cmd === 'zadd')).toHaveLength(1);

		service.recordRequest({ id: 'u1', host: null, isBot: false }, false, 'pakki-pwa-mobile', t0 + 60_000);
		expect(opsLog.filter((op) => op.cmd === 'zadd')).toHaveLength(2);

		service.recordRequest({ id: 'u1', host: null, isBot: false }, false, 'pakki-web-pc', t0 + CLIENT_STATS_THROTTLE_MS);
		expect(opsLog.filter((op) => op.cmd === 'zadd')).toHaveLength(3);

		const failing = createMockRedis({ failExec: true });
		const failingLogger = createLoggerService();
		const failingService = new ClientUsageStatsService(failing.redis as never, failingLogger.loggerService as never);
		failingService.recordRequest({ id: 'u2', host: null, isBot: false }, false, 'classic-web', t0);
		await Promise.resolve();
		await Promise.resolve();
		expect(failingLogger.warn).toHaveBeenCalledTimes(1);

		failingService.recordRequest({ id: 'u2', host: null, isBot: false }, false, 'classic-web', t0 + 1_000);
		expect(failing.opsLog.filter((op) => op.cmd === 'zadd')).toHaveLength(2);
	});

	test('getStats aggregates UI edition, Web/PWA/App platforms, PC/Mobile form factors, 8-way clients, and legacy 4-way buckets across 10m/24h/7d windows', async () => {
		const { redis } = createMockRedis();
		const { loggerService } = createLoggerService();
		const service = new ClientUsageStatsService(redis as never, loggerService as never);
		const now = 1_700_500_000_000;

		// u1: Pakki PWA Mobile 2m ago + Classic Web PC 3h ago -> online: Pakki + PWA + Mobile; dau: primary Pakki/PWA/Mobile, ui.both=1, platform.multi=1, device.both=1
		service.recordRequest({ id: 'u1', host: null }, false, 'classic-web-pc', now - 3 * 60 * 60 * 1000);
		service.recordRequest({ id: 'u1', host: null }, false, 'pakki-pwa-mobile', now - 2 * 60 * 1000);

		// u2: Classic PWA PC 4m ago + legacy Pakki PWA 2d ago -> online & dau: Classic + PWA + PC; wau: ui.both=1, primary Classic PWA PC
		service.recordRequest({ id: 'u2', host: null }, false, 'pakki-pwa', now - 2 * 24 * 60 * 60 * 1000);
		service.recordRequest({ id: 'u2', host: null }, false, 'classic-pwa-pc', now - 4 * 60 * 1000);

		// u3: App 1m ago + Pakki Web PC 8m ago -> online: UI=Pakki, Platform=App (multi=1), Device=PC, Clients=pakkiWebPc
		service.recordRequest({ id: 'u3', host: null }, false, 'pakki-web-pc', now - 8 * 60 * 1000);
		service.recordRequest({ id: 'u3', host: null }, true, undefined, now - 60 * 1000);

		// u4: App-only 3d ago -> only in WAU platform.app, not in UI or device total
		service.recordRequest({ id: 'u4', host: null }, true, undefined, now - 3 * 24 * 60 * 60 * 1000);

		// u5: Stale (> 7d ago) -> excluded from all windows
		service.recordRequest({ id: 'u5', host: null }, false, 'pakki-web-pc', now - CLIENT_WINDOW_WAU_MS - 1_000);

		expect(CLIENT_WINDOW_ONLINE_MS).toBeLessThan(CLIENT_WINDOW_DAU_MS);
		expect(CLIENT_WINDOW_DAU_MS).toBeLessThan(CLIENT_WINDOW_WAU_MS);

		const stats = await service.getStats(now);

		const expectedClients = {
			pakkiWebPc: 1,
			pakkiWebMobile: 0,
			pakkiPwaPc: 0,
			pakkiPwaMobile: 1,
			classicWebPc: 0,
			classicWebMobile: 0,
			classicPwaPc: 1,
			classicPwaMobile: 0,
		};

		expect(stats.online).toEqual({
			ui: { total: 3, pakki: 2, classic: 1, both: 0 },
			platform: { total: 3, web: 0, pwa: 2, app: 1, multi: 1, pakkiPwa: 1 },
			device: { total: 3, pc: 2, mobile: 1, both: 0 },
			clients: expectedClients,
		});

		expect(stats.dau).toEqual({
			ui: { total: 3, pakki: 2, classic: 1, both: 1 },
			platform: { total: 3, web: 0, pwa: 2, app: 1, multi: 2, pakkiPwa: 1 },
			device: { total: 3, pc: 2, mobile: 1, both: 1 },
			clients: expectedClients,
		});

		expect(stats.wau).toEqual({
			ui: { total: 3, pakki: 2, classic: 1, both: 2 },
			platform: { total: 4, web: 0, pwa: 2, app: 2, multi: 2, pakkiPwa: 1 },
			device: { total: 3, pc: 2, mobile: 1, both: 1 },
			clients: expectedClients,
		});
	});

	test('ApiCallService forwards authenticated user, app token flag, and x-pari-client header to ClientUsageStatsService', async () => {
		const recordRequest = vi.fn();
		const user = { id: 'u-auth', host: null, isBot: false, isSuspended: false, isDeleted: false };
		const service = new ApiCallService(
			{ enableIpLogging: false, rootUserId: 'root' } as never,
			{ enableIpRateLimit: false } as never,
			{} as never,
			{ authenticate: vi.fn().mockResolvedValue([user, null]) } as never,
			{} as never,
			{} as never,
			{ logger: { warn: vi.fn(), write: vi.fn() } } as never,
			{ startSpan: (_name: string, fn: () => unknown) => fn(), captureMessage: vi.fn() } as never,
			undefined,
			{ recordRequest } as never,
		);

		try {
			const reply = {
				code: () => reply,
				header: () => reply,
				send: () => reply,
			};
			await service.handleRequest(
				{
					name: 'ping',
					meta: { requireCredential: false },
					params: { type: 'object', properties: {}, required: [] },
					exec: vi.fn().mockResolvedValue({ pong: 1 }),
				} as never,
				{
					headers: { 'x-pari-client': 'pakki-pwa' },
					body: { i: 'native-token' },
					query: {},
					ip: '127.0.0.1',
				} as never,
				reply as never,
			);

			expect(recordRequest).toHaveBeenCalledWith(user, false, 'pakki-pwa');
		} finally {
			service.onApplicationShutdown();
		}
	});
});
