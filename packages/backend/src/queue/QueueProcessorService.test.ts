/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Bull from 'bullmq';
import { assert, describe, expect, test, vi } from 'vitest';
import { QueueProcessorService } from './QueueProcessorService.js';
import { QUEUE } from './const.js';

const workers = vi.hoisted(() => new Map<string, (job: unknown) => Promise<unknown>>());
const completed = vi.hoisted(() => new Map<string, (job: unknown, result: unknown) => void>());

vi.mock('bullmq', async importOriginal => ({
	...await importOriginal<typeof import('bullmq')>(),
	Worker: class {
		constructor(private name: string, process: (job: unknown) => Promise<unknown>) {
			workers.set(name, process);
		}

		on(event: string, listener: (job: unknown, result: unknown) => void) {
			if (event === 'completed') completed.set(this.name, listener);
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
			...Array.from({ length: QueueProcessorService.length - 4 }, () => processor),
			undefined,
		] as unknown as ConstructorParameters<typeof QueueProcessorService>;
		new QueueProcessorService(...dependencies);
		const job = {
			id: 'job-id', name: 'webhook-id', attemptsMade: 2, timestamp: Date.now(),
			data: { secret: 'private-secret', content: { text: 'private-content' }, to: 'https://hooks.example/private-token' },
		};

		const run = workers.get(queue);
		assert.isDefined(run);
		await expect(run(job)).rejects.toBe(error);
		expect(captureMessage).toHaveBeenCalledWith(expect.stringContaining('delivery failed'), {
			level: 'error', extra: { jobId: 'job-id', attemptsMade: 2 },
		});
		const report = JSON.stringify(captureMessage.mock.calls);
		for (const secret of ['private-secret', 'private-content', 'private-token']) {
			expect(report).not.toContain(secret);
		}
	});
});

