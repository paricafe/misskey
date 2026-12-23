/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test } from 'vitest';
import { DataSource } from 'typeorm';
import { entities as chartEntities } from '@/core/chart/entities.js';
import { ALL_MODELS } from '@/models/_.js';

class MetadataOnlyDataSource extends DataSource {
	public async initMetadatas(): Promise<void> {
		await this.buildMetadatas();
	}
}

type MigrationInstance = {
	name: string;
	transaction?: boolean;
	up(queryRunner: SimulatedQueryRunner): Promise<void>;
	down(queryRunner: SimulatedQueryRunner): Promise<void>;
};

type MigrationConstructor = new () => MigrationInstance;

type IndexRecord = {
	tableName: string;
	indexName: string;
	columns: string;
	orderSpec: string;
	isValid: boolean;
	isReady: boolean;
	isUnique: boolean;
	amName: string;
	predicate: string | null;
	constraintName: string | null;
};

type UniqueConstraintRecord = {
	tableName: string;
	constraintName: string;
	indexName: string;
	columns: string;
};

function cloneCatalog(state: {
	indexes: Map<string, IndexRecord>;
	uniques: Map<string, UniqueConstraintRecord>;
}) {
	return {
		indexes: new Map([...state.indexes.entries()].map(([k, v]) => [k, { ...v }])),
		uniques: new Map([...state.uniques.entries()].map(([k, v]) => [k, { ...v }])),
	};
}

class SimulatedQueryRunner {
	public isTransactionActive = false;
	public executedDdl: string[] = [];
	public indexes = new Map<string, IndexRecord>();
	public uniques = new Map<string, UniqueConstraintRecord>();
	public lockFailuresRemaining = 0;

	private snapshotBeforeTx: {
		indexes: Map<string, IndexRecord>;
		uniques: Map<string, UniqueConstraintRecord>;
	} | null = null;
	private txDepth = 0;

	public seedIndex(rec: Omit<IndexRecord, 'isValid' | 'isReady' | 'constraintName'> & {
		isValid?: boolean;
		isReady?: boolean;
		constraintName?: string | null;
	}): void {
		this.indexes.set(rec.indexName, {
			isValid: true,
			isReady: true,
			constraintName: null,
			...rec,
		});
	}

	public seedUniqueConstraint(tableName: string, constraintName: string, columns: string): void {
		this.uniques.set(`${tableName}.${constraintName}`, {
			tableName,
			constraintName,
			indexName: constraintName,
			columns,
		});
		this.indexes.set(constraintName, {
			tableName,
			indexName: constraintName,
			columns,
			orderSpec: columns,
			isValid: true,
			isReady: true,
			isUnique: true,
			amName: 'btree',
			predicate: null,
			constraintName,
		});
	}

	public async startTransaction(): Promise<void> {
		if (this.txDepth === 0) {
			this.snapshotBeforeTx = cloneCatalog({ indexes: this.indexes, uniques: this.uniques });
			this.isTransactionActive = true;
		}
		this.txDepth += 1;
		this.executedDdl.push('START TRANSACTION');
	}

	public async commitTransaction(): Promise<void> {
		if (!this.isTransactionActive || this.txDepth === 0) {
			throw new Error('Transaction is not active');
		}
		this.txDepth -= 1;
		if (this.txDepth === 0) {
			this.isTransactionActive = false;
			this.snapshotBeforeTx = null;
		}
		this.executedDdl.push('COMMIT');
	}

	public async rollbackTransaction(): Promise<void> {
		if (!this.isTransactionActive || this.txDepth === 0) {
			throw new Error('Transaction is not active');
		}
		this.txDepth -= 1;
		if (this.txDepth === 0) {
			if (this.snapshotBeforeTx) {
				this.indexes = this.snapshotBeforeTx.indexes;
				this.uniques = this.snapshotBeforeTx.uniques;
			}
			this.isTransactionActive = false;
			this.snapshotBeforeTx = null;
		}
		this.executedDdl.push('ROLLBACK');
	}

