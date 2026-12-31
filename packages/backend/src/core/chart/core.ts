/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as nestedProperty from 'nested-property';
import { EntitySchema, LessThan, Between } from 'typeorm';
import type * as Redis from 'ioredis';
import { dateUTC, isTimeSame, isTimeBefore, subtractTime, addTime } from '@/misc/prelude/time.js';
import { sqlStringEscape } from '@/misc/sql-string-escape.js';
import { acquireChartInsertLock } from '@/misc/distributed-lock.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { MiRepository, miRepository } from '@/models/_.js';
import type { DataSource, Repository } from 'typeorm';

const COLUMN_PREFIX = '___' as const;
const UNIQUE_TEMP_COLUMN_PREFIX = 'unique_temp___' as const;
const COLUMN_DELIMITER = '_' as const;

type ValueRange = 'big' | 'medium' | 'small';
type Span = 'hour' | 'day';
type BaseRow = { id: number; group?: string | null; date: number; };

type Schema = Record<string, {
	uniqueIncrement?: boolean;
	intersection?: string[] | ReadonlyArray<string>;
	range?: ValueRange;
	accumulate?: boolean;
}>;

type KeyToColumnName<T extends string> = T extends `${infer R1}.${infer R2}` ? `${R1}${typeof COLUMN_DELIMITER}${KeyToColumnName<R2>}` : T;
type Columns<S extends Schema> = { [K in keyof S as `${typeof COLUMN_PREFIX}${KeyToColumnName<string & K>}`]: number; };
type TempColumnsForUnique<S extends Schema> = { [K in keyof S as `${typeof UNIQUE_TEMP_COLUMN_PREFIX}${KeyToColumnName<string & K>}`]: S[K]['uniqueIncrement'] extends true ? string[] : never; };
type RawRecord<S extends Schema> = BaseRow & TempColumnsForUnique<S> & Columns<S>;
type Commit<S extends Schema> = { [K in keyof S]?: S[K]['uniqueIncrement'] extends true ? string[] : number; };
export type KVs<S extends Schema> = { [K in keyof S]: number; };
export type ChartResyncStage = 'aggregate' | 'write';

export interface ChartResyncTimings {
	chart: string;
	aggregateMs: number;
	writeMs: number;
	totalMs: number;
	updatedColumns: number;
}

export class ChartResyncStageError extends Error {
	public readonly chart: string;
	public readonly stage: ChartResyncStage;
	public readonly elapsedMs: number;
	public readonly aggregateMs: number;
	public readonly writeMs: number;

	constructor(opts: {
		chart: string;
		stage: ChartResyncStage;
		elapsedMs: number;
		aggregateMs: number;
		writeMs: number;
		cause: unknown;
	}) {
		const causeMsg = opts.cause instanceof Error ? opts.cause.message : String(opts.cause);
		super(
			`Chart resync failed [chart=${opts.chart} stage=${opts.stage} elapsed=${opts.elapsedMs}ms aggregate=${opts.aggregateMs}ms write=${opts.writeMs}ms]: ${causeMsg}`,
			{ cause: opts.cause },
		);
		this.name = opts.cause instanceof Error && opts.cause.name ? opts.cause.name : 'ChartResyncStageError';
		this.chart = opts.chart;
		this.stage = opts.stage;
		this.elapsedMs = opts.elapsedMs;
		this.aggregateMs = opts.aggregateMs;
		this.writeMs = opts.writeMs;
		if (opts.cause instanceof Error && opts.cause.stack) {
			const frames = opts.cause.stack.split('\n').slice(1).join('\n');
			if (frames) {
				this.stack = `${this.name}: ${this.message}\n${frames}`;
			}
		}
	}
}
type ChartResult<T extends Schema> = { [P in keyof T]: number[]; };

