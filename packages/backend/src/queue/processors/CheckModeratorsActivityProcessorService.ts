/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { In } from 'typeorm';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { MetaService } from '@/core/MetaService.js';
import { RoleService } from '@/core/RoleService.js';
import { EmailService } from '@/core/email/EmailService.js';
import { MiUser, type UserProfilesRepository } from '@/models/_.js';
import { DI } from '@/di-symbols.js';
import { SystemWebhookService } from '@/core/SystemWebhookService.js';
import { AnnouncementService } from '@/core/AnnouncementService.js';
import { QueueLoggerService } from '../QueueLoggerService.js';

const LIMIT_DAYS = 7;
const WARNING_DAYS = 2;
const WARNING_INTERVAL_HOURS = 6;
const HOUR_MS = 1000 * 60 * 60;
const DAY_MS = HOUR_MS * 24;

export type ModeratorInactivityRemainingTime = { time: number; asHours: number; asDays: number };
export type ModeratorInactivityEvaluationResult = {
	isModeratorsInactive: boolean;
	inactiveModerators: MiUser[];
	remainingTime: ModeratorInactivityRemainingTime;
};

function buildModMail(subject: string, en: string[], ja: string[]) {
	const lines = ['To Moderators,', '', ...en, '', '---------------', '', 'To モデレーター各位', '', ...ja, ''];
	return { subject, html: lines.join('<br>'), text: lines.join('\n') };
}

const inactivityText = (t: ModeratorInactivityRemainingTime) => ({
	en: t.asDays === 0 ? `${t.asHours} hours` : `${t.asDays} days`,
	ja: t.asDays === 0 ? `${t.asHours} 時間` : `${t.asDays} 日間`,
});

@Injectable()
export class CheckModeratorsActivityProcessorService {
	private logger: Logger;

	constructor(
		@Inject(DI.userProfilesRepository) private userProfilesRepository: UserProfilesRepository,
		private metaService: MetaService,
		private roleService: RoleService,
		private emailService: EmailService,
		private announcementService: AnnouncementService,
		private systemWebhookService: SystemWebhookService,
		private queueLoggerService: QueueLoggerService,
	) {
		this.logger = this.queueLoggerService.logger.createSubLogger('check-moderators-activity');
	}

	@bindThis
	public async process(): Promise<void> {
		this.logger.info('start.');
		const meta = await this.metaService.fetch(false);
		if (meta.disableRegistration) {
			this.logger.info('is already invitation only.');
		} else {
			const res = await this.evaluateModeratorsInactiveDays();
			if (res.isModeratorsInactive) {
				this.logger.warn(`The moderator has been inactive for ${LIMIT_DAYS} days. We will move to invitation only.`);
				await this.metaService.update({ disableRegistration: true });
				await this.notifyChangeToInvitationOnly();
			} else if (res.remainingTime.asDays <= WARNING_DAYS) {
				this.logger.warn(`A moderator has been inactive for a period of time. If you are inactive for an additional ${inactivityText(res.remainingTime).en}, it will switch to invitation only.`);
				if (res.remainingTime.asHours % WARNING_INTERVAL_HOURS === 0) await this.notifyInactiveModeratorsWarning(res.remainingTime);
			}
		}
		this.logger.succ('finish.');
	}

	@bindThis
	public async evaluateModeratorsInactiveDays(): Promise<ModeratorInactivityEvaluationResult> {
		const cutoff = new Date();
		cutoff.setDate(cutoff.getDate() - LIMIT_DAYS);
		const moderators = (await this.fetchModerators()).filter((u): u is MiUser & { lastActiveDate: Date } => u.lastActiveDate != null);
		const inactiveModerators = moderators.filter(u => u.lastActiveDate.getTime() < cutoff.getTime());
		const remainingTime = Math.max(...moderators.map(u => u.lastActiveDate.getTime())) - cutoff.getTime();
		return {
			isModeratorsInactive: inactiveModerators.length === moderators.length,
			inactiveModerators,
			remainingTime: { time: remainingTime, asHours: Math.floor(remainingTime / HOUR_MS), asDays: Math.floor(remainingTime / DAY_MS) },
		};
	}

	private async notifyModerators(
		mail: { subject: string; html: string; text: string },
		announce: boolean,
	) {
		const moderators = await this.fetchModerators();
		const profiles = new Map((await this.userProfilesRepository.findBy({ userId: In(moderators.map(m => m.id)) })).map(p => [p.userId, p]));
		for (const m of moderators) {
			if (announce) this.announcementService.create({ title: mail.subject, text: mail.text, forExistingUsers: true, needConfirmationToRead: true, userId: m.id });
			const p = profiles.get(m.id);
			if (p?.email && p.emailVerified) this.emailService.sendEmail(p.email, mail.subject, mail.html, mail.text);
		}
	}

	@bindThis
	public async notifyInactiveModeratorsWarning(remainingTime: ModeratorInactivityRemainingTime) {
		const v = inactivityText(remainingTime);
		await this.notifyModerators(
			buildModMail(
				'Moderator Inactivity Warning / モデレーター不在の通知',
				[
					`A moderator has been inactive for a period of time. If there are ${v.en} of inactivity left, it will switch to invitation only.`,
					'If you do not wish to move to invitation only, you must log into Misskey and update your last active date and time.',
				],
				[
					`モデレーターが一定期間活動していないようです。あと${v.ja}活動していない状態が続くと招待制に切り替わります。`,
					'招待制に切り替わることを望まない場合は、Misskeyにログインして最終アクティブ日時を更新してください。',
				],
			),
			false,
		);
		return this.systemWebhookService.enqueueSystemWebhook('inactiveModeratorsWarning', { remainingTime });
	}

	@bindThis
	public async notifyChangeToInvitationOnly() {
		await this.notifyModerators(
			buildModMail(
				'Change to Invitation-Only / 招待制に変更されました',
				[
					`Changed to invitation only because no moderator activity was detected for ${LIMIT_DAYS} days.`,
					'To cancel the invitation only, you need to access the control panel.',
				],
				[
					`モデレーターの活動が${LIMIT_DAYS}日間検出されなかったため、招待制に変更されました。`,
					'招待制を解除するには、コントロールパネルにアクセスする必要があります。',
				],
			),
			true,
		);
		return this.systemWebhookService.enqueueSystemWebhook('inactiveModeratorsInvitationOnlyChanged', {});
	}

	@bindThis
	private async fetchModerators() {
		return this.roleService.getModerators({ includeAdmins: true, includeRoot: true, excludeExpire: true });
	}
}
