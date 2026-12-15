/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class PariGameRecord1796600000000 {
	name = 'PariGameRecord1796600000000';

	async up(queryRunner) {
		await queryRunner.query(`CREATE TABLE "pari_game_record" ("id" character varying(32) NOT NULL, "gameId" character varying(64) NOT NULL, "userId" character varying(32) NOT NULL, "score" integer NOT NULL, "nearMisses" integer NOT NULL DEFAULT 0, "durationMs" integer NOT NULL DEFAULT 0, "weekKey" character varying(16) NOT NULL, "playedAt" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_pari_game_record_id" PRIMARY KEY ("id"))`);
		await queryRunner.query(`CREATE INDEX "IDX_pari_game_record_userId" ON "pari_game_record" ("userId")`);
		await queryRunner.query(`CREATE INDEX "IDX_pari_game_record_gameId_weekKey_score" ON "pari_game_record" ("gameId", "weekKey", "score")`);
		await queryRunner.query(`CREATE INDEX "IDX_pari_game_record_gameId_score" ON "pari_game_record" ("gameId", "score")`);
		await queryRunner.query(`CREATE INDEX "IDX_pari_game_record_gameId_userId_weekKey" ON "pari_game_record" ("gameId", "userId", "weekKey")`);
		await queryRunner.query(`ALTER TABLE "pari_game_record" ADD CONSTRAINT "FK_pari_game_record_userId" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`);
	}

	async down(queryRunner) {
		await queryRunner.query(`ALTER TABLE "pari_game_record" DROP CONSTRAINT "FK_pari_game_record_userId"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_pari_game_record_gameId_userId_weekKey"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_pari_game_record_gameId_score"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_pari_game_record_gameId_weekKey_score"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_pari_game_record_userId"`);
		await queryRunner.query(`DROP TABLE "pari_game_record"`);
	}
}
