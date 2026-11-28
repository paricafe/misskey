/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { ApiCallService } from './ApiCallService.js';

describe('ApiCallService conditional GET ETag', () => {
	function createService() {
		const service = Object.create(ApiCallService.prototype) as ApiCallService;
		const callSpy = vi.fn().mockResolvedValue({ emojis: [] });
		Object.assign(service, {
			telemetryService: {
				startSpan: (_name: string, fn: () => Promise<void>) => fn(),
			},
			authenticateService: {
				authenticate: vi.fn().mockResolvedValue([null, null]),
			},
		});
		Object.defineProperty(service, 'call', { value: callSpy });
		Object.defineProperty(service, 'send', { value: vi.fn((reply: any, res: any) => reply.send(res)) });
		return { service, callSpy };
	}

	test('returns 304 Not Modified without calling endpoint exec when If-None-Match matches weak ETag', async () => {
		const { service, callSpy } = createService();
		const headers = new Map<string, string>();
		const reply = {
			header: vi.fn((k: string, v: string) => headers.set(k, v)),
			code: vi.fn(),
			send: vi.fn(),
		};

		await service.handleRequest(
			{
				name: 'emojis',
				meta: { allowGet: true, cacheSec: 3600 },
				params: {},
				exec: vi.fn(),
				getEtag: vi.fn().mockResolvedValue('W/"abc123"'),
			} as never,
			{
				method: 'GET',
				query: {},
				body: undefined,
				headers: { 'if-none-match': '"abc123"' },
			} as never,
			reply as never,
		);

		expect(callSpy).not.toHaveBeenCalled();
		expect(reply.code).toHaveBeenCalledWith(304);
		expect(reply.send).toHaveBeenCalledWith();
		expect(headers.get('ETag')).toBe('W/"abc123"');
		expect(headers.get('Cache-Control')).toBe('public, max-age=3600');
	});

	test('calls endpoint and sends 200 with ETag when If-None-Match does not match', async () => {
		const { service, callSpy } = createService();
		const headers = new Map<string, string>();
		const reply = {
			header: vi.fn((k: string, v: string) => headers.set(k, v)),
			code: vi.fn(),
			send: vi.fn(),
		};

		await service.handleRequest(
			{
				name: 'emojis',
				meta: { allowGet: true, cacheSec: 3600 },
				params: {},
				exec: vi.fn(),
				getEtag: vi.fn().mockResolvedValue('W/"new456"'),
			} as never,
			{
				method: 'GET',
				query: {},
				body: undefined,
				headers: { 'if-none-match': 'W/"old123"' },
			} as never,
			reply as never,
		);

		expect(callSpy).toHaveBeenCalledTimes(1);
		expect(reply.code).not.toHaveBeenCalledWith(304);
		expect(headers.get('ETag')).toBe('W/"new456"');
		expect(headers.get('Cache-Control')).toBe('public, max-age=3600');
	});
});
