/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { In } from 'typeorm';
import { IdService } from '@/core/IdService.js';
import type { MiUser } from '@/models/User.js';
import { MiBlocking, MiFollowing, MiFollowRequest } from '@/models/social-models.js';
import { QueueService } from '@/core/QueueService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { DI } from '@/di-symbols.js';
import type { BlockingsRepository, ChatRoomsRepository, ChatRoomInvitationsRepository } from '@/models/_.js';
import { acquireUserPairLock, decrementFollowCountersTx } from '@/misc/user-pair-lock.js';
import Logger from '@/logger.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { UserWebhookService } from '@/core/UserWebhookService.js';
import { bindThis } from '@/decorators.js';
import { CacheService } from '@/core/CacheService.js';
import { UserFollowingService } from '@/core/UserFollowingService.js';
import { UserListService } from '@/core/UserListService.js';

@Injectable()
export class UserBlockingService implements OnModuleInit {
	private logger: Logger;
	private userFollowingService: UserFollowingService;

	constructor(
		private moduleRef: ModuleRef,
		@Inject(DI.blockingsRepository) private blockingsRepository: BlockingsRepository,
		@Inject(DI.chatRoomsRepository) private chatRoomsRepository: ChatRoomsRepository,
		@Inject(DI.chatRoomInvitationsRepository) private chatRoomInvitationsRepository: ChatRoomInvitationsRepository,
		private cacheService: CacheService,
		private userEntityService: UserEntityService,
		private userListService: UserListService,
		private idService: IdService,
		private queueService: QueueService,
		private globalEventService: GlobalEventService,
		private webhookService: UserWebhookService,
		private apRendererService: ApRendererService,
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('user-block');
	}

	onModuleInit() {
		this.userFollowingService = this.moduleRef.get('UserFollowingService');
	}

	private refreshBlockingCache(blockerId: string, blockeeId: string, event: 'blockingCreated' | 'blockingDeleted'): Promise<unknown> {
		return Promise.all([
			this.cacheService.userBlockingCache.refresh(blockerId),
			this.cacheService.userBlockedCache.refresh(blockeeId),
		]).finally(() => {
			this.globalEventService.publishInternalEvent(event, { blockerId, blockeeId });
		});
	}

	@bindThis
	public async block(blocker: MiUser, blockee: MiUser, silent = false) {
		const { insertedBlocking, cancelledRequests, removedFollowings } = await this.blockingsRepository.manager.transaction(async em => {
			await acquireUserPairLock(em, blocker.id, blockee.id);
			const reqRepo = em.getRepository(MiFollowRequest);
			const followingRepo = em.getRepository(MiFollowing);
			const blockingRepo = em.getRepository(MiBlocking);

			const cancelled: { follower: MiUser; followee: MiUser; request: MiFollowRequest }[] = [];
			for (const [followerUser, followeeUser] of [[blocker, blockee], [blockee, blocker]] as const) {
				const request = await reqRepo.findOneBy({ followeeId: followeeUser.id, followerId: followerUser.id });
				if (request != null) {
					const delRes = await reqRepo.delete({ followeeId: followeeUser.id, followerId: followerUser.id });
					if (delRes.affected === 1) {
						cancelled.push({ follower: followerUser, followee: followeeUser, request });
					}
				}
			}

			const removed: { following: MiFollowing; follower: MiUser; followee: MiUser; statsUpdated: boolean }[] = [];
			for (const [followerUser, followeeUser] of [[blocker, blockee], [blockee, blocker]] as const) {
				const following = await followingRepo.findOne({
					relations: { follower: true, followee: true },
					where: { followerId: followerUser.id, followeeId: followeeUser.id },
				});
				if (following != null && following.follower && following.followee) {
					const delRes = await followingRepo.delete(following.id);
					if (delRes.affected === 1) {
						const statsUpdated = await decrementFollowCountersTx(em, following.follower, following.followee);
						removed.push({ following, follower: following.follower, followee: following.followee, statsUpdated });
					}
				}
			}

			let createdBlocking: MiBlocking | null = null;
			if (!await blockingRepo.exists({ where: { blockerId: blocker.id, blockeeId: blockee.id } })) {
				const blocking = { id: this.idService.gen(), blocker, blockerId: blocker.id, blockee, blockeeId: blockee.id } as MiBlocking;
				await blockingRepo.insert(blocking);
				createdBlocking = blocking;
			}

			return { insertedBlocking: createdBlocking, cancelledRequests: cancelled, removedFollowings: removed };
		});

		await Promise.all([
			...cancelledRequests.map(item => this.notifyCancelledRequest(item.follower, item.followee, item.request, silent)),
			...removedFollowings.map(item => this.userFollowingService.finalizeUnfollow(item.following, item.follower, item.followee, {
				statsUpdated: item.statsUpdated,
				notify: true,
				silent,
			})),
			this.userListService.removeMemberFromAllLists(blockee, blocker, { notifyClients: false }),
			this.removeRoomInvitations(blocker, blockee),
			this.removeRoomInvitations(blockee, blocker),
		]);
		await this.refreshBlockingCache(blocker.id, blockee.id, 'blockingCreated');

		if (insertedBlocking != null && this.userEntityService.isLocalUser(blocker) && this.userEntityService.isRemoteUser(blockee)) {
			this.queueService.deliver(blocker, this.apRendererService.addContext(this.apRendererService.renderBlock(insertedBlocking)), blockee.inbox, false);
		}
	}