type UnionToIntersection<T> = (T extends any ? (x: T) => any : never) extends (x: infer R) => any ? R : never;
type UnflattenSingleton<K extends string, V> = K extends `${infer A}.${infer B}` ? { [_ in A]: UnflattenSingleton<B, V>; } : { [_ in K]: V; };
type Unflatten<T extends Record<string, any>> = UnionToIntersection<{ [K in Extract<keyof T, string>]: UnflattenSingleton<K, T[K]>; }[Extract<keyof T, string>]>;
type ToJsonSchema<S> = {
	type: 'object';
	properties: { [K in keyof S]: S[K] extends number[] ? { type: 'array'; items: { type: 'number'; }; } : ToJsonSchema<S[K]>; };
	required: (keyof S)[];
};

const colKey = (k: string, prefix: string = COLUMN_PREFIX) => prefix + k.replaceAll('.', COLUMN_DELIMITER);
const camelToSnake = (str: string) => str.replace(/([A-Z])/g, s => '_' + s.charAt(0).toLowerCase());
const toTimestamp = (x: Date) => Math.floor(x.getTime() / 1000);
const parseDate = (d: Date): [number, number, number, number, number, number, number] => [
	d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds(),
];

const RANGE_LIMITS = {
	small: { min: -32768, max: 32767 },
	medium: { min: -2147483648, max: 2147483647 },
} as const satisfies Partial<Record<ValueRange, { min: number; max: number; }>>;

const getRangeLimit = (range?: ValueRange) => range === 'big' ? null : RANGE_LIMITS[range ?? 'medium'];

const clampToRange = (value: number, range?: ValueRange): number => {
	const limit = getRangeLimit(range);
	return limit == null ? value : Math.min(Math.max(value, limit.min), limit.max);
};

const buildIncrementSql = (columnName: string, value: number, range?: ValueRange): string => {
	const limit = getRangeLimit(range);
	if (limit == null) {
		return value > 0 ? `"${columnName}" + ${value}` : `"${columnName}" - ${Math.abs(value)}`;
	}
	return value > 0
		? `LEAST("${columnName}"::bigint + ${value}, ${limit.max})`
		: `GREATEST("${columnName}"::bigint - ${Math.abs(value)}, ${limit.min})`;
};

export function getJsonSchema<S extends Schema>(schema: S): ToJsonSchema<Unflatten<ChartResult<S>>> {
	const unflatten = (str: string, parent: Record<string, any>) => {
		const [key, ...rest] = str.split('.');
		if (key == null) return;
		if (parent.properties[key] == null) {
			parent.properties[key] = rest.length > 0
				? { type: 'object', properties: {}, required: [] }
				: { type: 'array', items: { type: 'number' } };
		}
		if (rest.length > 0) unflatten(rest.join('.'), parent.properties[key] as Record<string, any>);
	};

	const jsonSchema = { type: 'object', properties: {} as Record<string, unknown>, required: [] };
	for (const k in schema) unflatten(k, jsonSchema);
	return jsonSchema as ToJsonSchema<Unflatten<ChartResult<S>>>;
}

// eslint-disable-next-line import/no-default-export
export default abstract class Chart<T extends Schema> {
	private logger: Logger;
	public schema: T;
	private name: string;
	private buffer: { diff: Commit<T>; group: string | null; }[] = [];
	private repositoryForHour: Repository<BaseRow> & MiRepository<BaseRow>;
	private repositoryForDay: Repository<BaseRow> & MiRepository<BaseRow>;
	private lock: (key: string) => Promise<() => void>;

	protected async tickMajor(_group: string | null): Promise<Partial<KVs<T>>> { return {}; }
	protected async tickMinor(_group: string | null): Promise<Partial<KVs<T>>> { return {}; }

