/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type * as Redis from 'ioredis';
import type { Config } from '@/config.js';
import { LogManager } from '@/logging/LogManager.js';
import type { LogBackend } from '@/logging/LogBackend.js';
import type { LogRecord } from '@/logging/types.js';
import { buildAiExportBundle } from './client-telemetry-aggregator.js';
import {
	buildServerErrorFingerprint,
	extractCompactStack,
	normalizeErrorTemplate,
	redactSensitiveText,
	SERVER_ERROR_MAX_FINGERPRINTS,
	ServerErrorTelemetryService,
} from './ServerErrorTelemetryService.js';

function makeLogRecord(overrides: Partial<LogRecord> = {}): LogRecord {
	return {
		level: 'error',
		message: 'Database query failed',
		context: [{ name: 'api' }],
		loggerName: 'api',
		timestamp: new Date('2026-12-20T10:00:00.000Z').toISOString(),
		processId: 1234,
		isPrimary: false,
		workerId: 1,
		...overrides,
	};
}

function createMemoryRedis(options?: { onBeforeExec?: () => Promise<void> }): {
	redis: Redis.Redis;
	hashes: Map<string, Map<string, string>>;
} {
	const zsets = new Map<string, Map<string, number>>();
	const hashes = new Map<string, Map<string, string>>();

	const getZset = (key: string) => {
		let z = zsets.get(key);
		if (!z) {
			z = new Map();
			zsets.set(key, z);
		}
		return z;
	};
	const getHash = (key: string) => {
		let h = hashes.get(key);
		if (!h) {
			h = new Map();
			hashes.set(key, h);
		}
		return h;
	};

	const sortedEntries = (key: string) =>
		[...(zsets.get(key)?.entries() ?? [])].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));

	const redis = {
		zrange: async (key: string, start: number, stop: number) => {
			const arr = sortedEntries(key).map(([m]) => m);
			const len = arr.length;
			const s = start < 0 ? Math.max(0, len + start) : start;
			const e = stop < 0 ? len + stop : stop;
			if (s > e || s >= len) return [];
			return arr.slice(s, e + 1);
		},
		zrevrangebyscore: async (key: string, max: string | number, min: string | number, ...args: unknown[]) => {
			const maxN = max === '+inf' ? Number.POSITIVE_INFINITY : Number(max);
			const minN = min === '-inf' ? Number.NEGATIVE_INFINITY : Number(min);
			let withScores = false;
			let offset = 0;
			let count = 200;
			for (let i = 0; i < args.length; i++) {
				if (args[i] === 'WITHSCORES') {
					withScores = true;
				} else if (args[i] === 'LIMIT') {
					offset = Number(args[i + 1]) || 0;
					count = Number(args[i + 2]) || 200;
					i += 2;
				}
			}
			const arr = sortedEntries(key)
				.reverse()
				.filter(([, score]) => score <= maxN && score >= minN)
				.slice(offset, offset + count);
			if (!withScores) return arr.map(([m]) => m);
			const out: string[] = [];
			for (const [m, score] of arr) {
				out.push(m, String(score));
			}
			return out;
		},
		pipeline: () => {
			const ops: Array<() => unknown> = [];
			const pipe = {
				hincrby: (key: string, field: string, inc: number) => {
					ops.push(() => {
						const h = getHash(key);
						const next = (Number(h.get(field)) || 0) + inc;
						h.set(field, String(next));
						return next;
					});
					return pipe;
				},
				zadd: (key: string, ...args: unknown[]) => {
					ops.push(() => {
						let gt = false;
						let idx = 0;
						if (args[0] === 'GT') {
							gt = true;
							idx = 1;
						}
						const score = Number(args[idx]);
						const member = String(args[idx + 1]);
						const z = getZset(key);
						const cur = z.get(member);
						if (cur === undefined || !gt || score > cur) {
							z.set(member, score);
							return cur === undefined ? 1 : 0;
						}
						return 0;
					});
					return pipe;
				},
				hsetnx: (key: string, field: string, value: string) => {
					ops.push(() => {
						const h = getHash(key);
						if (!h.has(field)) {
							h.set(field, value);
							return 1;
						}
						return 0;
					});
					return pipe;
				},
				hset: (key: string, fields: Record<string, string>) => {
					ops.push(() => {
						const h = getHash(key);
						for (const [k, v] of Object.entries(fields)) {
							h.set(k, v);
						}
						return Object.keys(fields).length;
					});
					return pipe;
				},
				hgetall: (key: string) => {
					ops.push(() => {
						const h = hashes.get(key);
						const out: Record<string, string> = {};
						if (h) {
							for (const [k, v] of h.entries()) {
								out[k] = v;
							}
						}
						return out;
					});
					return pipe;
				},
				hkeys: (key: string) => {
					ops.push(() => [...(hashes.get(key)?.keys() ?? [])]);
					return pipe;
				},
				hdel: (key: string, ...fields: string[]) => {
					ops.push(() => {
						const h = hashes.get(key);
						if (!h) return 0;
						let removed = 0;
						for (const f of fields) {
							if (h.delete(f)) removed += 1;
						}
						return removed;
					});
					return pipe;
				},
				expire: () => {
					ops.push(() => 1);
					return pipe;
				},
				zremrangebyscore: (key: string, min: string | number, max: string | number) => {
					ops.push(() => {
						const z = zsets.get(key);
						if (!z) return 0;
						const minN = min === '-inf' ? Number.NEGATIVE_INFINITY : Number(min);
						const maxN = max === '+inf' ? Number.POSITIVE_INFINITY : Number(max);
						let removed = 0;
						for (const [m, score] of [...z.entries()]) {
							if (score >= minN && score <= maxN) {
								z.delete(m);
								removed += 1;
							}
						}
						return removed;
					});
					return pipe;
				},
				zrem: (key: string, ...members: string[]) => {
					ops.push(() => {
						const z = zsets.get(key);
						if (!z) return 0;
						let removed = 0;
						for (const m of members) {
							if (z.delete(m)) removed += 1;
						}
						return removed;
					});
					return pipe;
				},
				del: (key: string) => {
					ops.push(() => {
						const d1 = zsets.delete(key);
						const d2 = hashes.delete(key);
						return d1 || d2 ? 1 : 0;
					});
					return pipe;
				},
				exec: async () => {
					if (options?.onBeforeExec) {
						await options.onBeforeExec();
					}
					return ops.map((fn) => [null, fn()]);
				},
			};
			return pipe;
		},
	};

	return { redis: redis as unknown as Redis.Redis, hashes };
}

