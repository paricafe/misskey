/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import pg from 'pg';
import { DataSource, Logger, type QueryRunner } from 'typeorm';
import { entities as charts } from '@/core/chart/entities.js';
import { Config } from '@/config.js';
import MisskeyLogger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { ALL_MODELS } from '@/models/_.js';

pg.types.setTypeParser(20, Number);

export const dbLogger = new MisskeyLogger('db');
const sqlLogger = dbLogger.createSubLogger('sql', 'gray');

export type LoggerProps = { disableQueryTruncation?: boolean; enableQueryParamLogging?: boolean; printReplicationMode?: boolean };

class MyCustomLogger implements Logger {
	constructor(private props: LoggerProps = {}) {}

	@bindThis
	private emit(level: 'info' | 'error' | 'warn', sql: string, parameters?: any[], queryRunner?: QueryRunner) {
		const raw = (this.props.printReplicationMode && queryRunner ? `[${queryRunner.getReplicationMode()}] ` : '') + sql;
		const msg = !this.props.disableQueryTruncation && raw.length > 100 ? `${raw.substring(0, 100)}...` : raw;
		const params = this.props.enableQueryParamLogging && parameters?.length
			? parameters.map(p => (p instanceof Date ? p.toISOString() : p))
			: undefined;
		sqlLogger[level](msg, params);
	}

	@bindThis public logQuery(q: string, p?: any[], qr?: QueryRunner) { this.emit('info', q, p, qr); }
	@bindThis public logQueryError(_e: string, q: string, p?: any[], qr?: QueryRunner) { this.emit('error', q, p, qr); }
	@bindThis public logQuerySlow(_t: number, q: string, p?: any[], qr?: QueryRunner) { this.emit('warn', q, p, qr); }
	@bindThis public logSchemaBuild(message: string) { sqlLogger.info(message); }
	@bindThis public log(message: string) { sqlLogger.info(message); }
	@bindThis public logMigration(message: string) { sqlLogger.info(message); }
}

export const entities = [...ALL_MODELS, ...charts];
const isDev = process.env.NODE_ENV !== 'production';
const isTest = process.env.NODE_ENV === 'test';
const connOpts = (c: Config['db']) => ({ host: c.host, port: c.port, username: c.user, password: c.pass, database: c.db });

export const DEFAULT_POSTGRES_POOL_MAX = 25;
export const DEFAULT_POSTGRES_CONNECTION_TIMEOUT_MS = 10_000;
export const DEFAULT_POSTGRES_STATEMENT_TIMEOUT_MS = 10_000;

export function buildPostgresExtraOptions(extra?: Record<string, unknown>): Record<string, unknown> {
	return {
		...extra,
		max: extra?.max ?? DEFAULT_POSTGRES_POOL_MAX,
		connectionTimeoutMillis: extra?.connectionTimeoutMillis ?? DEFAULT_POSTGRES_CONNECTION_TIMEOUT_MS,
		statement_timeout: extra?.statement_timeout ?? DEFAULT_POSTGRES_STATEMENT_TIMEOUT_MS,
	};
}

export function createPostgresDataSource(config: Config) {
	return new DataSource({
		type: 'postgres',
		...connOpts(config.db),
		extra: buildPostgresExtraOptions(config.db.extra),
		invalidWhereValuesBehavior: { null: 'ignore', undefined: 'ignore' },
		...(config.dbReplications ? { replication: { master: connOpts(config.db), slaves: config.dbSlaves!.map(connOpts) } } : {}),
		synchronize: isTest,
		dropSchema: isTest,
		cache: !config.db.disableCache && !isTest ? { type: 'ioredis', options: { ...config.redis, keyPrefix: `${config.redis.prefix}:query:` } } : false,
		logging: isDev,
		logger: isDev ? new MyCustomLogger({
			disableQueryTruncation: config.logging?.sql?.disableQueryTruncation,
			enableQueryParamLogging: config.logging?.sql?.enableQueryParamLogging,
			printReplicationMode: !!config.dbReplications,
		}) : undefined,
		maxQueryExecutionTime: 300,
		entities,
		migrations: ['../../migration/*.js'],
	});
}
