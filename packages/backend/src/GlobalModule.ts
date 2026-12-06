/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Global, Inject, Module } from '@nestjs/common';
import * as Redis from 'ioredis';
import { DataSource } from 'typeorm';
import { Meilisearch } from 'meilisearch';
import { MiMeta } from '@/models/Meta.js';
import { DI } from './di-symbols.js';
import { Config, loadConfig } from './config.js';
import { createPostgresDataSource } from './postgres.js';
import { RepositoryModule } from './models/RepositoryModule.js';
import { allSettled } from './misc/promise-tracker.js';
import { subscribeInternalEvent } from './misc/redis-pubsub-bus.js';
import type { Provider, OnApplicationShutdown } from '@nestjs/common';

type RedisConfigKey = 'redis' | 'redisForPubsub' | 'redisForTimelines' | 'redisForReactions';

function redisProvider(provide: symbol, configKey: RedisConfigKey, onCreate?: (client: Redis.Redis, config: Config) => void): Provider {
	return {
		provide,
		useFactory: (config: Config) => {
			const client = new Redis.Redis(config[configKey]);
			onCreate?.(client, config);
			return client;
		},
		inject: [DI.config],
	};
}

const CORE_PROVIDERS: Provider[] = [
	{ provide: DI.config, useValue: loadConfig() },
	{
		provide: DI.db,
		useFactory: async (config: Config) => {
			try {
				return await createPostgresDataSource(config).initialize();
			} catch (e) {
				console.log(e);
				throw e;
			}
		},
		inject: [DI.config],
	},
	{
		provide: DI.meilisearch,
		useFactory: (config: Config) => {
			if (config.fulltextSearch?.provider !== 'meilisearch') return null;
			if (!config.meilisearch) throw new Error('Meilisearch is enabled but no configuration is provided');
			return new Meilisearch({
				host: `${config.meilisearch.ssl ? 'https' : 'http'}://${config.meilisearch.host}:${config.meilisearch.port}`,
				apiKey: config.meilisearch.apiKey,
			});
		},
		inject: [DI.config],
	},
	redisProvider(DI.redis, 'redis'),
	redisProvider(DI.redisForPub, 'redisForPubsub'),
	redisProvider(DI.redisForSub, 'redisForPubsub', (client, config) => client.subscribe(config.host)),
	redisProvider(DI.redisForTimelines, 'redisForTimelines'),
	redisProvider(DI.redisForReactions, 'redisForReactions'),
	{
		provide: DI.meta,
		useFactory: async (db: DataSource, redisForSub: Redis.Redis) => {
			const meta = await db.transaction(async em => {
				const [existing] = await em.find(MiMeta, { order: { id: 'DESC' } });
				if (existing) return existing;
				return await em.upsert(MiMeta, { id: 'x' }, ['id'])
					.then(x => em.findOneByOrFail(MiMeta, x.identifiers[0]));
			});
			subscribeInternalEvent(redisForSub, ({ type, body }) => {
				if (type === 'metaUpdated') {
					Object.assign(meta, body.after);
					meta.rootUser = null;
				}
			});
			return meta;
		},
		inject: [DI.db, DI.redisForSub],
	},
];

@Global()
@Module({
	imports: [RepositoryModule],
	providers: CORE_PROVIDERS,
	exports: [...CORE_PROVIDERS, RepositoryModule],
})
export class GlobalModule implements OnApplicationShutdown {
	constructor(
		@Inject(DI.db) private db: DataSource,
		@Inject(DI.redis) private redisClient: Redis.Redis,
		@Inject(DI.redisForPub) private redisForPub: Redis.Redis,
		@Inject(DI.redisForSub) private redisForSub: Redis.Redis,
		@Inject(DI.redisForTimelines) private redisForTimelines: Redis.Redis,
		@Inject(DI.redisForReactions) private redisForReactions: Redis.Redis,
	) {}

	public async dispose(): Promise<void> {
		await allSettled();
		await Promise.all([
			this.db.destroy(),
			...[this.redisClient, this.redisForPub, this.redisForSub, this.redisForTimelines, this.redisForReactions].map(r => r.disconnect()),
		]);
	}

	async onApplicationShutdown(_signal: string): Promise<void> {
		await this.dispose();
	}
}
