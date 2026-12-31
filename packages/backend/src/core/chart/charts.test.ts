/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { QueryFailedError } from 'typeorm';
import Chart, { ChartResyncStageError } from './core.js';
import { DriveChart, NotesChart, UsersChart } from './charts.js';
import { driveSchema, notesSchema, usersSchema } from './entities.js';

function createSinglePassRepoStub(row: { local: string; remote: string }) {
	const select = vi.fn().mockReturnThis();
	const addSelect = vi.fn().mockReturnThis();
	const getRawOne = vi.fn().mockResolvedValue(row);
	const createQueryBuilder = vi.fn(() => ({ select, addSelect, getRawOne }));
	const countBy = vi.fn();
	return { repo: { createQueryBuilder, countBy }, createQueryBuilder, select, addSelect, getRawOne, countBy };
}

function createUpdateRepoStub(executeImpl: () => Promise<unknown> = async () => ({ affected: 1 })) {
	const execute = vi.fn(executeImpl);
	const qb: any = {
		update: () => qb,
		set: () => qb,
		where: () => qb,
		execute,
	};
	return {
		createQueryBuilder: vi.fn(() => qb),
		execute,
	};
}

function createStagedChart<T extends NotesChart | UsersChart | DriveChart>(
	ctor: new (...args: any[]) => T,
	name: string,
	schema: Record<string, any>,
	overrides: Record<string, unknown>,
) {
	const logger = { info: vi.fn() };
	const hourRepo = createUpdateRepoStub();
	const dayRepo = createUpdateRepoStub();
	const chart = Object.create(ctor.prototype) as any;
	chart.name = name;
	chart.schema = schema;
	chart.logger = logger;
	chart.repositoryForHour = hourRepo;
	chart.repositoryForDay = dayRepo;
	const claimCurrentLog = vi.fn(async (_group: string | null, span: 'hour' | 'day') => ({ id: span === 'hour' ? 1 : 2 }));
	Object.defineProperty(chart, 'claimCurrentLog', { value: claimCurrentLog, configurable: true });
	Object.assign(chart, overrides);
	Object.defineProperty(chart, 'resync', { value: Chart.prototype.resync.bind(chart), configurable: true });
	return { chart: chart as T, logger, hourRepo, dayRepo, claimCurrentLog };
}

