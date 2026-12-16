/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class QuietChannelNotesToHome1797100000000 {
	name = 'QuietChannelNotesToHome1797100000000';

	async up(queryRunner) {
		await queryRunner.query(`UPDATE "note" AS n SET "visibility" = 'home' FROM "channel" AS c WHERE n."channelId" = c."id" AND n."visibility" = 'public' AND c."broadcastToPublicTimeline" = FALSE`);
		await queryRunner.query(`UPDATE "poll" AS p SET "noteVisibility" = 'home' FROM "channel" AS c WHERE p."channelId" = c."id" AND p."noteVisibility" = 'public' AND c."broadcastToPublicTimeline" = FALSE`);
	}

	async down(queryRunner) {
		await queryRunner.query(`SELECT 1`);
	}
}
