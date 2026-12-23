/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { DataSource } from 'typeorm';
import Chart from '@/core/chart/core.js';
import {
	activeUsersSchema,
	entities as chartEntities,
	instanceSchema,
	notesSchema,
	perUserPvSchema,
} from '@/core/chart/entities.js';
import type Logger from '@/logger.js';
import type { EntitySchema } from 'typeorm';

const testSimpleSchema = {
	count: {},
} as const;

class MetadataOnlyDataSource extends DataSource {
	public async initMetadatas(): Promise<void> {
		await this.buildMetadatas();
	}
}

class DummyGroupedChart extends Chart<typeof testSimpleSchema> {
	constructor(db: DataSource, lock: (key: string) => Promise<() => void>, logger: Logger) {
		super(db, lock, logger, 'dummyGrouped', testSimpleSchema, true);
	}

	public record(group: string): void {
		this.commit({ count: 1 }, group);
	}
}

class DummyPlainChart extends Chart<typeof testSimpleSchema> {
	constructor(db: DataSource, lock: (key: string) => Promise<() => void>, logger: Logger) {
		super(db, lock, logger, 'dummyPlain', testSimpleSchema, false);
	}

	public record(): void {
		this.commit({ count: 1 });
	}
}

function createFakeDb() {
	const findCalls: Array<{ table: string; opts: any }> = [];
	const findOneCalls: Array<{ table: string; opts: any }> = [];
	const findOneByCalls: Array<{ table: string; where: any }> = [];
	const insertOneCalls: Array<{ table: string; row: any }> = [];

	const db = {
		getRepository: (schema: EntitySchema) => {
			const table = schema.options.tableName ?? schema.options.name;
			const repo = {
				find: vi.fn(async (opts: any) => {
					findCalls.push({ table, opts });
					return [];
				}),
				findOne: vi.fn(async (opts: any) => {
					findOneCalls.push({ table, opts });
					return null;
				}),
				findOneBy: vi.fn(async (where: any) => {
					findOneByCalls.push({ table, where });
					return null;
				}),
				insertOne: vi.fn(async (row: any) => {
					insertOneCalls.push({ table, row });
					return { id: 1, ___count: 0, ...row };
				}),
				createQueryBuilder: vi.fn(() => {
					const qb: any = {
						update: () => qb,
						set: () => qb,
						where: () => qb,
						andWhere: () => qb,
						execute: async () => ({ affected: 1 }),
					};
					return qb;
				}),
				extend: () => repo,
			};
			return repo;
		},
	} as unknown as DataSource;

	return { db, findCalls, findOneCalls, findOneByCalls, insertOneCalls };
}

describe('Chart schema metadata and empty group handling', () => {
	test('deduplicates unique metadata, orders grouped unique as (group, date), and adds date index only for grouped uniqueIncrement charts', async () => {
		const notesPair = Chart.schemaToEntity('notes', notesSchema, false);
		const activeUsersPair = Chart.schemaToEntity('activeUsers', activeUsersSchema, false);
		const instancePair = Chart.schemaToEntity('instance', instanceSchema, true);
		const pvPair = Chart.schemaToEntity('perUserPv', perUserPvSchema, true);

		const ds = new MetadataOnlyDataSource({
			type: 'postgres',
			entities: [
				notesPair.hour,
				activeUsersPair.hour,
				instancePair.hour,
				pvPair.hour,
				pvPair.day,
			],
		});
		await ds.initMetadatas();

		const notesMeta = ds.getMetadata(notesPair.hour);
		expect(notesMeta.indices).toHaveLength(0);
		expect(notesMeta.uniques).toHaveLength(1);
		expect(notesMeta.uniques[0].name).toBe('UQ_42eb716a37d381cdf566192b2be');
		expect(notesMeta.uniques[0].columns.map(c => c.databaseName)).toEqual(['date']);

		const activeUsersMeta = ds.getMetadata(activeUsersPair.hour);
		expect(activeUsersMeta.indices).toHaveLength(0);
		expect(activeUsersMeta.uniques[0].columns.map(c => c.databaseName)).toEqual(['date']);

		const instanceMeta = ds.getMetadata(instancePair.hour);
		expect(instanceMeta.indices).toHaveLength(0);
		expect(instanceMeta.uniques).toHaveLength(1);
		expect(instanceMeta.uniques[0].name).toBe('UQ_39ee857ab2f23493037c6b66311');
		expect(instanceMeta.uniques[0].columns.map(c => c.databaseName)).toEqual(['group', 'date']);

		const pvHourMeta = ds.getMetadata(pvPair.hour);
		expect(pvHourMeta.uniques).toHaveLength(1);
		expect(pvHourMeta.uniques[0].name).toBe('UQ_f2a56da57921ca8439f45c1d95f');
		expect(pvHourMeta.uniques[0].columns.map(c => c.databaseName)).toEqual(['group', 'date']);
		expect(pvHourMeta.indices).toHaveLength(1);
		expect(pvHourMeta.indices[0].name).toBe('IDX_aef09ce076ce10635ba931b9e3');
		expect(pvHourMeta.indices[0].isUnique).toBe(false);
		expect(pvHourMeta.indices[0].columns.map(c => c.databaseName)).toEqual(['date']);

		const pvDayMeta = ds.getMetadata(pvPair.day);
		expect(pvDayMeta.indices).toHaveLength(1);
		expect(pvDayMeta.indices[0].name).toBe('IDX_f97f4b3e36e187bf37d66e61fd');

		const allDs = new MetadataOnlyDataSource({
			type: 'postgres',
			entities: chartEntities.filter(e => !String(e.options.tableName).includes('__test')),
		});
		await allDs.initMetadatas();
		expect(allDs.entityMetadatas).toHaveLength(24);
		for (const meta of allDs.entityMetadatas) {
			expect(meta.uniques).toHaveLength(1);
			expect(meta.indices.every(idx => !idx.isUnique)).toBe(true);
		}
	});

	test('preserves empty-string group filter and distinct lock keys instead of degrading to cross-group scan', async () => {
		const { db, findCalls, findOneCalls, findOneByCalls, insertOneCalls } = createFakeDb();
		const lockKeys: string[] = [];
		const lock = async (key: string) => {
			lockKeys.push(key);
			return () => {};
		};
		const logger = { info: vi.fn() } as unknown as Logger;

		const groupedChart = new DummyGroupedChart(db, lock, logger);
		await groupedChart.getChart('hour', 2, null, '');

		expect(findCalls).toHaveLength(1);
		expect(findCalls[0].opts.where).toHaveProperty('group', '');
		expect(findOneCalls).toHaveLength(1);
		expect(findOneCalls[0].opts.where).toEqual({ group: '' });

		groupedChart.record('');
		await groupedChart.save();

		expect(findOneByCalls.every(call => call.where.group === '')).toBe(true);
		expect(insertOneCalls.every(call => call.row.group === '')).toBe(true);
		expect(lockKeys.every(k => k.endsWith(':'))).toBe(true);

		const plainLockKeys: string[] = [];
		const plainChart = new DummyPlainChart(db, async (k) => {
			plainLockKeys.push(k);
			return () => {};
		}, logger);
		plainChart.record();
		await plainChart.save();

		expect(plainLockKeys.every(k => !k.endsWith(':'))).toBe(true);
	});
});