describe('resyncCharts single-pass tickMajor queries', () => {
	test('NotesChart.tickMajor aggregates local and remote note totals in one query', async () => {
		const stub = createSinglePassRepoStub({ local: '12', remote: '34' });
		const chart = Object.create(NotesChart.prototype) as unknown as {
			notesRepository: typeof stub.repo;
			tickMajor: () => Promise<Record<string, number>>;
		};
		chart.notesRepository = stub.repo;

		const result = await chart.tickMajor();

		expect(result).toEqual({ 'local.total': 12, 'remote.total': 34 });
		expect(stub.createQueryBuilder).toHaveBeenCalledTimes(1);
		expect(stub.select).toHaveBeenCalledWith('COUNT(*) FILTER (WHERE note.userHost IS NULL)', 'local');
		expect(stub.addSelect).toHaveBeenCalledWith('COUNT(*) FILTER (WHERE note.userHost IS NOT NULL)', 'remote');
		expect(stub.countBy).not.toHaveBeenCalled();
	});

	test('UsersChart.tickMajor aggregates local and remote user totals in one query', async () => {
		const stub = createSinglePassRepoStub({ local: '5', remote: '9' });
		const chart = Object.create(UsersChart.prototype) as unknown as {
			usersRepository: typeof stub.repo;
			tickMajor: () => Promise<Record<string, number>>;
		};
		chart.usersRepository = stub.repo;

		const result = await chart.tickMajor();

		expect(result).toEqual({ 'local.total': 5, 'remote.total': 9 });
		expect(stub.createQueryBuilder).toHaveBeenCalledTimes(1);
		expect(stub.select).toHaveBeenCalledWith('COUNT(*) FILTER (WHERE user.host IS NULL)', 'local');
		expect(stub.addSelect).toHaveBeenCalledWith('COUNT(*) FILTER (WHERE user.host IS NOT NULL)', 'remote');
		expect(stub.countBy).not.toHaveBeenCalled();
	});

	test('DriveChart.resync skips writes and returns zero writeMs and updatedColumns', async () => {
		const { chart, logger, hourRepo, dayRepo } = createStagedChart(DriveChart, 'drive', driveSchema, {});
		const timings = await chart.resync();

		expect(timings.chart).toBe('drive');
		expect(timings.updatedColumns).toBe(0);
		expect(timings.writeMs).toBe(0);
		expect(timings.aggregateMs).toBeGreaterThanOrEqual(0);
		expect(timings.totalMs).toBeGreaterThanOrEqual(0);
		expect((chart as any).claimCurrentLog).not.toHaveBeenCalled();
		expect(hourRepo.execute).not.toHaveBeenCalled();
		expect(dayRepo.execute).not.toHaveBeenCalled();
		expect(logger.info).toHaveBeenCalledTimes(1);
	});

	test('NotesChart.resync and UsersChart.resync separate aggregateMs and writeMs', async () => {
		const notesRepo = createSinglePassRepoStub({ local: '10', remote: '20' });
		const notes = createStagedChart(NotesChart, 'notes', notesSchema, { notesRepository: notesRepo.repo });
		const notesTimings = await notes.chart.resync();

		expect(notesTimings.chart).toBe('notes');
		expect(notesTimings.updatedColumns).toBe(2);
		expect(notesTimings.aggregateMs).toBeGreaterThanOrEqual(0);
		expect(notesTimings.writeMs).toBeGreaterThanOrEqual(0);
		expect(notes.hourRepo.execute).toHaveBeenCalledTimes(1);
		expect(notes.dayRepo.execute).toHaveBeenCalledTimes(1);

		const usersRepo = createSinglePassRepoStub({ local: '3', remote: '7' });
		const users = createStagedChart(UsersChart, 'users', usersSchema, { usersRepository: usersRepo.repo });
		const usersTimings = await users.chart.resync();

		expect(usersTimings.chart).toBe('users');
		expect(usersTimings.updatedColumns).toBe(2);
		expect(usersTimings.aggregateMs).toBeGreaterThanOrEqual(0);
		expect(usersTimings.writeMs).toBeGreaterThanOrEqual(0);
		expect(users.hourRepo.execute).toHaveBeenCalledTimes(1);
		expect(users.dayRepo.execute).toHaveBeenCalledTimes(1);
	});

	test('Chart.resync wraps aggregate and write failures in ChartResyncStageError preserving name and stack', async () => {
		const timeoutErr = new QueryFailedError('SELECT COUNT(*)', [], Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }));
		const notesRepo = {
			createQueryBuilder: vi.fn(() => ({
				select: vi.fn().mockReturnThis(),
				addSelect: vi.fn().mockReturnThis(),
				getRawOne: vi.fn().mockRejectedValue(timeoutErr),
			})),
		};
		const notes = createStagedChart(NotesChart, 'notes', notesSchema, { notesRepository: notesRepo });

		let aggCaught: unknown;
		try {
			await notes.chart.resync();
		} catch (err) {
			aggCaught = err;
		}
		expect(aggCaught).toBeInstanceOf(ChartResyncStageError);
		const aggErr = aggCaught as ChartResyncStageError;
		expect(aggErr.name).toBe('QueryFailedError');
		expect(aggErr.chart).toBe('notes');
		expect(aggErr.stage).toBe('aggregate');
		expect(aggErr.elapsedMs).toBeGreaterThanOrEqual(0);
		expect(aggErr.aggregateMs).toBeGreaterThanOrEqual(0);
		expect(aggErr.writeMs).toBe(0);
		expect(aggErr.message).toContain('chart=notes');
		expect(aggErr.message).toContain('stage=aggregate');
		expect(aggErr.stack).toContain('QueryFailedError');
		expect(aggErr.cause).toBe(timeoutErr);

		const writeErr = new Error('lock wait timeout');
		const usersRepo = createSinglePassRepoStub({ local: '4', remote: '8' });
		const users = createStagedChart(UsersChart, 'users', usersSchema, { usersRepository: usersRepo.repo });
		users.dayRepo.execute.mockRejectedValue(writeErr);

		let writeCaught: unknown;
		try {
			await users.chart.resync();
		} catch (err) {
			writeCaught = err;
		}
		expect(writeCaught).toBeInstanceOf(ChartResyncStageError);
		const stagedWriteErr = writeCaught as ChartResyncStageError;
		expect(stagedWriteErr.chart).toBe('users');
		expect(stagedWriteErr.stage).toBe('write');
		expect(stagedWriteErr.elapsedMs).toBeGreaterThanOrEqual(0);
		expect(stagedWriteErr.aggregateMs).toBeGreaterThanOrEqual(0);
		expect(stagedWriteErr.writeMs).toBeGreaterThanOrEqual(0);
		expect(stagedWriteErr.message).toContain('chart=users');
		expect(stagedWriteErr.message).toContain('stage=write');
		expect(stagedWriteErr.cause).toBe(writeErr);
	});
});