describe('ServerErrorTelemetryService helpers', () => {
	test('redactSensitiveText strips tokens, Basic auth, multi-segment cookies, URI userinfo, query strings, and host paths', () => {
		const raw = [
			'Auth failed Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig',
			'Authorization: Basic dXNlcjpwYXNz',
			'Cookie: sid=secret1; token_b=secret2',
			'{"cookie":"sid=jsoncookie1; auth=jsoncookie2","credential":"cred_val_99","authorization":"Bearer jsonauth"}',
			'db=postgres://user:pgsecret@db.internal:5432/misskey',
			'cache=redis://:redissecret@127.0.0.1:6379',
			'token="abc123456"',
			'password=my-pass',
			'url=https://u:p@pari.cafe/api/notes?i=supersecret&limit=10',
			'at /Users/nanatsuki/workspace/misskey/packages/backend/src/server/ApiServerService.ts:42:5',
		].join(' ');
		const redacted = redactSensitiveText(raw, 800);
		expect(redacted).toContain('Bearer <redacted>');
		expect(redacted).toContain('Authorization=<redacted>');
		expect(redacted).toContain('Cookie=<redacted>');
		expect(redacted).toContain('postgres://<redacted>@db.internal:5432/misskey');
		expect(redacted).toContain('redis://<redacted>@127.0.0.1:6379');
		expect(redacted).toContain('token=<redacted>');
		expect(redacted).toContain('password=<redacted>');
		expect(redacted).toContain('https://<redacted>@pari.cafe/api/notes?<redacted>');
		expect(redacted).toContain('packages/backend/src/server/ApiServerService.ts:42:5');
		expect(redacted).not.toContain('eyJhbGciOiJIUzI1NiJ9');
		expect(redacted).not.toContain('dXNlcjpwYXNz');
		expect(redacted).not.toContain('secret1');
		expect(redacted).not.toContain('secret2');
		expect(redacted).not.toContain('jsoncookie1');
		expect(redacted).not.toContain('jsoncookie2');
		expect(redacted).not.toContain('cred_val_99');
		expect(redacted).not.toContain('jsonauth');
		expect(redacted).not.toContain('pgsecret');
		expect(redacted).not.toContain('redissecret');
		expect(redacted).not.toContain('abc123456');
		expect(redacted).not.toContain('my-pass');
		expect(redacted).not.toContain('supersecret');
		expect(redacted).not.toContain('/Users/nanatsuki');

		// Truncated unclosed quotes must still be redacted instead of leaking plaintext
		const truncatedPwd = redactSensitiveText('Error near password="UNFINISHED SECRET VALUE');
		expect(truncatedPwd).not.toContain('UNFINISHED');
		expect(truncatedPwd).not.toContain('SECRET');
		const truncatedMisskeyToken = redactSensitiveText('Payload {"i":"UNFINISHED_TOKEN_VALUE');
		expect(truncatedMisskeyToken).not.toContain('UNFINISHED_TOKEN_VALUE');
	});

	test('normalizeErrorTemplate and buildServerErrorFingerprint group dynamic IDs into one fingerprint', () => {
		const fp1 = buildServerErrorFingerprint({
			loggerName: 'deliver',
			errorType: 'FetchError',
			message: 'Failed to deliver to https://remote-a.example/inbox for user 9x8a7b6c5d from 10.0.0.12:443 req 550e8400-e29b-41d4-a716-446655440000 retry 3',
			stack: 'FetchError: boom\n    at DeliverService.deliver (/srv/app/packages/backend/src/core/DeliverService.ts:120:10)',
		});
		const fp2 = buildServerErrorFingerprint({
			loggerName: 'deliver',
			errorType: 'FetchError',
			message: 'Failed to deliver to https://remote-b.example/inbox for user 1a2b3c4d5e from 192.168.1.99:8443 req 123e4567-e89b-12d3-a456-426614174000 retry 9',
			stack: 'FetchError: boom\n    at DeliverService.deliver (/srv/app/packages/backend/src/core/DeliverService.ts:125:14)',
		});
		const fpDifferentLogger = buildServerErrorFingerprint({
			loggerName: 'api',
			errorType: 'FetchError',
			message: 'Failed to deliver to https://remote-a.example/inbox for user 9x8a7b6c5d from 10.0.0.12:443 req 550e8400-e29b-41d4-a716-446655440000 retry 3',
			stack: 'FetchError: boom\n    at DeliverService.deliver (/srv/app/packages/backend/src/core/DeliverService.ts:120:10)',
		});

		expect(fp1.fingerprint).toMatch(/^[0-9a-f]{12}$/);
		expect(fp1.fingerprint).toBe(fp2.fingerprint);
		expect(fp1.template).toBe(fp2.template);
		expect(normalizeErrorTemplate('id 9x8a7b6c5d and 42')).toBe('id <id> and <num>');
		expect(fpDifferentLogger.fingerprint).not.toBe(fp1.fingerprint);

		const inbox1 = buildServerErrorFingerprint({
			loggerName: 'queue.inbox',
			errorType: 'LogError',
			message: 'failed(UnrecoverableError: skip: http-signature verification failed and no LD-Signature. keyId=https://relay.nya.one/actor#main-key) id=95152162 attempts=0/8 age=3ms to=undefined',
		});
		const inbox2 = buildServerErrorFingerprint({
			loggerName: 'queue.inbox',
			errorType: 'LogError',
			message: 'failed(UnrecoverableError: skip: http-signature verification failed and no LD-Signature. keyId=https://relay.acg.mn/actor#main-key) id=95152221 attempts=0/8 age=46ms to=undefined',
		});
		expect(inbox1.fingerprint).toBe(inbox2.fingerprint);
		expect(inbox1.template).toContain('keyId=<url>)');
		expect(inbox1.template).toContain('age=<num>');
	});

	test('extractCompactStack prefers app frame over node_modules and caps at 5 frames', () => {
		const rawStack = [
			'TypeError: Cannot read properties of undefined',
			'    at Object.query (/app/node_modules/typeorm/driver.js:10:5)',
			'    at processTicksAndRejections (node:internal/process/task_queues:95:5)',
			'    at frame3 (/app/node_modules/pkg/a.js:1:1)',
			'    at frame4 (/app/node_modules/pkg/b.js:2:2)',
			'    at frame5 (/app/node_modules/pkg/c.js:3:3)',
			'    at NoteCreateService.create (/srv/misskey/packages/backend/src/core/NoteCreateService.ts:88:12)',
			'    at frame7 (/app/node_modules/pkg/d.js:4:4)',
		].join('\n');

		const { topFrame, compact } = extractCompactStack(rawStack);
		expect(topFrame).toContain('NoteCreateService.create');
		expect(topFrame).toContain('packages/backend/src/core/NoteCreateService.ts');
		const lines = compact.split('\n');
		expect(lines).toHaveLength(5);
		expect(lines[4]).toContain('NoteCreateService.create');
	});
});

