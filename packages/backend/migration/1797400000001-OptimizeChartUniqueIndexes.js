/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

function isConcurrentIndexMigrationEnabled() {
	return process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY === '1';
}

const INSPECT_INDEX_SQL = `
	SELECT
		t.relname AS "tableName",
		ix.indisvalid AS "isValid",
		ix.indisready AS "isReady",
		ix.indisunique AS "isUnique",
		am.amname AS "amName",
		cnst.oid IS NOT NULL AS "isConstraintOwned",
		(
			SELECT string_agg(a.attname::text, ',' ORDER BY k.ord)
			FROM unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
			INNER JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
		) AS "columns"
	FROM pg_class i
	INNER JOIN pg_namespace ns ON ns.oid = i.relnamespace
	INNER JOIN pg_index ix ON ix.indexrelid = i.oid
	INNER JOIN pg_class t ON t.oid = ix.indrelid
	INNER JOIN pg_am am ON am.oid = i.relam
	LEFT JOIN pg_constraint cnst ON cnst.conindid = i.oid
	WHERE ns.nspname = current_schema()
		AND i.relname = $1
`;

const INSPECT_UNIQUE_COLUMNS_SQL = `
	SELECT
		a.attname::text AS "columnName",
		ix.indisvalid AS "isValid",
		ix.indisready AS "isReady"
	FROM pg_constraint cnst
	INNER JOIN pg_class t ON t.oid = cnst.conrelid
	INNER JOIN pg_namespace ns ON ns.oid = t.relnamespace
	INNER JOIN pg_index ix ON ix.indexrelid = cnst.conindid
	INNER JOIN LATERAL unnest(cnst.conkey) WITH ORDINALITY AS k(attnum, ord) ON TRUE
	INNER JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = k.attnum
	WHERE ns.nspname = current_schema()
		AND t.relname = $1
		AND cnst.conname = $2
		AND cnst.contype = 'u'
	ORDER BY k.ord ASC
`;

const NON_GROUPED_CHART_TABLES = [
	['__chart__federation', 'UQ_36cb699c49580d4e6c2e6159f97', 'IDX_36cb699c49580d4e6c2e6159f9'],
	['__chart_day__federation', 'UQ_617a8fe225a6e701d89e02d2c74', 'IDX_617a8fe225a6e701d89e02d2c7'],
	['__chart__notes', 'UQ_42eb716a37d381cdf566192b2be', 'IDX_42eb716a37d381cdf566192b2b'],
	['__chart_day__notes', 'UQ_1a527b423ad0858a1af5a056d43', 'IDX_1a527b423ad0858a1af5a056d4'],
	['__chart__users', 'UQ_845254b3eaf708ae8a6cac30265', 'IDX_845254b3eaf708ae8a6cac3026'],
	['__chart_day__users', 'UQ_cad6e07c20037f31cdba8a350c3', 'IDX_cad6e07c20037f31cdba8a350c'],
	['__chart__active_users', 'UQ_0ad37b7ef50f4ddc84363d7ccca', 'IDX_0ad37b7ef50f4ddc84363d7ccc'],
	['__chart_day__active_users', 'UQ_d5954f3df5e5e3bdfc3c03f3906', 'IDX_d5954f3df5e5e3bdfc3c03f390'],
	['__chart__drive', 'UQ_13565815f618a1ff53886c5b28a', 'IDX_13565815f618a1ff53886c5b28'],
	['__chart_day__drive', 'UQ_0b60ebb3aa0065f10b0616c1171', 'IDX_0b60ebb3aa0065f10b0616c117'],
	['__chart__ap_request', 'UQ_e56f4beac5746d44bc3e19c80d0', 'IDX_e56f4beac5746d44bc3e19c80d'],
	['__chart_day__ap_request', 'UQ_a848f66d6cec11980a5dd595822', 'IDX_a848f66d6cec11980a5dd59582'],
];

