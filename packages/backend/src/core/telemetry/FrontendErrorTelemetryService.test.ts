/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type * as Redis from 'ioredis';
import { validateAndNormalizeIngestPayload } from './client-telemetry-schema.js';
import { buildAiExportBundle } from './client-telemetry-aggregator.js';
import {
	buildFrontendErrorFingerprint,
	FRONTEND_ERROR_MAX_FINGERPRINTS,
	FrontendErrorTelemetryService,
} from './FrontendErrorTelemetryService.js';

function createMemoryRedis(): {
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
				exec: async () => ops.map((fn) => [null, fn()]),
			};
			return pipe;
		},
	};
	return { redis: redis as unknown as Redis.Redis, hashes };
}

describe('FrontendErrorTelemetryService', () => {
	test('validates crashSamples in ingest payload with bounds and whitelists', () => {
		const res = validateAndNormalizeIngestPayload({
			schemaVersion: 1,
			ctx: {
				client: 'classic-web-mobile',
				version: '2026.12.0-pari.59',
				platform: 'mobile-webkit',
				netClass: 'medium',
			},
			crashSamples: [
				{
					route: 'user:profile',
					errorType: 'ReferenceError',
					message: 'Cannot access X before initialization',
					topFrame: 'at setup (/assets/home-Ab12Cd34.js:1:4512)',
					stack: 'at setup (/assets/home-Ab12Cd34.js:1:4512)',
					count: 999,
				},
				{
					route: 'evil/route',
					errorType: 'EvilError',
					message: 'Some custom failure',
					topFrame: '',
					count: 2,
				},
			],
		}, new Set(['2026.12.0-pari.59']));

		expect(res).not.toBeNull();
		expect(res!.crashSamples).toHaveLength(2);
		expect(res!.crashSamples[0].count).toBe(50);
		expect(res!.crashSamples[1].route).toBe('other');
		expect(res!.crashSamples[1].errorType).toBe('Other');
	});

	test('merges chunk hashes across releases, separates classic vs pakki, and redacts PII', () => {
		const fp1 = buildFrontendErrorFingerprint({
			client: 'classic-web-mobile',
			route: 'user:profile',
			errorType: 'ReferenceError',
			message: 'Failed for @alice@pari.cafe mail alice@example.com url https://pari.cafe/@alice?i=secret',
			topFrame: 'at setup (https://pari.cafe/assets/home-Ab12Cd34.js:1:4512)',
		});
		const fp2 = buildFrontendErrorFingerprint({
			client: 'classic-pwa-mobile',
			route: 'user:profile',
			errorType: 'ReferenceError',
			message: 'Failed for @bob@remote.social mail bob@example.org url https://pari.cafe/@bob?i=other',
			topFrame: 'at setup (https://pari.cafe/assets/home-Zz99Yy88.js:1:9001)',
		});
		const fpPakki = buildFrontendErrorFingerprint({
			client: 'pakki-web-mobile',
			route: 'user:profile',
			errorType: 'ReferenceError',
			message: 'Failed for @alice@pari.cafe mail alice@example.com url https://pari.cafe/@alice?i=secret',
			topFrame: 'at setup (https://pari.cafe/assets/home-Ab12Cd34.js:1:4512)',
		});

		expect(fp1.fingerprint).toBe(fp2.fingerprint);
		expect(fp1.fingerprint).not.toBe(fpPakki.fingerprint);
		expect(fp1.sampleMessage).not.toContain('alice@example.com');
		expect(fp1.sampleMessage).not.toContain('secret');
		expect(fp1.sampleMessage).not.toContain('@alice');
		expect(fp1.topFrame).toContain('/assets/home-Ab12Cd34.js:1:4512');
		expect(fp1.topFrame).not.toContain('https://pari.cafe');

		const sensitive = buildFrontendErrorFingerprint({
			client: 'classic-web-pc',
			route: 'other',
			errorType: 'Other',
			message: '{"token":"demo pass phrase","password":"my \\"secret\\" pass","i":"demo456"} Authorization: Token demo789 Cookie: a=1; sid=demo000 /?i=demo999 @a',
			topFrame: '',
		});
		expect(sensitive.sampleMessage).not.toContain('demo');
		expect(sensitive.sampleMessage).not.toContain('phrase');
		expect(sensitive.sampleMessage).not.toContain('secret');
		expect(sensitive.sampleMessage).not.toContain('@a');
	});

	test('filters by client/platform/range, enforces cap, prunes old hours, and clears', async () => {
		const { redis, hashes } = createMemoryRedis();
		const svc = new FrontendErrorTelemetryService(redis);
		const day1 = Date.parse('2026-12-10T10:00:00.000Z');
		const day10 = Date.parse('2026-12-20T10:00:00.000Z');

		await svc.ingestSamples(
			{ client: 'classic-web-mobile', version: '2026.12.0-pari.59', platform: 'mobile-webkit' },
			[{
				route: 'user:profile',
				errorType: 'ReferenceError',
				message: 'Cannot access X before initialization',
				topFrame: '/assets/home-Ab12Cd34.js:1:4512',
				stack: 'at setup (/assets/home-Ab12Cd34.js:1:4512)',
				count: 3,
			}],
			day1,
		);
		await svc.ingestSamples(
			{ client: 'classic-web-mobile', version: '2026.12.0-pari.59', platform: 'mobile-webkit' },
			[{
				route: 'user:profile',
				errorType: 'ReferenceError',
				message: 'Cannot access X before initialization',
				topFrame: '/assets/home-Zz99Yy88.js:1:9001',
				stack: 'at setup (/assets/home-Zz99Yy88.js:1:9001)',
				count: 2,
			}],
			day10,
		);
		await svc.ingestSamples(
			{ client: 'pakki-web-pc', version: '2026.12.0-pari.59', platform: 'desktop-chromium' },
			[{
				route: 'timeline:home',
				errorType: 'TypeError',
				message: 'Cannot read properties of undefined',
				topFrame: '/assets/timeline-11223344.js:1:200',
				stack: '',
				count: 4,
			}],
			day10,
		);

		// Old day1 hour field should have been pruned on day10
		const hourKeys = [...hashes.entries()].filter(([k]) => k.startsWith('pari:rum:feErr:h:'));
		expect(hourKeys).toHaveLength(2);
		for (const [, map] of hourKeys) {
			expect([...map.keys()].every((k) => k.startsWith(`${Math.floor(day10 / 3_600_000) * 3_600_000}|`))).toBe(true);
		}

		// Cross-dimension accuracy: same logical fingerprint reported from Classic PC (3x) and Classic Mobile (2x)
		await svc.ingestSamples(
			{ client: 'classic-web-pc', version: '2026.12.0-pari.58', platform: 'desktop-chromium', netClass: 'fast' },
			[{
				route: 'user:profile',
				errorType: 'ReferenceError',
				message: 'Cannot access X before initialization',
				topFrame: '/assets/home-Ab12Cd34.js:1:4512',
				stack: 'at pcSetup (/assets/home-Ab12Cd34.js:1:4512)',
				count: 3,
			}],
			day10 + 500,
		);

		const classicPcOnly = await svc.getSummary({ range: '7d', client: 'classic-web-pc' }, day10 + 1000);
		expect(classicPcOnly.totalCount).toBe(3);
		expect(classicPcOnly.items[0].client).toBe('classic-web-pc');
		expect(classicPcOnly.items[0].lastVersion).toBe('2026.12.0-pari.58');
		expect(classicPcOnly.items[0].topFrame).toBe('/assets/home-Ab12Cd34.js:1:4512');
		expect(classicPcOnly.items[0].stack).toContain('pcSetup');

		// When same client upgrades to v59, filtering v58 must not leak v59 stack
		await svc.ingestSamples(
			{ client: 'classic-web-pc', version: '2026.12.0-pari.59', platform: 'desktop-chromium', netClass: 'fast' },
			[{
				route: 'user:profile',
				errorType: 'ReferenceError',
				message: 'Cannot access X before initialization',
				topFrame: '/assets/home-NewHash99.js:2:99',
				stack: 'at v59Stack (/assets/home-NewHash99.js:2:99)',
				count: 1,
			}],
			day10 + 600,
		);
		const classicPcV58 = await svc.getSummary({ range: '7d', client: 'classic-web-pc', version: '2026.12.0-pari.58' }, day10 + 1000);
		expect(classicPcV58.totalCount).toBe(3);
		expect(classicPcV58.items[0].stack).toBe('');
		expect(classicPcV58.items[0].topFrame).toBe('');

		const classicMobileOnly = await svc.getSummary({ range: '7d', client: 'classic-web-mobile' }, day10 + 1000);
		expect(classicMobileOnly.totalCount).toBe(2);
		expect(classicMobileOnly.items[0].client).toBe('classic-web-mobile');
		expect(classicMobileOnly.items[0].platform).toBe('mobile-webkit');
		expect(classicMobileOnly.items[0].topFrame).toBe('/assets/home-Zz99Yy88.js:1:9001');
		expect(classicMobileOnly.items[0].stack).not.toContain('pcSetup');

		const slowOnly = await svc.getSummary({ range: '7d', netClass: 'slow' }, day10 + 1000);
		expect(slowOnly.totalCount).toBe(0);

		const all = await svc.getSummary({ range: '7d' }, day10 + 1000);
		expect(all.totalCount).toBe(10);
		expect(all.uniqueFingerprints).toBe(2);

		const mobileOnly = await svc.getSummary({ range: '7d', client: 'all-mobile' }, day10 + 1000);
		expect(mobileOnly.totalCount).toBe(2);
		expect(mobileOnly.items[0].route).toBe('user:profile');

		const bundle = buildAiExportBundle({
			filters: { range: '7d' },
			from: new Date(day10 - 7 * 86_400_000),
			to: new Date(day10),
			currentVersion: '2026.12.0-pari.59',
			previousVersion: null,
			histRows: [],
			cntRows: [],
			crashFingerprints: all,
		});
		expect(bundle.breakdowns.crashFingerprints?.totalCount).toBe(10);

		await svc.clearAll();
		const cleared = await svc.getSummary({ range: '7d' }, day10 + 2000);
		expect(cleared.totalCount).toBe(0);
	});

	test('propagates Redis errors from clearAll instead of reporting false success', async () => {
		const brokenRedis = {
			zrange: async () => {
				throw new Error('redis down');
			},
		} as unknown as Redis.Redis;
		const svc = new FrontendErrorTelemetryService(brokenRedis);
		await expect(svc.clearAll()).rejects.toThrow('redis down');
	});

	test('evicts oldest fingerprints beyond FRONTEND_ERROR_MAX_FINGERPRINTS', async () => {
		const { redis } = createMemoryRedis();
		const svc = new FrontendErrorTelemetryService(redis);
		const baseMs = Date.parse('2026-12-20T10:00:00.000Z');

		for (let batch = 0; batch < 5; batch++) {
			const ts = baseMs + batch * 2_000;
			const samples = [];
			for (let j = 0; j < 40; j++) {
				const idx = batch * 40 + j;
				samples.push({
					route: 'other' as const,
					errorType: 'TypeError' as const,
					message: `Unique crash kind ${String.fromCharCode(65 + (idx % 26))}_${idx}`,
					topFrame: `/assets/mod_${idx}.js:1:1`,
					stack: '',
					count: 1,
				});
			}
			await svc.ingestSamples(
				{ client: 'classic-web-pc', version: '2026.12.0-pari.59', platform: 'desktop-chromium' },
				samples,
				ts,
			);
		}

		const summary = await svc.getSummary({ range: '7d' }, baseMs + 20_000);
		expect(summary.uniqueFingerprints).toBe(FRONTEND_ERROR_MAX_FINGERPRINTS);
	});

	test('hides mismatched sample stack when filtering same client by another platform or netClass', async () => {
		const { redis } = createMemoryRedis();
		const svc = new FrontendErrorTelemetryService(redis);
		const t1 = Date.parse('2026-12-20T10:05:00.000Z');
		const t2 = Date.parse('2026-12-20T10:15:00.000Z');

		await svc.ingestSamples(
			{ client: 'classic-web-pc', version: '2026.12.0-pari.59', platform: 'desktop-firefox', netClass: 'slow' },
			[{
				route: 'user:profile',
				errorType: 'ReferenceError',
				message: 'Cannot access X before initialization',
				topFrame: '/assets/home-Aa11Bb22.js:1:100',
				stack: 'at ffStack (/assets/home-Aa11Bb22.js:1:100)',
				count: 2,
			}],
			t1,
		);
		await svc.ingestSamples(
			{ client: 'classic-web-pc', version: '2026.12.0-pari.59', platform: 'desktop-chromium', netClass: 'fast' },
			[{
				route: 'user:profile',
				errorType: 'ReferenceError',
				message: 'Cannot access X before initialization',
				topFrame: '/assets/home-Cc33Dd44.js:1:200',
				stack: 'at chromeStack (/assets/home-Cc33Dd44.js:1:200)',
				count: 1,
			}],
			t2,
		);

		const firefoxFiltered = await svc.getSummary({ range: '7d', platform: 'desktop-firefox' }, t2 + 1000);
		expect(firefoxFiltered.items).toHaveLength(1);
		expect(firefoxFiltered.items[0].count).toBe(2);
		expect(firefoxFiltered.items[0].stack).toBe('');
		expect(firefoxFiltered.items[0].topFrame).toBe('');

		const slowFiltered = await svc.getSummary({ range: '7d', netClass: 'slow' }, t2 + 1000);
		expect(slowFiltered.items).toHaveLength(1);
		expect(slowFiltered.items[0].stack).toBe('');

		const chromeFiltered = await svc.getSummary({ range: '7d', platform: 'desktop-chromium', netClass: 'fast' }, t2 + 1000);
		expect(chromeFiltered.items).toHaveLength(1);
		expect(chromeFiltered.items[0].stack).toContain('chromeStack');
	});
});
