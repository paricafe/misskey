/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Brackets, In, IsNull } from 'typeorm';
import type { MiLocalUser, MiPartialLocalUser, MiPartialRemoteUser, MiRemoteUser, MiUser } from '@/models/User.js';
import { IdentifiableError } from '@/misc/identifiable-error.js';
import { QueueService } from '@/core/QueueService.js';
import PerUserFollowingChart from '@/core/chart/charts/per-user-following.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { IdService } from '@/core/IdService.js';
import { isDuplicateKeyValueError } from '@/misc/is-duplicate-key-value-error.js';
import { shouldRequireFollowApprovalByAccountAge } from '@/misc/should-require-follow-approval-by-account-age.js';
import InstanceChart from '@/core/chart/charts/instance.js';
import { FederatedInstanceService } from '@/core/FederatedInstanceService.js';
import { UserWebhookService } from '@/core/UserWebhookService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { DI } from '@/di-symbols.js';
import type { FollowingsRepository, FollowRequestsRepository, InstancesRepository, MiMeta, UserProfilesRepository, UsersRepository } from '@/models/_.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { bindThis } from '@/decorators.js';
import { UserBlockingService } from '@/core/UserBlockingService.js';
import { CacheService } from '@/core/CacheService.js';
import type { Config } from '@/config.js';
import { AccountMoveService } from '@/core/AccountMoveService.js';
import { UtilityService } from '@/core/UtilityService.js';
import type { ThinUser } from '@/queue/types.js';
import Logger from '../logger.js';

const logger = new Logger('following/create');

type Local = MiLocalUser | {
	id: MiLocalUser['id'];
	host: MiLocalUser['host'];
	uri: MiLocalUser['uri']
};
type Remote = MiRemoteUser | {
	id: MiRemoteUser['id'];
	host: MiRemoteUser['host'];
	uri: MiRemoteUser['uri'];
	inbox: MiRemoteUser['inbox'];
};
type Both = Local | Remote;

@Injectable()
export class UserFollowingService implements OnModuleInit {
	private userBlockingService: UserBlockingService;

	constructor(
		private moduleRef: ModuleRef,

		@Inject(DI.config)
		private config: Config,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		@Inject(DI.followingsRepository)
		private followingsRepository: FollowingsRepository,

		@Inject(DI.followRequestsRepository)
		private followRequestsRepository: FollowRequestsRepository,

		@Inject(DI.instancesRepository)
		private instancesRepository: InstancesRepository,

		private cacheService: CacheService,
		private utilityService: UtilityService,
		private userEntityService: UserEntityService,
		private idService: IdService,
		private queueService: QueueService,
		private globalEventService: GlobalEventService,
		private notificationService: NotificationService,
		private federatedInstanceService: FederatedInstanceService,
		private webhookService: UserWebhookService,
		private apRendererService: ApRendererService,
		private accountMoveService: AccountMoveService,
		private perUserFollowingChart: PerUserFollowingChart,
		private instanceChart: InstanceChart,
	) {
	}

	onModuleInit() {
		this.userBlockingService = this.moduleRef.get('UserBlockingService');
	}

	@bindThis
	public async deliverAccept(follower: MiRemoteUser, followee: MiPartialLocalUser, requestId?: string) {
		const content = this.apRendererService.addContext(this.apRendererService.renderAccept(this.apRendererService.renderFollow(follower, followee, requestId), followee));
		this.queueService.deliver(followee, content, follower.inbox, false);
	}

	@bindThis
	public async follow(
		_follower: ThinUser,
		_followee: ThinUser,
		{ requestId, silent = false, withReplies }: {
			requestId?: string,
			silent?: boolean,
			withReplies?: boolean,
		} = {},
	): Promise<void> {
		const [follower, followee] = await Promise.all([
			this.usersRepository.findOneByOrFail({ id: _follower.id }),
			this.usersRepository.findOneByOrFail({ id: _followee.id }),
		]) as [MiLocalUser | MiRemoteUser, MiLocalUser | MiRemoteUser];

		if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isRemoteUser(followee)) {
			throw new Error('Remote user cannot follow remote user.');
		}

		const [blocking, blocked] = await Promise.all([
			this.userBlockingService.checkBlocked(follower.id, followee.id),
			this.userBlockingService.checkBlocked(followee.id, follower.id),
		]);

