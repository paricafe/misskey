/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { Brackets, EntityNotFoundError, IsNull, Not } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { MiUser } from '@/models/User.js';
import type { AnnouncementReadsRepository, AnnouncementsRepository, MiAnnouncement, MiAnnouncementRead, UsersRepository } from '@/models/_.js';
import { bindThis } from '@/decorators.js';
import { Packed } from '@/misc/json-schema.js';
import { IdService } from '@/core/IdService.js';
import { AnnouncementEntityService } from '@/core/entities/moderation-entities.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { QueueService } from '@/core/QueueService.js';

@Injectable()
export class AnnouncementService implements OnModuleInit {
	constructor(
		@Inject(DI.announcementsRepository) private announcementsRepository: AnnouncementsRepository,
		@Inject(DI.announcementReadsRepository) private announcementReadsRepository: AnnouncementReadsRepository,
		@Inject(DI.usersRepository) private usersRepository: UsersRepository,
		private idService: IdService,
		private globalEventService: GlobalEventService,
		private moderationLogService: ModerationLogService,
		private announcementEntityService: AnnouncementEntityService,
		private queueService: QueueService,
	) {}

	@bindThis
	public async onModuleInit(): Promise<void> {
		const announcements = await this.announcementsRepository.findBy({ isActive: true, autoArchiveAt: Not(IsNull()) });
		await Promise.all(announcements.map(a => this.queueService.scheduleAnnouncementArchive(a.id, a.autoArchiveAt!)));
	}

	@bindThis
	public async getReads(userId: MiUser['id']): Promise<MiAnnouncementRead[]> {
		return this.announcementReadsRepository.findBy({ userId });
	}

	@bindThis
	public async getUnreadAnnouncements(user: MiUser): Promise<MiAnnouncement[]> {
		const now = new Date();
		const readsQuery = this.announcementReadsRepository.createQueryBuilder('read')
			.select('read.announcementId').where('read.userId = :userId', { userId: user.id });

		return this.announcementsRepository.createQueryBuilder('announcement')
			.where('announcement.isActive = true')
			.andWhere(new Brackets(qb => qb.where('announcement.autoArchiveAt IS NULL').orWhere('announcement.autoArchiveAt > :now', { now })))
			.andWhere('announcement.silence = false')
			.andWhere(new Brackets(qb => qb.orWhere('announcement.userId = :userId', { userId: user.id }).orWhere('announcement.userId IS NULL')))
			.andWhere(new Brackets(qb => qb.orWhere('announcement.forExistingUsers = false').orWhere('announcement.id > :userId', { userId: user.id })))
			.andWhere(`announcement.id NOT IN (${readsQuery.getQuery()})`)
			.setParameters(readsQuery.getParameters())
			.getMany();
	}

	private async logModeration(
		moderator: MiUser | undefined,
		targetUserId: MiUser['id'] | null,
		kind: 'create' | 'update' | 'delete',
		announcementId: MiAnnouncement['id'],
		announcement: MiAnnouncement,
		after?: MiAnnouncement,
	): Promise<void> {
		if (!moderator) return;
		if (targetUserId) {
			const user = await this.usersRepository.findOneByOrFail({ id: targetUserId });
			const base = { announcementId, userId: targetUserId, userUsername: user.username, userHost: user.host };
			if (kind === 'update') this.moderationLogService.log(moderator, 'updateUserAnnouncement', { ...base, before: announcement, after: after! });
			else this.moderationLogService.log(moderator, kind === 'create' ? 'createUserAnnouncement' : 'deleteUserAnnouncement', { ...base, announcement });
		} else {
			if (kind === 'update') this.moderationLogService.log(moderator, 'updateGlobalAnnouncement', { announcementId, before: announcement, after: after! });
			else this.moderationLogService.log(moderator, kind === 'create' ? 'createGlobalAnnouncement' : 'deleteGlobalAnnouncement', { announcementId, announcement });
		}
	}

