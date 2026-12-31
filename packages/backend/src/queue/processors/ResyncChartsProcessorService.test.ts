/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { ChartResyncStageError } from '@/core/chart/charts.js';
import { ResyncChartsProcessorService } from './maintenance-processors.js';

function createSetup() {
	const order: string[] = [];
	const logger = {
		info: vi.fn(),
		succ: vi.fn(),
		error: vi.fn(),
	};
	const driveChart = {
		resync: vi.fn(async () => {
			order.push('drive');
			return { chart: 'drive', aggregateMs: 1, writeMs: 0, totalMs: 1, updatedColumns: 0 };
		}),
	};
	const notesChart = {
		resync: vi.fn(async () => {
			order.push('notes');
			return { chart: 'notes', aggregateMs: 420, writeMs: 18, totalMs: 438, updatedColumns: 2 };
		}),
	};
	const usersChart = {
		resync: vi.fn(async () => {
			order.push('users');
			return { chart: 'users', aggregateMs: 35, writeMs: 12, totalMs: 47, updatedColumns: 2 };
		}),
	};
	const service = new ResyncChartsProcessorService(
		notesChart as never,
		usersChart as never,
		driveChart as never,
		{ logger: { createSubLogger: () => logger } } as never,
	);
	return { service, order, logger, driveChart, notesChart, usersChart };
}

describe(ResyncChartsProcessorService, () => {
	test('resyncs drive, notes, and users sequentially and logs per-chart stage timings', async () => {
		const { service, order, logger } = createSetup();

		await service.process();

		expect(order).toEqual(['drive', 'notes', 'users']);
		expect(logger.info).toHaveBeenCalledWith('Resync charts...');
		expect(logger.info).toHaveBeenCalledWith(
			'Resynced drive chart: aggregate=1ms write=0ms total=1ms (columns=0)',
			{ chart: 'drive', aggregateMs: 1, writeMs: 0, totalMs: 1, updatedColumns: 0 },
		);
		expect(logger.info).toHaveBeenCalledWith(
			'Resynced notes chart: aggregate=420ms write=18ms total=438ms (columns=2)',
			{ chart: 'notes', aggregateMs: 420, writeMs: 18, totalMs: 438, updatedColumns: 2 },
		);
		expect(logger.info).toHaveBeenCalledWith(
			'Resynced users chart: aggregate=35ms write=12ms total=47ms (columns=2)',
			{ chart: 'users', aggregateMs: 35, writeMs: 12, totalMs: 47, updatedColumns: 2 },
		);
		expect(logger.succ).toHaveBeenCalledTimes(1);
		expect(logger.succ.mock.calls[0][1]).toMatchObject({
			charts: [
				{ chart: 'drive', aggregateMs: 1, writeMs: 0 },
				{ chart: 'notes', aggregateMs: 420, writeMs: 18 },
				{ chart: 'users', aggregateMs: 35, writeMs: 12 },
			],
		});
		expect(logger.error).not.toHaveBeenCalled();
	});

	test('logs structured chart, stage, and elapsed ms when notes aggregate times out and stops sequence', async () => {
		const { service, logger, notesChart, usersChart } = createSetup();
		const stageErr = new ChartResyncStageError({
			chart: 'notes',
			stage: 'aggregate',
			elapsedMs: 10012,
			aggregateMs: 10012,
			writeMs: 0,
			cause: new Error('canceling statement due to statement timeout'),
		});
		notesChart.resync.mockRejectedValue(stageErr);

		await expect(service.process()).rejects.toBe(stageErr);

		expect(usersChart.resync).not.toHaveBeenCalled();
		expect(logger.succ).not.toHaveBeenCalled();
		expect(logger.error).toHaveBeenCalledTimes(1);
		expect(logger.error.mock.calls[0][0]).toMatchObject({
			message: expect.stringContaining('Failed to resync notes chart during aggregate after 10012ms'),
			attributes: expect.objectContaining({
				chart: 'notes',
				stage: 'aggregate',
				elapsedMs: 10012,
				aggregateMs: 10012,
				writeMs: 0,
			}),
			error: stageErr,
		});
	});

	test('logs structured write stage attribution when users chart update fails', async () => {
		const { service, logger, usersChart } = createSetup();
		const stageErr = new ChartResyncStageError({
			chart: 'users',
			stage: 'write',
			elapsedMs: 10050,
			aggregateMs: 40,
			writeMs: 10010,
			cause: new Error('canceling statement due to statement timeout'),
		});
		usersChart.resync.mockRejectedValue(stageErr);

		await expect(service.process()).rejects.toBe(stageErr);

		expect(logger.error).toHaveBeenCalledTimes(1);
		expect(logger.error.mock.calls[0][0]).toMatchObject({
			message: expect.stringContaining('Failed to resync users chart during write after 10050ms'),
			attributes: expect.objectContaining({
				chart: 'users',
				stage: 'write',
				elapsedMs: 10050,
				aggregateMs: 40,
				writeMs: 10010,
			}),
			error: stageErr,
		});
	});
});