describe('federation queue telemetry', () => {
	test('distinguishes successful delivery, intentional skips and rejected activities in completed events', async () => {
		const logger = { debug: vi.fn(), createSubLogger: vi.fn() };
		logger.createSubLogger.mockReturnValue(logger);
		const telemetry = { startSpan: (_name: string, run: () => unknown) => run() };
		const metrics = { count: vi.fn(), recordTiming: vi.fn() };
		const processor = { process: vi.fn() };
		const dependencies = [
			{ redisForJobQueue: {} }, { logger }, telemetry,
			...Array.from({ length: QueueProcessorService.length - 4 }, () => processor),
			metrics,
		] as unknown as ConstructorParameters<typeof QueueProcessorService>;
		new QueueProcessorService(...dependencies);
		const cases = [
			[QUEUE.DELIVER, 'Success', 'completed'],
			[QUEUE.DELIVER, 'skip (blocked)', 'skipped'],
			[QUEUE.DELIVER, 'skip (suspended)', 'skipped'],
			[QUEUE.DELIVER, 'skip (software suspended)', 'skipped'],
			[QUEUE.INBOX, 'ok', 'completed'],
			[QUEUE.INBOX, 'Blocked request: private.example', 'skipped'],
			[QUEUE.INBOX, 'Old keyId is no longer supported. acct:private@example.com', 'skipped'],
			[QUEUE.INBOX, 'skip: user not found for delete activity. https://private.example/u', 'skipped'],
			[QUEUE.INBOX, 'skip: already reacted', 'skipped'],
			[QUEUE.INBOX, 'skip 410', 'skipped'],
			[QUEUE.INBOX, 'skip', 'skipped'],
			[QUEUE.INBOX, 'Ignored announce target https://private.example/n - 410', 'skipped'],
			[QUEUE.INBOX, 'blocked notes with prohibited words', 'skipped'],
			[QUEUE.INBOX, 'actor has been suspended', 'skipped'],
			[QUEUE.INBOX, 'note contains too many mentions', 'skipped'],
			[QUEUE.INBOX, 'invalid actor', 'rejected'],
			[QUEUE.INBOX, 'invalid Note: published timestamp is malformed', 'rejected'],
			[QUEUE.INBOX, 'https://private.example/a: ok\nhttps://private.example/b: skip: no such Announce', 'rejected'],
		] as const;
		const job = { timestamp: Date.now(), attemptsMade: 0, opts: {}, data: {} };
		for (const [queue, response] of cases) {
			const run = workers.get(queue);
			const onCompleted = completed.get(queue);
			assert.isDefined(run);
			assert.isDefined(onCompleted);
			processor.process.mockResolvedValueOnce(response);
			const result = await run(job);
			expect(result).toBe(response);
			onCompleted(job, result);
		}
		const webhookCompleted = completed.get(QUEUE.USER_WEBHOOK_DELIVER);
		assert.isDefined(webhookCompleted);
		webhookCompleted(job, undefined);
		expect(metrics.count.mock.calls).toEqual(cases.map(([queue, , outcome]) => [`queue.${queue}.${outcome}`]));
	});

	test('does not log error or capture telemetry for intentional skip UnrecoverableError or non-final retry attempts', async () => {
		const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), createSubLogger: vi.fn() };
		logger.createSubLogger.mockReturnValue(logger);
		const captureMessage = vi.fn();
		const telemetry = { startSpan: (_name: string, run: () => unknown) => run(), captureMessage };
		const metrics = { count: vi.fn(), recordTiming: vi.fn() };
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
			...Array.from({ length: QueueProcessorService.length - 4 }, () => processor),
			metrics,
		] as unknown as ConstructorParameters<typeof QueueProcessorService>;
		new QueueProcessorService(...dependencies);

		const run = workers.get(QUEUE.INBOX);
		assert.isDefined(run);
		await expect(run({
			id: 'j-skip', timestamp: Date.now() - 500, attemptsMade: 0, opts: { attempts: 8 }, data: {},
		})).rejects.toBe(skipErr);
		expect(logger.error).not.toHaveBeenCalled();
		expect(logger.info).toHaveBeenCalledTimes(1);
		expect(captureMessage).not.toHaveBeenCalled();

		await expect(run({
			id: 'j-retry', attemptsMade: 1, opts: { attempts: 8 }, data: {},
		})).rejects.toBe(transientErr);
		expect(logger.error).not.toHaveBeenCalled();
		expect(logger.warn).toHaveBeenCalledTimes(1);
		expect(captureMessage).not.toHaveBeenCalled();

		await expect(run({
			id: 'j-final', attemptsMade: 7, opts: { attempts: 8 }, data: {},
		})).rejects.toBe(transientErr);
		expect(logger.error).toHaveBeenCalledTimes(1);
		expect(captureMessage).toHaveBeenCalledTimes(1);
		expect(metrics.count.mock.calls).toEqual([['queue.inbox.skipped'], ['queue.inbox.retry'], ['queue.inbox.failed']]);
		expect(metrics.recordTiming.mock.calls.map(([key]) => key)).toEqual(['queue.inbox.wait_ms', 'queue.inbox.run_ms', 'queue.inbox.run_ms', 'queue.inbox.run_ms']);
		expect(metrics.recordTiming.mock.calls[0][1]).toBeGreaterThanOrEqual(500);
	});

	test('downgrades name-matched skip UnrecoverableError to debug and keeps non-skip UnrecoverableError at error', async () => {
		const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn(), createSubLogger: vi.fn() };
		logger.createSubLogger.mockReturnValue(logger);
		const captureMessage = vi.fn();
		const telemetry = { startSpan: (_name: string, run: () => unknown) => run(), captureMessage };
		const metrics = { count: vi.fn(), recordTiming: vi.fn() };
		const nameMatchedSkipErr = Object.assign(
			new Error('skip: http-signature verification failed and no LD-Signature'),
			{ name: 'UnrecoverableError' },
		);
		const nonSkipInstanceErr = new Bull.UnrecoverableError('invalid payload');
		const nonSkipNameErr = Object.assign(new Error('410 Gone'), { name: 'UnrecoverableError' });
		const processor = {
			process: vi.fn()
				.mockRejectedValueOnce(nameMatchedSkipErr)
				.mockRejectedValueOnce(nonSkipInstanceErr)
				.mockRejectedValueOnce(nonSkipNameErr),
		};
		const dependencies = [
			{ redisForJobQueue: {} }, { logger }, telemetry,
			...Array.from({ length: QueueProcessorService.length - 4 }, () => processor),
			metrics,
		] as unknown as ConstructorParameters<typeof QueueProcessorService>;
		new QueueProcessorService(...dependencies);

		const run = workers.get(QUEUE.INBOX);
		assert.isDefined(run);

		await expect(run({
			id: 'j-skip-name', timestamp: Date.now(), attemptsMade: 0, opts: { attempts: 8 }, data: {},
		})).rejects.toBe(nameMatchedSkipErr);
		expect(logger.debug).toHaveBeenCalledTimes(1);
		expect(logger.error).not.toHaveBeenCalled();
		expect(captureMessage).not.toHaveBeenCalled();

		await expect(run({
			id: 'j-hard-fail-1', timestamp: Date.now(), attemptsMade: 0, opts: { attempts: 8 }, data: {},
		})).rejects.toBe(nonSkipInstanceErr);
		expect(logger.error).toHaveBeenCalledTimes(1);
		expect(captureMessage).toHaveBeenCalledTimes(1);

		await expect(run({
			id: 'j-hard-fail-2', timestamp: Date.now(), attemptsMade: 0, opts: { attempts: 8 }, data: {},
		})).rejects.toBe(nonSkipNameErr);
		expect(logger.error).toHaveBeenCalledTimes(2);
		expect(captureMessage).toHaveBeenCalledTimes(2);
		expect(metrics.count.mock.calls).toEqual([
			['queue.inbox.skipped'],
			['queue.inbox.failed'],
			['queue.inbox.failed'],
		]);
	});
});