const GROUPED_CHART_TABLES = [
	['__chart__instance', 'UQ_39ee857ab2f23493037c6b66311', 'IDX_39ee857ab2f23493037c6b6631', null],
	['__chart_day__instance', 'UQ_fea7c0278325a1a2492f2d6acbf', 'IDX_fea7c0278325a1a2492f2d6acb', null],
	['__chart__per_user_notes', 'UQ_5048e9daccbbbc6d567bb142d34', 'IDX_5048e9daccbbbc6d567bb142d3', null],
	['__chart_day__per_user_notes', 'UQ_c5545d4b31cdc684034e33b81c3', 'IDX_c5545d4b31cdc684034e33b81c', null],
	['__chart__per_user_reaction', 'UQ_229a41ad465f9205f1f57032910', 'IDX_229a41ad465f9205f1f5703291', null],
	['__chart_day__per_user_reaction', 'UQ_d54b653660d808b118e36c184c0', 'IDX_d54b653660d808b118e36c184c', null],
	['__chart__per_user_following', 'UQ_b77d4dd9562c3a899d9a286fcd7', 'IDX_b77d4dd9562c3a899d9a286fcd', null],
	['__chart_day__per_user_following', 'UQ_e4849a3231f38281280ea4c0eee', 'IDX_e4849a3231f38281280ea4c0ee', null],
	['__chart__per_user_drive', 'UQ_30bf67687f483ace115c5ca6429', 'IDX_30bf67687f483ace115c5ca642', null],
	['__chart_day__per_user_drive', 'UQ_62aa5047b5aec92524f24c701d7', 'IDX_62aa5047b5aec92524f24c701d', null],
	['__chart__per_user_pv', 'UQ_f2a56da57921ca8439f45c1d95f', 'IDX_f2a56da57921ca8439f45c1d95', 'IDX_aef09ce076ce10635ba931b9e3'],
	['__chart_day__per_user_pv', 'UQ_f221e45cfac5bea0ce0f3149fbb', 'IDX_f221e45cfac5bea0ce0f3149fb', 'IDX_f97f4b3e36e187bf37d66e61fd'],
];

function sleep(ms) {
	return new Promise(resolve => setTimeout(resolve, ms));
}

async function inspectIndex(queryRunner, indexName) {
	const rows = await queryRunner.query(INSPECT_INDEX_SQL, [indexName]);
	return rows[0] ?? null;
}

async function getUniqueConstraintState(queryRunner, tableName, constraintName) {
	const rows = await queryRunner.query(INSPECT_UNIQUE_COLUMNS_SQL, [tableName, constraintName]);
	if (rows.length === 0) {
		return null;
	}
	return {
		columns: rows.map(r => r.columnName).join(','),
		isValid: rows.every(r => r.isValid === true && r.isReady === true),
	};
}

async function ensureIndex(queryRunner, concurrent, { tableName, indexName, createBodySql, columns, unique = false }) {
	const existing = await inspectIndex(queryRunner, indexName);
	if (existing) {
		if (existing.tableName !== tableName) {
			throw new Error(`Index "${indexName}" already exists on unexpected table "${existing.tableName}" (expected "${tableName}").`);
		}
		if (existing.isConstraintOwned) {
			throw new Error(`Index "${indexName}" on "${tableName}" is owned by a table constraint.`);
		}
		if (existing.isValid === true && existing.isReady === true) {
			if (Boolean(existing.isUnique) !== unique || existing.amName !== 'btree' || existing.columns !== columns) {
				throw new Error(`Existing valid index "${indexName}" on "${tableName}" does not match expected definition.`);
			}
			return;
		}
		await queryRunner.query(`DROP INDEX ${concurrent ? 'CONCURRENTLY ' : ''}IF EXISTS "${indexName}"`);
	}

	await queryRunner.query(
		`CREATE ${unique ? 'UNIQUE ' : ''}INDEX ${concurrent ? 'CONCURRENTLY ' : ''}"${indexName}" ON "${tableName}" ${createBodySql}`,
	);

	const created = await inspectIndex(queryRunner, indexName);
	if (!created || created.tableName !== tableName || created.isValid !== true || created.isReady !== true) {
		throw new Error(`Index "${indexName}" on "${tableName}" failed validation after creation.`);
	}
}

async function dropIndexSafely(queryRunner, concurrent, tableName, indexName) {
	const existing = await inspectIndex(queryRunner, indexName);
	if (!existing) {
		return;
	}
	if (existing.tableName !== tableName) {
		throw new Error(`Refusing to drop index "${indexName}" owned by unexpected table "${existing.tableName}" (expected "${tableName}").`);
	}
	if (existing.isConstraintOwned) {
		throw new Error(`Refusing to drop constraint-backed index "${indexName}" on "${tableName}".`);
	}
	await queryRunner.query(`DROP INDEX ${concurrent ? 'CONCURRENTLY ' : ''}IF EXISTS "${indexName}"`);
}

async function swapUniqueConstraint(queryRunner, concurrent, { tableName, uqName, tmpIndexName, expectedColumns }) {
	const maxAttempts = concurrent ? 3 : 1;
	for (let attempt = 1; attempt <= maxAttempts; attempt++) {
		await queryRunner.startTransaction();
		try {
			if (concurrent) {
				await queryRunner.query(`SET LOCAL lock_timeout = '2s'`);
				await queryRunner.query(`SET LOCAL statement_timeout = '15s'`);
			}
			await queryRunner.query(`LOCK TABLE "${tableName}" IN ACCESS EXCLUSIVE MODE`);
			await queryRunner.query(`ALTER TABLE "${tableName}" DROP CONSTRAINT "${uqName}"`);
			await queryRunner.query(`ALTER TABLE "${tableName}" ADD CONSTRAINT "${uqName}" UNIQUE USING INDEX "${tmpIndexName}"`);
			await queryRunner.commitTransaction();
			break;
		} catch (error) {
			if (queryRunner.isTransactionActive) {
				await queryRunner.rollbackTransaction();
			}
			const pgCode = error?.driverError?.code ?? error?.code;
			if (concurrent && pgCode === '55P03' && attempt < maxAttempts) {
				await sleep(500 + Math.floor(Math.random() * 1000));
				continue;
			}
			throw error;
		}
	}

	const finalState = await getUniqueConstraintState(queryRunner, tableName, uqName);
	if (!finalState || !finalState.isValid || finalState.columns !== expectedColumns) {
		throw new Error(`Unique constraint "${uqName}" on "${tableName}" did not converge to expected columns "${expectedColumns}".`);
	}
}

