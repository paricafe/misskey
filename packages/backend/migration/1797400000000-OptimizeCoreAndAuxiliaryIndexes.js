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

const INSPECT_UNIQUE_CONSTRAINT_SQL = `
	SELECT cnst.oid AS "oid"
	FROM pg_constraint cnst
	INNER JOIN pg_class t ON t.oid = cnst.conrelid
	INNER JOIN pg_namespace ns ON ns.oid = t.relnamespace
	INNER JOIN pg_index ix ON ix.indexrelid = cnst.conindid
	WHERE ns.nspname = current_schema()
		AND t.relname = $1
		AND cnst.conname = $2
		AND cnst.contype = 'u'
		AND ix.indisvalid = TRUE
`;

async function inspectIndex(queryRunner, indexName) {
	const rows = await queryRunner.query(INSPECT_INDEX_SQL, [indexName]);
	return rows[0] ?? null;
}

async function assertRetainedUniqueConstraint(queryRunner, tableName, constraintName) {
	const rows = await queryRunner.query(INSPECT_UNIQUE_CONSTRAINT_SQL, [tableName, constraintName]);
	if (rows.length === 0) {
		throw new Error(`Expected retained unique constraint "${constraintName}" on "${tableName}" was not found or is invalid.`);
	}
}

async function assertRetainedIndex(queryRunner, tableName, indexName) {
	const existing = await inspectIndex(queryRunner, indexName);
	if (!existing || existing.tableName !== tableName || existing.isValid !== true || existing.isReady !== true) {
		throw new Error(`Expected retained index "${indexName}" on "${tableName}" was not found or is invalid.`);
	}
}

