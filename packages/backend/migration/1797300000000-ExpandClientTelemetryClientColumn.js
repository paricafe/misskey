/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const LEGACY_CLIENTS_SQL = `'pakki-web', 'pakki-pwa', 'classic-web', 'classic-pwa'`;

const HIST_MERGE_UPDATE_SQL = `
	"sampleCount" = "client_telemetry_histogram_hourly"."sampleCount" + EXCLUDED."sampleCount",
	"valueSum" = "client_telemetry_histogram_hourly"."valueSum" + EXCLUDED."valueSum",
	"valueMax" = GREATEST("client_telemetry_histogram_hourly"."valueMax", EXCLUDED."valueMax"),
	"bins" = (
		SELECT ARRAY(
			SELECT COALESCE("client_telemetry_histogram_hourly"."bins"[i], 0) + COALESCE(EXCLUDED."bins"[i], 0)
			FROM generate_series(
				1,
				GREATEST(
					COALESCE(array_length("client_telemetry_histogram_hourly"."bins", 1), 0),
					COALESCE(array_length(EXCLUDED."bins", 1), 0)
				)
			) AS s(i)
			ORDER BY i
		)
	)
`;

export class ExpandClientTelemetryClientColumn1797300000000 {
	name = 'ExpandClientTelemetryClientColumn1797300000000';

	async up(queryRunner) {
		await queryRunner.query(`ALTER TABLE "client_telemetry_histogram_hourly" ALTER COLUMN "client" TYPE character varying(24)`);
		await queryRunner.query(`ALTER TABLE "client_telemetry_counter_hourly" ALTER COLUMN "client" TYPE character varying(24)`);

		// Backfill pre-existing 4-way rows into 8-way tags using platform (collision-safe via ON CONFLICT merge)
		await queryRunner.query(`
			INSERT INTO "client_telemetry_histogram_hourly"
				("bucketHour", "client", "version", "metric", "scope", "platform", "netClass", "sampleCount", "valueSum", "valueMax", "bins")
			SELECT
				"bucketHour",
				CASE WHEN "platform" LIKE 'mobile-%' THEN "client" || '-mobile' ELSE "client" || '-pc' END,
				"version", "metric", "scope", "platform", "netClass", "sampleCount", "valueSum", "valueMax", "bins"
			FROM "client_telemetry_histogram_hourly"
			WHERE "client" IN (${LEGACY_CLIENTS_SQL})
			ON CONFLICT ("bucketHour", "client", "version", "metric", "scope", "platform", "netClass")
			DO UPDATE SET ${HIST_MERGE_UPDATE_SQL}
		`);
		await queryRunner.query(`DELETE FROM "client_telemetry_histogram_hourly" WHERE "client" IN (${LEGACY_CLIENTS_SQL})`);

		await queryRunner.query(`
			INSERT INTO "client_telemetry_counter_hourly"
				("bucketHour", "client", "version", "metric", "scope", "platform", "netClass", "totalCount")
			SELECT
				"bucketHour",
				CASE WHEN "platform" LIKE 'mobile-%' THEN "client" || '-mobile' ELSE "client" || '-pc' END,
				"version", "metric", "scope", "platform", "netClass", "totalCount"
			FROM "client_telemetry_counter_hourly"
			WHERE "client" IN (${LEGACY_CLIENTS_SQL})
			ON CONFLICT ("bucketHour", "client", "version", "metric", "scope", "platform", "netClass")
			DO UPDATE SET "totalCount" = "client_telemetry_counter_hourly"."totalCount" + EXCLUDED."totalCount"
		`);
		await queryRunner.query(`DELETE FROM "client_telemetry_counter_hourly" WHERE "client" IN (${LEGACY_CLIENTS_SQL})`);
	}

	async down(queryRunner) {
		// Merge -pc and -mobile rows back into 4-way tags in two 1-to-1 passes before shrinking back to varchar(16)
		for (const suffix of ['-pc', '-mobile']) {
			await queryRunner.query(`
				INSERT INTO "client_telemetry_counter_hourly"
					("bucketHour", "client", "version", "metric", "scope", "platform", "netClass", "totalCount")
				SELECT
					"bucketHour",
					left("client", length("client") - ${suffix.length}),
					"version", "metric", "scope", "platform", "netClass", "totalCount"
				FROM "client_telemetry_counter_hourly"
				WHERE "client" LIKE '%${suffix}'
				ON CONFLICT ("bucketHour", "client", "version", "metric", "scope", "platform", "netClass")
				DO UPDATE SET "totalCount" = "client_telemetry_counter_hourly"."totalCount" + EXCLUDED."totalCount"
			`);

			await queryRunner.query(`
				INSERT INTO "client_telemetry_histogram_hourly"
					("bucketHour", "client", "version", "metric", "scope", "platform", "netClass", "sampleCount", "valueSum", "valueMax", "bins")
				SELECT
					"bucketHour",
					left("client", length("client") - ${suffix.length}),
					"version", "metric", "scope", "platform", "netClass", "sampleCount", "valueSum", "valueMax", "bins"
				FROM "client_telemetry_histogram_hourly"
				WHERE "client" LIKE '%${suffix}'
				ON CONFLICT ("bucketHour", "client", "version", "metric", "scope", "platform", "netClass")
				DO UPDATE SET ${HIST_MERGE_UPDATE_SQL}
			`);
		}

		await queryRunner.query(`DELETE FROM "client_telemetry_counter_hourly" WHERE "client" LIKE '%-pc' OR "client" LIKE '%-mobile'`);
		await queryRunner.query(`DELETE FROM "client_telemetry_histogram_hourly" WHERE "client" LIKE '%-pc' OR "client" LIKE '%-mobile'`);

		await queryRunner.query(`ALTER TABLE "client_telemetry_counter_hourly" ALTER COLUMN "client" TYPE character varying(16)`);
		await queryRunner.query(`ALTER TABLE "client_telemetry_histogram_hourly" ALTER COLUMN "client" TYPE character varying(16)`);
	}
}