	public static schemaToEntity(name: string, schema: Schema, grouped = false): { hour: EntitySchema; day: EntitySchema; } {
		const columns: Record<string, { type: string; array?: boolean; default?: any; }> = {};
		let hasUniqueTemp = false;
		for (const [k, v] of Object.entries(schema)) {
			const type = v.range === 'big' ? 'bigint' : v.range === 'small' ? 'smallint' : 'integer';
			if (v.uniqueIncrement) {
				hasUniqueTemp = true;
				columns[colKey(k, UNIQUE_TEMP_COLUMN_PREFIX)] = { type: 'varchar', array: true, default: '{}' };
			}
			columns[colKey(k)] = { type, default: 0 };
		}

		const uniqueCols = grouped ? ['group', 'date'] : ['date'];
		const snake = camelToSnake(name);
		const createEntity = (span: Span) => new EntitySchema({
			name: `${span === 'hour' ? 'ChartX' : 'ChartDayX'}${name}`,
			tableName: `${span === 'hour' ? '__chart__' : '__chart_day__'}${snake}`,
			columns: {
				id: { type: 'integer', primary: true, generated: true },
				date: { type: 'integer' },
				...(grouped ? { group: { type: 'varchar', length: 128 } } : {}),
				...columns,
			},
			indices: grouped && hasUniqueTemp ? [{ columns: ['date'] }] : [],
			uniques: [{ columns: uniqueCols }],
			relations: {},
		});

		return { hour: createEntity('hour'), day: createEntity('day') };
	}

	constructor(
		db: DataSource,
		lockOrRedis: ((key: string) => Promise<() => void>) | Redis.Redis,
		logger: Logger,
		name: string,
		schema: T,
		grouped = false,
	) {
		this.name = name;
		this.schema = schema;
		this.lock = typeof lockOrRedis === 'function' ? lockOrRedis : (k) => acquireChartInsertLock(lockOrRedis, k);
		this.logger = logger;

		const { hour, day } = Chart.schemaToEntity(name, schema, grouped);
		this.repositoryForHour = db.getRepository<BaseRow>(hour).extend(miRepository as MiRepository<BaseRow>);
		this.repositoryForDay = db.getRepository<BaseRow>(day).extend(miRepository as MiRepository<BaseRow>);
	}

	public getChartName(): string {
		return this.name;
	}

	private repo(span: Span) {
		return span === 'hour' ? this.repositoryForHour : this.repositoryForDay;
	}

	@bindThis
	private convertRawRecord(x: RawRecord<T>): KVs<T> {
		const kvs: Record<string, number> = {};
		for (const k of Object.keys(x)) {
			if (k.startsWith(COLUMN_PREFIX)) {
				kvs[k.substring(COLUMN_PREFIX.length).split(COLUMN_DELIMITER).join('.')] = x[k as keyof RawRecord<T>] as number;
			}
		}
		return kvs as KVs<T>;
	}

	@bindThis
	private getNewLog(latest: KVs<T> | null): KVs<T> {
		const log = {} as Record<keyof T, number>;
		for (const [k, v] of Object.entries(this.schema) as ([keyof T, T[string]])[]) {
			log[k] = v.accumulate && latest ? latest[k] : 0;
		}
		return log as KVs<T>;
	}

	@bindThis
	private getLatestLog(group: string | null, span: Span): Promise<RawRecord<T> | null> {
		return this.repo(span).findOne({
			where: group != null ? { group } : {},
			order: { date: -1 },
		}).then(x => x ?? null) as Promise<RawRecord<T> | null>;
	}