export class OptimizeChartUniqueIndexes1797400000001 {
	name = 'OptimizeChartUniqueIndexes1797400000001';
	transaction = isConcurrentIndexMigrationEnabled() ? false : undefined;

	async up(queryRunner) {
		const concurrent = this.transaction === false;

		for (const [tableName, uqName, dupIdxName] of NON_GROUPED_CHART_TABLES) {
			const state = await getUniqueConstraintState(queryRunner, tableName, uqName);
			if (!state || !state.isValid || state.columns !== 'date') {
				throw new Error(`Expected valid unique constraint "${uqName}" ("date") on "${tableName}" before dropping duplicate index.`);
			}
			await dropIndexSafely(queryRunner, concurrent, tableName, dupIdxName);
		}

		for (const [tableName, uqName, dupIdxName, dateIdxName] of GROUPED_CHART_TABLES) {
			const state = await getUniqueConstraintState(queryRunner, tableName, uqName);
			if (!state || !state.isValid) {
				throw new Error(`Expected valid unique constraint "${uqName}" on "${tableName}".`);
			}

			await dropIndexSafely(queryRunner, concurrent, tableName, dupIdxName);

			if (dateIdxName) {
				await ensureIndex(queryRunner, concurrent, {
					tableName,
					indexName: dateIdxName,
					createBodySql: '("date")',
					columns: 'date',
				});
			}

			const tmpIndexName = `${uqName}_tmp`;
			if (state.columns === 'group,date') {
				await dropIndexSafely(queryRunner, concurrent, tableName, tmpIndexName);
				continue;
			}
			if (state.columns !== 'date,group') {
				throw new Error(`Unexpected columns "${state.columns}" on constraint "${uqName}" of "${tableName}".`);
			}

			await ensureIndex(queryRunner, concurrent, {
				tableName,
				indexName: tmpIndexName,
				createBodySql: '("group", "date")',
				columns: 'group,date',
				unique: true,
			});

			await swapUniqueConstraint(queryRunner, concurrent, {
				tableName,
				uqName,
				tmpIndexName,
				expectedColumns: 'group,date',
			});
		}
	}

	async down(queryRunner) {
		const concurrent = this.transaction === false;
		if (concurrent && queryRunner.isTransactionActive) {
			throw new Error('Concurrent index rollback requires `-t none` (e.g. `MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY=1 pnpm --filter backend exec typeorm migration:revert -d ormconfig.js -t none`).');
		}

		for (const [tableName, uqName, dupIdxName, dateIdxName] of [...GROUPED_CHART_TABLES].reverse()) {
			const state = await getUniqueConstraintState(queryRunner, tableName, uqName);
			if (!state || !state.isValid) {
				throw new Error(`Expected valid unique constraint "${uqName}" on "${tableName}" during rollback.`);
			}

			await dropIndexSafely(queryRunner, concurrent, tableName, `${uqName}_tmp`);

			const revTmpIndexName = `${uqName}_rev_tmp`;
			if (state.columns === 'date,group') {
				await dropIndexSafely(queryRunner, concurrent, tableName, revTmpIndexName);
			} else if (state.columns === 'group,date') {
				await ensureIndex(queryRunner, concurrent, {
					tableName,
					indexName: revTmpIndexName,
					createBodySql: '("date", "group")',
					columns: 'date,group',
					unique: true,
				});

				await swapUniqueConstraint(queryRunner, concurrent, {
					tableName,
					uqName,
					tmpIndexName: revTmpIndexName,
					expectedColumns: 'date,group',
				});
			} else {
				throw new Error(`Unexpected columns "${state.columns}" on constraint "${uqName}" of "${tableName}".`);
			}

			await ensureIndex(queryRunner, concurrent, {
				tableName,
				indexName: dupIdxName,
				createBodySql: '("date", "group")',
				columns: 'date,group',
				unique: true,
			});

			if (dateIdxName) {
				await dropIndexSafely(queryRunner, concurrent, tableName, dateIdxName);
			}
		}

		for (const [tableName, _uqName, dupIdxName] of [...NON_GROUPED_CHART_TABLES].reverse()) {
			await ensureIndex(queryRunner, concurrent, {
				tableName,
				indexName: dupIdxName,
				createBodySql: '("date")',
				columns: 'date',
				unique: true,
			});
		}
	}
}
