/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { Brackets, In, IsNull, Not } from 'typeorm';
import * as Redis from 'ioredis';
import sanitizeHtml from 'sanitize-html';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { GlobalEventService, type GlobalEvents } from '@/core/GlobalEventService.js';
import { subscribeInternalEvent } from '@/misc/redis-pubsub-bus.js';
import type { AbuseReportNotificationRecipientRepository, MiAbuseReportNotificationRecipient, MiAbuseUserReport, MiMeta, MiUser } from '@/models/_.js';
import { EmailService } from '@/core/email/EmailService.js';
import { RoleService } from '@/core/RoleService.js';
import { RecipientMethod } from '@/models/moderation-models.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { SystemWebhookService } from '@/core/SystemWebhookService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { IdService } from './IdService.js';

type RecipientFields = {
	isActive: MiAbuseReportNotificationRecipient['isActive'];
	name: MiAbuseReportNotificationRecipient['name'];
	method: MiAbuseReportNotificationRecipient['method'];
	userId: MiAbuseReportNotificationRecipient['userId'];
	systemWebhookId: MiAbuseReportNotificationRecipient['systemWebhookId'];
};

@Injectable()
export class AbuseReportNotificationService implements OnApplicationShutdown {
	private unsubscribeInternal?: () => void;

	constructor(
		@Inject(DI.meta) private meta: MiMeta,
		@Inject(DI.abuseReportNotificationRecipientRepository) private abuseReportNotificationRecipientRepository: AbuseReportNotificationRecipientRepository,
		@Inject(DI.redisForSub) private redisForSub: Redis.Redis,
		private idService: IdService,
		private roleService: RoleService,
		private systemWebhookService: SystemWebhookService,
		private emailService: EmailService,
		private moderationLogService: ModerationLogService,
		private globalEventService: GlobalEventService,
		private userEntityService: UserEntityService,
	) {
		this.unsubscribeInternal = subscribeInternalEvent(this.redisForSub, this.onInternalEvent);
	}

	@bindThis
	public async notifyAdminStream(abuseReports: MiAbuseUserReport[]) {
		if (abuseReports.length === 0) return;
		const moderatorIds = await this.roleService.getModeratorIds({ includeAdmins: true, excludeExpire: true });
		for (const moderatorId of moderatorIds) {
			for (const r of abuseReports) {
				this.globalEventService.publishAdminStream(moderatorId, 'newAbuseUserReport', {
					id: r.id, targetUserId: r.targetUserId, reporterId: r.reporterId, comment: r.comment,
				});
			}
		}
	}

	@bindThis
	public async notifyMail(abuseReports: MiAbuseUserReport[]) {
		if (abuseReports.length === 0) return;
		const addrs = (await this.fetchEMailRecipients())
			.filter(it => it.isActive && it.userProfile?.emailVerified)
			.map(it => it.userProfile?.email).filter(x => x != null);
		if (this.meta.email) addrs.push(this.meta.email);
		for (const addr of addrs) {
			await Promise.all(abuseReports.map(it => {
				const clean = sanitizeHtml(it.comment);
				return this.emailService.sendEmail(addr, 'New Abuse Report', clean, clean);
			}));
		}
	}

	@bindThis
	public async notifySystemWebhook(abuseReports: MiAbuseUserReport[], type: 'abuseReport' | 'abuseReportResolved') {
		if (abuseReports.length === 0) return;
		const userRefs = [...new Set(abuseReports.flatMap(r => [r.reporter ?? r.reporterId, r.targetUser ?? r.targetUserId, r.assignee ?? r.assigneeId]).filter(x => x != null))];
		const usersMap = new Map((await this.userEntityService.packMany(userRefs, null, { schema: 'UserLite' })).map(u => [u.id, u]));
		const excludes = (await this.fetchWebhookRecipients()).filter(r => !r.isActive).map(r => r.systemWebhookId).filter(x => x != null);
		return Promise.all(abuseReports.map(r => this.systemWebhookService.enqueueSystemWebhook(type, {
			...r,
			reporter: usersMap.get(r.reporterId) ?? null,
			targetUser: usersMap.get(r.targetUserId) ?? null,
			assignee: r.assigneeId ? (usersMap.get(r.assigneeId) ?? null) : null,
		}, { excludes })));
	}

