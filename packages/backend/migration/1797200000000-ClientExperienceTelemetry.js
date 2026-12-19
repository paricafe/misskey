/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export class ClientExperienceTelemetry1797200000000 {
	name = 'ClientExperienceTelemetry1797200000000';

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "meta" ADD "clientTelemetrySampleRate" double precision NOT NULL DEFAULT '1'`);
		await queryRunner.query(`ALTER TABLE "meta" ADD "clientTelemetryRetentionDays" integer NOT NULL DEFAULT '30'`);

		await queryRunner.query(`CREATE TABLE "client_telemetry_histogram_hourly" ("bucketHour" TIMESTAMP WITH TIME ZONE NOT NULL, "client" character varying(16) NOT NULL, "version" character varying(32) NOT NULL, "metric" character varying(40) NOT NULL, "scope" character varying(48) NOT NULL, "platform" character varying(20) NOT NULL, "netClass" character varying(12) NOT NULL, "sampleCount" integer NOT NULL DEFAULT '0', "valueSum" bigint NOT NULL DEFAULT '0', "valueMax" integer NOT NULL DEFAULT '0', "bins" integer array NOT NULL DEFAULT '{}', CONSTRAINT "PK_client_telemetry_histogram_hourly" PRIMARY KEY ("bucketHour", "client", "version", "metric", "scope", "platform", "netClass"))`);
		await queryRunner.query(`CREATE INDEX "IDX_client_telemetry_histogram_hourly_metric_bucketHour" ON "client_telemetry_histogram_hourly" ("metric", "bucketHour")`);

		await queryRunner.query(`CREATE TABLE "client_telemetry_counter_hourly" ("bucketHour" TIMESTAMP WITH TIME ZONE NOT NULL, "client" character varying(16) NOT NULL, "version" character varying(32) NOT NULL, "metric" character varying(40) NOT NULL, "scope" character varying(48) NOT NULL, "platform" character varying(20) NOT NULL, "netClass" character varying(12) NOT NULL, "totalCount" bigint NOT NULL DEFAULT '0', CONSTRAINT "PK_client_telemetry_counter_hourly" PRIMARY KEY ("bucketHour", "client", "version", "metric", "scope", "platform", "netClass"))`);
		await queryRunner.query(`CREATE INDEX "IDX_client_telemetry_counter_hourly_metric_bucketHour" ON "client_telemetry_counter_hourly" ("metric", "bucketHour")`);
	}

	async down(queryRunner) {
		await queryRunner.query(`DROP INDEX "public"."IDX_client_telemetry_counter_hourly_metric_bucketHour"`);
		await queryRunner.query(`DROP TABLE "client_telemetry_counter_hourly"`);
		await queryRunner.query(`DROP INDEX "public"."IDX_client_telemetry_histogram_hourly_metric_bucketHour"`);
		await queryRunner.query(`DROP TABLE "client_telemetry_histogram_hourly"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "clientTelemetryRetentionDays"`);
		await queryRunner.query(`ALTER TABLE "meta" DROP COLUMN "clientTelemetrySampleRate"`);
	}
}
