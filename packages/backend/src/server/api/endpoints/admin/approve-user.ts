/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { IsNull } from 'typeorm';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { UserProfilesRepository, UsersRepository } from '@/models/_.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { DI } from '@/di-symbols.js';
import { EmailService } from '@/core/EmailService.js';
import type { Config } from '@/config.js';

export const meta = {
	tags: ['admin'],

	requireCredential: true,
	requireModerator: true,
	kind: 'write:admin:approve-user',

	errors: {
		noSuchUser: {
			message: 'No such user.',
			code: 'NO_SUCH_USER',
			id: '19864b34-80e8-4a3b-9564-230624044dd4',
		},
	},
} as const;

export const paramDef = {
	type: 'object',
	properties: {
		userId: { type: 'string', format: 'misskey:id' },
	},
	required: ['userId'],
} as const;

@Injectable()
export default class extends Endpoint<typeof meta, typeof paramDef> { // eslint-disable-line import/no-default-export
	constructor(
		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.userProfilesRepository)
		private userProfilesRepository: UserProfilesRepository,

		private moderationLogService: ModerationLogService,
		private emailService: EmailService,

		@Inject(DI.config)
		private config?: Config,
	) {
			super(meta, paramDef, async (ps, me) => {
			const user = await this.usersRepository.findOneBy({ id: ps.userId });

			if (user == null || user.isDeleted || user.host != null || user.isSuspended) {
				throw new ApiError(meta.errors.noSuchUser);
			}

			const result = await this.usersRepository.update({
				id: user.id,
				host: IsNull(),
				isDeleted: false,
				isSuspended: false,
				approved: false,
			}, {
				approved: true,
			});

			if (result?.affected === 0) {
				const latest = await this.usersRepository.findOneBy({ id: user.id });
				if (latest?.approved && !latest.isDeleted) {
					return;
				}
				throw new ApiError(meta.errors.noSuchUser);
			}

			const profile = await this.userProfilesRepository.findOneBy({ userId: ps.userId });

			if (profile?.email) {
				const loginUrl = this.config?.url;
				const htmlBody = loginUrl
					? `Your account has been approved. You can now sign in at <a href="${loginUrl}">${loginUrl}</a>.`
					: 'Your account has been approved. You can now sign in and enjoy socializing.';
				const textBody = loginUrl
					? `Your account has been approved. You can now sign in at ${loginUrl}.`
					: 'Your account has been approved. You can now sign in and enjoy socializing.';
				void Promise.resolve(this.emailService.sendEmail(
					profile.email,
					'Account Approved',
					htmlBody,
					textBody,
					{ showEmailSettingFooter: false },
				)).catch(() => {});
			}

			void Promise.resolve(this.moderationLogService.log(me, 'approve', {
				userId: user.id,
				userUsername: user.username,
				userHost: user.host,
			})).catch(() => {});
		});
	}
}
