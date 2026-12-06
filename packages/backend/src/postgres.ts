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

export type LoggerProps = {
	disableQueryTruncation?: boolean;
	enableQueryParamLogging?: boolean;
	printReplicationMode?: boolean;
};

class MyCustomLogger implements Logger {
	constructor(private props: LoggerProps = {}) {}

	@bindThis
	private emit(level: 'info' | 'error' | 'warn', sql: string, parameters?: any[], queryRunner?: QueryRunner) {
		const prefix = this.props.printReplicationMode && queryRunner ? `[${queryRunner.getReplicationMode()}] ` : '';
		const raw = prefix + sql;
		const msg = !this.props.disableQueryTruncation && raw.length > 100 ? `${raw.substring(0, 100)}...` : raw;
		const params = this.props.enableQueryParamLogging && parameters && parameters.length > 0
			? parameters.map(p => (p instanceof Date ? p.toISOString() : p))
			: undefined;
		sqlLogger[level](msg, params);
	}

	@bindThis public logQuery(query: string, parameters?: any[], queryRunner?: QueryRunner) { this.emit('info', query, parameters, queryRunner); }
	@bindThis public logQueryError(_error: string, query: string, parameters?: any[], queryRunner?: QueryRunner) { this.emit('error', query, parameters, queryRunner); }
	@bindThis public logQuerySlow(_time: number, query: string, parameters?: any[], queryRunner?: QueryRunner) { this.emit('warn', query, parameters, queryRunner); }
	@bindThis public logSchemaBuild(message: string) { sqlLogger.info(message); }
	@bindThis public log(message: string) { sqlLogger.info(message); }
	@bindThis public logMigration(message: string) { sqlLogger.info(message); }
}

export const entities = [...ALL_MODELS, ...charts];

const log = process.env.NODE_ENV !== 'production';

export function createPostgresDataSource(config: Config) {
	return new DataSource({
		type: 'postgres',
		host: config.db.host,
		port: config.db.port,
		username: config.db.user,
		password: config.db.pass,
		database: config.db.db,
		extra: {
			statement_timeout: 1000 * 10,
			...config.db.extra,
		},
		invalidWhereValuesBehavior: { null: 'ignore', undefined: 'ignore' },
		...(config.dbReplications ? {
			replication: {
				master: {
					host: config.db.host,
					port: config.db.port,
					username: config.db.user,
					password: config.db.pass,
					database: config.db.db,
				},
				slaves: config.dbSlaves!.map(rep => ({
					host: rep.host,
					port: rep.port,
					username: rep.user,
					password: rep.pass,
					database: rep.db,
				})),
			},
		} : {}),
		synchronize: process.env.NODE_ENV === 'test',
		dropSchema: process.env.NODE_ENV === 'test',
		cache: !config.db.disableCache && process.env.NODE_ENV !== 'test' ? {
			type: 'ioredis',
			options: { ...config.redis, keyPrefix: `${config.redis.prefix}:query:` },
		} : false,
		logging: log,
		logger: log ? new MyCustomLogger({
			disableQueryTruncation: config.logging?.sql?.disableQueryTruncation,
			enableQueryParamLogging: config.logging?.sql?.enableQueryParamLogging,
			printReplicationMode: !!config.dbReplications,
		}) : undefined,
		maxQueryExecutionTime: 300,
		entities,
		migrations: ['../../migration/*.js'],
	});
}
