/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { UnknownElementException } from '@nestjs/core/errors/exceptions/unknown-element.exception.js';
import { type EntityManager, In } from 'typeorm';
import { IdService } from '@/core/IdService.js';
import type { MiUser } from '@/models/User.js';
import { MiBlocking, MiFollowing, MiFollowRequest } from '@/models/social-models.js';
import { QueueService } from '@/core/QueueService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { DI } from '@/di-symbols.js';
import { MiChatRoom, MiChatRoomInvitation } from '@/models/chat-game-models.js';
import { runPostCommit } from '@/misc/post-commit.js';
import type { BlockingsRepository } from '@/models/_.js';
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
import type { ChatService } from '@/core/ChatService.js';

@Injectable()
export class UserBlockingService implements OnModuleInit {
	private logger: Logger;
	private userFollowingService: UserFollowingService;
	private chatService?: ChatService;

	constructor(
		private moduleRef: ModuleRef,
		@Inject(DI.blockingsRepository) private blockingsRepository: BlockingsRepository,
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
		try {
			this.chatService = this.moduleRef.get('ChatService', { strict: false });
		} catch (err) {
			if (!(err instanceof UnknownElementException)) throw err;
		}
	}

	private async invalidateBlockingCache(blockerId: string, blockeeId: string, event: 'blockingCreated' | 'blockingDeleted') {
		const key = `${event} ${blockerId} -> ${blockeeId}`;
		await Promise.all([
			runPostCommit(this.logger, `${key} blocking cache`, () => this.cacheService.userBlockingCache.delete(blockerId), true),
			runPostCommit(this.logger, `${key} blocked cache`, () => this.cacheService.userBlockedCache.delete(blockeeId), true),
			runPostCommit(this.logger, `${key} notification`, () => this.globalEventService.publishInternalEvent(event, { blockerId, blockeeId }), true),
		]);
	}

	@bindThis
	public async block(blocker: MiUser, blockee: MiUser, silent = false) {
		const { insertedBlocking, cancelledRequests, removedFollowings, removedListIds, removedInvitesForBlockee, removedInvitesForBlocker } = await this.blockingsRepository.manager.transaction(async em => {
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

			const removedListIds = await this.userListService.removeMemberFromAllLists(em, blockee, blocker);
			const removedInvitesForBlockee = await this.removeRoomInvitations(em, blocker, blockee);
			const removedInvitesForBlocker = await this.removeRoomInvitations(em, blockee, blocker);
			return { insertedBlocking: createdBlocking, cancelledRequests: cancelled, removedFollowings: removed, removedListIds, removedInvitesForBlockee, removedInvitesForBlocker };
		});

		await Promise.all([
			this.invalidateBlockingCache(blocker.id, blockee.id, 'blockingCreated'),
			runPostCommit(this.logger, `clear chat unread ${blocker.id} -> ${blockee.id}`,
				() => this.chatService?.clearUserRelationshipUnread(blocker.id, blockee.id) ?? Promise.resolve(), true),
			...(removedInvitesForBlockee.length > 0 ? [runPostCommit(this.logger, `clear blocked room invitation unread for ${blockee.id}`,
				() => this.chatService?.clearRoomInvitationUnread(blockee.id, removedInvitesForBlockee) ?? Promise.resolve(), true)] : []),
			...(removedInvitesForBlocker.length > 0 ? [runPostCommit(this.logger, `clear blocked room invitation unread for ${blocker.id}`,
				() => this.chatService?.clearRoomInvitationUnread(blocker.id, removedInvitesForBlocker) ?? Promise.resolve(), true)] : []),
			...removedListIds.map(listId => runPostCommit(this.logger, `remove ${blocker.id} from list ${listId}`,
				() => this.userListService.notifyMemberRemoved(listId, blocker.id), true)),
			...cancelledRequests.map(item => runPostCommit(this.logger, `cancel request ${item.request.id}`,
				() => this.notifyCancelledRequest(item.follower, item.followee, item.request, silent))),
			...removedFollowings.map(item => runPostCommit(this.logger, `unfollow ${item.following.id}`,
				() => this.userFollowingService.finalizeUnfollow(item.following, item.follower, item.followee, {
					statsUpdated: item.statsUpdated,
					notify: true,
					silent,
				}))),
		]);

		if (insertedBlocking != null && this.userEntityService.isLocalUser(blocker) && this.userEntityService.isRemoteUser(blockee)) {
			await runPostCommit(this.logger, `deliver block ${insertedBlocking.id}`, async () => {
				await this.queueService.deliver(blocker, this.apRendererService.addContext(this.apRendererService.renderBlock(insertedBlocking)), blockee.inbox, false);
			});
		}
	}