	public async query(sql: string, params?: unknown[]): Promise<any[]> {
		const normalized = sql.replace(/\s+/g, ' ').trim();

		if (normalized.includes('FROM pg_class i') && normalized.includes('WHERE ns.nspname = current_schema()')) {
			const indexName = String(params?.[0] ?? '');
			const rec = this.indexes.get(indexName);
			if (!rec) return [];
			return [{
				tableName: rec.tableName,
				isValid: rec.isValid,
				isReady: rec.isReady,
				isUnique: rec.isUnique,
				amName: rec.amName,
				isConstraintOwned: rec.constraintName != null,
				columns: rec.columns,
				hasPredicate: rec.predicate != null,
			}];
		}

		if (normalized.includes('FROM pg_constraint cnst') && normalized.includes('SELECT cnst.oid AS "oid"')) {
			const tableName = String(params?.[0] ?? '');
			const constraintName = String(params?.[1] ?? '');
			const uq = this.uniques.get(`${tableName}.${constraintName}`);
			if (!uq) return [];
			const idx = this.indexes.get(uq.indexName);
			if (!idx || !idx.isValid) return [];
			return [{ oid: 1 }];
		}

		if (normalized.includes('FROM pg_constraint cnst') && normalized.includes('ORDER BY k.ord ASC')) {
			const tableName = String(params?.[0] ?? '');
			const constraintName = String(params?.[1] ?? '');
			const uq = this.uniques.get(`${tableName}.${constraintName}`);
			if (!uq) return [];
			const idx = this.indexes.get(uq.indexName);
			if (!idx) return [];
			return uq.columns.split(',').map(columnName => ({
				columnName,
				isValid: idx.isValid,
				isReady: idx.isReady,
			}));
		}

		this.executedDdl.push(normalized);

		if (/\bCONCURRENTLY\b/i.test(normalized) && this.isTransactionActive) {
			throw new Error(`CONCURRENTLY cannot run inside a transaction block: ${normalized}`);
		}

		if (/^SET LOCAL\b/i.test(normalized) || /^ANALYZE\b/i.test(normalized)) {
			return [];
		}

		if (/^LOCK TABLE\b/i.test(normalized)) {
			if (this.lockFailuresRemaining > 0) {
				this.lockFailuresRemaining -= 1;
				const err = new Error('canceling statement due to lock timeout') as Error & { code: string };
				err.code = '55P03';
				throw err;
			}
			return [];
		}

		const dropIdxMatch = normalized.match(/^DROP INDEX (CONCURRENTLY )?(IF EXISTS )?"([^"]+)"$/i);
		if (dropIdxMatch) {
			const indexName = dropIdxMatch[3];
			const existing = this.indexes.get(indexName);
			if (existing?.constraintName) {
				throw new Error(`cannot drop index ${indexName} because constraint ${existing.constraintName} requires it`);
			}
			this.indexes.delete(indexName);
			return [];
		}

		const createIdxMatch = normalized.match(
			/^CREATE (UNIQUE )?INDEX (CONCURRENTLY )?"([^"]+)" ON "([^"]+)" (?:USING (\w+) )?\(([^)]+)\)(?: WHERE (.+))?$/i,
		);
		if (createIdxMatch) {
			const isUnique = Boolean(createIdxMatch[1]);
			const indexName = createIdxMatch[3];
			const tableName = createIdxMatch[4];
			const amName = (createIdxMatch[5] ?? 'btree').toLowerCase();
			const rawCols = createIdxMatch[6];
			const predicate = createIdxMatch[7] ?? null;

			if (this.indexes.has(indexName)) {
				throw new Error(`relation "${indexName}" already exists`);
			}

			const parsedCols = rawCols.split(',').map(part => {
				const trimmed = part.trim();
				const m = trimmed.match(/^"([^"]+)"(?:\s+(ASC|DESC))?$/i);
				if (!m) throw new Error(`Unable to parse column spec: ${trimmed}`);
				return { col: m[1], dir: (m[2] ?? 'ASC').toUpperCase() };
			});

			this.indexes.set(indexName, {
				tableName,
				indexName,
				columns: parsedCols.map(c => c.col).join(','),
				orderSpec: parsedCols.map(c => (c.dir === 'DESC' ? `${c.col} DESC` : c.col)).join(','),
				isValid: true,
				isReady: true,
				isUnique,
				amName,
				predicate,
				constraintName: null,
			});
			return [];
		}

		const dropConstraintMatch = normalized.match(/^ALTER TABLE "([^"]+)" DROP CONSTRAINT "([^"]+)"$/i);
		if (dropConstraintMatch) {
			const [, tableName, constraintName] = dropConstraintMatch;
			const key = `${tableName}.${constraintName}`;
			const existing = this.uniques.get(key);
			if (!existing) {
				throw new Error(`constraint "${constraintName}" of relation "${tableName}" does not exist`);
			}
			this.uniques.delete(key);
			this.indexes.delete(existing.indexName);
			return [];
		}

		const addConstraintUsingMatch = normalized.match(
			/^ALTER TABLE "([^"]+)" ADD CONSTRAINT "([^"]+)" UNIQUE USING INDEX "([^"]+)"$/i,
		);
		if (addConstraintUsingMatch) {
			const [, tableName, constraintName, tmpIndexName] = addConstraintUsingMatch;
			const backing = this.indexes.get(tmpIndexName);
			if (!backing || backing.tableName !== tableName || !backing.isUnique || !backing.isValid || backing.predicate != null) {
				throw new Error(`index "${tmpIndexName}" is not a valid plain unique index on "${tableName}"`);
			}
			this.indexes.delete(tmpIndexName);
			const renamed: IndexRecord = {
				...backing,
				indexName: constraintName,
				constraintName,
			};
			this.indexes.set(constraintName, renamed);
			this.uniques.set(`${tableName}.${constraintName}`, {
				tableName,
				constraintName,
				indexName: constraintName,
				columns: backing.columns,
			});
			return [];
		}

		throw new Error(`Unhandled SQL in simulator: ${normalized}`);
	}
}

