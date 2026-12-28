import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DataSource } from 'typeorm';
import { loadConfig } from './built/config.js';
import { entities } from './built/postgres.js';
import { isConcurrentIndexMigrationEnabled } from './migration/js/migration-config.js';

const migrationDir = new URL('./migration/', import.meta.url);
const migrations = readdirSync(migrationDir)
	.filter(file => file.endsWith('.js'))
	.map(file => fileURLToPath(new URL(file, migrationDir)));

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