	@bindThis
	private async claimCurrentLog(group: string | null, span: Span): Promise<RawRecord<T>> {
		const [y, m, d, h] = parseDate(new Date());
		const date = toTimestamp(dateUTC(span === 'hour' ? [y, m, d, h] : [y, m, d]));
		const where = { date, ...(group != null ? { group } : {}) };
		const repository = this.repo(span);

		const existing = await repository.findOneBy(where) as RawRecord<T> | undefined;
		if (existing != null) return existing;

		const latest = await this.getLatestLog(group, span);
		const data = latest != null
			? this.getNewLog(this.convertRawRecord(latest))
			: (() => {
				this.logger.info(`${this.name + (group != null ? `:${group}` : '')}(${span}): Initial commit created`);
				return this.getNewLog(null);
			})();

		const unlock = await this.lock(group != null ? `${this.name}:${date}:${span}:${group}` : `${this.name}:${date}:${span}`);
		try {
			const current = await repository.findOneBy(where) as RawRecord<T> | undefined;
			if (current != null) return current;

			const columns: Record<string, number | unknown[]> = {};
			for (const [k, v] of Object.entries(data)) {
				columns[colKey(k)] = v;
			}

			const log = await repository.insertOne({ ...where, ...columns }) as RawRecord<T>;
			this.logger.info(`${this.name + (group != null ? `:${group}` : '')}(${span}): New commit created`);
			return log;
		} finally {
			await unlock();
		}
	}

	protected commit(diff: Commit<T>, group: string | null = null): void {
		for (const [k, v] of Object.entries(diff)) {
			if (v == null || v === 0 || (Array.isArray(v) && v.length === 0)) delete diff[k];
		}
		this.buffer.push({ diff, group });
	}

	@bindThis
	public async save(): Promise<void> {
		if (this.buffer.length === 0) {
			this.logger.info(`${this.name}: Write skipped`);
			return;
		}

		const buffer = this.buffer;
		this.buffer = [];

		const update = async (logHour: RawRecord<T>, logDay: RawRecord<T>): Promise<void> => {
			const finalDiffs: Record<string, number | string[]> = {};
			for (const { diff } of buffer.filter(q => q.group == null || q.group === logHour.group)) {
				for (const [k, v] of Object.entries(diff)) {
					if (finalDiffs[k] == null) {
						finalDiffs[k] = v;
					} else if (typeof finalDiffs[k] === 'number') {
						(finalDiffs[k] as number) += v as number;
					} else {
						finalDiffs[k] = (finalDiffs[k] as string[]).concat(v as string[]);
					}
				}
			}

			const queryForHour = {} as Record<string, any>;
			const queryForDay = {} as Record<string, any>;
			const uniqueSet = (log: RawRecord<T>, key: string) => {
				const tempCol = colKey(key, UNIQUE_TEMP_COLUMN_PREFIX) as keyof RawRecord<T>;
				const vals = finalDiffs[key] as string[] | undefined;
				return new Set([...(vals ?? []), ...(log[tempCol] as unknown as string[])]);
			};

			for (const [k, v] of Object.entries(finalDiffs)) {
				if (typeof v === 'number') {
					if (v !== 0) {
						const name = colKey(k);
						const exp = buildIncrementSql(name, v, this.schema[k].range);
						queryForHour[name] = () => exp;
						queryForDay[name] = () => exp;
					}
				} else if (Array.isArray(v) && v.length > 0) {
					const tempCol = colKey(k, UNIQUE_TEMP_COLUMN_PREFIX) as keyof TempColumnsForUnique<T>;
					const addItems = (log: RawRecord<T>, query: Record<string, any>) => {
						const items = v.filter(item => !(log[tempCol] as unknown as string[]).includes(item)).map(sqlStringEscape);
						if (items.length > 0) query[tempCol] = () => `array_cat("${String(tempCol)}", ARRAY[${items.join(',')}]::varchar[])`;
					};
					addItems(logHour, queryForHour);
					addItems(logDay, queryForDay);
				}

				if (this.schema[k].uniqueIncrement) {
					const name = colKey(k);
					queryForHour[name] = clampToRange(uniqueSet(logHour, k).size, this.schema[k].range);
					queryForDay[name] = clampToRange(uniqueSet(logDay, k).size, this.schema[k].range);
				}
			}

			for (const [k, v] of Object.entries(this.schema)) {
				if (!v.intersection) continue;
				const name = colKey(k);
				const intersect = (log: RawRecord<T>) => {
					const cur = uniqueSet(log, v.intersection![0]);
					for (let i = 1; i < v.intersection!.length; i++) {
						const next = uniqueSet(log, v.intersection![i]);
						for (const item of cur) if (!next.has(item)) cur.delete(item);
					}
					return clampToRange(cur.size, v.range);
				};
				queryForHour[name] = intersect(logHour);
				queryForDay[name] = intersect(logDay);
			}

			await Promise.all([
				this.repositoryForHour.createQueryBuilder().update().set(queryForHour).where('id = :id', { id: logHour.id }).execute(),
				this.repositoryForDay.createQueryBuilder().update().set(queryForDay).where('id = :id', { id: logDay.id }).execute(),
			]);
			this.logger.info(`${this.name + (logHour.group != null ? `:${logHour.group}` : '')}: Updated`);
		};

		const groups = Array.from(new Set(buffer.map(log => log.group)));
		await Promise.all(groups.map(async group => {
			const [logHour, logDay] = await Promise.all([this.claimCurrentLog(group, 'hour'), this.claimCurrentLog(group, 'day')]);
			await update(logHour, logDay);
		}));
	}

