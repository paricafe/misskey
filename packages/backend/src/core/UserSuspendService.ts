/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import { Not, IsNull } from 'typeorm';
import type { FollowingsRepository, FollowRequestsRepository, UsersRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import { QueueService } from '@/core/QueueService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { DI } from '@/di-symbols.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import { RelationshipJobData } from '@/queue/types.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { CacheService } from '@/core/CacheService.js';

@Injectable()
export class UserSuspendService {
	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		@Inject(DI.followRequestsRepository) private followRequestsRepository: FollowRequestsRepository,
		private userEntityService: UserEntityService,
		private queueService: QueueService,
		private globalEventService: GlobalEventService,
		private apRendererService: ApRendererService,
		private moderationLogService: ModerationLogService,
		@Optional() private cacheService?: CacheService,
	) {}

	private async deliverStateChangeToSharedInboxes(user: { id: MiUser['id']; host: MiUser['host'] }, undo: boolean): Promise<void> {
		if (!this.userEntityService.isLocalUser(user)) return;
		const del = this.apRendererService.renderDelete(this.userEntityService.genLocalUserUri(user.id), user);
		const content = this.apRendererService.addContext(undo ? this.apRendererService.renderUndo(del, user) : del);
		const followings = await this.followingsRepository.find({
			where: [{ followerSharedInbox: Not(IsNull()) }, { followeeSharedInbox: Not(IsNull()) }],
			select: { followerSharedInbox: true, followeeSharedInbox: true },
		});
		const inboxes = new Set<string>();
		for (const f of followings) {
			const inbox = f.followerSharedInbox ?? f.followeeSharedInbox;
			if (inbox != null) inboxes.add(inbox);
		}
		for (const inbox of inboxes) this.queueService.deliver(user, content, inbox, true);
	}

	@bindThis
	public async suspend(user: MiUser, moderator: MiUser): Promise<void> {
		await this.usersRepository.update(user.id, { isSuspended: true });
		this.cacheService?.invalidateUserLocalCaches(user.id);
		await this.globalEventService.publishInternalEvent('userChangeSuspendedState', { id: user.id, isSuspended: true });
		this.moderationLogService.log(moderator, 'suspend', { userId: user.id, userUsername: user.username, userHost: user.host });
		(async () => {
			await this.postSuspend(user).catch(() => {});
			await this.unFollowAll(user).catch(() => {});
		})();
	}

	@bindThis
	public async unsuspend(user: MiUser, moderator: MiUser): Promise<void> {
		await this.usersRepository.update(user.id, { isSuspended: false });
		this.cacheService?.invalidateUserLocalCaches(user.id);
		await this.globalEventService.publishInternalEvent('userChangeSuspendedState', { id: user.id, isSuspended: false });
		this.moderationLogService.log(moderator, 'unsuspend', { userId: user.id, userUsername: user.username, userHost: user.host });
		(async () => {
			await this.postUnsuspend(user).catch(() => {});
		})();
	}

	@bindThis
	private async postSuspend(user: { id: MiUser['id']; host: MiUser['host'] }): Promise<void> {
		this.followRequestsRepository.delete({ followeeId: user.id });
		this.followRequestsRepository.delete({ followerId: user.id });
		await this.deliverStateChangeToSharedInboxes(user, false);
	}

	@bindThis
	private async postUnsuspend(user: MiUser): Promise<void> {
		await this.deliverStateChangeToSharedInboxes(user, true);
	}

	@bindThis
	private async unFollowAll(follower: MiUser) {
		const followings = await this.followingsRepository.find({ where: { followerId: follower.id, followeeId: Not(IsNull()) } });
		const jobs: RelationshipJobData[] = [];
		for (const f of followings) {
			if (f.followeeId && f.followerId) jobs.push({ from: { id: f.followerId }, to: { id: f.followeeId }, silent: true });
		}
		this.queueService.createUnfollowJob(jobs);
	}
}
