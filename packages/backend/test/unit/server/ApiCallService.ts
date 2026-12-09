/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { PassThrough } from 'node:stream';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import multipart from '@fastify/multipart';
import { ApiCallService } from '@/server/api/ApiCallService.js';
import Logger from '@/logger.js';
import { envOption } from '@/env.js';
import { logManager } from '@/logging/logging-runtime.js';
import { PrettyConsoleBackend } from '@/logging/PrettyConsoleBackend.js';
import type { LogBackend } from '@/logging/LogBackend.js';
import type { LogRecord } from '@/logging/types.js';

function createReply() {
	return {
		code: vi.fn(),
		header: vi.fn(),
		send: vi.fn(),
	};
}

function createService() {
	const authenticateService = {
		authenticate: vi.fn().mockResolvedValue([null, null]),
	};
	const telemetryService = {
		startSpan: vi.fn((_name: string, callback: () => unknown) => callback()),
		captureMessage: vi.fn(),
	};
	const apiLoggerService = { logger: new Logger('api') };

	const service = new ApiCallService(
		{} as never,
		{} as never,
		{} as never,
		authenticateService as never,
		{} as never,
		{} as never,
		apiLoggerService as never,
		telemetryService as never,
	);
	return { service, telemetryService };
}

describe('ApiCallService structured error logging', () => {
	test('redacts API credentials and serializes the endpoint error', async () => {
		const write = vi.fn<LogBackend['write']>();
		logManager.setBackend({ write });
		const previousQuiet = envOption.quiet;
		envOption.quiet = false;
		const { service, telemetryService } = createService();
		try {
			const reply = createReply();
			const endpoint = {
				name: 'notes/show',
				meta: {},
				params: {},
				exec: vi.fn().mockRejectedValue(new TypeError('broken endpoint')),
			};
			const request = {
				method: 'POST',
				body: {
					i: 'native-token',
					password: 'password',
					options: { visible: true },
				},
				query: {},
				headers: {},
				ip: '127.0.0.1',
			};

			await service.handleRequest(endpoint as never, request as never, reply as never);

			const record = write.mock.calls[0][0] as LogRecord;
			expect(record).toMatchObject({
				eventName: 'api.endpoint.failed',
				attributes: {
					'api.endpoint': 'notes/show',
					'api.params': {
						i: '[REDACTED]',
						password: '[REDACTED]',
						options: { visible: true },
					},
				},
				error: { type: 'TypeError', message: 'broken endpoint' },
			});
			expect(record.attributes?.['error.id']).toEqual(expect.any(String));
			expect(telemetryService.captureMessage.mock.calls[0][1].extra).not.toHaveProperty('ps');
		} finally {
			service.dispose();
			envOption.quiet = previousQuiet;
			logManager.setBackend(new PrettyConsoleBackend({ output: () => undefined }));
		}
	});
});

describe('ApiCallService multipart requests', () => {
	const BOUNDARY = 'boundary';

	type Part = { name: string; value: string; filename?: string };

	function createBody(parts: Part[], end = true): Buffer {
		const chunks = parts.map(({ name, value, filename }) => filename != null
			? `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n${value}\r\n`
			: `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`);
		if (end) chunks.push(`--${BOUNDARY}--\r\n`);
		return Buffer.from(chunks.join(''));
	}

	const file: Part = { name: 'file', value: 'x', filename: 'a.bin' };

	function splitAfterFile(before: Part[], after: Part[]): [Buffer, Buffer] {
		const body = createBody([...before, file, ...after]).toString();
		const index = body.indexOf('\r\n\r\n', body.indexOf(`name="${after[0].name}"`)) + 4;
		return [Buffer.from(body.slice(0, index)), Buffer.from(body.slice(index))];
	}

	let service: ApiCallService;
	let call: ReturnType<typeof vi.fn>;
	let app: FastifyInstance;

	function setupApp() {
		service = createService().service;
		call = vi.fn(async () => ({ ok: true }));
		Object.defineProperty(service, 'call', { value: call });

		app = Fastify();
		app.register(multipart, {
			limits: { fileSize: 1024, files: 1, fields: 3, fieldSize: 8, parts: 4 },
		});
		app.post('/upload', async (request, reply) => {
			await service.handleMultipartRequest({ name: 'drive/files/create', meta: {}, params: {}, exec: vi.fn() } as never, request as never, reply);
			return reply;
		});
		return app.ready();
	}

	afterEach(async () => {
		if (app) await app.close();
		if (service) service.dispose();
	});

	async function post(body: Buffer, delayedBody?: Buffer) {
		await setupApp();
		const payload = new PassThrough();
		payload.write(body);
		if (delayedBody == null) {
			payload.end();
		} else {
			setTimeout(() => payload.end(delayedBody), 50);
		}
		return await app.inject({
			method: 'POST',
			url: '/upload',
			headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
			payload,
		});
	}

	test('fields sent after the file are passed to the endpoint', async () => {
		const res = await post(...splitAfterFile([{ name: 'i', value: 'token' }], [{ name: 'name', value: 'a.png' }, { name: 'comment', value: 'hello' }]));

		expect(res.statusCode).toBe(200);
		expect(call).toHaveBeenCalledOnce();
		expect(call.mock.calls[0][3]).toEqual({ i: 'token', name: 'a.png', comment: 'hello' });
	});

	test.each([
		['before', createBody([{ name: 'comment', value: 'x'.repeat(9) }, file]), undefined],
		['after', ...splitAfterFile([], [{ name: 'comment', value: 'x'.repeat(9) }])],
	])('too long field %s the file', async (_, body, delayedBody) => {
		const res = await post(body, delayedBody);

		expect(res.statusCode).toBe(413);
		expect(call).not.toHaveBeenCalled();
	});

	test.each([
		['before', [...Array.from({ length: 4 }, (_, i) => ({ name: `f${i}`, value: 'x' })), file]],
		['after', [file, ...Array.from({ length: 4 }, (_, i) => ({ name: `f${i}`, value: 'x' }))]],
	])('too many fields %s the file', async (_, parts) => {
		const res = await post(createBody(parts));

		expect(res.statusCode).toBe(413);
		expect(call).not.toHaveBeenCalled();
	});

	test('too many files', async () => {
		const res = await post(createBody([file, { ...file, name: 'file2' }]));

		expect(res.statusCode).toBe(413);
		expect(call).not.toHaveBeenCalled();
	});

	test.each([
		['no file', createBody([{ name: 'i', value: 'token' }])],
		['unterminated body', createBody([file, { name: 'name', value: 'a' }], false)],
	])('malformed request: %s', async (_, body) => {
		const res = await post(body);

		expect(res.statusCode).toBe(400);
		expect(call).not.toHaveBeenCalled();
	});
});