const CHART_FIXTURES: Array<[string, string, string, boolean]> = [
	['__chart__federation', 'UQ_36cb699c49580d4e6c2e6159f97', 'IDX_36cb699c49580d4e6c2e6159f9', false],
	['__chart_day__federation', 'UQ_617a8fe225a6e701d89e02d2c74', 'IDX_617a8fe225a6e701d89e02d2c7', false],
	['__chart__notes', 'UQ_42eb716a37d381cdf566192b2be', 'IDX_42eb716a37d381cdf566192b2b', false],
	['__chart_day__notes', 'UQ_1a527b423ad0858a1af5a056d43', 'IDX_1a527b423ad0858a1af5a056d4', false],
	['__chart__users', 'UQ_845254b3eaf708ae8a6cac30265', 'IDX_845254b3eaf708ae8a6cac3026', false],
	['__chart_day__users', 'UQ_cad6e07c20037f31cdba8a350c3', 'IDX_cad6e07c20037f31cdba8a350c', false],
	['__chart__active_users', 'UQ_0ad37b7ef50f4ddc84363d7ccca', 'IDX_0ad37b7ef50f4ddc84363d7ccc', false],
	['__chart_day__active_users', 'UQ_d5954f3df5e5e3bdfc3c03f3906', 'IDX_d5954f3df5e5e3bdfc3c03f390', false],
	['__chart__drive', 'UQ_13565815f618a1ff53886c5b28a', 'IDX_13565815f618a1ff53886c5b28', false],
	['__chart_day__drive', 'UQ_0b60ebb3aa0065f10b0616c1171', 'IDX_0b60ebb3aa0065f10b0616c117', false],
	['__chart__ap_request', 'UQ_e56f4beac5746d44bc3e19c80d0', 'IDX_e56f4beac5746d44bc3e19c80d', false],
	['__chart_day__ap_request', 'UQ_a848f66d6cec11980a5dd595822', 'IDX_a848f66d6cec11980a5dd59582', false],
	['__chart__instance', 'UQ_39ee857ab2f23493037c6b66311', 'IDX_39ee857ab2f23493037c6b6631', true],
	['__chart_day__instance', 'UQ_fea7c0278325a1a2492f2d6acbf', 'IDX_fea7c0278325a1a2492f2d6acb', true],
	['__chart__per_user_notes', 'UQ_5048e9daccbbbc6d567bb142d34', 'IDX_5048e9daccbbbc6d567bb142d3', true],
	['__chart_day__per_user_notes', 'UQ_c5545d4b31cdc684034e33b81c3', 'IDX_c5545d4b31cdc684034e33b81c', true],
	['__chart__per_user_reaction', 'UQ_229a41ad465f9205f1f57032910', 'IDX_229a41ad465f9205f1f5703291', true],
	['__chart_day__per_user_reaction', 'UQ_d54b653660d808b118e36c184c0', 'IDX_d54b653660d808b118e36c184c', true],
	['__chart__per_user_following', 'UQ_b77d4dd9562c3a899d9a286fcd7', 'IDX_b77d4dd9562c3a899d9a286fcd', true],
	['__chart_day__per_user_following', 'UQ_e4849a3231f38281280ea4c0eee', 'IDX_e4849a3231f38281280ea4c0ee', true],
	['__chart__per_user_drive', 'UQ_30bf67687f483ace115c5ca6429', 'IDX_30bf67687f483ace115c5ca642', true],
	['__chart_day__per_user_drive', 'UQ_62aa5047b5aec92524f24c701d7', 'IDX_62aa5047b5aec92524f24c701d', true],
	['__chart__per_user_pv', 'UQ_f2a56da57921ca8439f45c1d95f', 'IDX_f2a56da57921ca8439f45c1d95', true],
	['__chart_day__per_user_pv', 'UQ_f221e45cfac5bea0ce0f3149fbb', 'IDX_f221e45cfac5bea0ce0f3149fb', true],
];

