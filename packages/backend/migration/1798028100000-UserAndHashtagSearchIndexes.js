/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const isConcurrentIndexMigrationEnabled = process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY === '1';

async function isValidIndex(queryRunner, name) {
	const rows = await queryRunner.query(
		'SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass($1)',
		[`"${name}"`],
	);
	return rows[0]?.indisvalid === true;
}

async function ensureCustomIndex(queryRunner, concurrently, name, createSql) {
	if (await isValidIndex(queryRunner, name)) return;
	await queryRunner.query(`DROP INDEX ${concurrently} IF EXISTS "${name}"`);
	await queryRunner.query(createSql);
}

export class UserAndHashtagSearchIndexes1798028100000 {
	name = 'UserAndHashtagSearchIndexes1798028100000';
	transaction = isConcurrentIndexMigrationEnabled ? false : undefined;

	async up(queryRunner) {
		const concurrently = isConcurrentIndexMigrationEnabled ? 'CONCURRENTLY' : '';

		await ensureCustomIndex(
			queryRunner,
			concurrently,
			'IDX_user_usernameLower_pattern',
			`CREATE INDEX ${concurrently} "IDX_user_usernameLower_pattern" ON "user" ("usernameLower" varchar_pattern_ops)`,
		);

		await ensureCustomIndex(
			queryRunner,
			concurrently,
			'IDX_hashtag_name_pattern',
			`CREATE INDEX ${concurrently} "IDX_hashtag_name_pattern" ON "hashtag" ("name" varchar_pattern_ops)`,
		);

		const extensions = await queryRunner.query(`SELECT 1 FROM pg_extension WHERE extname = 'pgroonga'`);
		if (extensions.length === 0) return;

		await ensureCustomIndex(
			queryRunner,
			concurrently,
			'IDX_user_usernameLower_pgroonga',
			`CREATE INDEX ${concurrently} "IDX_user_usernameLower_pgroonga" ON "user" USING pgroonga ("usernameLower" pgroonga_varchar_full_text_search_ops_v2) WITH (tokenizer='TokenBigramSplitSymbolAlphaDigit')`,
		);
	}

	async down(queryRunner) {
		if (isConcurrentIndexMigrationEnabled && queryRunner.isTransactionActive) {
			throw new Error('UserAndHashtagSearchIndexes1798028100000 down() with MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY=1 requires `-t none`.');
		}
		const concurrently = isConcurrentIndexMigrationEnabled ? 'CONCURRENTLY' : '';
		await queryRunner.query(`DROP INDEX ${concurrently} IF EXISTS "IDX_user_usernameLower_pgroonga"`);
		await queryRunner.query(`DROP INDEX ${concurrently} IF EXISTS "IDX_hashtag_name_pattern"`);
		await queryRunner.query(`DROP INDEX ${concurrently} IF EXISTS "IDX_user_usernameLower_pattern"`);
	}
}