	@bindThis
	public async fetchRecipients(
		params?: { ids?: MiAbuseReportNotificationRecipient['id'][]; method?: RecipientMethod[] },
		opts?: { removeUnauthorized?: boolean; joinUser?: boolean; joinSystemWebhook?: boolean },
	): Promise<MiAbuseReportNotificationRecipient[]> {
		const query = this.abuseReportNotificationRecipientRepository.createQueryBuilder('recipient');
		if (opts?.joinUser) {
			query.innerJoinAndSelect('user', 'user', 'recipient.userId = user.id');
			query.innerJoinAndSelect('recipient.userProfile', 'userProfile');
		}
		if (opts?.joinSystemWebhook) query.innerJoinAndSelect('recipient.systemWebhook', 'systemWebhook');
		if (params?.ids) query.andWhere({ id: In(params.ids) });
		if (params?.method) {
			query.andWhere(new Brackets(qb => {
				if (params.method?.includes('email')) qb.orWhere({ method: 'email', userId: Not(IsNull()) });
				if (params.method?.includes('webhook')) qb.orWhere({ method: 'webhook', userId: IsNull() });
			}));
		}
		const recipients = await query.getMany();
		if (recipients.length === 0) return [];
		return (opts?.removeUnauthorized ?? true) ? this.removeUnauthorizedRecipientUsers(recipients) : recipients;
	}

	@bindThis
	public async fetchEMailRecipients(opts?: { removeUnauthorized?: boolean }): Promise<MiAbuseReportNotificationRecipient[]> {
		return this.fetchRecipients({ method: ['email'] }, { joinUser: true, ...opts });
	}

	@bindThis
	public fetchWebhookRecipients(): Promise<MiAbuseReportNotificationRecipient[]> {
		return this.fetchRecipients({ method: ['webhook'] }, { joinSystemWebhook: true });
	}

	@bindThis
	public async createRecipient(params: RecipientFields, updater: MiUser): Promise<MiAbuseReportNotificationRecipient> {
		const id = this.idService.gen();
		await this.abuseReportNotificationRecipientRepository.insert({ ...params, id });
		const created = await this.abuseReportNotificationRecipientRepository.findOneByOrFail({ id });
		this.moderationLogService.log(updater, 'createAbuseReportNotificationRecipient', { recipientId: id, recipient: created });
		return created;
	}

	@bindThis
	public async updateRecipient(params: RecipientFields & { id: MiAbuseReportNotificationRecipient['id'] }, updater: MiUser): Promise<MiAbuseReportNotificationRecipient> {
		const before = await this.abuseReportNotificationRecipientRepository.findOneByOrFail({ id: params.id });
		const { id, ...fields } = params;
		await this.abuseReportNotificationRecipientRepository.update(id, { ...fields, updatedAt: new Date() });
		const after = await this.abuseReportNotificationRecipientRepository.findOneByOrFail({ id });
		this.moderationLogService.log(updater, 'updateAbuseReportNotificationRecipient', { recipientId: id, before, after });
		return after;
	}

	@bindThis
	public async deleteRecipient(id: MiAbuseReportNotificationRecipient['id'], updater: MiUser) {
		const recipient = await this.abuseReportNotificationRecipientRepository.findBy({ id });
		await this.abuseReportNotificationRecipientRepository.delete(id);
		this.moderationLogService.log(updater, 'deleteAbuseReportNotificationRecipient', { recipientId: id, recipient });
	}

	@bindThis
	private async removeUnauthorizedRecipientUsers(recipients: MiAbuseReportNotificationRecipient[]): Promise<MiAbuseReportNotificationRecipient[]> {
		const userRecipients = recipients.filter(it => it.userId !== null);
		if (userRecipients.length === 0) return recipients;
		const authorizedIds = new Set(await this.roleService.getModeratorIds({ includeAdmins: true, excludeExpire: true }));
		const authorized: MiAbuseReportNotificationRecipient[] = [];
		const unauthorizedIds: MiAbuseReportNotificationRecipient['id'][] = [];
		for (const r of userRecipients) {
			if (r.userId != null && authorizedIds.has(r.userId)) authorized.push(r);
			else unauthorizedIds.push(r.id);
		}
		if (unauthorizedIds.length > 0) await this.abuseReportNotificationRecipientRepository.delete(unauthorizedIds);
		return [...recipients.filter(it => it.userId === null), ...authorized].sort((a, b) => a.id.localeCompare(b.id));
	}

	@bindThis
	private async onInternalEvent(event: GlobalEvents['internal']['payload']): Promise<void> {
		if (event.type === 'roleUpdated' || event.type === 'roleDeleted' || event.type === 'userRoleUnassigned') {
			process.nextTick(async () => {
				await this.removeUnauthorizedRecipientUsers(await this.abuseReportNotificationRecipientRepository.findBy({ userId: Not(IsNull()) }));
			});
		}
	}

	@bindThis
	public dispose(): void {
		this.unsubscribeInternal?.();
		this.unsubscribeInternal = undefined;
	}

	@bindThis
	public onApplicationShutdown(): void {
		this.dispose();
	}
}
