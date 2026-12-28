/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { RuntimeDiagnosticsService } from './RuntimeDiagnosticsService.js';

function makeFixture() {
	const data = new Map<string, Record<string, string>>();
	const writes = vi.fn();
	const redis = {
		status: 'ready',
		pipeline: vi.fn(() => {
			const results: [Error | null, unknown][] = [];
			return {
				eval(_script: string, _size: number, key: string, ttl: number, ...entries: string[]) {
					writes(key, ttl, entries.length / 2);
					const fields = data.get(key) ?? {};
					for (let i = 0; i < entries.length; i += 2) fields[entries[i]] = entries[i + 1];
					data.set(key, fields);
					results.push([null, 1]);
				},
				hgetall(key: string) {
					results.push([null, data.get(key) ?? {}]);
				},
				exec: async () => results,
			};
		}),
	};
	const db = { driver: { master: { totalCount: 5, idleCount: 3, waitingCount: 1 }, slaves: [{ totalCount: 2, idleCount: 1, waitingCount: 0 }] } };
	const runtime = new RuntimeDiagnosticsService(redis as never, db as never);
	return { runtime, redis, data, writes };
}

describe('runtime diagnostics', () => {
	afterEach(() => vi.useRealTimers());

	test('leaves I/O off the request path, counts status classes once and aggregates across hours', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-11-18T06:00:00Z'));
		const { runtime, redis, writes } = makeFixture();
		runtime.recordApi('notes/show', 200, 5);
		runtime.recordApi('notes/show', 404, 8);
		runtime.recordApi('notes/show', 429, 10);
		runtime.recordApi('notes/show', 500, 88);
		expect(runtime.recordApiFailure('notes/show', 'authentication')).toBe(true);
		expect(runtime.recordApiFailure('notes/show', 'authentication')).toBe(false);
		runtime.recordApi('notes/show', 500, 100);
		runtime.count('ingest.rate_limited', 2);
		vi.setSystemTime(new Date('2026-11-18T07:00:00Z'));
		runtime.recordApi('notes/show', 304, 5);
		runtime.recordTiming('queue.inbox.wait_ms', 2.5);
		expect(redis.pipeline).not.toHaveBeenCalled();
		await runtime.flush();
		expect(writes).toHaveBeenCalledTimes(2);
		expect(writes).toHaveBeenCalledWith(expect.any(String), 30 * 86400, 2);
		const summary = await runtime.getSummary('24h');
		expect(summary.api).toMatchObject({ total: 6, success: 2, err4xx: 2, err5xx: 2, rateLimited: 1, latency: { p95: 100 } });
		expect(summary.apis).toEqual([{
			endpoint: 'notes/show', total: 6, success: 2, err4xx: 2, err5xx: 2, rateLimited: 1,
			latency: { count: 6, avg: 36, p50: 10, p95: 100, p99: 100, max: 100 },
			failureStages: { authentication: 2 },
		}]);
		expect(summary.counters).toEqual({ 'ingest.rate_limited': 2, 'api.failure.authentication': 2 });
		expect(summary.timings['queue.inbox.wait_ms']).toMatchObject({ count: 1, max: 2.5 });
		expect(summary.trend.map(row => row.total)).toEqual([5, 1]);
		expect((await runtime.getSummary('7d')).trend).toMatchObject([{ total: 6, observedHours: 2 }]);
	});

	test('caps Redis work per script, excludes expired hours and fails visibly on storage errors', async () => {
		vi.useFakeTimers();
		const { redis, runtime, writes } = makeFixture();
		for (let i = 0; i < 67; i++) runtime.recordApi(`registered-${i}`, 200, 1);
		await runtime.flush();
		expect(writes.mock.calls.map(([, , n]) => n)).toEqual([32, 32, 3]);
		vi.setSystemTime(Date.now() + 24 * 3600_000);
		expect((await runtime.getSummary('24h')).apis).toHaveLength(0);
		expect((await runtime.getSummary('30d')).apis).toHaveLength(67);
		redis.status = 'end';
		await expect(runtime.getSummary('24h')).rejects.toThrow('unavailable');
		const warn = vi.spyOn(runtime['logger'], 'warn').mockImplementation(() => {});
		runtime.count('ingest.invalid_payload');
		await runtime.flush();
		expect(warn).toHaveBeenCalledOnce();
		redis.status = 'ready';
		await runtime.flush();
		expect((await runtime.getSummary('24h')).counters).toEqual({ 'runtime.flush_deferred': 1, 'ingest.invalid_payload': 1 });
	});

	test('samples pool pressure and event loop drift, and stops on shutdown', async () => {
		vi.useFakeTimers();
		const { runtime, redis } = makeFixture();
		runtime.start();
		runtime.start();
		await vi.advanceTimersByTimeAsync(1000);
		expect(redis.pipeline).not.toHaveBeenCalled();
		await runtime.beforeApplicationShutdown();
		const summary = await runtime.getSummary('24h');
		expect(summary.gauges['db.pool_waiters']).toEqual({ count: 4, avg: 1, max: 1 });
		expect(summary.gauges['db.pool_in_use']).toEqual({ count: 4, avg: 3, max: 3 });
		expect(summary.timings['event_loop.lag_ms'].count).toBe(4);
		expect(vi.getTimerCount()).toBe(0);
	});
});