		if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee) && blocked) {
			const content = this.apRendererService.addContext(this.apRendererService.renderReject(this.apRendererService.renderFollow(follower, followee, requestId), followee));
			this.queueService.deliver(followee, content, follower.inbox, false);
			return;
		} else if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee) && blocking) {
			await this.userBlockingService.unblock(follower, followee);
		} else {
			if (blocking) throw new IdentifiableError('710e8fb0-b8c3-4922-be49-d5d93d8e6a6e', 'blocking');
			if (blocked) throw new IdentifiableError('3338392a-f764-498d-8855-db939dcf8c48', 'blocked');
		}

		if (await this.followingsRepository.exists({
			where: {
				followerId: follower.id,
				followeeId: followee.id,
			},
		})) {
			if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
				if (requestId != null) {
					await this.followingsRepository.update({
						followerId: follower.id,
						followeeId: followee.id,
					}, { requestId });
				}

				this.deliverAccept(follower, followee, requestId);
				return;
			}
			if (this.userEntityService.isLocalUser(follower)) {
				throw new IdentifiableError('ec3f65c0-a9d1-47d9-8791-b2e7b9dcdced', 'already following');
			}
		}

		const followeeProfile = await this.userProfilesRepository.findOneByOrFail({ userId: followee.id });
		const requiresApprovalByAccountAge = this.userEntityService.isLocalUser(followee) && shouldRequireFollowApprovalByAccountAge(
			followeeProfile,
			this.userEntityService.isRemoteUser(follower),
			this.idService.parse(follower.id).date,
		);
		if (
			followee.isLocked ||
			requiresApprovalByAccountAge ||
			(followeeProfile.carefulBot && follower.isBot) ||
			(this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee) && process.env.FORCE_FOLLOW_REMOTE_USER_FOR_TESTING !== 'true') ||
			(this.userEntityService.isLocalUser(followee) && this.userEntityService.isRemoteUser(follower) && this.utilityService.isSilencedHost(this.meta.silencedHosts, follower.host))
		) {
			let autoAccept = false;

			const isFollowing = await this.followingsRepository.exists({
				where: {
					followerId: follower.id,
					followeeId: followee.id,
				},
			});
			if (isFollowing) {
				autoAccept = true;
			}

			if (!autoAccept && (this.userEntityService.isLocalUser(followee) && followeeProfile.autoAcceptFollowed)) {
				const isFollowed = await this.followingsRepository.exists({
					where: {
						followerId: followee.id,
						followeeId: follower.id,
					},
				});

				if (isFollowed) autoAccept = true;
			}

			if (followee.isLocked && !autoAccept) {
				autoAccept = !!(await this.accountMoveService.validateAlsoKnownAs(
					follower,
					(oldSrc, newSrc) => this.followingsRepository.exists({
						where: {
							followeeId: followee.id,
							followerId: newSrc.id,
						},
					}),
					true,
				));
			}

			if (!autoAccept) {
				await this.createFollowRequest(follower, followee, requestId, withReplies);
				return;
			}
		}

		await this.insertFollowingDoc(followee, follower, silent, withReplies, requestId ?? null);

		if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
			this.deliverAccept(follower, followee, requestId);
		}
	}

	@bindThis
	private async insertFollowingDoc(
		followee: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox']
		},
		follower: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox']
		},
		silent = false,
		withReplies?: boolean,
		requestId: string | null = null,
	): Promise<void> {
		if (follower.id === followee.id) return;

		let alreadyFollowed = false as boolean;

		await this.followingsRepository.insert({
			id: this.idService.gen(),
			followerId: follower.id,
			followeeId: followee.id,
			withReplies: withReplies,
			requestId,

			followerHost: follower.host,
			followerInbox: this.userEntityService.isRemoteUser(follower) ? follower.inbox : null,
			followerSharedInbox: this.userEntityService.isRemoteUser(follower) ? follower.sharedInbox : null,
			followeeHost: followee.host,
			followeeInbox: this.userEntityService.isRemoteUser(followee) ? followee.inbox : null,
			followeeSharedInbox: this.userEntityService.isRemoteUser(followee) ? followee.sharedInbox : null,
		}).catch(err => {
			if (isDuplicateKeyValueError(err) && this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
				logger.info(`Insert duplicated ignore. ${follower.id} => ${followee.id}`);
				alreadyFollowed = true;
			} else {
				throw err;
			}
		});

		await this.cacheService.userFollowingsCache.delete(follower.id).catch(() => {});

		const requestExist = await this.followRequestsRepository.exists({
			where: {
				followeeId: followee.id,
				followerId: follower.id,
			},
		});

		if (requestExist) {
			await this.followRequestsRepository.delete({
				followeeId: followee.id,
				followerId: follower.id,
			});
		}

		if (alreadyFollowed) return;

		if (follower.host === null) {
			const profile = await this.cacheService.userProfileCache.fetch(followee.id);

			this.notificationService.createNotification(follower.id, 'followRequestAccepted', {
				message: profile.followedMessage,
			}, followee.id);
		}

		this.globalEventService.publishInternalEvent('follow', { followerId: follower.id, followeeId: followee.id });

		const [followeeUser, followerUser] = await Promise.all([
			this.usersRepository.findOneByOrFail({ id: followee.id }),
			this.usersRepository.findOneByOrFail({ id: follower.id }),
		]);

		if (!followeeUser.movedToUri && !followerUser.movedToUri) {
			await Promise.all([
				this.usersRepository.increment({ id: follower.id }, 'followingCount', 1),
				this.usersRepository.increment({ id: followee.id }, 'followersCount', 1),
			]);

			if (this.meta.enableStatsForFederatedInstances) {
				if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
					this.federatedInstanceService.fetchOrRegister(follower.host).then(async i => {
						this.instancesRepository.increment({ id: i.id }, 'followingCount', 1);
						if (this.meta.enableChartsForFederatedInstances) {
							this.instanceChart.updateFollowing(i.host, true);
						}
					});
				} else if (this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)) {
					this.federatedInstanceService.fetchOrRegister(followee.host).then(async i => {
						this.instancesRepository.increment({ id: i.id }, 'followersCount', 1);
						if (this.meta.enableChartsForFederatedInstances) {
							this.instanceChart.updateFollowers(i.host, true);
						}
					});
				}
			}

			this.perUserFollowingChart.update(follower, followee, true);
		}

		if (this.userEntityService.isLocalUser(follower) && !silent) {
			this.userEntityService.pack(followee.id, follower, {
				schema: 'UserDetailedNotMe',
			}).then(async packed => {
				this.globalEventService.publishMainStream(follower.id, 'follow', packed);
				this.webhookService.enqueueUserWebhook(follower.id, 'follow', { user: packed });
			});
		}

		if (this.userEntityService.isLocalUser(followee)) {
			this.userEntityService.pack(follower.id, followee).then(async packed => {
				this.globalEventService.publishMainStream(followee.id, 'followed', packed);
				this.webhookService.enqueueUserWebhook(followee.id, 'followed', { user: packed });
			});

			this.notificationService.createNotification(followee.id, 'follow', {
			}, follower.id);
		}
	}

	@bindThis
	public async unfollow(
		follower: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox'];
		},
		followee: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox'];
		},
		silent = false,
	): Promise<void> {
		const following = await this.followingsRepository.findOne({
			relations: {
				follower: true,
				followee: true,
			},
			where: {
				followerId: follower.id,
				followeeId: followee.id,
			},
		});

		if (following === null || !following.follower || !following.followee) {
			logger.warn('フォロー解除がリクエストされましたがフォローしていませんでした');
			return;
		}

		await this.followingsRepository.delete(following.id);

		await this.cacheService.userFollowingsCache.delete(follower.id).catch(() => {});

		this.decrementFollowing(following.follower, following.followee);

		if (!silent && this.userEntityService.isLocalUser(follower)) {
			this.userEntityService.pack(followee.id, follower, {
				schema: 'UserDetailedNotMe',
			}).then(async packed => {
				this.globalEventService.publishMainStream(follower.id, 'unfollow', packed);
				this.webhookService.enqueueUserWebhook(follower.id, 'unfollow', { user: packed });
			});
		}

		if (this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)) {
			const content = this.apRendererService.addContext(this.apRendererService.renderUndo(this.apRendererService.renderFollow(follower as MiPartialLocalUser, followee as MiPartialRemoteUser, following.requestId ?? undefined), follower));
			this.queueService.deliver(follower, content, followee.inbox, false);
		}

		if (this.userEntityService.isLocalUser(followee) && this.userEntityService.isRemoteUser(follower)) {
			const content = this.apRendererService.addContext(this.apRendererService.renderReject(this.apRendererService.renderFollow(follower as MiPartialRemoteUser, followee as MiPartialLocalUser, following.requestId ?? undefined), followee));
			this.queueService.deliver(followee, content, follower.inbox, false);
		}
	}

	@bindThis
	private async decrementFollowing(
		follower: MiUser,
		followee: MiUser,
	): Promise<void> {
		this.globalEventService.publishInternalEvent('unfollow', { followerId: follower.id, followeeId: followee.id });

		if (!follower.movedToUri && !followee.movedToUri) {
			await Promise.all([
				this.usersRepository.decrement({ id: follower.id }, 'followingCount', 1),
				this.usersRepository.decrement({ id: followee.id }, 'followersCount', 1),
			]);

			if (this.meta.enableStatsForFederatedInstances) {
				if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
					this.federatedInstanceService.fetchOrRegister(follower.host).then(async i => {
						this.instancesRepository.decrement({ id: i.id }, 'followingCount', 1);
						if (this.meta.enableChartsForFederatedInstances) {
							this.instanceChart.updateFollowing(i.host, false);
						}
					});
				} else if (this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)) {
					this.federatedInstanceService.fetchOrRegister(followee.host).then(async i => {
						this.instancesRepository.decrement({ id: i.id }, 'followersCount', 1);
						if (this.meta.enableChartsForFederatedInstances) {
							this.instanceChart.updateFollowers(i.host, false);
						}
					});
				}
			}

			this.perUserFollowingChart.update(follower, followee, false);
		} else {
			for (const user of [follower, followee]) {
				if (user.movedToUri) continue;

				const nonMovedFollowees = await this.followingsRepository.count({
					relations: {
						followee: true,
					},
					where: {
						followerId: user.id,
						followee: {
							movedToUri: IsNull(),
						},
					},
				});
				const nonMovedFollowers = await this.followingsRepository.count({
					relations: {
						follower: true,
					},
					where: {
						followeeId: user.id,
						follower: {
							movedToUri: IsNull(),
						},
					},
				});
				await this.usersRepository.update(
					{ id: user.id },
					{ followingCount: nonMovedFollowees, followersCount: nonMovedFollowers },
				);
			}
		}
	}

	@bindThis
	public async createFollowRequest(
		follower: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox'];
		},
		followee: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox'];
		},
		requestId?: string,
		withReplies?: boolean,
	): Promise<void> {
		if (follower.id === followee.id) return;

		const [blocking, blocked] = await Promise.all([
			this.userBlockingService.checkBlocked(follower.id, followee.id),
			this.userBlockingService.checkBlocked(followee.id, follower.id),
		]);

		if (blocking) throw new Error('blocking');
		if (blocked) throw new Error('blocked');

		await this.followRequestsRepository.delete({
			followeeId: followee.id,
			followerId: follower.id,
		});

		const followRequest = await this.followRequestsRepository.insertOne({
			id: this.idService.gen(),
			followerId: follower.id,
			followeeId: followee.id,
			requestId,
			withReplies,

			followerHost: follower.host,
			followerInbox: this.userEntityService.isRemoteUser(follower) ? follower.inbox : undefined,
			followerSharedInbox: this.userEntityService.isRemoteUser(follower) ? follower.sharedInbox : undefined,
			followeeHost: followee.host,
			followeeInbox: this.userEntityService.isRemoteUser(followee) ? followee.inbox : undefined,
			followeeSharedInbox: this.userEntityService.isRemoteUser(followee) ? followee.sharedInbox : undefined,
		});

		if (this.userEntityService.isLocalUser(followee)) {
			this.userEntityService.pack(follower.id, followee).then(packed => this.globalEventService.publishMainStream(followee.id, 'receiveFollowRequest', packed));

			this.userEntityService.pack(followee.id, followee, {
				schema: 'MeDetailed',
			}).then(packed => this.globalEventService.publishMainStream(followee.id, 'meUpdated', packed));

			this.notificationService.createNotification(followee.id, 'receiveFollowRequest', {
			}, follower.id);
		}

		if (this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)) {
			const content = this.apRendererService.addContext(this.apRendererService.renderFollow(follower as MiPartialLocalUser, followee as MiPartialRemoteUser, requestId ?? `${this.config.url}/follows/${followRequest.id}`));
			this.queueService.deliver(follower, content, followee.inbox, false);
		}
	}

	@bindThis
	public async cancelFollowRequest(
		followee: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']
		},
		follower: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']
		},
	): Promise<void> {
		const request = await this.followRequestsRepository.findOneBy({
			followeeId: followee.id,
			followerId: follower.id,
		});

		if (this.userEntityService.isRemoteUser(followee)) {
			const followActivityId = request != null ? this.apRendererService.getLocalFollowRequestActivityId(request) : undefined;
			const content = this.apRendererService.addContext(this.apRendererService.renderUndo(this.apRendererService.renderFollow(follower as MiPartialLocalUser | MiPartialRemoteUser, followee as MiPartialRemoteUser, followActivityId), follower));

			if (this.userEntityService.isLocalUser(follower)) {
				this.queueService.deliver(follower, content, followee.inbox, false);
			}
		}

		if (request == null) {
			throw new IdentifiableError('17447091-ce07-46dd-b331-c1fd4f15b1e7', 'request not found');
		}

		await this.followRequestsRepository.delete({
			followeeId: followee.id,
			followerId: follower.id,
		});

		this.userEntityService.pack(followee.id, followee, {
			schema: 'MeDetailed',
		}).then(packed => this.globalEventService.publishMainStream(followee.id, 'meUpdated', packed));
	}

	@bindThis
	public async acceptFollowRequest(
		followee: {
			id: MiUser['id']; host: MiUser['host']; uri: MiUser['host']; inbox: MiUser['inbox']; sharedInbox: MiUser['sharedInbox'];
		},
		follower: MiUser,
	): Promise<void> {
		const request = await this.followRequestsRepository.findOneBy({
			followeeId: followee.id,
			followerId: follower.id,
		});

		if (request == null) {
			throw new IdentifiableError('8884c2dd-5795-4ac9-b27e-6a01d38190f9', 'No follow request.');
		}

		// 後で Undo / Reject するときに元の Follow を参照できるよう、Follow アクティビティの ID を引き継ぐ
		const followActivityId = this.userEntityService.isLocalUser(follower) && this.userEntityService.isRemoteUser(followee)
			? this.apRendererService.getLocalFollowRequestActivityId(request)
			: request.requestId;

		await this.insertFollowingDoc(followee, follower, false, request.withReplies, followActivityId);

		if (this.userEntityService.isRemoteUser(follower) && this.userEntityService.isLocalUser(followee)) {
			this.deliverAccept(follower, followee as MiPartialLocalUser, request.requestId ?? undefined);
		}

		this.userEntityService.pack(followee.id, followee, {
			schema: 'MeDetailed',
		}).then(packed => this.globalEventService.publishMainStream(followee.id, 'meUpdated', packed));
	}

	@bindThis
	public async acceptAllFollowRequests(
		user: Pick<MiLocalUser, 'id' | 'host' | 'uri' | 'inbox' | 'sharedInbox'>,
	): Promise<void> {
		const requests = await this.followRequestsRepository.find({
			select: { followerId: true, follower: true },
			where: { followeeId: user.id },
			relations: { follower: true },
		});
		if (requests.length === 0) {
			return;
		}

		const profile = await this.userProfilesRepository.findOneByOrFail({ userId: user.id });
		const followed = profile.autoAcceptFollowed
			? await this.followingsRepository.find({
				select: { followeeId: true },
				where: { followerId: user.id, followeeId: In(requests.map(request => request.followerId)) },
			})
			: [];
		const followedIds = new Set(followed.map(following => following.followeeId));

		for (const request of requests) {
			const follower = request.follower;
			if (follower == null) {
				continue;
			}

			if (shouldRequireFollowApprovalByAccountAge(
				profile,
				this.userEntityService.isRemoteUser(follower),
				this.idService.parse(follower.id).date,
			)) {
				if (!followedIds.has(follower.id)) {
					continue;
				}
			}

			try {
				await this.acceptFollowRequest(user, follower);
			} catch (err) {
				if (!(err instanceof IdentifiableError) || err.id !== '8884c2dd-5795-4ac9-b27e-6a01d38190f9') {
					throw err;
				}
			}
		}
	}

	@bindThis
	public async rejectFollowRequest(user: Local, follower: Both): Promise<void> {
		if (this.userEntityService.isRemoteUser(follower)) {
			this.deliverReject(user, follower);
		}

		await this.removeFollowRequest(user, follower);

		if (this.userEntityService.isLocalUser(follower)) {
			this.publishUnfollow(user, follower);
		}
	}

	@bindThis
	public async rejectFollow(user: Local, follower: Both): Promise<void> {
		if (this.userEntityService.isRemoteUser(follower)) {
			this.deliverReject(user, follower);
		}

		await this.removeFollow(user, follower);

		if (this.userEntityService.isLocalUser(follower)) {
			this.publishUnfollow(user, follower);
		}
	}

	@bindThis
	public async remoteReject(actor: Remote, follower: Local): Promise<void> {
		await this.removeFollowRequest(actor, follower);
		await this.removeFollow(actor, follower);
		this.publishUnfollow(actor, follower);
	}

	@bindThis
	private async removeFollowRequest(followee: Both, follower: Both): Promise<void> {
		const request = await this.followRequestsRepository.findOneBy({
			followeeId: followee.id,
			followerId: follower.id,
		});

		if (!request) return;

		await this.followRequestsRepository.delete(request.id);
	}

	@bindThis
	private async removeFollow(followee: Both, follower: Both): Promise<void> {
		const following = await this.followingsRepository.findOne({
			relations: {
				followee: true,
				follower: true,
			},
			where: {
				followeeId: followee.id,
				followerId: follower.id,
			},
		});

		if (!following || !following.followee || !following.follower) return;

		await this.followingsRepository.delete(following.id);

		this.decrementFollowing(following.follower, following.followee);
	}

	@bindThis
	private async deliverReject(followee: Local, follower: Remote): Promise<void> {
		const [request, following] = await Promise.all([
			this.followRequestsRepository.findOneBy({
				followeeId: followee.id,
				followerId: follower.id,
			}),
			this.followingsRepository.findOneBy({
				followeeId: followee.id,
				followerId: follower.id,
			}),
		]);

		const followActivityId = request?.requestId ?? following?.requestId ?? undefined;
		const content = this.apRendererService.addContext(this.apRendererService.renderReject(this.apRendererService.renderFollow(follower, followee, followActivityId), followee));
		this.queueService.deliver(followee, content, follower.inbox, false);
	}

	@bindThis
	private async publishUnfollow(followee: Both, follower: Local): Promise<void> {
		const packedFollowee = await this.userEntityService.pack(followee.id, follower, {
			schema: 'UserDetailedNotMe',
		});

		this.globalEventService.publishMainStream(follower.id, 'unfollow', packedFollowee);
		this.webhookService.enqueueUserWebhook(follower.id, 'unfollow', { user: packedFollowee });
	}

	@bindThis
	public getFollowees(userId: MiUser['id']) {
		return this.followingsRepository.createQueryBuilder('following')
			.select('following.followeeId')
			.where('following.followerId = :followerId', { followerId: userId })
			.getMany();
	}

	@bindThis
	public isFollowing(followerId: MiUser['id'], followeeId: MiUser['id']) {
		return this.followingsRepository.exists({
			where: {
				followerId,
				followeeId,
			},
		});
	}

	@bindThis
	public async isMutual(aUserId: MiUser['id'], bUserId: MiUser['id']) {
		const count = await this.followingsRepository.createQueryBuilder('following')
			.where(new Brackets(qb => {
				qb.where('following.followerId = :aUserId', { aUserId })
					.andWhere('following.followeeId = :bUserId', { bUserId });
			}))
			.orWhere(new Brackets(qb => {
				qb.where('following.followerId = :bUserId', { bUserId })
					.andWhere('following.followeeId = :aUserId', { aUserId });
			}))
			.getCount();

		return count === 2;
	}
}