	@bindThis
	public async tick(major: boolean, group: string | null = null): Promise<void> {
		const data = major ? await this.tickMajor(group) : await this.tickMinor(group);
		const columns = {} as Record<string, number>;
		for (const [k, v] of Object.entries(data) as ([string, number])[]) {
			columns[colKey(k)] = clampToRange(v, this.schema[k].range);
		}
		if (Object.keys(columns).length === 0) return;

		const [logHour, logDay] = await Promise.all([this.claimCurrentLog(group, 'hour'), this.claimCurrentLog(group, 'day')]);
		await Promise.all([
			this.repositoryForHour.createQueryBuilder().update().set(columns as any).where('id = :id', { id: logHour.id }).execute(),
			this.repositoryForDay.createQueryBuilder().update().set(columns as any).where('id = :id', { id: logDay.id }).execute(),
		]);
	}

	@bindThis
	public async resync(group: string | null = null): Promise<ChartResyncTimings> {
		const target = group != null ? `${this.name}:${group}` : this.name;
		const totalStart = performance.now();
		let stage: ChartResyncStage = 'aggregate';
		let aggregateMs = 0;
		let writeMs = 0;
		let stageStart = totalStart;

		try {
			const data = await this.tickMajor(group);
			const columns = {} as Record<string, number>;
			for (const [k, v] of Object.entries(data) as ([string, number])[]) {
				columns[colKey(k)] = clampToRange(v, this.schema[k].range);
			}
			const updatedColumns = Object.keys(columns).length;
			aggregateMs = Math.max(0, Math.round(performance.now() - stageStart));

			if (updatedColumns > 0) {
				stage = 'write';
				stageStart = performance.now();
				const [logHour, logDay] = await Promise.all([this.claimCurrentLog(group, 'hour'), this.claimCurrentLog(group, 'day')]);
				await Promise.all([
					this.repositoryForHour.createQueryBuilder().update().set(columns as any).where('id = :id', { id: logHour.id }).execute(),
					this.repositoryForDay.createQueryBuilder().update().set(columns as any).where('id = :id', { id: logDay.id }).execute(),
				]);
				writeMs = Math.max(0, Math.round(performance.now() - stageStart));
			}

			const totalMs = Math.max(0, Math.round(performance.now() - totalStart));
			this.logger.info?.(`${target}: Resynced (aggregate=${aggregateMs}ms, write=${writeMs}ms, total=${totalMs}ms, columns=${updatedColumns})`);
			return { chart: target, aggregateMs, writeMs, totalMs, updatedColumns };
		} catch (err) {
			const stageElapsed = Math.max(0, Math.round(performance.now() - stageStart));
			if (stage === 'aggregate') aggregateMs = stageElapsed;
			else writeMs = stageElapsed;
			const elapsedMs = Math.max(0, Math.round(performance.now() - totalStart));
			throw err instanceof ChartResyncStageError
				? err
				: new ChartResyncStageError({ chart: target, stage, elapsedMs, aggregateMs, writeMs, cause: err });
		}
	}

