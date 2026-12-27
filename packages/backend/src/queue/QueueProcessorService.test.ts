/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Bull from 'bullmq';
import { describe, expect, test, vi } from 'vitest';
import { QueueProcessorService } from './QueueProcessorService.js';
import { QUEUE } from './const.js';

const workers = vi.hoisted(() => new Map<string, (job: unknown) => Promise<unknown>>());

vi.mock('bullmq', async importOriginal => ({
	...await importOriginal<typeof import('bullmq')>(),
	Worker: class {
		constructor(name: string, process: (job: unknown) => Promise<unknown>) {
			workers.set(name, process);
		}

		on() {
			return this;
		}
	},
}));

describe('webhook failure telemetry', () => {
	test.each([QUEUE.USER_WEBHOOK_DELIVER, QUEUE.SYSTEM_WEBHOOK_DELIVER])('omits credentials and payloads from %s failures', async (queue) => {
		const error = Object.assign(new Error('delivery failed'), { request: { headers: { secret: 'private-secret' } } });
		const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), createSubLogger: vi.fn() };
		logger.createSubLogger.mockReturnValue(logger);
		const captureMessage = vi.fn();
		const telemetry = { startSpan: (_name: string, run: () => unknown) => run(), captureMessage };
		const processor = { process: vi.fn().mockRejectedValue(error) };
		const dependencies = [
			{ redisForJobQueue: {} }, { logger }, telemetry,
			...Array.from({ length: QueueProcessorService.length - 3 }, () => processor),
		] as unknown as ConstructorParameters<typeof QueueProcessorService>;
		new QueueProcessorService(...dependencies);
		const job = {
			id: 'job-id', name: 'webhook-id', attemptsMade: 2, timestamp: Date.now(),
			data: { secret: 'private-secret', content: { text: 'private-content' }, to: 'https://hooks.example/private-token' },
		};

		await expect(workers.get(queue)!(job)).rejects.toBe(error);
		expect(captureMessage).toHaveBeenCalledWith(expect.stringContaining('delivery failed'), {
			level: 'error', extra: { jobId: 'job-id', attemptsMade: 2 },
		});
		const report = JSON.stringify(captureMessage.mock.calls);
		for (const secret of ['private-secret', 'private-content', 'private-token']) {
			expect(report).not.toContain(secret);
		}
	});

	test('does not log error or capture telemetry for intentional skip UnrecoverableError or non-final retry attempts', async () => {
		const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), createSubLogger: vi.fn() };
		logger.createSubLogger.mockReturnValue(logger);
		const captureMessage = vi.fn();
		const telemetry = { startSpan: (_name: string, run: () => unknown) => run(), captureMessage };
		const skipErr = new Bull.UnrecoverableError('skip: Ignored deleted actors on both ends');
		const transientErr = new Error('transient timeout');
		const processor = {
			process: vi.fn()
				.mockRejectedValueOnce(skipErr)
				.mockRejectedValueOnce(transientErr)
				.mockRejectedValueOnce(transientErr),
		};
		const dependencies = [
			{ redisForJobQueue: {} }, { logger }, telemetry,
			...Array.from({ length: QueueProcessorService.length - 3 }, () => processor),
		] as unknown as ConstructorParameters<typeof QueueProcessorService>;
		new QueueProcessorService(...dependencies);

		await expect(workers.get(QUEUE.INBOX)!({
			id: 'j-skip', attemptsMade: 0, opts: { attempts: 8 }, data: {},
		})).rejects.toBe(skipErr);
		expect(logger.error).not.toHaveBeenCalled();
		expect(logger.info).toHaveBeenCalledTimes(1);
		expect(captureMessage).not.toHaveBeenCalled();

		await expect(workers.get(QUEUE.INBOX)!({
			id: 'j-retry', attemptsMade: 1, opts: { attempts: 8 }, data: {},
		})).rejects.toBe(transientErr);
		expect(logger.error).not.toHaveBeenCalled();
		expect(logger.warn).toHaveBeenCalledTimes(1);
		expect(captureMessage).not.toHaveBeenCalled();

		await expect(workers.get(QUEUE.INBOX)!({
			id: 'j-final', attemptsMade: 7, opts: { attempts: 8 }, data: {},
		})).rejects.toBe(transientErr);
		expect(logger.error).toHaveBeenCalledTimes(1);
		expect(captureMessage).toHaveBeenCalledTimes(1);
	});
});
