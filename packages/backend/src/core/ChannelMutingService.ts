/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { Brackets, In, IsNull, MoreThan } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { ChannelMutingRepository, ChannelsRepository, MiChannel, MiChannelMuting, MiUser } from '@/models/_.js';
import { IdService } from '@/core/IdService.js';
import { GlobalEvents, GlobalEventService } from '@/core/GlobalEventService.js';
import { subscribeInternalEvent } from '@/misc/redis-pubsub-bus.js';
import { bindThis } from '@/decorators.js';
import { RedisKVCache } from '@/misc/cache.js';

@Injectable()
export class ChannelMutingService {
	public mutingChannelsCache: RedisKVCache<Set<string>>;
	private unsubscribeInternal?: () => void;

	constructor(
		@Inject(DI.redis)
		private redisClient: Redis.Redis,
		@Inject(DI.redisForSub)
		private redisForSub: Redis.Redis,
		@Inject(DI.channelsRepository)
		private channelsRepository: ChannelsRepository,
		@Inject(DI.channelMutingRepository)
		private channelMutingRepository: ChannelMutingRepository,
		private idService: IdService,
		private globalEventService: GlobalEventService,
	) {
		this.mutingChannelsCache = new RedisKVCache<Set<string>>(this.redisClient, 'channelMutingChannels', {
			lifetime: 1000 * 60 * 30,
			memoryCacheLifetime: 1000 * 60,
			fetcher: (userId) => this.channelMutingRepository.find({
				where: [
					{ userId: userId, expiresAt: IsNull() },
					{ userId: userId, expiresAt: MoreThan(new Date()) },
				],
				select: { channelId: true },
			}).then(xs => new Set(xs.map(x => x.channelId))),
			toRedisConverter: (value) => JSON.stringify(Array.from(value)),
			fromRedisConverter: (value) => new Set(JSON.parse(value)),
		});

		this.unsubscribeInternal = subscribeInternalEvent(this.redisForSub, this.onInternalEvent);
	}

	@bindThis
	public async list(
		params: {
			requestUserId: MiUser['id'],
		},
		opts?: {
			idOnly?: boolean;
			joinUser?: boolean;
			joinBannerFile?: boolean;
		},
	): Promise<MiChannel[]> {
		if (opts?.idOnly) {
			const q = this.channelMutingRepository.createQueryBuilder('channel_muting')
				.select('channel_muting.channelId')
				.where('channel_muting.userId = :userId', { userId: params.requestUserId })
				.andWhere(new Brackets(qb => {
					qb.where('channel_muting.expiresAt IS NULL')
						.orWhere('channel_muting.expiresAt > :now', { now: new Date() });
				}));

			return q
				.getRawMany<{ channel_muting_channelId: string }>()
				.then(xs => xs.map(x => ({ id: x.channel_muting_channelId } as MiChannel)));
		} else {
			const q = this.channelsRepository.createQueryBuilder('channel')
				.innerJoin('channel_muting', 'channel_muting', 'channel_muting.channelId = channel.id')
				.where('channel_muting.userId = :userId', { userId: params.requestUserId })
				.andWhere(new Brackets(qb => {
					qb.where('channel_muting.expiresAt IS NULL')
						.orWhere('channel_muting.expiresAt > :now', { now: new Date() });
				}));

			if (opts?.joinUser) {
				q.innerJoinAndSelect('channel.user', 'user');
			}

			if (opts?.joinBannerFile) {
				q.leftJoinAndSelect('channel.banner', 'drive_file');
			}

			return q.getMany();
		}
	}

	public async findExpiredMutings(opts?: {
		joinUser?: boolean;
		joinChannel?: boolean;
	}): Promise<MiChannelMuting[]> {
		const now = new Date();
		const q = this.channelMutingRepository.createQueryBuilder('channel_muting')
			.where('channel_muting.expiresAt < :now', { now });

		if (opts?.joinUser) {
			q.innerJoinAndSelect('channel_muting.user', 'user');
		}

		if (opts?.joinChannel) {
			q.leftJoinAndSelect('channel_muting.channel', 'channel');
		}

		return q.getMany();
	}

	@bindThis
	public async isMuted(params: {
		requestUserId: MiUser['id'],
		targetChannelId: MiChannel['id'],
	}): Promise<boolean> {
		const mutedChannels = await this.mutingChannelsCache.fetch(params.requestUserId);
		return mutedChannels.has(params.targetChannelId);
	}

	@bindThis
	public async mute(params: {
		requestUserId: MiUser['id'],
		targetChannelId: MiChannel['id'],
		expiresAt?: Date | null,
	}): Promise<void> {
		await this.channelMutingRepository.insert({
			id: this.idService.gen(),
			userId: params.requestUserId,
			channelId: params.targetChannelId,
			expiresAt: params.expiresAt,
		});

		await this.mutingChannelsCache.delete(params.requestUserId).catch(() => {});
		this.globalEventService.publishInternalEvent('muteChannel', {
			userId: params.requestUserId,
			channelId: params.targetChannelId,
		});
	}

	@bindThis
	public async unmute(params: {
		requestUserId: MiUser['id'],
		targetChannelId: MiChannel['id'],
	}): Promise<void> {
		await this.channelMutingRepository.delete({
			userId: params.requestUserId,
			channelId: params.targetChannelId,
		});

		await this.mutingChannelsCache.delete(params.requestUserId).catch(() => {});
		this.globalEventService.publishInternalEvent('unmuteChannel', {
			userId: params.requestUserId,
			channelId: params.targetChannelId,
		});
	}

	@bindThis
	public async eraseExpiredMutings(): Promise<void> {
		const expiredMutings = await this.findExpiredMutings();
		if (expiredMutings.length === 0) return;
		await this.channelMutingRepository.delete({ id: In(expiredMutings.map(x => x.id)) });

		const userIds = [...new Set(expiredMutings.map(x => x.userId))];
		await Promise.all(userIds.map(userId => this.mutingChannelsCache.delete(userId).catch(() => {})));
		for (const muting of expiredMutings) {
			this.globalEventService.publishInternalEvent('unmuteChannel', {
				userId: muting.userId,
				channelId: muting.channelId,
			});
		}
	}

	@bindThis
	private async onInternalEvent(event: GlobalEvents['internal']['payload']): Promise<void> {
		const { type, body } = event;
		switch (type) {
			case 'muteChannel':
			case 'unmuteChannel': {
				await this.mutingChannelsCache.delete(body.userId).catch(() => {});
				break;
			}
		}
	}

	@bindThis
	public dispose(): void {
		this.unsubscribeInternal?.();
		this.unsubscribeInternal = undefined;
		this.mutingChannelsCache.dispose();
	}

	@bindThis
	public onApplicationShutdown(signal?: string | undefined): void {
		this.dispose();
	}
}
