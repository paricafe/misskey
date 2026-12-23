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
		) AS "columns",
		pg_get_expr(ix.indpred, ix.indrelid) IS NOT NULL AS "hasPredicate"
	FROM pg_class i
	INNER JOIN pg_namespace ns ON ns.oid = i.relnamespace
	INNER JOIN pg_index ix ON ix.indexrelid = i.oid
	INNER JOIN pg_class t ON t.oid = ix.indrelid
	INNER JOIN pg_am am ON am.oid = i.relam
	LEFT JOIN pg_constraint cnst ON cnst.conindid = i.oid
	WHERE ns.nspname = current_schema()
		AND i.relname = $1
`;

const NEW_NOTE_PARTIAL_INDEXES = [
	{
		tableName: 'note',
		indexName: 'IDX_note_channelId_id',
		createBodySql: '("channelId", "id" DESC) WHERE "channelId" IS NOT NULL',
		columns: 'channelId,id',
		hasPredicate: true,
	},
	{
		tableName: 'note',
		indexName: 'IDX_note_replyId_id',
		createBodySql: '("replyId", "id" DESC) WHERE "replyId" IS NOT NULL',
		columns: 'replyId,id',
		hasPredicate: true,
	},
	{
		tableName: 'note',
		indexName: 'IDX_note_renoteId_id',
		createBodySql: '("renoteId", "id" DESC) WHERE "renoteId" IS NOT NULL',
		columns: 'renoteId,id',
		hasPredicate: true,
	},
	{
		tableName: 'note',
		indexName: 'IDX_note_local_public_id',
		createBodySql: '("id" DESC) WHERE "userHost" IS NULL AND "visibility" = \'public\'',
		columns: 'id',
		hasPredicate: true,
	},
];

const LEGACY_NOTE_INDEXES = [
	{
		tableName: 'note',
		indexName: 'IDX_f22169eb10657bded6d875ac8f',
		createBodySql: '("channelId")',
		columns: 'channelId',
		hasPredicate: false,
	},
	{
		tableName: 'note',
		indexName: 'IDX_17cb3553c700a4985dff5a30ff',
		createBodySql: '("replyId")',
		columns: 'replyId',
		hasPredicate: false,
	},
	{
		tableName: 'note',
		indexName: 'IDX_52ccc804d7c69037d558bac4c9',
		createBodySql: '("renoteId")',
		columns: 'renoteId',
		hasPredicate: false,
	},
];

async function inspectIndex(queryRunner, indexName) {
	const rows = await queryRunner.query(INSPECT_INDEX_SQL, [indexName]);
	return rows[0] ?? null;
}

async function ensureIndex(queryRunner, concurrent, { tableName, indexName, createBodySql, columns, hasPredicate }) {
	const existing = await inspectIndex(queryRunner, indexName);
	if (existing) {
		if (existing.tableName !== tableName) {
			throw new Error(`Index "${indexName}" already exists on unexpected table "${existing.tableName}" (expected "${tableName}").`);
		}
		if (existing.isConstraintOwned) {
			throw new Error(`Index "${indexName}" on "${tableName}" is owned by a table constraint.`);
		}
		if (existing.isValid === true && existing.isReady === true) {
			if (
				Boolean(existing.isUnique) !== false ||
				existing.amName !== 'btree' ||
				existing.columns !== columns ||
				Boolean(existing.hasPredicate) !== hasPredicate
			) {
				throw new Error(`Existing valid index "${indexName}" on "${tableName}" does not match expected definition.`);
			}
			return;
		}
		await queryRunner.query(`DROP INDEX ${concurrent ? 'CONCURRENTLY ' : ''}IF EXISTS "${indexName}"`);
	}

	await queryRunner.query(
		`CREATE INDEX ${concurrent ? 'CONCURRENTLY ' : ''}"${indexName}" ON "${tableName}" ${createBodySql}`,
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

export class OptimizeNotePartialCompositeIndexes1797400000002 {
	name = 'OptimizeNotePartialCompositeIndexes1797400000002';
	transaction = isConcurrentIndexMigrationEnabled() ? false : undefined;

	async up(queryRunner) {
		const concurrent = this.transaction === false;

		for (const item of NEW_NOTE_PARTIAL_INDEXES) {
			await ensureIndex(queryRunner, concurrent, item);
		}
		for (const item of LEGACY_NOTE_INDEXES) {
			await dropIndexSafely(queryRunner, concurrent, item.tableName, item.indexName);
		}
		await queryRunner.query(`ANALYZE "note"`);
	}

	async down(queryRunner) {
		const concurrent = this.transaction === false;
		if (concurrent && queryRunner.isTransactionActive) {
			throw new Error('Concurrent index rollback requires `-t none` (e.g. `MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY=1 pnpm --filter backend exec typeorm migration:revert -d ormconfig.js -t none`).');
		}

		for (const item of [...LEGACY_NOTE_INDEXES].reverse()) {
			await ensureIndex(queryRunner, concurrent, item);
		}
		for (const item of [...NEW_NOTE_PARTIAL_INDEXES].reverse()) {
			await dropIndexSafely(queryRunner, concurrent, item.tableName, item.indexName);
		}
		await queryRunner.query(`ANALYZE "note"`);
	}
}
