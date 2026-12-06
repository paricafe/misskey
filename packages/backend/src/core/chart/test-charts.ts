/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable, Inject } from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import Chart, { type KVs } from './core.js';
import { testGroupedSchema, testIntersectionSchema, testSchema, testUniqueSchema } from './entities.js';

@Injectable()
export class TestChart extends Chart<typeof testSchema> {
	public total = 0;

	constructor(@Inject(DI.db) db: DataSource, @Inject(DI.redis) redisClient: Redis.Redis, logger: Logger) {
		super(db, redisClient, logger, 'test', testSchema);
	}

	protected async tickMajor(): Promise<Partial<KVs<typeof testSchema>>> {
		return { 'foo.total': this.total };
	}

	@bindThis public async increment(): Promise<void> {
		this.total++;
		await this.commit({ 'foo.total': 1, 'foo.inc': 1 });
	}

	@bindThis public async decrement(): Promise<void> {
		this.total--;
		await this.commit({ 'foo.total': -1, 'foo.dec': 1 });
	}
}

@Injectable()
export class TestGroupedChart extends Chart<typeof testGroupedSchema> {
	private total: Record<string, number> = {};

	constructor(@Inject(DI.db) db: DataSource, @Inject(DI.redis) redisClient: Redis.Redis, logger: Logger) {
		super(db, redisClient, logger, 'testGrouped', testGroupedSchema, true);
	}

	protected async tickMajor(group: string): Promise<Partial<KVs<typeof testGroupedSchema>>> {
		return { 'foo.total': this.total[group] };
	}

	@bindThis public async increment(group: string): Promise<void> {
		this.total[group] = (this.total[group] ?? 0) + 1;
		await this.commit({ 'foo.total': 1, 'foo.inc': 1 }, group);
	}
}

@Injectable()
export class TestUniqueChart extends Chart<typeof testUniqueSchema> {
	constructor(@Inject(DI.db) db: DataSource, @Inject(DI.redis) redisClient: Redis.Redis, logger: Logger) {
		super(db, redisClient, logger, 'testUnique', testUniqueSchema);
	}

	@bindThis public async uniqueIncrement(key: string): Promise<void> {
		await this.commit({ foo: [key] });
	}
}

@Injectable()
export class TestIntersectionChart extends Chart<typeof testIntersectionSchema> {
	constructor(@Inject(DI.db) db: DataSource, @Inject(DI.redis) redisClient: Redis.Redis, logger: Logger) {
		super(db, redisClient, logger, 'testIntersection', testIntersectionSchema);
	}

	@bindThis public async addA(key: string): Promise<void> { await this.commit({ a: [key] }); }
	@bindThis public async addB(key: string): Promise<void> { await this.commit({ b: [key] }); }
}
