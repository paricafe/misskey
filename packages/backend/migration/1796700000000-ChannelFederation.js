/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class ChannelFederation1796700000000 {
	name = 'ChannelFederation1796700000000';

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "channel" ADD "federationEnabled" boolean NOT NULL DEFAULT false`);
		await queryRunner.query(`ALTER TABLE "channel" ADD "handle" character varying(64)`);
		await queryRunner.query(`ALTER TABLE "channel" ADD "handleLower" character varying(64)`);
		await queryRunner.query(`ALTER TABLE "channel" ADD "postPolicy" character varying(32) NOT NULL DEFAULT 'followers'`);
		await queryRunner.query(`ALTER TABLE "channel" ADD "publicKeyPem" text`);
		await queryRunner.query(`ALTER TABLE "channel" ADD "privateKeyPem" text`);
		await queryRunner.query(`CREATE INDEX "IDX_channel_federationEnabled" ON "channel" ("federationEnabled")`);
		await queryRunner.query(`CREATE UNIQUE INDEX "IDX_channel_handleLower" ON "channel" ("handleLower") WHERE "handleLower" IS NOT NULL`);

		await queryRunner.query(`CREATE TABLE "channel_block" ("id" character varying(32) NOT NULL, "channelId" character varying(32) NOT NULL, "userId" character varying(32), "host" character varying(128), CONSTRAINT "PK_channel_block_id" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE INDEX "IDX_channel_block_channelId" ON "channel_block" ("channelId")`);
		await queryRunner.query(`CREATE INDEX "IDX_channel_block_userId" ON "channel_block" ("userId")`);
		await queryRunner.query(`CREATE INDEX "IDX_channel_block_host" ON "channel_block" ("host")`);
		await queryRunner.query(`CREATE UNIQUE INDEX "IDX_channel_block_channelId_userId" ON "channel_block" ("channelId", "userId") WHERE "userId" IS NOT NULL`);
		await queryRunner.query(`CREATE UNIQUE INDEX "IDX_channel_block_channelId_host" ON "channel_block" ("channelId", "host") WHERE "host" IS NOT NULL`);
		await queryRunner.query(`ALTER TABLE "channel_block" ADD CONSTRAINT "FK_channel_block_channelId" FOREIGN KEY ("channelId") REFERENCES "channel"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
		await queryRunner.query(`ALTER TABLE "channel_block" ADD CONSTRAINT "FK_channel_block_userId" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "channel_block" DROP CONSTRAINT "FK_channel_block_userId"`);
		await queryRunner.query(`ALTER TABLE "channel_block" DROP CONSTRAINT "FK_channel_block_channelId"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_channel_block_channelId_host"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_channel_block_channelId_userId"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_channel_block_host"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_channel_block_userId"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_channel_block_channelId"`);
		await queryRunner.query(`DROP TABLE "channel_block"`);

		await queryRunner.query(`DROP INDEX "public"."IDX_channel_handleLower"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_channel_federationEnabled"`);
		await queryRunner.query(`ALTER TABLE "channel" DROP COLUMN "privateKeyPem"`);
		await queryRunner.query(`ALTER TABLE "channel" DROP COLUMN "publicKeyPem"`);
		await queryRunner.query(`ALTER TABLE "channel" DROP COLUMN "postPolicy"`);
		await queryRunner.query(`ALTER TABLE "channel" DROP COLUMN "handleLower"`);
		await queryRunner.query(`ALTER TABLE "channel" DROP COLUMN "handle"`);
		await queryRunner.query(`ALTER TABLE "channel" DROP COLUMN "federationEnabled"`);
	}
}