	@bindThis
	private async notifyCancelledRequest(follower: MiUser, followee: MiUser, request: MiFollowRequest, silent = false) {
		if (this.userEntityService.isLocalUser(followee)) {
			await runPostCommit(this.logger, `update followee ${followee.id}`, async () => {
				const packed = await this.userEntityService.pack(followee, followee, { schema: 'MeDetailed' });
				await this.globalEventService.publishMainStream(followee.id, 'meUpdated', packed);
			});
		}
		if (this.userEntityService.isLocalUser(follower) && !silent) {
			await runPostCommit(this.logger, `notify follower ${follower.id}`, async () => {
				const packed = await this.userEntityService.pack(followee, follower, { schema: 'UserDetailedNotMe' });
				await Promise.all([
					this.globalEventService.publishMainStream(follower.id, 'unfollow', packed),
					this.webhookService.enqueueUserWebhook(follower.id, 'unfollow', { user: packed }),
				]);
			});
		}
		if (this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)) {
			const content = this.apRendererService.addContext(this.apRendererService.renderUndo(this.apRendererService.renderFollow(follower, followee, this.apRendererService.getLocalFollowRequestActivityId(request)), follower));
			await this.queueService.deliver(follower, content, followee.inbox, false);
		}
		if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
			const content = this.apRendererService.addContext(this.apRendererService.renderReject(this.apRendererService.renderFollow(follower, followee, request.requestId ?? undefined), followee));
			await this.queueService.deliver(followee, content, follower.inbox, false);
		}
	}

	@bindThis
	private async removeRoomInvitations(em: EntityManager, roomOwner: MiUser, user: MiUser): Promise<MiChatRoom['id'][]> {
		const rooms = await em.getRepository(MiChatRoom).find({ select: { id: true }, where: { ownerId: roomOwner.id } });
		if (rooms.length === 0) return [];
		const invitationRepo = em.getRepository(MiChatRoomInvitation);
		const roomIds = rooms.map(room => room.id);
		const invitations = await invitationRepo.find({ select: { id: true, roomId: true }, where: { roomId: In(roomIds), userId: user.id } });
		if (invitations.length === 0) return [];
		await invitationRepo.delete({ id: In(invitations.map(inv => inv.id)) });
		return invitations.map(inv => inv.roomId);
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

		await this.invalidateBlockingCache(blocker.id, blockee.id, 'blockingDeleted');

		if (this.userEntityService.isLocalUser(blocker) && this.userEntityService.isRemoteUser(blockee)) {
			await runPostCommit(this.logger, `deliver unblock ${blocking.id}`, async () => {
				const content = this.apRendererService.addContext(this.apRendererService.renderUndo(this.apRendererService.renderBlock(blocking), blocker));
				await this.queueService.deliver(blocker, content, blockee.inbox, false);
			});
		}
	}

	@bindThis
	public async checkBlocked(blockerId: MiUser['id'], blockeeId: MiUser['id']): Promise<boolean> {
		return (await this.cacheService.userBlockingCache.fetch(blockerId)).has(blockeeId);
	}
}