function createBaselineCatalog(): SimulatedQueryRunner {
	const qr = new SimulatedQueryRunner();

	qr.seedUniqueConstraint('user', 'UQ_a854e557b1b14814750c7c7b0c9', 'token');
	qr.seedIndex({ tableName: 'user', indexName: 'IDX_a854e557b1b14814750c7c7b0c', columns: 'token', orderSpec: 'token', isUnique: true, amName: 'btree', predicate: null });
	qr.seedIndex({ tableName: 'user', indexName: 'IDX_fa99d777623947a5b05f394cae', columns: 'tags', orderSpec: 'tags', isUnique: false, amName: 'btree', predicate: null });

	qr.seedIndex({ tableName: 'note_reaction', indexName: 'IDX_note_reaction_userId_id', columns: 'userId,id', orderSpec: 'userId,id DESC', isUnique: false, amName: 'btree', predicate: null });
	qr.seedIndex({ tableName: 'note_reaction', indexName: 'IDX_13761f64257f40c5636d0ff95e', columns: 'userId', orderSpec: 'userId', isUnique: false, amName: 'btree', predicate: null });

	qr.seedIndex({ tableName: 'note_favorite', indexName: 'IDX_47f4b1892f5d6ba8efb3057d81', columns: 'userId', orderSpec: 'userId', isUnique: false, amName: 'btree', predicate: null });
	qr.seedIndex({ tableName: 'following', indexName: 'IDX_5108098457488634a4768e1d12', columns: 'notify', orderSpec: 'notify', isUnique: false, amName: 'btree', predicate: null });
	qr.seedIndex({ tableName: 'user_profile', indexName: 'IDX_3befe6f999c86aff06eb0257b4', columns: 'enableWordMute', orderSpec: 'enableWordMute', isUnique: false, amName: 'btree', predicate: null });
	qr.seedIndex({ tableName: 'user_note_pining', indexName: 'IDX_bfbc6f79ba4007b4ce5097f08d', columns: 'userId', orderSpec: 'userId', isUnique: false, amName: 'btree', predicate: null });

	qr.seedIndex({ tableName: 'drive_file', indexName: 'IDX_a7eba67f8b3fa27271e85d2e26', columns: 'isSensitive', orderSpec: 'isSensitive', isUnique: false, amName: 'btree', predicate: null });
	qr.seedIndex({ tableName: 'drive_file', indexName: 'IDX_3b33dff77bb64b23c88151d23e', columns: 'maybeSensitive', orderSpec: 'maybeSensitive', isUnique: false, amName: 'btree', predicate: null });
	qr.seedIndex({ tableName: 'drive_file', indexName: 'IDX_8bdcd3dd2bddb78014999a16ce', columns: 'maybePorn', orderSpec: 'maybePorn', isUnique: false, amName: 'btree', predicate: null });

	qr.seedIndex({ tableName: 'client_telemetry_histogram_hourly', indexName: 'IDX_client_telemetry_histogram_hourly_metric_bucketHour', columns: 'metric,bucketHour', orderSpec: 'metric,bucketHour', isUnique: false, amName: 'btree', predicate: null });
	qr.seedIndex({ tableName: 'client_telemetry_counter_hourly', indexName: 'IDX_client_telemetry_counter_hourly_metric_bucketHour', columns: 'metric,bucketHour', orderSpec: 'metric,bucketHour', isUnique: false, amName: 'btree', predicate: null });

	qr.seedIndex({ tableName: 'note', indexName: 'IDX_d4ebdef929896d6dc4a3c5bb48', columns: 'threadId', orderSpec: 'threadId', isUnique: false, amName: 'btree', predicate: null });
	qr.seedIndex({ tableName: 'note', indexName: 'IDX_f22169eb10657bded6d875ac8f', columns: 'channelId', orderSpec: 'channelId', isUnique: false, amName: 'btree', predicate: null });
	qr.seedIndex({ tableName: 'note', indexName: 'IDX_17cb3553c700a4985dff5a30ff', columns: 'replyId', orderSpec: 'replyId', isUnique: false, amName: 'btree', predicate: null });
	qr.seedIndex({ tableName: 'note', indexName: 'IDX_52ccc804d7c69037d558bac4c9', columns: 'renoteId', orderSpec: 'renoteId', isUnique: false, amName: 'btree', predicate: null });

	for (const [tableName, uqName, dupIdxName, grouped] of CHART_FIXTURES) {
		const cols = grouped ? 'date,group' : 'date';
		qr.seedUniqueConstraint(tableName, uqName, cols);
		qr.seedIndex({
			tableName,
			indexName: dupIdxName,
			columns: cols,
			orderSpec: cols,
			isUnique: true,
			amName: 'btree',
			predicate: null,
		});
	}

	return qr;
}

