/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import * as Redis from 'ioredis';
import type { BlockingsRepository, FollowingsRepository, MutingsRepository, RenoteMutingsRepository, MiUserProfile, UserProfilesRepository, UsersRepository, MiFollowing } from '@/models/_.js';
import { MemoryKVCache, RedisKVCache } from '@/misc/cache.js';
import type { MiLocalUser, MiUser } from '@/models/User.js';
import { DI } from '@/di-symbols.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import type { GlobalEvents } from '@/core/GlobalEventService.js';
import { subscribeInternalEvent } from '@/misc/redis-pubsub-bus.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import type { Config } from '@/config.js';

type PariRemoteUserDecorationsCacheType = {
	id: string;
	angle?: number;
	flipH?: boolean;
	offsetX?: number;
	offsetY?: number;
	url?: string;
}[];

const REDIS_CACHE_OPTS = {
	lifetime: 1000 * 60 * 30,
	memoryCacheLifetime: 1000 * 60,
	memoryCacheLimit: 10_000,
};

@Injectable()
export class CacheService implements OnApplicationShutdown {
	public userByIdCache: MemoryKVCache<MiUser>;
	public localUserByNativeTokenCache: MemoryKVCache<MiLocalUser | null>;
	public localUserByIdCache: MemoryKVCache<MiLocalUser>;
	public uriPersonCache: MemoryKVCache<MiUser | null>;
	public userProfileCache: RedisKVCache<MiUserProfile>;
	public userMutingsCache: RedisKVCache<Set<string>>;
	public userBlockingCache: RedisKVCache<Set<string>>;
	public userBlockedCache: RedisKVCache<Set<string>>;
	public renoteMutingsCache: RedisKVCache<Set<string>>;
	public userFollowingsCache: RedisKVCache<Record<string, Pick<MiFollowing, 'withReplies'> | undefined>>;
	public pariRemoteUserDecorationsCache: RedisKVCache<PariRemoteUserDecorationsCacheType>;
	private unsubscribeInternal?: () => void;