	@bindThis
	public async create(values: Partial<MiAnnouncement>, moderator?: MiUser): Promise<{ raw: MiAnnouncement; packed: Packed<'Announcement'> }> {
		const announcement = await this.announcementsRepository.insertOne({
			id: this.idService.gen(),
			updatedAt: null,
			title: values.title,
			text: values.text,
			imageUrl: values.imageUrl ? values.imageUrl : null,
			icon: values.icon,
			display: values.display,
			forExistingUsers: values.forExistingUsers,
			silence: values.silence,
			needConfirmationToRead: values.needConfirmationToRead,
			userId: values.userId,
			autoArchiveAt: values.autoArchiveAt ?? null,
			isActive: values.isActive ?? (values.autoArchiveAt == null || values.autoArchiveAt > new Date()),
		});
		const packed = await this.announcementEntityService.pack(announcement);
		if (announcement.isActive && announcement.autoArchiveAt != null) {
			await this.queueService.scheduleAnnouncementArchive(announcement.id, announcement.autoArchiveAt);
		}
		if (announcement.isActive) {
			if (values.userId) this.globalEventService.publishMainStream(values.userId, 'announcementCreated', { announcement: packed });
			else this.globalEventService.publishBroadcastStream('announcementCreated', { announcement: packed });
		}
		await this.logModeration(moderator, values.userId ?? null, 'create', announcement.id, announcement);
		return { raw: announcement, packed };
	}

	@bindThis
	public async update(announcement: MiAnnouncement, values: Partial<MiAnnouncement>, moderator?: MiUser): Promise<void> {
		const after: MiAnnouncement | undefined = await this.announcementsRepository.createQueryBuilder().update()
			.set({
				updatedAt: new Date(),
				title: values.title,
				text: values.text,
				imageUrl: values.imageUrl ? values.imageUrl : null,
				display: values.display,
				icon: values.icon,
				forExistingUsers: values.forExistingUsers,
				silence: values.silence,
				needConfirmationToRead: values.needConfirmationToRead,
				isActive: values.isActive,
				autoArchiveAt: values.autoArchiveAt,
			})
			.where('id = :id', { id: announcement.id }).returning('*').execute().then(r => r.raw[0]);
		if (after == null) throw new EntityNotFoundError(this.announcementsRepository.metadata.target, { id: announcement.id });

		if (announcement.autoArchiveAt?.getTime() !== after.autoArchiveAt?.getTime() || announcement.isActive !== after.isActive) {
			if (announcement.autoArchiveAt != null) await this.queueService.clearAnnouncementArchive(announcement.id, announcement.autoArchiveAt);
			if (after.isActive && after.autoArchiveAt != null) await this.queueService.scheduleAnnouncementArchive(after.id, after.autoArchiveAt);
		}
		await this.logModeration(moderator, announcement.userId, 'update', announcement.id, announcement, after);
	}

	@bindThis
	public async archiveAnnouncement(announcementId: MiAnnouncement['id'], autoArchiveAt: Date): Promise<boolean> {
		const now = new Date();
		const res = await this.announcementsRepository.createQueryBuilder().update()
			.set({ isActive: false, updatedAt: now })
			.where('id = :announcementId', { announcementId })
			.andWhere('isActive = true')
			.andWhere('autoArchiveAt = :autoArchiveAt', { autoArchiveAt })
			.andWhere('autoArchiveAt <= :now', { now })
			.execute();
		return (res.affected ?? 0) > 0;
	}

	@bindThis
	public async delete(announcement: MiAnnouncement, moderator?: MiUser): Promise<void> {
		await this.announcementsRepository.delete(announcement.id);
		if (announcement.autoArchiveAt != null) await this.queueService.clearAnnouncementArchive(announcement.id, announcement.autoArchiveAt);
		await this.logModeration(moderator, announcement.userId, 'delete', announcement.id, announcement);
	}

	@bindThis
	public async getAnnouncement(announcementId: MiAnnouncement['id'], me: MiUser | null): Promise<Packed<'Announcement'>> {
		const announcement = await this.announcementsRepository.findOneByOrFail({ id: announcementId });
		if (announcement.userId && (me == null || announcement.userId !== me.id)) {
			throw new EntityNotFoundError(this.announcementsRepository.metadata.target, { id: announcementId });
		}
		if (me) {
			const read = await this.announcementReadsRepository.findOneBy({ announcementId: announcement.id, userId: me.id });
			return this.announcementEntityService.pack({ ...announcement, isRead: read !== null }, me);
		}
		return this.announcementEntityService.pack(announcement, null);
	}

	@bindThis
	public async read(user: MiUser, announcementId: MiAnnouncement['id']): Promise<void> {
		try {
			await this.announcementReadsRepository.insert({ id: this.idService.gen(), announcementId, userId: user.id });
		} catch { return; }
		const announcement = await this.announcementsRepository.findOneBy({ id: announcementId });
		if (announcement != null && announcement.userId === user.id) await this.announcementsRepository.update(announcementId, { isActive: false });
		if ((await this.getUnreadAnnouncements(user)).length === 0) this.globalEventService.publishMainStream(user.id, 'readAllAnnouncements');
	}
}