	@bindThis
	public async clean(): Promise<void> {
		const now = toTimestamp(dateUTC(parseDate(new Date())));
		const gt = now - 60 * 60 * 24 * 3;
		const lt = now - 60 * 60 * 24;
		const columns = {} as Record<string, []>;
		for (const [k, v] of Object.entries(this.schema)) {
			if (v.uniqueIncrement) columns[colKey(k, UNIQUE_TEMP_COLUMN_PREFIX)] = [];
		}
		if (Object.keys(columns).length === 0) return;

		await Promise.all([this.repositoryForHour, this.repositoryForDay].map(repo =>
			repo.createQueryBuilder().update().set(columns as any).where('date > :gt', { gt }).andWhere('date < :lt', { lt }).execute(),
		));
	}

	@bindThis
	public async getChartRaw(span: Span, amount: number, cursor: Date | null, group: string | null = null): Promise<ChartResult<T>> {
		const [y, m, d, h, _m, _s, _ms] = cursor ? parseDate(subtractTime(addTime(cursor, 1, span), 1)) : parseDate(new Date());
		const [y2, m2, d2, h2] = cursor ? parseDate(addTime(cursor, 1, span)) : [] as never;

		const lt = dateUTC([y, m, d, h, _m, _s, _ms]);
		const gt = span === 'day'
			? subtractTime(cursor ? dateUTC([y2, m2, d2, 0]) : dateUTC([y, m, d, 0]), amount - 1, 'day')
			: subtractTime(cursor ? dateUTC([y2, m2, d2, h2]) : dateUTC([y, m, d, h]), amount - 1, 'hour');
		const repository = this.repo(span);

		let logs = await repository.find({
			where: { date: Between(toTimestamp(gt), toTimestamp(lt)), ...(group != null ? { group } : {}) },
			order: { date: -1 },
		}) as RawRecord<T>[];

		if (logs.length === 0) {
			const recent = await this.getLatestLog(group, span);
			if (recent) logs = [recent];
		} else if (!isTimeSame(new Date(logs.at(-1)!.date * 1000), gt)) {
			const outdated = await repository.findOne({
				where: { date: LessThan(toTimestamp(gt)), ...(group != null ? { group } : {}) },
				order: { date: -1 },
			}) as RawRecord<T> | undefined;
			if (outdated) logs.push(outdated);
		}

		const chart: KVs<T>[] = [];
		for (let i = amount - 1; i >= 0; i--) {
			const current = subtractTime(span === 'hour' ? dateUTC([y, m, d, h]) : dateUTC([y, m, d]), i, span);
			const log = logs.find(l => isTimeSame(new Date(l.date * 1000), current));
			if (log) {
				chart.unshift(this.convertRawRecord(log));
			} else {
				const latest = logs.find(l => isTimeBefore(new Date(l.date * 1000), current));
				chart.unshift(this.getNewLog(latest ? this.convertRawRecord(latest) : null));
			}
		}

		const res = {} as ChartResult<T>;
		for (const record of chart) {
			for (const [k, v] of Object.entries(record) as ([keyof T, number])[]) {
				(res[k] ??= []).push(v);
			}
		}
		return res;
	}

	@bindThis
	public async getChart(span: Span, amount: number, cursor: Date | null, group: string | null = null): Promise<Unflatten<ChartResult<T>>> {
		const result = await this.getChartRaw(span, amount, cursor, group);
		const object = {};
		for (const [k, v] of Object.entries(result)) nestedProperty.set(object, k, v);
		return object as Unflatten<ChartResult<T>>;
	}
}
