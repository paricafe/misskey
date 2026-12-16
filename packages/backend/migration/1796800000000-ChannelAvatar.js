/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class ChannelAvatar1796800000000 {
	name = 'ChannelAvatar1796800000000';

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "channel" ADD "avatarId" character varying(32)`);
		await queryRunner.query(`ALTER TABLE "channel" ADD CONSTRAINT "FK_channel_avatarId" FOREIGN KEY ("avatarId") REFERENCES "drive_file"("id") ON DELETE SET NULL ON UPDATE NO ACTION`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "channel" DROP CONSTRAINT "FK_channel_avatarId"`);
		await queryRunner.query(`ALTER TABLE "channel" DROP COLUMN "avatarId"`);
	}
}
