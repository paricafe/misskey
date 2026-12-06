/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { Brackets, In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';
import { DEFAULT_POLICIES, RoleService } from '@/core/RoleService.js';
import { UtilityService } from '@/core/UtilityService.js';
import { awaitAll } from '@/misc/prelude/await-all.js';
import type { Packed } from '@/misc/json-schema.js';
import type {
	AbuseReportNotificationRecipientRepository,
	AbuseUserReportsRepository,
	AnnouncementReadsRepository,
	AnnouncementsRepository,
	EmojisRepository,
	MiAbuseReportNotificationRecipient,
	MiAnnouncement,
	MiMeta,
	MiRole,
	MiSystemWebhook,
	ModerationLogsRepository,
	RoleAssignmentsRepository,
	RolesRepository,
	SystemWebhooksRepository,
} from '@/models/_.js';
import type { MiAbuseUserReport } from '@/models/AbuseUserReport.js';
import type { MiEmoji } from '@/models/Emoji.js';
import type { MiInstance } from '@/models/Instance.js';
import type { MiModerationLog } from '@/models/ModerationLog.js';
import type { MiUser } from '@/models/User.js';
import { UserEntityService } from './UserEntityService.js';
import { indexBy, isoIdDate, loadEntity, packUsersToMap, resolveEntitiesById } from './entity-helpers.js';

@Injectable()
export class AbuseUserReportEntityService {
	constructor(
		@Inject(DI.abuseUserReportsRepository)
		private abuseUserReportsRepository: AbuseUserReportsRepository,
		private userEntityService: UserEntityService,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(
		src: MiAbuseUserReport['id'] | MiAbuseUserReport,
		hint?: {
			packedReporter?: Packed<'UserDetailedNotMe'>;
			packedTargetUser?: Packed<'UserDetailedNotMe'>;
			packedAssignee?: Packed<'UserDetailedNotMe'>;
		},
	) {
		const report = await loadEntity(this.abuseUserReportsRepository, src);
		return awaitAll({
			id: report.id,
			createdAt: isoIdDate(this.idService, report.id),
			comment: report.comment,
			resolved: report.resolved,
			reporterId: report.reporterId,
			targetUserId: report.targetUserId,
			assigneeId: report.assigneeId,
			reporter: hint?.packedReporter ?? this.userEntityService.pack(report.reporter ?? report.reporterId, null, { schema: 'UserDetailedNotMe' }),
			targetUser: hint?.packedTargetUser ?? this.userEntityService.pack(report.targetUser ?? report.targetUserId, null, { schema: 'UserDetailedNotMe' }),
			assignee: report.assigneeId ? hint?.packedAssignee ?? this.userEntityService.pack(report.assignee ?? report.assigneeId, null, { schema: 'UserDetailedNotMe' }) : null,
			forwarded: report.forwarded,
			resolvedAs: report.resolvedAs,
			moderationNote: report.moderationNote,
		});
	}

	@bindThis
	public async packMany(reports: MiAbuseUserReport[]) {
		const userMap = await packUsersToMap(
			this.userEntityService,
			reports.flatMap(r => [r.reporter ?? r.reporterId, r.targetUser ?? r.targetUserId, r.assignee ?? r.assigneeId]),
			null,
			{ schema: 'UserDetailedNotMe' },
		);
		return Promise.all(reports.map(r => this.pack(r, {
			packedReporter: userMap.get(r.reporterId),
			packedTargetUser: userMap.get(r.targetUserId),
			packedAssignee: r.assigneeId != null ? userMap.get(r.assigneeId) : undefined,
		})));
	}
}

@Injectable()
export class SystemWebhookEntityService {
	constructor(
		@Inject(DI.systemWebhooksRepository)
		private systemWebhooksRepository: SystemWebhooksRepository,
	) {}

	@bindThis
	public async pack(
		src: MiSystemWebhook['id'] | MiSystemWebhook,
		opts?: { webhooks: Map<string, MiSystemWebhook> },
	): Promise<Packed<'SystemWebhook'>> {
		const webhook = typeof src === 'object'
			? src
			: opts?.webhooks.get(src) ?? await this.systemWebhooksRepository.findOneByOrFail({ id: src });
		return {
			id: webhook.id,
			isActive: webhook.isActive,
			updatedAt: webhook.updatedAt.toISOString(),
			latestSentAt: webhook.latestSentAt?.toISOString() ?? null,
			latestStatus: webhook.latestStatus,
			name: webhook.name,
			on: webhook.on,
			url: webhook.url,
			secret: webhook.secret,
		};
	}

	@bindThis
	public async packMany(src: MiSystemWebhook['id'][] | MiSystemWebhook[]): Promise<Packed<'SystemWebhook'>[]> {
		const webhooks = await resolveEntitiesById(this.systemWebhooksRepository, src);
		if (webhooks.length === 0) return [];
		const webhookMap = indexBy(webhooks, x => x.id);
		return Promise.all(webhooks.map(x => this.pack(x, { webhooks: webhookMap })))
			.then(it => it.sort((a, b) => a.id.localeCompare(b.id)));
	}
}

@Injectable()
export class AbuseReportNotificationRecipientEntityService {
	constructor(
		@Inject(DI.abuseReportNotificationRecipientRepository)
		private abuseReportNotificationRecipientRepository: AbuseReportNotificationRecipientRepository,
		private userEntityService: UserEntityService,
		private systemWebhookEntityService: SystemWebhookEntityService,
	) {}

	@bindThis
	public async pack(
		src: MiAbuseReportNotificationRecipient['id'] | MiAbuseReportNotificationRecipient,
		opts?: { users: Map<string, Packed<'UserLite'>>; webhooks: Map<string, Packed<'SystemWebhook'>> },
	): Promise<Packed<'AbuseReportNotificationRecipient'>> {
		const recipient = await loadEntity(this.abuseReportNotificationRecipientRepository, src);
		const user = recipient.userId
			? (opts?.users.get(recipient.userId) ?? await this.userEntityService.pack<'UserLite'>(recipient.userId))
			: undefined;
		const webhook = recipient.systemWebhookId
			? (opts?.webhooks.get(recipient.systemWebhookId) ?? await this.systemWebhookEntityService.pack(recipient.systemWebhookId))
			: undefined;
		return {
			id: recipient.id,
			isActive: recipient.isActive,
			updatedAt: recipient.updatedAt.toISOString(),
			name: recipient.name,
			method: recipient.method,
			userId: recipient.userId ?? undefined,
			user,
			systemWebhookId: recipient.systemWebhookId ?? undefined,
			systemWebhook: webhook,
		};
	}

	@bindThis
	public async packMany(
		src: MiAbuseReportNotificationRecipient['id'][] | MiAbuseReportNotificationRecipient[],
	): Promise<Packed<'AbuseReportNotificationRecipient'>[]> {
		const objs = await resolveEntitiesById(this.abuseReportNotificationRecipientRepository, src);
		if (objs.length === 0) return [];
		const userIds = objs.map(it => it.userId).filter((id): id is string => id != null);
		const webhookIds = objs.map(it => it.systemWebhookId).filter((id): id is string => id != null);
		const [users, webhooks] = await Promise.all([
			packUsersToMap(this.userEntityService, userIds),
			webhookIds.length > 0 ? this.systemWebhookEntityService.packMany(webhookIds).then(xs => indexBy(xs, x => x.id)) : new Map<string, Packed<'SystemWebhook'>>(),
		]);
		return Promise.all(objs.map(x => this.pack(x, { users, webhooks })))
			.then(it => it.sort((a, b) => a.id.localeCompare(b.id)));
	}
}

@Injectable()
export class AnnouncementEntityService {
	constructor(
		@Inject(DI.announcementsRepository)
		private announcementsRepository: AnnouncementsRepository,
		@Inject(DI.announcementReadsRepository)
		private announcementReadsRepository: AnnouncementReadsRepository,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(
		src: MiAnnouncement['id'] | (MiAnnouncement & { isRead?: boolean | null }),
		me?: { id: MiUser['id'] } | null,
	): Promise<Packed<'Announcement'>> {
		const announcement: MiAnnouncement & { isRead?: boolean | null } = await loadEntity(this.announcementsRepository, src);
		if (me && announcement.isRead === undefined) {
			announcement.isRead = await this.announcementReadsRepository
				.countBy({ announcementId: announcement.id, userId: me.id })
				.then(count => count > 0);
		}
		return {
			id: announcement.id,
			createdAt: isoIdDate(this.idService, announcement.id),
			updatedAt: announcement.updatedAt?.toISOString() ?? null,
			title: announcement.title,
			text: announcement.text,
			imageUrl: announcement.imageUrl,
			icon: announcement.icon,
			display: announcement.display,
			forYou: announcement.userId === me?.id,
			needConfirmationToRead: announcement.needConfirmationToRead,
			silence: announcement.silence,
			isRead: announcement.isRead !== null ? announcement.isRead : undefined,
		};
	}

	@bindThis
	public async packMany(
		announcements: (MiAnnouncement['id'] | (MiAnnouncement & { isRead?: boolean | null }) | MiAnnouncement)[],
		me?: { id: MiUser['id'] } | null,
	): Promise<Packed<'Announcement'>[]> {
		return (await Promise.allSettled(announcements.map(x => this.pack(x, me))))
			.filter((r): r is PromiseFulfilledResult<Packed<'Announcement'>> => r.status === 'fulfilled')
			.map(r => r.value);
	}
}

@Injectable()
export class InstanceEntityService {
	constructor(
		@Inject(DI.meta)
		private meta: MiMeta,
		private roleService: RoleService,
		private utilityService: UtilityService,
	) {}

	@bindThis
	public async pack(instance: MiInstance, me?: { id: MiUser['id'] } | null): Promise<Packed<'FederationInstance'>> {
		const iAmModerator = me ? await this.roleService.isModerator(me as MiUser) : false;
		const softwareSuspended = this.utilityService.isDeliverSuspendedSoftware(instance);
		return {
			id: instance.id,
			firstRetrievedAt: instance.firstRetrievedAt.toISOString(),
			host: instance.host,
			usersCount: instance.usersCount,
			notesCount: instance.notesCount,
			followingCount: instance.followingCount,
			followersCount: instance.followersCount,
			isNotResponding: instance.isNotResponding,
			isSuspended: instance.suspensionState !== 'none' || Boolean(softwareSuspended),
			suspensionState: instance.suspensionState === 'none' && softwareSuspended ? 'softwareSuspended' : instance.suspensionState,
			isBlocked: this.utilityService.isBlockedHost(this.meta.blockedHosts, instance.host),
			softwareName: instance.softwareName,
			softwareVersion: instance.softwareVersion,
			openRegistrations: instance.openRegistrations,
			name: instance.name,
			description: instance.description,
			maintainerName: instance.maintainerName,
			maintainerEmail: instance.maintainerEmail,
			isSilenced: this.utilityService.isSilencedHost(this.meta.silencedHosts, instance.host),
			isMediaSilenced: this.utilityService.isMediaSilencedHost(this.meta.mediaSilencedHosts, instance.host),
			iconUrl: instance.iconUrl,
			faviconUrl: instance.faviconUrl,
			themeColor: instance.themeColor,
			infoUpdatedAt: instance.infoUpdatedAt ? instance.infoUpdatedAt.toISOString() : null,
			latestRequestReceivedAt: instance.latestRequestReceivedAt ? instance.latestRequestReceivedAt.toISOString() : null,
			moderationNote: iAmModerator ? instance.moderationNote : null,
		};
	}

	@bindThis
	public packMany(instances: MiInstance[], me?: { id: MiUser['id'] } | null) {
		return Promise.all(instances.map(x => this.pack(x, me)));
	}
}

@Injectable()
export class ModerationLogEntityService {
	constructor(
		@Inject(DI.moderationLogsRepository)
		private moderationLogsRepository: ModerationLogsRepository,
		private userEntityService: UserEntityService,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(src: MiModerationLog['id'] | MiModerationLog, hint?: { packedUser?: Packed<'UserDetailedNotMe'> }) {
		const log = await loadEntity(this.moderationLogsRepository, src);
		return awaitAll({
			id: log.id,
			createdAt: isoIdDate(this.idService, log.id),
			type: log.type,
			info: log.info,
			userId: log.userId,
			user: hint?.packedUser ?? this.userEntityService.pack(log.user ?? log.userId, null, { schema: 'UserDetailedNotMe' }),
		});
	}

	@bindThis
	public async packMany(reports: MiModerationLog[]) {
		const userMap = await packUsersToMap(this.userEntityService, reports.map(r => r.user ?? r.userId), null, { schema: 'UserDetailedNotMe' });
		return Promise.all(reports.map(r => this.pack(r, { packedUser: userMap.get(r.userId) })));
	}
}

@Injectable()
export class RoleEntityService {
	constructor(
		@Inject(DI.rolesRepository)
		private rolesRepository: RolesRepository,
		@Inject(DI.roleAssignmentsRepository)
		private roleAssignmentsRepository: RoleAssignmentsRepository,
		private idService: IdService,
	) {}

	@bindThis
	public async pack(src: MiRole['id'] | MiRole, _me?: { id: MiUser['id'] } | null): Promise<Packed<'Role'>> {
		const role = await loadEntity(this.rolesRepository, src);
		const assignedCount = await this.roleAssignmentsRepository.createQueryBuilder('assign')
			.where('assign.roleId = :roleId', { roleId: role.id })
			.andWhere(new Brackets(qb => qb.where('assign.expiresAt IS NULL').orWhere('assign.expiresAt > :now', { now: new Date() })))
			.getCount();
		const policies = { ...role.policies };
		for (const [k, v] of Object.entries(DEFAULT_POLICIES)) {
			if (policies[k] == null) policies[k] = { useDefault: true, priority: 0, value: v };
		}
		return awaitAll({
			id: role.id,
			createdAt: isoIdDate(this.idService, role.id),
			updatedAt: role.updatedAt.toISOString(),
			name: role.name,
			description: role.description,
			color: role.color,
			iconUrl: role.iconUrl,
			target: role.target,
			condFormula: role.condFormula,
			isPublic: role.isPublic,
			isAdministrator: role.isAdministrator,
			isModerator: role.isModerator,
			isExplorable: role.isExplorable,
			asBadge: role.asBadge,
			preserveAssignmentOnMoveAccount: role.preserveAssignmentOnMoveAccount,
			canEditMembersByModerator: role.canEditMembersByModerator,
			displayOrder: role.displayOrder,
			policies,
			usersCount: assignedCount,
		});
	}

	@bindThis
	public packMany(roles: (MiRole['id'] | MiRole)[], me: { id: MiUser['id'] }) {
		return Promise.all(roles.map(x => this.pack(x, me)));
	}
}

@Injectable()
export class EmojiEntityService {
	constructor(
		@Inject(DI.emojisRepository)
		private emojisRepository: EmojisRepository,
		@Inject(DI.rolesRepository)
		private rolesRepository: RolesRepository,
	) {}

	@bindThis
	public async packSimple(src: MiEmoji['id'] | MiEmoji): Promise<Packed<'EmojiSimple'>> {
		const emoji = await loadEntity(this.emojisRepository, src);
		return {
			aliases: emoji.aliases,
			name: emoji.name,
			category: emoji.category,
			url: emoji.publicUrl || emoji.originalUrl,
			localOnly: emoji.localOnly ? true : undefined,
			isSensitive: emoji.isSensitive ? true : undefined,
			roleIdsThatCanBeUsedThisEmojiAsReaction: emoji.roleIdsThatCanBeUsedThisEmojiAsReaction.length > 0 ? emoji.roleIdsThatCanBeUsedThisEmojiAsReaction : undefined,
		};
	}

	@bindThis
	public packSimpleMany(emojis: (MiEmoji['id'] | MiEmoji)[]) {
		return Promise.all(emojis.map(x => this.packSimple(x)));
	}

	@bindThis
	public async packDetailed(src: MiEmoji['id'] | MiEmoji): Promise<Packed<'EmojiDetailed'>> {
		const emoji = await loadEntity(this.emojisRepository, src);
		return {
			id: emoji.id,
			aliases: emoji.aliases,
			name: emoji.name,
			category: emoji.category,
			host: emoji.host,
			url: emoji.publicUrl || emoji.originalUrl,
			license: emoji.license,
			isSensitive: emoji.isSensitive,
			localOnly: emoji.localOnly,
			roleIdsThatCanBeUsedThisEmojiAsReaction: emoji.roleIdsThatCanBeUsedThisEmojiAsReaction,
		};
	}

	@bindThis
	public packDetailedMany(emojis: (MiEmoji['id'] | MiEmoji)[]): Promise<Packed<'EmojiDetailed'>[]> {
		return Promise.all(emojis.map(x => this.packDetailed(x)));
	}

	@bindThis
	public async packDetailedAdmin(src: MiEmoji['id'] | MiEmoji, hint?: { roles?: Map<MiRole['id'], MiRole> }): Promise<Packed<'EmojiDetailedAdmin'>> {
		const emoji = await loadEntity(this.emojisRepository, src);
		const roles: MiRole[] = [];
		const roleIds = emoji.roleIdsThatCanBeUsedThisEmojiAsReaction;
		if (roleIds.length > 0) {
			if (hint?.roles) {
				for (const id of roleIds) {
					const role = hint.roles.get(id);
					if (role) roles.push(role);
				}
			} else {
				roles.push(...await this.rolesRepository.findBy({ id: In(roleIds) }));
			}
			roles.sort((a, b) => (a.displayOrder !== b.displayOrder ? b.displayOrder - a.displayOrder : a.id.localeCompare(b.id)));
		}
		return {
			id: emoji.id,
			updatedAt: emoji.updatedAt?.toISOString() ?? null,
			name: emoji.name,
			host: emoji.host,
			uri: emoji.uri,
			type: emoji.type,
			aliases: emoji.aliases,
			category: emoji.category,
			publicUrl: emoji.publicUrl,
			originalUrl: emoji.originalUrl,
			license: emoji.license,
			localOnly: emoji.localOnly,
			isSensitive: emoji.isSensitive,
			roleIdsThatCanBeUsedThisEmojiAsReaction: roles.map(it => ({ id: it.id, name: it.name })),
		};
	}

	@bindThis
	public async packDetailedAdminMany(
		emojis: MiEmoji['id'][] | MiEmoji[],
		hint?: { roles?: Map<MiRole['id'], MiRole> },
	): Promise<Packed<'EmojiDetailedAdmin'>[]> {
		const emojiEntities = await resolveEntitiesById(this.emojisRepository, emojis);
		let hintRoles = hint?.roles;
		if (!hintRoles) {
			const roleIds = [...new Set(emojiEntities.flatMap(x => x.roleIdsThatCanBeUsedThisEmojiAsReaction))];
			const roles = roleIds.length > 0 ? await this.rolesRepository.findBy({ id: In(roleIds) }) : [];
			hintRoles = indexBy(roles, x => x.id);
		}
		return Promise.all(emojiEntities.map(x => this.packDetailedAdmin(x, { roles: hintRoles })));
	}
}

export const MODERATION_ENTITY_SERVICES = [
	AbuseUserReportEntityService,
	SystemWebhookEntityService,
	AbuseReportNotificationRecipientEntityService,
	AnnouncementEntityService,
	InstanceEntityService,
	ModerationLogEntityService,
	RoleEntityService,
	EmojiEntityService,
] as const;
