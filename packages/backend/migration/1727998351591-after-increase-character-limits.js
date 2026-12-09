/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AfterIncreaseCharacterLimits1727998351591 {
	name = 'AfterIncreaseCharacterLimits1727998351591'

	async up(queryRunner) {
		await queryRunner.query(`DROP INDEX IF EXISTS "IDX_7cc8d9b0ee7861b4e5dc86ad85"`);
		const accessMethods = await queryRunner.query(`SELECT 1 FROM pg_am WHERE amname = 'pgroonga'`);
		if (accessMethods.length === 0) return;

		await queryRunner.query(
			`CREATE INDEX IF NOT EXISTS "IDX_7cc8d9b0ee7861b4e5dc86ad85" ON "note" USING "pgroonga" ("cw")`,
		);
	}

	async down(queryRunner) {
		await queryRunner.query(`DROP INDEX IF EXISTS "IDX_7cc8d9b0ee7861b4e5dc86ad85"`);
		const accessMethods = await queryRunner.query(`SELECT 1 FROM pg_am WHERE amname = 'pgroonga'`);
		if (accessMethods.length === 0) return;

		await queryRunner.query(
			`CREATE INDEX IF NOT EXISTS "IDX_7cc8d9b0ee7861b4e5dc86ad85" ON "note" USING "pgroonga" ("cw" pgroonga_varchar_full_text_search_ops_v2)`,
		);
	}
}