describe('ServerErrorTelemetryService lifecycle', () => {
	const mockConfig = { version: '2026.12.0-pari.58' } as unknown as Config;

	test('filters levels and excluded loggers, overlays pending records, flushes to Redis, and clears', async () => {
		const { redis } = createMemoryRedis();
		const svc = new ServerErrorTelemetryService(mockConfig, redis);
		const nowMs = Date.parse('2026-12-20T12:30:00.000Z');

		svc.handleLogRecord(makeLogRecord({ level: 'info', message: 'ignore info', timestamp: new Date(nowMs).toISOString() }));
		svc.handleLogRecord(makeLogRecord({ level: 'warn', message: 'ignore warn', timestamp: new Date(nowMs).toISOString() }));
		svc.handleLogRecord(makeLogRecord({ level: 'error', loggerName: 'clientTelemetry', message: 'ignore self', timestamp: new Date(nowMs).toISOString() }));
		svc.handleLogRecord(makeLogRecord({ level: 'error', loggerName: 'serverErrors.flush', message: 'ignore self sub', timestamp: new Date(nowMs).toISOString() }));

		svc.handleLogRecord(makeLogRecord({
			level: 'error',
			loggerName: 'api',
			message: 'Timeout querying user 1001',
			timestamp: new Date(nowMs - 10_000).toISOString(),
			error: { type: 'QueryFailedError', message: 'statement timeout', stack: 'QueryFailedError\n    at Api.run (/misskey/packages/backend/src/api.ts:10:2)' },
		}));
		svc.handleLogRecord(makeLogRecord({
			level: 'error',
			loggerName: 'api',
			message: 'Timeout querying user 2002',
			timestamp: new Date(nowMs - 5_000).toISOString(),
			error: { type: 'QueryFailedError', message: 'statement timeout', stack: 'QueryFailedError\n    at Api.run (/misskey/packages/backend/src/api.ts:10:2)' },
		}));
		svc.handleLogRecord(makeLogRecord({
			level: 'fatal',
			loggerName: 'queue',
			message: 'Redis connection lost',
			timestamp: new Date(nowMs - 1_000).toISOString(),
		}));

		// Visible before flush via in-memory pending overlay
		const beforeFlush = await svc.getSummary('24h', nowMs);
		expect(beforeFlush.totalCount).toBe(3);
		expect(beforeFlush.fatalCount).toBe(1);
		expect(beforeFlush.uniqueFingerprints).toBe(2);
		expect(beforeFlush.items[0].count).toBe(2);
		expect(beforeFlush.items[0].logger).toBe('api');

		const flushed = await svc.flushPendingToRedis(nowMs);
		expect(flushed).toBe(2);

		// Visible after flush from Redis
		const afterFlush = await svc.getSummary('7d', nowMs);
		expect(afterFlush.totalCount).toBe(3);
		expect(afterFlush.fatalCount).toBe(1);
		expect(afterFlush.byLogger).toEqual([
			{ logger: 'api', count: 2, unique: 1 },
			{ logger: 'queue', count: 1, unique: 1 },
		]);

		// Window filtering: an error from 3 days ago is visible in 7d but not 24h
		const oldMs = nowMs - 3 * 24 * 60 * 60 * 1000;
		svc.handleLogRecord(makeLogRecord({
			level: 'error',
			loggerName: 'deliver',
			message: 'Old delivery failure',
			timestamp: new Date(oldMs).toISOString(),
		}));
		await svc.flushPendingToRedis(nowMs);
		expect((await svc.getSummary('24h', nowMs)).totalCount).toBe(3);
		expect((await svc.getSummary('7d', nowMs)).totalCount).toBe(4);

		// Clear removes everything
		await svc.clearAll();
		const cleared = await svc.getSummary('7d', nowMs);
		expect(cleared.totalCount).toBe(0);
		expect(cleared.items).toHaveLength(0);
	});

	test('enforces per-second storm rate limit (50/s)', async () => {
		const { redis } = createMemoryRedis();
		const svc = new ServerErrorTelemetryService(mockConfig, redis);
		const nowMs = Date.parse('2026-12-20T12:00:00.000Z');

		for (let i = 0; i < 80; i++) {
			svc.handleLogRecord(makeLogRecord({
				level: 'error',
				loggerName: 'api',
				message: 'Storm failure',
				timestamp: new Date(nowMs).toISOString(),
			}));
		}

		const summary = await svc.getSummary('24h', nowMs);
		expect(summary.totalCount).toBe(50);
	});

	test('evicts oldest fingerprints beyond SERVER_ERROR_MAX_FINGERPRINTS on flush', async () => {
		const { redis } = createMemoryRedis();
		const svc = new ServerErrorTelemetryService(mockConfig, redis);
		const baseMs = Date.parse('2026-12-20T10:00:00.000Z');

		// Flush in batches of 40 across distinct seconds to bypass per-second storm cap
		for (let batch = 0; batch < 6; batch++) {
			const ts = baseMs + batch * 2_000;
			for (let j = 0; j < 40; j++) {
				const idx = batch * 40 + j;
				svc.handleLogRecord(makeLogRecord({
					level: 'error',
					loggerName: `svc-${idx}`,
					message: `Unique error kind ${String.fromCharCode(65 + (idx % 26))}_${idx}`,
					timestamp: new Date(ts + j).toISOString(),
				}));
			}
			await svc.flushPendingToRedis(ts + 1_000);
		}

		const summary = await svc.getSummary('7d', baseMs + 20_000);
		expect(summary.uniqueFingerprints).toBe(SERVER_ERROR_MAX_FINGERPRINTS);
	});

	test('prunes expired hour buckets on long-lived hot fingerprints', async () => {
		const { redis, hashes } = createMemoryRedis();
		const svc = new ServerErrorTelemetryService(mockConfig, redis);
		const day1 = Date.parse('2026-12-01T10:00:00.000Z');
		const day10 = Date.parse('2026-12-10T10:00:00.000Z');

		svc.handleLogRecord(makeLogRecord({
			level: 'error',
			loggerName: 'api',
			message: 'Hot repeating error',
			timestamp: new Date(day1).toISOString(),
		}));
		await svc.flushPendingToRedis(day1);

		svc.handleLogRecord(makeLogRecord({
			level: 'error',
			loggerName: 'api',
			message: 'Hot repeating error',
			timestamp: new Date(day10).toISOString(),
		}));
		await svc.flushPendingToRedis(day10);

		const hourKeys = [...hashes.entries()].filter(([k]) => k.startsWith('pari:rum:srvErr:h:'));
		expect(hourKeys).toHaveLength(1);
		const remainingFields = [...hourKeys[0][1].keys()];
		expect(remainingFields).toEqual([String(Math.floor(day10 / 3_600_000) * 3_600_000)]);
	});

	test('keeps monotonic lastSeen and fatal level when older worker flushes out of order', async () => {
		const { redis } = createMemoryRedis();
		const workerNew = new ServerErrorTelemetryService(mockConfig, redis);
		const workerOld = new ServerErrorTelemetryService(mockConfig, redis);
		const tNew = Date.parse('2026-12-20T12:00:10.000Z');
		const tOld = Date.parse('2026-12-20T12:00:00.000Z');

		workerNew.handleLogRecord(makeLogRecord({
			level: 'fatal',
			loggerName: 'queue',
			message: 'Broker crash',
			error: { type: 'BrokerError', message: 'Broker crash' },
			timestamp: new Date(tNew).toISOString(),
		}));
		await workerNew.flushPendingToRedis(tNew);

		workerOld.handleLogRecord(makeLogRecord({
			level: 'error',
			loggerName: 'queue',
			message: 'Broker crash',
			error: { type: 'BrokerError', message: 'Broker crash' },
			timestamp: new Date(tOld).toISOString(),
		}));
		await workerOld.flushPendingToRedis(tNew + 1000);

		const summary = await workerNew.getSummary('24h', tNew + 2000);
		expect(summary.items).toHaveLength(1);
		expect(summary.items[0].level).toBe('fatal');
		expect(summary.items[0].lastSeen).toBe(new Date(tNew).toISOString());
		expect(summary.items[0].count).toBe(2);
	});

	test('serializes clearAll after an in-flight flush so cleared errors do not reappear', async () => {
		let releaseFlush!: () => void;
		let blockedOnce = false;
		const { redis } = createMemoryRedis({
			onBeforeExec: async () => {
				if (!blockedOnce) {
					blockedOnce = true;
					await new Promise<void>((resolve) => {
						releaseFlush = resolve;
					});
				}
			},
		});
		const svc = new ServerErrorTelemetryService(mockConfig, redis);
		const nowMs = Date.parse('2026-12-20T12:00:00.000Z');

		svc.handleLogRecord(makeLogRecord({
			level: 'error',
			loggerName: 'api',
			message: 'In-flight error',
			timestamp: new Date(nowMs).toISOString(),
		}));

		const flushP = svc.flushPendingToRedis(nowMs);
		const clearP = svc.clearAll();
		releaseFlush();
		await Promise.all([flushP, clearP]);

		const summary = await svc.getSummary('7d', nowMs + 1000);
		expect(summary.totalCount).toBe(0);
		expect(summary.items).toHaveLength(0);
	});
});