async function loadMigrations(): Promise<[MigrationConstructor, MigrationConstructor, MigrationConstructor]> {
	const m1Mod = await import(new URL('../../migration/1797400000000-OptimizeCoreAndAuxiliaryIndexes.js', import.meta.url).href) as {
		OptimizeCoreAndAuxiliaryIndexes1797400000000: MigrationConstructor;
	};
	const m2Mod = await import(new URL('../../migration/1797400000001-OptimizeChartUniqueIndexes.js', import.meta.url).href) as {
		OptimizeChartUniqueIndexes1797400000001: MigrationConstructor;
	};
	const m3Mod = await import(new URL('../../migration/1797400000002-OptimizeNotePartialCompositeIndexes.js', import.meta.url).href) as {
		OptimizeNotePartialCompositeIndexes1797400000002: MigrationConstructor;
	};
	return [
		m1Mod.OptimizeCoreAndAuxiliaryIndexes1797400000000,
		m2Mod.OptimizeChartUniqueIndexes1797400000001,
		m3Mod.OptimizeNotePartialCompositeIndexes1797400000002,
	];
}

function serializeCatalog(qr: SimulatedQueryRunner) {
	return {
		indexes: [...qr.indexes.entries()].sort(([a], [b]) => a.localeCompare(b)),
		uniques: [...qr.uniques.entries()].sort(([a], [b]) => a.localeCompare(b)),
	};
}

