/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, Optional } from '@nestjs/common';
import { Not, IsNull } from 'typeorm';
import type { FollowingsRepository, MiMeta, MiUser, UsersRepository } from '@/models/_.js';
import { QueueService } from '@/core/QueueService.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { ApRendererService } from '@/core/activitypub/ApRendererService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { SystemAccountService } from '@/core/SystemAccountService.js';
import { CacheService } from '@/core/CacheService.js';

@Injectable()
export class DeleteAccountService {
	constructor(
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		private userEntityService: UserEntityService,
		private apRendererService: ApRendererService,
		private queueService: QueueService,
		private globalEventService: GlobalEventService,
		private moderationLogService: ModerationLogService,
		private systemAccountService: SystemAccountService,
		@Optional() private cacheService?: CacheService,
	) {}

	@bindThis
	public async deleteAccount(user: { id: string; host: string | null }, moderator?: MiUser): Promise<void> {
		if (this.meta.rootUserId === user.id) throw new Error('cannot delete a root account');
		const target = await this.usersRepository.findOneByOrFail({ id: user.id });
		if (user.host === null && target.username.includes('.')) throw new Error('cannot delete a system account');

		if (moderator != null) {
			this.moderationLogService.log(moderator, 'deleteAccount', { userId: user.id, userUsername: target.username, userHost: user.host });
		}

		let jobEnqueued = false;
		if (this.userEntityService.isLocalUser(user)) {
			const content = this.apRendererService.addContext(this.apRendererService.renderDelete(this.userEntityService.genLocalUserUri(user.id), user));
			const followings = await this.followingsRepository.find({
				where: [{ followerSharedInbox: Not(IsNull()) }, { followeeSharedInbox: Not(IsNull()) }],
				select: { followerSharedInbox: true, followeeSharedInbox: true },
			});
			const inboxes = new Set<string>();
			for (const f of followings) {
				const inbox = f.followerSharedInbox ?? f.followeeSharedInbox;
				if (inbox != null) inboxes.add(inbox);
			}
			for (const inbox of inboxes) await this.queueService.deliver(user, content, inbox, true);
			await this.queueService.createDeleteAccountJob(user, { soft: false });
			jobEnqueued = true;
		} else {
			await this.queueService.createDeleteAccountJob(user, { soft: true });
			jobEnqueued = true;
		}

		try {
			await this.usersRepository.update(user.id, { isDeleted: true });
		} catch (error) {
			if (jobEnqueued && error != null && typeof error === 'object') Object.assign(error, { deleteJobEnqueued: true });
			throw error;
		}

		this.cacheService?.invalidateUserLocalCaches(user.id);
		await this.globalEventService.publishInternalEvent('userChangeDeletedState', { id: user.id, isDeleted: true });
	}
}
