/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const isConcurrentIndexMigrationEnabled = process.env.MISSKEY_MIGRATION_CREATE_INDEX_CONCURRENTLY === '1';

export class NoteReactionUserIdIdIndex1796500000001 {
	name = 'NoteReactionUserIdIdIndex1796500000001';
	transaction = isConcurrentIndexMigrationEnabled ? false : undefined;

	async up(queryRunner) {
		if (isConcurrentIndexMigrationEnabled) {
			const existing = await queryRunner.query(
				`SELECT indisvalid FROM pg_index INNER JOIN pg_class ON pg_index.indexrelid = pg_class.oid WHERE pg_class.relname = 'IDX_note_reaction_userId_id'`,
			);
			if (existing.length === 0 || existing[0].indisvalid !== true) {
				await queryRunner.query(`DROP INDEX CONCURRENTLY IF EXISTS "IDX_note_reaction_userId_id"`);
				await queryRunner.query(`CREATE INDEX CONCURRENTLY "IDX_note_reaction_userId_id" ON "note_reaction" ("userId", "id" DESC)`);
			}
		} else {
			await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_note_reaction_userId_id" ON "note_reaction" ("userId", "id" DESC)`);
		}
		await queryRunner.query(`ANALYZE "note_reaction"`);
	}

	async down(queryRunner) {
		const mayConcurrently = isConcurrentIndexMigrationEnabled ? 'CONCURRENTLY' : '';
		await queryRunner.query(`DROP INDEX ${mayConcurrently} IF EXISTS "IDX_note_reaction_userId_id"`);
	}
}
