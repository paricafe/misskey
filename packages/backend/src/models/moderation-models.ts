/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Entity, Index } from 'typeorm';
import { bool, colId, colIdN, fkMany, fkOne, int, jsonb, pkId, ts, tsN, vc, vcArr, vcN } from './util/columns.js';
import { MiSystemWebhook } from './system-models.js';
import { MiUser } from './User.js';
import { MiUserProfile } from './UserProfile.js';

export type AbuseReportResolveType = 'accept' | 'reject';
export type RecipientMethod = 'email' | 'webhook';

@Entity('abuse_user_report')
export class MiAbuseUserReport {
	@pkId() public id: string;
	@colId({ idx: true }) public targetUserId: MiUser['id'];
	@fkMany(() => MiUser) public targetUser: MiUser | null;
	@colId({ idx: true }) public reporterId: MiUser['id'];
	@fkMany(() => MiUser) public reporter: MiUser | null;
	@colIdN() public assigneeId: MiUser['id'] | null;
	@fkMany(() => MiUser, { onDelete: 'SET NULL' }) public assignee: MiUser | null;
	@bool(false, { idx: true }) public resolved: boolean;
	@bool(false) public forwarded: boolean;
	@vc(2048) public comment: string;
	@vc(8192, { default: '' }) public moderationNote: string;
	@vcN(128) public resolvedAs: AbuseReportResolveType | null;
	@vcN(128, { idx: true, comment: '[Denormalized]' }) public targetUserHost: string | null;
	@vcN(128, { idx: true, comment: '[Denormalized]' }) public reporterHost: string | null;
}

@Entity('abuse_report_notification_recipient')
export class MiAbuseReportNotificationRecipient {
	@pkId() public id: string;
	@Index('IDX_abuse_report_notification_recipient_isActive')
	@bool(true) public isActive: boolean;
	@ts({ default: () => 'CURRENT_TIMESTAMP' }) public updatedAt: Date;
	@vc(255) public name: string;
	@Index('IDX_abuse_report_notification_recipient_method')
	@vc(64) public method: RecipientMethod;
	@Index('IDX_abuse_report_notification_recipient_userId')
	@colIdN({ default: null }) public userId: MiUser['id'] | null;
	@fkMany(() => MiUser, { onDelete: 'CASCADE' }, { name: 'userId', referencedColumnName: 'id', foreignKeyConstraintName: 'FK_abuse_report_notification_recipient_userId1' })
	public user: MiUser | null;
	@fkMany(() => MiUserProfile, { onDelete: 'CASCADE' }, { name: 'userId', referencedColumnName: 'userId', foreignKeyConstraintName: 'FK_abuse_report_notification_recipient_userId2' })
	public userProfile: MiUserProfile | null;
	@Index('IDX_abuse_report_notification_recipient_systemWebhookId')
	@colIdN({ default: null }) public systemWebhookId: string | null;
	@fkMany(() => MiSystemWebhook, { onDelete: 'CASCADE' }, { name: 'systemWebhookId', referencedColumnName: 'id', foreignKeyConstraintName: 'FK_abuse_report_notification_recipient_systemWebhookId' })
	public systemWebhook: MiSystemWebhook | null;
}

@Entity('announcement')
export class MiAnnouncement {
	@pkId() public id: string;
	@tsN({ comment: 'The updated date of the Announcement.' }) public updatedAt: Date | null;
	@vc(8192, { nullable: false }) public text: string;
	@vc(256, { nullable: false }) public title: string;
	@vcN(1024) public imageUrl: string | null;
	@vc(256, { nullable: false, default: 'info' }) public icon: 'info' | 'warning' | 'error' | 'success';
	@vc(256, { nullable: false, default: 'normal' }) public display: 'normal' | 'banner' | 'dialog';
	@bool(false) public needConfirmationToRead: boolean;
	@bool(true, { idx: true }) public isActive: boolean;
	@tsN({ comment: 'The date after which the Announcement is automatically archived.' }) public autoArchiveAt: Date | null;
	@bool(false, { idx: true }) public forExistingUsers: boolean;
	@bool(false, { idx: true }) public silence: boolean;
	@colIdN({ idx: true }) public userId: MiUser['id'] | null;
	@fkMany(() => MiUser) public user: MiUser | null;
	constructor(data: Partial<MiAnnouncement>) { if (data) Object.assign(this, data); }
}

@Entity('announcement_read')
@Index(['userId', 'announcementId'], { unique: true })
export class MiAnnouncementRead {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId({ idx: true }) public announcementId: MiAnnouncement['id'];
	@fkMany(() => MiAnnouncement) public announcement: MiAnnouncement | null;
}

@Entity('emoji')
@Index(['name', 'host'], { unique: true })
@Index('IDX_EMOJI_ROLE_IDS', { synchronize: false })
export class MiEmoji {
	@pkId() public id: string;
	@tsN() public updatedAt: Date | null;
	@vc(128, { idx: true }) public name: string;
	@vcN(128, { idx: true }) public host: string | null;
	@Index('IDX_EMOJI_CATEGORY')
	@vcN(128) public category: string | null;
	@vc(512) public originalUrl: string;
	@vc(512, { default: '' }) public publicUrl: string;
	@vcN(512) public uri: string | null;
	@vcN(64) public type: string | null;
	@vcArr(128) public aliases: string[];
	@vcN(1024) public license: string | null;
	@bool(false) public localOnly: boolean;
	@bool(false) public isSensitive: boolean;
	@vcArr(128) public roleIdsThatCanBeUsedThisEmojiAsReaction: string[];
}

@Entity('moderation_log')
export class MiModerationLog {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@vc(128) public type: string;
	@jsonb() public info: Record<string, any>;
}

@Entity('registration_ticket')
export class MiRegistrationTicket {
	@pkId() public id: string;
	@vc(64, { idx: { unique: true } }) public code: string;
	@tsN() public expiresAt: Date | null;
	@fkMany(() => MiUser) public createdBy: MiUser | null;
	@colIdN({ idx: true }) public createdById: MiUser['id'] | null;
	@fkOne(() => MiUser) public usedBy: MiUser | null;
	@colIdN({ idx: true }) public usedById: MiUser['id'] | null;
	@tsN() public usedAt: Date | null;
	@vcN(32) public pendingUserId: string | null;
}

@Entity('ad')
export class MiAd {
	@pkId() public id: string;
	@ts({ idx: true, comment: 'The expired date of the Ad.' }) public expiresAt: Date;
	@ts({ idx: true, comment: 'The expired date of the Ad.', default: () => 'now()' }) public startsAt: Date;
	@vc(32, { nullable: false }) public place: string;
	@vc(32, { nullable: false }) public priority: string;
	@int(1, { nullable: false }) public ratio: number;
	@vc(1024, { nullable: false }) public url: string;
	@vc(1024, { nullable: false }) public imageUrl: string;
	@vc(8192, { nullable: false }) public memo: string;
	@int(0, { nullable: false }) public dayOfWeek: number;
	@bool(false) public isSensitive: boolean;
	constructor(data: Partial<MiAd>) { if (data) Object.assign(this, data); }
}