	constructor(
		@Inject(DI.redis) private redisClient: Redis.Redis,
		@Inject(DI.redisForSub) private redisForSub: Redis.Redis,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		@Inject(DI.mutingsRepository) private mutingsRepository: MutingsRepository,
		@Inject(DI.blockingsRepository) private blockingsRepository: BlockingsRepository,
		@Inject(DI.renoteMutingsRepository) private renoteMutingsRepository: RenoteMutingsRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		@Inject(DI.config) private config: Config,
		private userEntityService: UserEntityService,
		private httpRequestService: HttpRequestService,
	) {
		this.userByIdCache = new MemoryKVCache<MiUser>(1000 * 60 * 5, 20_000);
		this.localUserByNativeTokenCache = new MemoryKVCache<MiLocalUser | null>(1000 * 60 * 5, 10_000);
		this.localUserByIdCache = new MemoryKVCache<MiLocalUser>(1000 * 60 * 5, 10_000);
		this.uriPersonCache = new MemoryKVCache<MiUser | null>(1000 * 60 * 5, 20_000);

		this.userProfileCache = this.makeJsonCache('userProfile', key => this.userProfilesRepository.findOneByOrFail({ userId: key }));
		this.userMutingsCache = this.makeSetCache('userMutings', key => this.mutingsRepository.find({ where: { muterId: key }, select: { muteeId: true } }).then(xs => new Set(xs.map(x => x.muteeId))));
		this.userBlockingCache = this.makeSetCache('userBlocking', key => this.blockingsRepository.find({ where: { blockerId: key }, select: { blockeeId: true } }).then(xs => new Set(xs.map(x => x.blockeeId))));
		this.userBlockedCache = this.makeSetCache('userBlocked', key => this.blockingsRepository.find({ where: { blockeeId: key }, select: { blockerId: true } }).then(xs => new Set(xs.map(x => x.blockerId))));
		this.renoteMutingsCache = this.makeSetCache('renoteMutings', key => this.renoteMutingsRepository.find({ where: { muterId: key }, select: { muteeId: true } }).then(xs => new Set(xs.map(x => x.muteeId))));
		this.userFollowingsCache = this.makeJsonCache('userFollowings', key =>
			this.followingsRepository.find({ where: { followerId: key }, select: { followeeId: true, withReplies: true } }).then(xs => {
				const obj: Record<string, Pick<MiFollowing, 'withReplies'> | undefined> = {};
				for (const x of xs) obj[x.followeeId] = { withReplies: x.withReplies };
				return obj;
			}),
		);
		this.pariRemoteUserDecorationsCache = this.makeJsonCache('pariRemoteUserDecorationsCache', key =>
			this.usersRepository.findOneBy({ id: key }).then(user => {
				if (user?.host == null || !this.config.avatarDecorationAllowedHosts?.includes(user.host)) return [];
				return this.httpRequestService.send(`https://${user.host}/api/users/show`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ host: null, username: user.username }),
				}).then(res => res.json() as { avatarDecorations?: PariRemoteUserDecorationsCacheType })
					.then(res => res.avatarDecorations?.filter(ad => ad.url).map(ad => ({
						id: `${ad.id}:${user.host}`,
						angle: ad.angle ? Number(ad.angle) : undefined,
						offsetX: ad.offsetX ? Number(ad.offsetX) : undefined,
						offsetY: ad.offsetY ? Number(ad.offsetY) : undefined,
						flipH: ad.flipH ? Boolean(ad.flipH) : undefined,
						url: ad.url,
					})) ?? [])
					.catch(err => {
						console.error(err);
						return [];
					});
			}),
		);

		this.unsubscribeInternal = subscribeInternalEvent(this.redisForSub, this.onInternalEvent);
	}

	private makeJsonCache<T>(name: string, fetcher: (key: string) => Promise<T>): RedisKVCache<T> {
		return new RedisKVCache<T>(this.redisClient, name, {
			...REDIS_CACHE_OPTS,
			fetcher,
			toRedisConverter: value => JSON.stringify(value),
			fromRedisConverter: value => JSON.parse(value),
		});
	}

	private makeSetCache(name: string, fetcher: (key: string) => Promise<Set<string>>): RedisKVCache<Set<string>> {
		return new RedisKVCache<Set<string>>(this.redisClient, name, {
			...REDIS_CACHE_OPTS,
			fetcher,
			toRedisConverter: value => JSON.stringify(Array.from(value)),
			fromRedisConverter: value => new Set(JSON.parse(value)),
		});
	}

	private syncMemoryCacheByUserId<T extends MiUser | null>(cache: MemoryKVCache<T>, userId: MiUser['id'], nextValue?: T): void {
		const keys: string[] = [];
		for (const [k, v] of cache.entries) {
			if (v.value?.id === userId) keys.push(k);
		}
		for (const k of keys) {
			if (nextValue === undefined) cache.delete(k);
			else cache.set(k, nextValue);
		}
	}

	@bindThis
	private async onInternalEvent(event: GlobalEvents['internal']['payload']): Promise<void> {
		const { type, body } = event;
		switch (type) {
			case 'blockingCreated':
			case 'blockingDeleted':
				await Promise.all([this.userBlockingCache.delete(body.blockerId), this.userBlockedCache.delete(body.blockeeId)]);
				break;
			case 'userChangeSuspendedState':
			case 'userChangeDeletedState':
			case 'remoteUserUpdated':
			case 'localUserUpdated': {
				await this.userProfileCache.delete(body.id).catch(() => {});
				const user = await this.usersRepository.findOneBy({ id: body.id });
				if (user == null) {
					this.userByIdCache.delete(body.id);
					this.localUserByIdCache.delete(body.id);
					this.syncMemoryCacheByUserId(this.localUserByNativeTokenCache, body.id);
					this.syncMemoryCacheByUserId(this.uriPersonCache, body.id);
				} else {
					this.userByIdCache.set(user.id, user);
					this.syncMemoryCacheByUserId(this.uriPersonCache, user.id, user);
					if (this.userEntityService.isLocalUser(user)) {
						if (user.isDeleted) this.syncMemoryCacheByUserId(this.localUserByNativeTokenCache, user.id);
						else this.localUserByNativeTokenCache.set(user.token!, user);
						this.localUserByIdCache.set(user.id, user);
					}
				}
				break;
			}
			case 'updateUserProfile': await this.userProfileCache.delete(body.userId).catch(() => {}); break;
			case 'mute':
			case 'unmute': await this.userMutingsCache.delete(body.muterId).catch(() => {}); break;
			case 'renoteMute':
			case 'renoteUnmute': await this.renoteMutingsCache.delete(body.muterId).catch(() => {}); break;
			case 'userTokenRegenerated':
				this.localUserByNativeTokenCache.delete(body.oldToken);
				this.localUserByNativeTokenCache.delete(body.newToken);
				this.syncMemoryCacheByUserId(this.localUserByNativeTokenCache, body.id);
				this.userByIdCache.delete(body.id);
				this.localUserByIdCache.delete(body.id);
				break;
			case 'follow': {
				const follower = this.userByIdCache.get(body.followerId);
				if (follower) follower.followingCount++;
				const followee = this.userByIdCache.get(body.followeeId);
				if (followee) followee.followersCount++;
				await this.userFollowingsCache.delete(body.followerId).catch(() => {});
				break;
			}
			case 'unfollow': {
				const follower = this.userByIdCache.get(body.followerId);
				if (follower && follower.followingCount > 0) follower.followingCount--;
				const followee = this.userByIdCache.get(body.followeeId);
				if (followee && followee.followersCount > 0) followee.followersCount--;
				await this.userFollowingsCache.delete(body.followerId).catch(() => {});
				break;
			}
		}
	}

	@bindThis
	public findUserById(userId: MiUser['id']) {
		return this.userByIdCache.fetch(userId, () => this.usersRepository.findOneByOrFail({ id: userId }));
	}

	@bindThis
	public dispose(): void {
		this.unsubscribeInternal?.();
		this.unsubscribeInternal = undefined;
		for (const cache of [
			this.userByIdCache, this.localUserByNativeTokenCache, this.localUserByIdCache, this.uriPersonCache,
			this.userProfileCache, this.userMutingsCache, this.userBlockingCache, this.userBlockedCache,
			this.renoteMutingsCache, this.userFollowingsCache, this.pariRemoteUserDecorationsCache,
		]) {
			cache.dispose();
		}
	}

	@bindThis
	public onApplicationShutdown(_signal?: string): void {
		this.dispose();
	}
}
