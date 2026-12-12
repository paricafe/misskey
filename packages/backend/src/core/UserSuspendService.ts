/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import { Not, IsNull } from 'typeorm';
import type { FollowingsRepository, UsersRepository } from '@/models/_.js';
import Logger from '@/logger.js';
import { runPostCommit } from '@/misc/post-commit.js';
import { MiFollowRequest } from '@/models/social-models.js';
import { MiUser } from '@/models/User.js';
import { QueueService } from '@/core/QueueService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { DI } from '@/di-symbols.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { bindThis } from '@/decorators.js';
import { RelationshipJobData } from '@/queue/types.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { CacheService } from '@/core/CacheService.js';

const logger = new Logger('user-suspend');

@Injectable()
export class UserSuspendService {
	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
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
		const inboxes = new Map<string, boolean>();
		for (const f of followings) {
			const inbox = f.followerSharedInbox ?? f.followeeSharedInbox;
			if (inbox != null) inboxes.set(inbox, true);
		}
		if (inboxes.size > 0) await this.queueService.deliverMany(user, content, inboxes);
	}

	@bindThis
	public async suspend(user: MiUser, moderator: MiUser): Promise<void> {
		await this.changeSuspension(user, moderator, true);
	}

	@bindThis
	public async unsuspend(user: MiUser, moderator: MiUser): Promise<void> {
		await this.changeSuspension(user, moderator, false);
	}

	private async changeSuspension(user: MiUser, moderator: MiUser, isSuspended: boolean): Promise<void> {
		const action = isSuspended ? 'suspend' : 'unsuspend';
		const changed = await this.usersRepository.manager.transaction(async em => {
			const result = await em.update(MiUser, { id: user.id, isSuspended: !isSuspended }, { isSuspended });
			if (result.affected !== 1) return false;
			if (isSuspended) {
				await em.delete(MiFollowRequest, [{ followeeId: user.id }, { followerId: user.id }]);
			}
			await this.moderationLogService.log(moderator, action, {
				userId: user.id, userUsername: user.username, userHost: user.host,
			}, em);
			return true;
		});
		if (!changed) return;

		const state = { id: user.id, isSuspended };
		const label = `${action} ${user.id}`;
		await Promise.all([
			runPostCommit(logger, `${label} local cache`, () => this.cacheService?.invalidateUserLocalCaches(user.id)),
			runPostCommit(logger, `${label} internal event`,
				() => this.globalEventService.publishInternalEvent('userChangeSuspendedState', state),
				() => this.usersRepository.manager.transaction(em => em.existsBy(MiUser, state))),
			runPostCommit(logger, `${label} shared inboxes`, () => this.deliverStateChangeToSharedInboxes(user, !isSuspended)),
			isSuspended && runPostCommit(logger, `${label} unfollow`, () => this.unFollowAll(user)),
		]);
	}

	@bindThis
	private async unFollowAll(follower: MiUser) {
		const followings = await this.followingsRepository.find({ where: { followerId: follower.id, followeeId: Not(IsNull()) } });
		const jobs: RelationshipJobData[] = [];
		for (const f of followings) {
			if (f.followeeId && f.followerId) jobs.push({ from: { id: f.followerId }, to: { id: f.followeeId }, silent: true });
		}
		if (jobs.length > 0) await this.queueService.createUnfollowJob(jobs);
	}
}