async function ensureIndex(queryRunner, concurrent, {
	tableName,
	indexName,
	createBodySql,
	columns,
	unique = false,
	amName = 'btree',
	hasPredicate = false,
}) {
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
				Boolean(existing.isUnique) !== unique ||
				existing.amName !== amName ||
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

const PURE_DROPPED_INDEXES = [
	{ tableName: 'note', indexName: 'IDX_d4ebdef929896d6dc4a3c5bb48', createBodySql: '("threadId")', columns: 'threadId', unique: false },
	{ tableName: 'drive_file', indexName: 'IDX_a7eba67f8b3fa27271e85d2e26', createBodySql: '("isSensitive")', columns: 'isSensitive', unique: false },
	{ tableName: 'drive_file', indexName: 'IDX_3b33dff77bb64b23c88151d23e', createBodySql: '("maybeSensitive")', columns: 'maybeSensitive', unique: false },
	{ tableName: 'drive_file', indexName: 'IDX_8bdcd3dd2bddb78014999a16ce', createBodySql: '("maybePorn")', columns: 'maybePorn', unique: false },
	{ tableName: 'note_reaction', indexName: 'IDX_13761f64257f40c5636d0ff95e', createBodySql: '("userId")', columns: 'userId', unique: false },
	{ tableName: 'user', indexName: 'IDX_a854e557b1b14814750c7c7b0c', createBodySql: '("token")', columns: 'token', unique: true },
	{ tableName: 'user_profile', indexName: 'IDX_3befe6f999c86aff06eb0257b4', createBodySql: '("enableWordMute")', columns: 'enableWordMute', unique: false },
	{ tableName: 'user_note_pining', indexName: 'IDX_bfbc6f79ba4007b4ce5097f08d', createBodySql: '("userId")', columns: 'userId', unique: false },
	{ tableName: 'client_telemetry_histogram_hourly', indexName: 'IDX_client_telemetry_histogram_hourly_metric_bucketHour', createBodySql: '("metric", "bucketHour")', columns: 'metric,bucketHour', unique: false },
	{ tableName: 'client_telemetry_counter_hourly', indexName: 'IDX_client_telemetry_counter_hourly_metric_bucketHour', createBodySql: '("metric", "bucketHour")', columns: 'metric,bucketHour', unique: false },
];

export class OptimizeCoreAndAuxiliaryIndexes1797400000000 {
	name = 'OptimizeCoreAndAuxiliaryIndexes1797400000000';
	transaction = isConcurrentIndexMigrationEnabled() ? false : undefined;

	async up(queryRunner) {
		const concurrent = this.transaction === false;

		await assertRetainedUniqueConstraint(queryRunner, 'user', 'UQ_a854e557b1b14814750c7c7b0c9');
		await assertRetainedIndex(queryRunner, 'note_reaction', 'IDX_note_reaction_userId_id');

		await ensureIndex(queryRunner, concurrent, {
			tableName: 'chat_message',
			indexName: 'IDX_chat_message_fileId_id',
			createBodySql: '("fileId", "id" DESC) WHERE "fileId" IS NOT NULL',
			columns: 'fileId,id',
			hasPredicate: true,
		});

		await ensureIndex(queryRunner, concurrent, {
			tableName: 'following',
			indexName: 'IDX_following_notify_followee',
			createBodySql: '("followeeId") WHERE "notify" IS NOT NULL',
			columns: 'followeeId',
			hasPredicate: true,
		});
		await dropIndexSafely(queryRunner, concurrent, 'following', 'IDX_5108098457488634a4768e1d12');

		await ensureIndex(queryRunner, concurrent, {
			tableName: 'note_favorite',
			indexName: 'IDX_note_favorite_userId_id',
			createBodySql: '("userId", "id" DESC)',
			columns: 'userId,id',
		});
		await dropIndexSafely(queryRunner, concurrent, 'note_favorite', 'IDX_47f4b1892f5d6ba8efb3057d81');

		await ensureIndex(queryRunner, concurrent, {
			tableName: 'user_profile',
			indexName: 'IDX_user_profile_email',
			createBodySql: '("email") WHERE "email" IS NOT NULL',
			columns: 'email',
			hasPredicate: true,
		});
		await ensureIndex(queryRunner, concurrent, {
			tableName: 'user_profile',
			indexName: 'IDX_user_profile_emailVerifyCode',
			createBodySql: '("emailVerifyCode") WHERE "emailVerifyCode" IS NOT NULL',
			columns: 'emailVerifyCode',
			hasPredicate: true,
		});

		await ensureIndex(queryRunner, concurrent, {
			tableName: 'user',
			indexName: 'IDX_USER_TAGS',
			createBodySql: 'USING gin ("tags")',
			columns: 'tags',
			amName: 'gin',
		});
		await dropIndexSafely(queryRunner, concurrent, 'user', 'IDX_fa99d777623947a5b05f394cae');

		for (const item of PURE_DROPPED_INDEXES) {
			await dropIndexSafely(queryRunner, concurrent, item.tableName, item.indexName);
		}
	}

	async down(queryRunner) {
		const concurrent = this.transaction === false;
		if (concurrent && queryRunner.isTransactionActive) {
			throw new Error('Concurrent index rollback requires `-t none` (e.g. `MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY=1 pnpm --filter backend exec typeorm migration:revert -d ormconfig.js -t none`).');
		}

		await ensureIndex(queryRunner, concurrent, {
			tableName: 'user',
			indexName: 'IDX_fa99d777623947a5b05f394cae',
			createBodySql: '("tags")',
			columns: 'tags',
		});
		await dropIndexSafely(queryRunner, concurrent, 'user', 'IDX_USER_TAGS');

		await ensureIndex(queryRunner, concurrent, {
			tableName: 'note_favorite',
			indexName: 'IDX_47f4b1892f5d6ba8efb3057d81',
			createBodySql: '("userId")',
			columns: 'userId',
		});
		await dropIndexSafely(queryRunner, concurrent, 'note_favorite', 'IDX_note_favorite_userId_id');

		await ensureIndex(queryRunner, concurrent, {
			tableName: 'following',
			indexName: 'IDX_5108098457488634a4768e1d12',
			createBodySql: '("notify")',
			columns: 'notify',
		});
		await dropIndexSafely(queryRunner, concurrent, 'following', 'IDX_following_notify_followee');

		await dropIndexSafely(queryRunner, concurrent, 'user_profile', 'IDX_user_profile_emailVerifyCode');
		await dropIndexSafely(queryRunner, concurrent, 'user_profile', 'IDX_user_profile_email');
		await dropIndexSafely(queryRunner, concurrent, 'chat_message', 'IDX_chat_message_fileId_id');

		for (const item of [...PURE_DROPPED_INDEXES].reverse()) {
			await ensureIndex(queryRunner, concurrent, item);
		}
	}
}
