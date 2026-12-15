/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class NoteReactionUserIdIdIndex1796500000001 {
	name = 'NoteReactionUserIdIdIndex1796500000001';
	// CREATE INDEX CONCURRENTLY cannot run inside a transaction block.
	transaction = false;

	async up(queryRunner) {
		const existing = await queryRunner.query(
			`SELECT indisvalid FROM pg_index INNER JOIN pg_class ON pg_index.indexrelid = pg_class.oid WHERE pg_class.relname = 'IDX_note_reaction_userId_id'`,
		);
		if (existing.length === 0 || existing[0].indisvalid !== true) {
			await queryRunner.query(`DROP INDEX CONCURRENTLY IF EXISTS "IDX_note_reaction_userId_id"`);
			await queryRunner.query(`CREATE INDEX CONCURRENTLY "IDX_note_reaction_userId_id" ON "note_reaction" ("userId", "id" DESC)`);
		}
		await queryRunner.query(`ANALYZE "note_reaction"`);
	}

	async down(queryRunner) {
		await queryRunner.query(`DROP INDEX CONCURRENTLY IF EXISTS "IDX_note_reaction_userId_id"`);
	}
}
