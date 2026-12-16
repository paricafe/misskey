/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class AlignChannelFederationSchema1797000000000 {
	name = 'AlignChannelFederationSchema1797000000000';

	async up(queryRunner) {
		await queryRunner.query(`ALTER INDEX "public"."IDX_channel_federationEnabled" RENAME TO "IDX_6c216d138d39b038c719887c20"`);
		await queryRunner.query(`ALTER INDEX "public"."IDX_channel_broadcastToPublicTimeline" RENAME TO "IDX_37cdee642fc16b103057bbf8bb"`);
		await queryRunner.query(`ALTER INDEX "public"."IDX_channel_block_channelId" RENAME TO "IDX_61a1b22facdd5c7c5279cd9310"`);
		await queryRunner.query(`ALTER INDEX "public"."IDX_channel_block_userId" RENAME TO "IDX_dedb166591818c8ae80c423085"`);
		await queryRunner.query(`ALTER INDEX "public"."IDX_channel_block_host" RENAME TO "IDX_dc81e24613234bb32e770e570d"`);

		await queryRunner.query(`ALTER TABLE "channel_block" RENAME CONSTRAINT "PK_channel_block_id" TO "PK_74a41a4c5d3655de7805853b13e"`);
		await queryRunner.query(`ALTER TABLE "channel" RENAME CONSTRAINT "FK_channel_avatarId" TO "FK_d45ca2344435917ba0db6a1e36c"`);
		await queryRunner.query(`ALTER TABLE "channel_block" RENAME CONSTRAINT "FK_channel_block_channelId" TO "FK_61a1b22facdd5c7c5279cd93106"`);
		await queryRunner.query(`ALTER TABLE "channel_block" RENAME CONSTRAINT "FK_channel_block_userId" TO "FK_dedb166591818c8ae80c4230851"`);

		await queryRunner.query(`COMMENT ON COLUMN "channel"."avatarId" IS 'The ID of avatar DriveFile for federated Channel actor.'`);
		await queryRunner.query(`COMMENT ON COLUMN "channel"."broadcastToPublicTimeline" IS 'Whether public notes in this channel are broadcast to local/hybrid/global timelines and author followers.'`);
		await queryRunner.query(`COMMENT ON COLUMN "channel"."handle" IS 'ActivityPub Group handle (ch_<slug>).'`);
		await queryRunner.query(`COMMENT ON COLUMN "channel"."handleLower" IS 'Lowercased ActivityPub Group handle.'`);
		await queryRunner.query(`COMMENT ON COLUMN "channel"."postPolicy" IS 'Inbound remote post policy.'`);
		await queryRunner.query(`COMMENT ON COLUMN "channel"."publicKeyPem" IS 'ActivityPub Group RSA public key PEM.'`);
		await queryRunner.query(`COMMENT ON COLUMN "channel"."privateKeyPem" IS 'ActivityPub Group RSA private key PEM.'`);
	}

	async down(queryRunner) {
		await queryRunner.query(`COMMENT ON COLUMN "channel"."privateKeyPem" IS NULL`);
		await queryRunner.query(`COMMENT ON COLUMN "channel"."publicKeyPem" IS NULL`);
		await queryRunner.query(`COMMENT ON COLUMN "channel"."postPolicy" IS NULL`);
		await queryRunner.query(`COMMENT ON COLUMN "channel"."handleLower" IS NULL`);
		await queryRunner.query(`COMMENT ON COLUMN "channel"."handle" IS NULL`);
		await queryRunner.query(`COMMENT ON COLUMN "channel"."broadcastToPublicTimeline" IS NULL`);
		await queryRunner.query(`COMMENT ON COLUMN "channel"."avatarId" IS NULL`);

		await queryRunner.query(`ALTER TABLE "channel_block" RENAME CONSTRAINT "FK_dedb166591818c8ae80c4230851" TO "FK_channel_block_userId"`);
		await queryRunner.query(`ALTER TABLE "channel_block" RENAME CONSTRAINT "FK_61a1b22facdd5c7c5279cd93106" TO "FK_channel_block_channelId"`);
		await queryRunner.query(`ALTER TABLE "channel" RENAME CONSTRAINT "FK_d45ca2344435917ba0db6a1e36c" TO "FK_channel_avatarId"`);
		await queryRunner.query(`ALTER TABLE "channel_block" RENAME CONSTRAINT "PK_74a41a4c5d3655de7805853b13e" TO "PK_channel_block_id"`);

		await queryRunner.query(`ALTER INDEX "public"."IDX_dc81e24613234bb32e770e570d" RENAME TO "IDX_channel_block_host"`);
		await queryRunner.query(`ALTER INDEX "public"."IDX_dedb166591818c8ae80c423085" RENAME TO "IDX_channel_block_userId"`);
		await queryRunner.query(`ALTER INDEX "public"."IDX_61a1b22facdd5c7c5279cd9310" RENAME TO "IDX_channel_block_channelId"`);
		await queryRunner.query(`ALTER INDEX "public"."IDX_37cdee642fc16b103057bbf8bb" RENAME TO "IDX_channel_broadcastToPublicTimeline"`);
		await queryRunner.query(`ALTER INDEX "public"."IDX_6c216d138d39b038c719887c20" RENAME TO "IDX_channel_federationEnabled"`);
	}
}