describe('Database index optimization migrations and TypeORM metadata alignment', () => {
	const originalEnv = process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY;

	afterEach(() => {
		if (originalEnv === undefined) {
			delete process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY;
		} else {
			process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY = originalEnv;
		}
	});

	test('aligns all modified TypeORM entity metadatas with migrated target indexes and constraints', async () => {
		const ds = new MetadataOnlyDataSource({
			type: 'postgres',
			entities: [
				...ALL_MODELS,
				...chartEntities.filter(e => !String(e.options.tableName).includes('__test')),
			],
		});
		await ds.initMetadatas();

		const byTable = new Map(ds.entityMetadatas.map(m => [m.tableName, m]));

		const noteMeta = byTable.get('note')!;
		const noteIdxNames = new Set(noteMeta.indices.map(i => i.name));
		expect(noteIdxNames.has('IDX_d4ebdef929896d6dc4a3c5bb48')).toBe(false);
		expect(noteIdxNames.has('IDX_f22169eb10657bded6d875ac8f')).toBe(false);
		expect(noteIdxNames.has('IDX_17cb3553c700a4985dff5a30ff')).toBe(false);
		expect(noteIdxNames.has('IDX_52ccc804d7c69037d558bac4c9')).toBe(false);
		expect(noteIdxNames.has('IDX_note_channelId_id')).toBe(true);
		expect(noteIdxNames.has('IDX_note_replyId_id')).toBe(true);
		expect(noteIdxNames.has('IDX_note_renoteId_id')).toBe(true);
		expect(noteIdxNames.has('IDX_note_local_public_id')).toBe(true);

		const driveFileIdxNames = new Set(byTable.get('drive_file')!.indices.map(i => i.name));
		expect(driveFileIdxNames.has('IDX_a7eba67f8b3fa27271e85d2e26')).toBe(false);
		expect(driveFileIdxNames.has('IDX_3b33dff77bb64b23c88151d23e')).toBe(false);
		expect(driveFileIdxNames.has('IDX_8bdcd3dd2bddb78014999a16ce')).toBe(false);

		const reactionIdxNames = new Set(byTable.get('note_reaction')!.indices.map(i => i.name));
		expect(reactionIdxNames.has('IDX_13761f64257f40c5636d0ff95e')).toBe(false);
		expect(reactionIdxNames.has('IDX_note_reaction_userId_id')).toBe(true);

		const favoriteIdxNames = new Set(byTable.get('note_favorite')!.indices.map(i => i.name));
		expect(favoriteIdxNames.has('IDX_47f4b1892f5d6ba8efb3057d81')).toBe(false);
		expect(favoriteIdxNames.has('IDX_note_favorite_userId_id')).toBe(true);

		const userMeta = byTable.get('user')!;
		const userIdxNames = new Set(userMeta.indices.map(i => i.name));
		expect(userIdxNames.has('IDX_a854e557b1b14814750c7c7b0c')).toBe(false);
		expect(userIdxNames.has('IDX_fa99d777623947a5b05f394cae')).toBe(false);
		expect(userIdxNames.has('IDX_USER_TAGS')).toBe(true);
		expect(userMeta.indices.find(i => i.name === 'IDX_USER_TAGS')?.synchronize).toBe(false);
		expect(userMeta.uniques.some(u => u.name === 'UQ_a854e557b1b14814750c7c7b0c9')).toBe(true);

		const profileMeta = byTable.get('user_profile')!;
		const profileIdxNames = new Set(profileMeta.indices.map(i => i.name));
		expect(profileIdxNames.has('IDX_3befe6f999c86aff06eb0257b4')).toBe(false);
		expect(profileIdxNames.has('IDX_user_profile_email')).toBe(true);
		expect(profileIdxNames.has('IDX_user_profile_emailVerifyCode')).toBe(true);
		expect(profileMeta.indices.find(i => i.name === 'IDX_USERPROFILE_BIRTHDAY_DATE')?.synchronize).toBe(false);

		const piningIdxNames = new Set(byTable.get('user_note_pining')!.indices.map(i => i.name));
		expect(piningIdxNames.has('IDX_bfbc6f79ba4007b4ce5097f08d')).toBe(false);

		expect(byTable.get('client_telemetry_histogram_hourly')!.indices).toHaveLength(0);
		expect(byTable.get('client_telemetry_counter_hourly')!.indices).toHaveLength(0);

		const chatIdxNames = new Set(byTable.get('chat_message')!.indices.map(i => i.name));
		expect(chatIdxNames.has('IDX_chat_message_fileId_id')).toBe(true);

		const followingIdxNames = new Set(byTable.get('following')!.indices.map(i => i.name));
		expect(followingIdxNames.has('IDX_5108098457488634a4768e1d12')).toBe(false);
		expect(followingIdxNames.has('IDX_following_notify_followee')).toBe(true);
	});

	test('executes M1 -> M2 -> M3 concurrently, is idempotent on retry, enforces -t none on revert, and restores exact baseline on rollback', async () => {
		process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY = '1';
		const [M1, M2, M3] = await loadMigrations();

		const m1 = new M1();
		const m2 = new M2();
		const m3 = new M3();
		expect(m1.transaction).toBe(false);
		expect(m2.transaction).toBe(false);
		expect(m3.transaction).toBe(false);

		const qr = createBaselineCatalog();
		const initialSnapshot = serializeCatalog(qr);

		await m1.up(qr);
		await m2.up(qr);
		await m3.up(qr);

		const createOrDropDdl = qr.executedDdl.filter(s => /^(CREATE|DROP)\s+(UNIQUE\s+)?INDEX/i.test(s));
		expect(createOrDropDdl.length).toBeGreaterThan(0);
		expect(createOrDropDdl.every(s => /\bCONCURRENTLY\b/i.test(s))).toBe(true);

		expect(qr.indexes.get('IDX_USER_TAGS')).toMatchObject({
			tableName: 'user',
			amName: 'gin',
			columns: 'tags',
			isValid: true,
		});
		expect(qr.indexes.get('IDX_chat_message_fileId_id')).toMatchObject({
			tableName: 'chat_message',
			orderSpec: 'fileId,id DESC',
			predicate: '"fileId" IS NOT NULL',
		});
		expect(qr.indexes.get('IDX_note_channelId_id')).toMatchObject({
			tableName: 'note',
			orderSpec: 'channelId,id DESC',
			predicate: '"channelId" IS NOT NULL',
		});
		expect(qr.indexes.get('IDX_note_local_public_id')).toMatchObject({
			tableName: 'note',
			orderSpec: 'id DESC',
			predicate: '"userHost" IS NULL AND "visibility" = \'public\'',
		});
		expect(qr.indexes.has('IDX_f22169eb10657bded6d875ac8f')).toBe(false);

		for (const [tableName, uqName, dupIdxName, grouped] of CHART_FIXTURES) {
			expect(qr.indexes.has(dupIdxName)).toBe(false);
			expect(qr.uniques.get(`${tableName}.${uqName}`)?.columns).toBe(grouped ? 'group,date' : 'date');
		}
		expect(qr.indexes.get('IDX_aef09ce076ce10635ba931b9e3')?.columns).toBe('date');
		expect(qr.indexes.get('IDX_f97f4b3e36e187bf37d66e61fd')?.columns).toBe('date');

		qr.executedDdl = [];
		await m1.up(qr);
		await m2.up(qr);
		await m3.up(qr);
		expect(qr.executedDdl).toEqual(['ANALYZE "note"']);

		const txActiveRunner = createBaselineCatalog();
		txActiveRunner.isTransactionActive = true;
		await expect(m3.down(txActiveRunner)).rejects.toThrow(/requires `-t none`/);
		await expect(m2.down(txActiveRunner)).rejects.toThrow(/requires `-t none`/);
		await expect(m1.down(txActiveRunner)).rejects.toThrow(/requires `-t none`/);

		await m3.down(qr);
		await m2.down(qr);
		await m1.down(qr);

		expect(serializeCatalog(qr)).toEqual(initialSnapshot);
	});

	test('recovers leftover invalid concurrent indexes and retries Chart 55P03 lock timeouts safely', async () => {
		process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY = '1';
		const [, M2, M3] = await loadMigrations();

		const qr = createBaselineCatalog();
		qr.seedIndex({
			tableName: 'note',
			indexName: 'IDX_note_channelId_id',
			columns: 'channelId,id',
			orderSpec: 'channelId,id DESC',
			isUnique: false,
			amName: 'btree',
			predicate: '"channelId" IS NOT NULL',
			isValid: false,
			isReady: false,
		});

		const m3 = new M3();
		await m3.up(qr);
		expect(qr.indexes.get('IDX_note_channelId_id')?.isValid).toBe(true);

		qr.lockFailuresRemaining = 2;
		const m2 = new M2();
		await m2.up(qr);
		expect(qr.executedDdl.filter(s => s === 'ROLLBACK')).toHaveLength(2);
		expect(qr.uniques.get('__chart__instance.UQ_39ee857ab2f23493037c6b66311')?.columns).toBe('group,date');
	});

	test('supports non-concurrent transactional mode up and down symmetrically', async () => {
		delete process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY;
		const [M1, M2, M3] = await loadMigrations();

		const m1 = new M1();
		const m2 = new M2();
		const m3 = new M3();
		expect(m1.transaction).toBeUndefined();
		expect(m2.transaction).toBeUndefined();
		expect(m3.transaction).toBeUndefined();

		const qr = createBaselineCatalog();
		const initialSnapshot = serializeCatalog(qr);

		await qr.startTransaction();
		await m1.up(qr);
		await m2.up(qr);
		await m3.up(qr);
		await qr.commitTransaction();

		expect(qr.executedDdl.some(s => /\bCONCURRENTLY\b/i.test(s))).toBe(false);

		await qr.startTransaction();
		await m3.down(qr);
		await m2.down(qr);
		await m1.down(qr);
		await qr.commitTransaction();

		expect(serializeCatalog(qr)).toEqual(initialSnapshot);
	});
});
