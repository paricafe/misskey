/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AfterIncreaseCharacterLimits1727998351591 {
	name = 'AfterIncreaseCharacterLimits1727998351591'

	async up(queryRunner) {
		await queryRunner.query('DROP INDEX IF EXISTS "IDX_7cc8d9b0ee7861b4e5dc86ad85"');
	}

	async down(queryRunner) {
		await queryRunner.query('DROP INDEX IF EXISTS "IDX_7cc8d9b0ee7861b4e5dc86ad85"');
	}
}
