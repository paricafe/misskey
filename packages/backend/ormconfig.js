import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DataSource } from 'typeorm';
import { loadConfig } from './built/config.js';
import { entities } from './built/postgres.js';
import { isConcurrentIndexMigrationEnabled } from './migration/js/migration-config.js';
import { Pgroonga1727542814599 } from './migration/1727542814599-Pgroonga.js';
import { AfterIncreaseCharacterLimits1727998351591 } from './migration/1727998351591-after-increase-character-limits.js';

// Preserve the original migration names and SQL while allowing installations without PGroonga.
function optionalPgroonga(Migration) {
	return class extends Migration {
		async up(runner) {
			if (await this.hasPgroonga(runner)) await super.up(runner);
		}

		async down(runner) {
			if (await this.hasPgroonga(runner)) await super.down(runner);
		}

		async hasPgroonga(runner) {
			const rows = await runner.query(`SELECT 1 FROM pg_am WHERE amname = 'pgroonga'`);
			if (rows.length === 0) console.info(`Skipping ${this.name} because PGroonga is unavailable`);
			return rows.length > 0;
		}
	};
}

const guarded = new Map([
	['1727542814599-Pgroonga.js', optionalPgroonga(Pgroonga1727542814599)],
	['1727998351591-after-increase-character-limits.js', optionalPgroonga(AfterIncreaseCharacterLimits1727998351591)],
]);
const migrationDir = new URL('./migration/', import.meta.url);
const migrations = readdirSync(migrationDir)
	.filter(file => file.endsWith('.js'))
	.map(file => guarded.get(file) ?? fileURLToPath(new URL(file, migrationDir)));

const config = loadConfig();

export default new DataSource({
	type: 'postgres',
	host: config.db.host,
	port: config.db.port,
	username: config.db.user,
	password: config.db.pass,
	database: config.db.db,
	extra: config.db.extra,
	entities: entities,
	migrations,
	migrationsTransactionMode: isConcurrentIndexMigrationEnabled() ? 'each' : 'all',
});
