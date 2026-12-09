/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class Pgroonga1727542814599 {
	name = 'Pgroonga1727542814599'

	async up(queryRunner) {
		const accessMethods = await queryRunner.query(`SELECT 1 FROM pg_am WHERE amname = 'pgroonga'`);
		if (accessMethods.length === 0) return;

		await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_f27f5d88941e57442be75ba9c8" ON "note" USING "pgroonga" ("text")`);
		await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_7cc8d9b0ee7861b4e5dc86ad85" ON "note" USING "pgroonga" ("cw" pgroonga_varchar_full_text_search_ops_v2)`);
		await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_065d4d8f3b5adb4a08841eae3c" ON "user" USING "pgroonga" ("name" pgroonga_varchar_full_text_search_ops_v2)`);
		await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_fcb770976ff8240af5799e3ffc" ON "user_profile" USING "pgroonga" ("description" pgroonga_varchar_full_text_search_ops_v2)`);
	}

	async down(queryRunner) {
		await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_f27f5d88941e57442be75ba9c8"`);
		await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_7cc8d9b0ee7861b4e5dc86ad85"`);
		await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_065d4d8f3b5adb4a08841eae3c"`);
		await queryRunner.query(`DROP INDEX IF EXISTS "public"."IDX_fcb770976ff8240af5799e3ffc"`);
	}
}