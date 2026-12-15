/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AddActiveEventTabToMeta1796500000000 {
	name = 'AddActiveEventTabToMeta1796500000000';

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" ADD "activeEventTab" jsonb`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "activeEventTab"`);
	}
}
