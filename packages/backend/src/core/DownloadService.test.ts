/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { HTTPError, type PlainResponse } from 'got';
import { StatusError } from '@/misc/status-error.js';

const streamMock = vi.hoisted(() => vi.fn());

vi.mock('got', async (importOriginal) => {
	const actual = await importOriginal<typeof import('got')>();
	return {
		...actual,
		default: {
			...actual.default,
			stream: (...args: unknown[]) => streamMock(...args),
		},
	};
});

import {
	DEFAULT_429_COOLDOWN_MS,
	DownloadService,
	MAX_429_COOLDOWN_MS,
	MAX_HOST_COOLDOWN_ENTRIES,
	MIN_429_COOLDOWN_MS,
	parseRetryAfterMs,
} from './DownloadService.js';

function createHttpError(statusCode: number, url: string, headers: Record<string, string> = {}) {
	const response = {
		statusCode,
		statusMessage: statusCode === 429 ? 'Too Many Requests' : 'Error',
		headers,
		url,
		body: '',
		rawBody: Buffer.alloc(0),
		request: { _onResponse: () => {}, options: { method: 'GET', url: new URL(url) } },
	} as unknown as PlainResponse;
	return new HTTPError(response);
}

function createService() {
	const logger = { info: vi.fn(), warn: vi.fn(), succ: vi.fn(), error: vi.fn() };
	return new DownloadService(
		{ userAgent: 'MisskeyTest/1.0', maxFileSize: 1024 * 1024 } as never,
		{ getAgentForHttp: () => undefined, getAgentForHttps: () => undefined } as never,
		{ getLogger: () => logger } as never,
	);
}

describe('parseRetryAfterMs', () => {
	test('uses bounded numeric seconds, future HTTP dates, and defaults otherwise', () => {
		const now = Date.UTC(2026, 11, 29, 12, 0, 0);
		expect(parseRetryAfterMs(undefined, now)).toBe(DEFAULT_429_COOLDOWN_MS);
		expect(parseRetryAfterMs('120', now)).toBe(120_000);
		expect(parseRetryAfterMs('0', now)).toBe(MIN_429_COOLDOWN_MS);
		expect(parseRetryAfterMs('86400', now)).toBe(MAX_429_COOLDOWN_MS);
		expect(parseRetryAfterMs(new Date(now + 45_000).toUTCString(), now)).toBe(45_000);
		expect(parseRetryAfterMs(new Date(now - 5_000).toUTCString(), now)).toBe(DEFAULT_429_COOLDOWN_MS);
		expect(parseRetryAfterMs('not-a-date', now)).toBe(DEFAULT_429_COOLDOWN_MS);
	});
});

describe('DownloadService 429 per-host cooldown', () => {
	const tempFiles: string[] = [];

	afterEach(async () => {
		vi.useRealTimers();
		streamMock.mockReset();
		await Promise.all(tempFiles.splice(0).map((f) => fs.rm(f, { force: true })));
	});

	async function makeTargetFile() {
		const target = path.join(os.tmpdir(), `misskey-dl-${Math.random().toString(36).slice(2)}.bin`);
		tempFiles.push(target);
		return target;
	}

	test('cools down only the rate-limited host, skips network during cooldown, and recovers after TTL', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(Date.UTC(2026, 11, 29, 12, 0, 0));
		const service = createService();
		const target = await makeTargetFile();

		streamMock.mockImplementationOnce(() => {
			const s = new PassThrough();
			queueMicrotask(() => s.destroy(createHttpError(429, 'https://limited.example/a.png', { 'retry-after': '30' })));
			return s;
		});

		await expect(service.downloadUrl('https://limited.example/a.png', target)).rejects.toSatisfy(
			(err: unknown) => err instanceof StatusError && err.statusCode === 429,
		);
		expect(streamMock).toHaveBeenCalledTimes(1);

		await expect(service.downloadUrl('https://limited.example/b.png', target)).rejects.toSatisfy(
			(err: unknown) => err instanceof StatusError && err.statusCode === 429 && err.message.includes('host cooldown'),
		);
		expect(streamMock).toHaveBeenCalledTimes(1);

		streamMock.mockImplementationOnce(() => {
			const s = new PassThrough();
			queueMicrotask(() => s.end('ok'));
			return s;
		});
		await expect(service.downloadUrl('https://other.example/c.png', target)).resolves.toEqual({ filename: 'c.png' });
		expect(streamMock).toHaveBeenCalledTimes(2);

		vi.advanceTimersByTime(30_001);
		streamMock.mockImplementationOnce(() => {
			const s = new PassThrough();
			queueMicrotask(() => s.end('recovered'));
			return s;
		});
		await expect(service.downloadUrl('https://limited.example/d.png', target)).resolves.toEqual({ filename: 'd.png' });
		expect(streamMock).toHaveBeenCalledTimes(3);
	});

	test('bounds host cooldown cache capacity under many rate-limited hosts', async () => {
		const service = createService();
		const target = await makeTargetFile();
		const totalHosts = MAX_HOST_COOLDOWN_ENTRIES + 100;

		for (let i = 0; i < totalHosts; i++) {
			const url = `https://host-${i}.example/file.png`;
			streamMock.mockImplementationOnce(() => {
				const s = new PassThrough();
				queueMicrotask(() => s.destroy(createHttpError(429, url)));
				return s;
			});
			await expect(service.downloadUrl(url, target)).rejects.toBeInstanceOf(StatusError);
		}

		const cache = (service as unknown as { hostCooldownUntil: Map<string, number> }).hostCooldownUntil;
		expect(cache.size).toBe(MAX_HOST_COOLDOWN_ENTRIES);
		expect(cache.has('host-0.example')).toBe(false);
		expect(cache.has(`host-${totalHosts - 1}.example`)).toBe(true);
	});
});
