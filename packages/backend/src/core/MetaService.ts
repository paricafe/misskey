/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import { MiMeta } from '@/models/Meta.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { bindThis } from '@/decorators.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { subscribeInternalEvent } from '@/misc/redis-pubsub-bus.js';
import { FeaturedService } from '@/core/FeaturedService.js';
import type { OnApplicationShutdown } from '@nestjs/common';

@Injectable()
export class MetaService implements OnApplicationShutdown {
	private cache: MiMeta | undefined;
	private intervalId: NodeJS.Timeout;
	private unsubscribeInternal?: () => void;

	constructor(
		@Inject(DI.redisForSub) private redisForSub: Redis.Redis,
		@Inject(DI.db) private db: DataSource,
		private featuredService: FeaturedService,
		private globalEventService: GlobalEventService,
	) {
		if (process.env.NODE_ENV !== 'test') {
			this.intervalId = setInterval(() => {
				this.fetch(true).then(meta => { this.cache = meta; });
			}, 1000 * 60 * 5);
		}
		this.unsubscribeInternal = subscribeInternalEvent(this.redisForSub, this.onInternalEvent);
	}

	@bindThis
	private async onInternalEvent(event: GlobalEvents['internal']['payload']): Promise<void> {
		if (event.type === 'metaUpdated') this.cache = { ...event.body.after, rootUser: null };
	}

	@bindThis
	public async fetch(noCache = false): Promise<MiMeta> {
		if (!noCache && this.cache) return this.cache;
		return this.db.transaction(async em => {
			const meta = (await em.find(MiMeta, { order: { id: 'DESC' } }))[0]
				?? await em.upsert(MiMeta, { id: 'x' }, ['id']).then(x => em.findOneByOrFail(MiMeta, x.identifiers[0]));
			this.cache = meta;
			return meta;
		});
	}

	@bindThis
	public async update(data: Partial<MiMeta>): Promise<MiMeta> {
		let before: MiMeta | undefined;
		const updated = await this.db.transaction(async em => {
			before = (await em.find(MiMeta, { order: { id: 'DESC' } }))[0];
			if (before) await em.update(MiMeta, before.id, data);
			else await em.save(MiMeta, { ...data, id: 'x' });
			return (await em.find(MiMeta, { order: { id: 'DESC' } }))[0];
		});

		if (data.hiddenTags) {
			process.nextTick(() => {
				const hiddenTags = new Set(data.hiddenTags);
				if (before) for (const tag of before.hiddenTags) hiddenTags.delete(tag);
				for (const tag of hiddenTags) this.featuredService.removeHashtagsFromRanking(tag);
			});
		}

		this.globalEventService.publishInternalEvent('metaUpdated', { before, after: updated });
		return updated;
	}

	@bindThis
	public dispose(): void {
		clearInterval(this.intervalId);
		this.unsubscribeInternal?.();
		this.unsubscribeInternal = undefined;
	}

	@bindThis
	public onApplicationShutdown(_signal?: string): void {
		this.dispose();
	}
}
