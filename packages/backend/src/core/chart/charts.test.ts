/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { NotesChart, UsersChart } from './charts.js';

function createSinglePassRepoStub(row: { local: string; remote: string }) {
	const select = vi.fn().mockReturnThis();
	const addSelect = vi.fn().mockReturnThis();
	const getRawOne = vi.fn().mockResolvedValue(row);
	const createQueryBuilder = vi.fn(() => ({ select, addSelect, getRawOne }));
	const countBy = vi.fn();
	return { repo: { createQueryBuilder, countBy }, createQueryBuilder, select, addSelect, getRawOne, countBy };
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
});
