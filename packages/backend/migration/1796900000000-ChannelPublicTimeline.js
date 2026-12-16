/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class ChannelPublicTimeline1796900000000 {
	name = 'ChannelPublicTimeline1796900000000';

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "channel" ADD "broadcastToPublicTimeline" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`CREATE INDEX "IDX_channel_broadcastToPublicTimeline" ON "channel" ("broadcastToPublicTimeline")`);
	}

	async down(queryRunner) {
		await queryRunner.query(`DROP INDEX "public"."IDX_channel_broadcastToPublicTimeline"`);
		await queryRunner.query(`ALTER TABLE "channel" DROP COLUMN "broadcastToPublicTimeline"`);
	}
}