describe('LogManager record listener safety', () => {
	test('guards against listener re-entrancy and isolates listener exceptions', () => {
		const written: LogRecord[] = [];
		const backend: LogBackend = {
			write: (record) => written.push(record),
		};
		const manager = new LogManager(backend, {
			isQuiet: () => false,
			isVerbose: () => false,
			getNodeEnv: () => 'production',
		});

		const observed: string[] = [];
		manager.addRecordListener(() => {
			throw new Error('listener boom');
		});
		const detach = manager.addRecordListener((record) => {
			observed.push(record.message);
			// Re-entrant write inside listener should still hit backend, but NOT re-trigger listeners
			manager.write({
				level: 'error',
				message: 'reentrant error',
				context: [{ name: 'nested' }],
			});
		});

		manager.write({
			level: 'error',
			message: 'outer error',
			context: [{ name: 'api' }],
		});

		expect(written.map((r) => r.message)).toEqual(['outer error', 'reentrant error']);
		expect(observed).toEqual(['outer error']);

		detach();
		manager.write({
			level: 'error',
			message: 'after detach',
			context: [{ name: 'api' }],
		});
		expect(observed).toEqual(['outer error']);
	});
});

describe('buildAiExportBundle serverErrors integration', () => {
	test('attaches serverErrors breakdown and emits server_error anomalies for fatal/high-frequency errors', () => {
		const bundle = buildAiExportBundle({
			filters: { range: '7d' },
			from: new Date('2026-12-13T10:00:00.000Z'),
			to: new Date('2026-12-20T10:00:00.000Z'),
			currentVersion: '2026.12.0-pari.58',
			previousVersion: null,
			histRows: [],
			cntRows: [],
			serverErrors: {
				totalCount: 15,
				fatalCount: 2,
				uniqueFingerprints: 2,
				retentionDays: 7,
				byLogger: [
					{ logger: 'queue', count: 2, unique: 1 },
					{ logger: 'api', count: 13, unique: 1 },
				],
				items: [
					{
						fingerprint: 'aaaa1111bbbb',
						level: 'fatal',
						logger: 'queue',
						errorType: 'FatalError',
						template: 'Worker crashed',
						sampleMessage: 'Worker crashed',
						stack: 'at Worker.run (packages/backend/src/queue.ts:10:2)',
						count: 2,
						firstSeen: '2026-12-20T09:00:00.000Z',
						lastSeen: '2026-12-20T10:00:00.000Z',
						lastVersion: '2026.12.0-pari.58',
					},
					{
						fingerprint: 'cccc2222dddd',
						level: 'error',
						logger: 'api',
						errorType: 'QueryFailedError',
						template: 'deadlock detected',
						sampleMessage: 'deadlock detected',
						stack: '',
						count: 13,
						firstSeen: '2026-12-20T08:00:00.000Z',
						lastSeen: '2026-12-20T10:00:00.000Z',
						lastVersion: '2026.12.0-pari.58',
					},
				],
			},
		});

		expect(bundle.breakdowns.serverErrors?.totalCount).toBe(15);
		expect(bundle.breakdowns.serverErrors?.items).toHaveLength(2);
		const srvAnomalies = bundle.anomalies.filter((a) => a.metric === 'server_error');
		expect(srvAnomalies).toHaveLength(2);
		expect(srvAnomalies[0].severity).toBe('high');
		expect(srvAnomalies[1].severity).toBe('medium');
		expect(normalizeErrorTemplate('failed(StatusError: 500) attempts=1/8 age=1m')).toBe(
			normalizeErrorTemplate('failed(StatusError: 500) attempts=4/8 age=12m'),
		);
	});
});