	@bindThis
	private async notifyCancelledRequest(follower: MiUser, followee: MiUser, request: MiFollowRequest, silent = false) {
		if (this.userEntityService.isLocalUser(followee)) {
			this.userEntityService.pack(followee, followee, { schema: 'MeDetailed' })
				.then(packed => this.globalEventService.publishMainStream(followee.id, 'meUpdated', packed));
		}
		if (this.userEntityService.isLocalUser(follower) && !silent) {
			this.userEntityService.pack(followee, follower, { schema: 'UserDetailedNotMe' }).then(async packed => {
				this.globalEventService.publishMainStream(follower.id, 'unfollow', packed);
				this.webhookService.enqueueUserWebhook(follower.id, 'unfollow', { user: packed });
			});
		}
		if (this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)) {
			const content = this.apRendererService.addContext(this.apRendererService.renderUndo(this.apRendererService.renderFollow(follower, followee, this.apRendererService.getLocalFollowRequestActivityId(request)), follower));
			this.queueService.deliver(follower, content, followee.inbox, false);
		}
		if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
			const content = this.apRendererService.addContext(this.apRendererService.renderReject(this.apRendererService.renderFollow(follower, followee, request.requestId ?? undefined), followee));
			this.queueService.deliver(followee, content, follower.inbox, false);
		}
	}

	@bindThis
	private async removeRoomInvitations(roomOwner: MiUser, user: MiUser) {
		const rooms = await this.chatRoomsRepository.find({ select: { id: true }, where: { ownerId: roomOwner.id } });
		if (rooms.length === 0) return;
		await this.chatRoomInvitationsRepository.delete({ roomId: In(rooms.map(room => room.id)), userId: user.id });
	}

	@bindThis
	public async unblock(blocker: MiUser, blockee: MiUser) {
		const blocking = await this.blockingsRepository.manager.transaction(async em => {
			await acquireUserPairLock(em, blocker.id, blockee.id);
			const blockingRepo = em.getRepository(MiBlocking);
			const found = await blockingRepo.findOneBy({ blockerId: blocker.id, blockeeId: blockee.id });
			if (found == null) return null;
			const delRes = await blockingRepo.delete(found.id);
			if (delRes.affected !== 1) return null;
			return found;
		});
		if (blocking == null) {
			this.logger.warn('ブロック解除がリクエストされましたがブロックしていませんでした');
			return;
		}
		blocking.blocker = blocker;
		blocking.blockee = blockee;

		await this.refreshBlockingCache(blocker.id, blockee.id, 'blockingDeleted');

		if (this.userEntityService.isLocalUser(blocker) && this.userEntityService.isRemoteUser(blockee)) {
			const content = this.apRendererService.addContext(this.apRendererService.renderUndo(this.apRendererService.renderBlock(blocking), blocker));
			this.queueService.deliver(blocker, content, blockee.inbox, false);
		}
	}

	@bindThis
	public async checkBlocked(blockerId: MiUser['id'], blockeeId: MiUser['id']): Promise<boolean> {
		return (await this.cacheService.userBlockingCache.fetch(blockerId)).has(blockeeId);
	}
}
