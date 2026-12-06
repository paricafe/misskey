/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import type { FollowingsRepository, UsersRepository } from '@/models/_.js';
import type { MiUser } from '@/models/User.js';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { SystemWebhookService } from '@/core/SystemWebhookService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';

@Injectable()
export class UserService {
	constructor(
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		@Inject(DI.followingsRepository) private followingsRepository: FollowingsRepository,
		private systemWebhookService: SystemWebhookService,
		private userEntityService: UserEntityService,
	) {}

	@bindThis
	public async updateLastActiveDate(user: MiUser): Promise<void> {
		if (!user.isHibernated) {
			this.usersRepository.update(user.id, { lastActiveDate: new Date() });
			return;
		}
		const result = await this.usersRepository.createQueryBuilder().update()
			.set({ lastActiveDate: new Date() })
			.where('id = :id', { id: user.id })
			.returning('*')
			.execute()
			.then(r => r.raw[0]);
		if (result.isHibernated) {
			this.usersRepository.update(user.id, { isHibernated: false });
			this.followingsRepository.update({ followerId: user.id }, { isFollowerHibernated: false });
		}
	}

	@bindThis
	public async notifySystemWebhook(user: MiUser, type: 'userCreated') {
		return this.systemWebhookService.enqueueSystemWebhook(type, await this.userEntityService.pack(user, null, { schema: 'UserLite' }));
	}
}
