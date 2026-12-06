/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, Index } from 'typeorm';
import { noteReactionAcceptances, noteVisibilities } from '@/types.js';
import { bool, colId, colIdArr, colIdN, en, fkMany, int, pkId, tsN, txtN, vcArr, vcN } from './util/columns.js';
import { MiChannel } from './social-models.js';
import { MiNote } from './Note.js';
import { MiUser } from './User.js';
import type { MiDriveFile } from './DriveFile.js';

@Entity('note_draft')
@Index('IDX_NOTE_DRAFT_FILE_IDS', { synchronize: false })
@Index('IDX_NOTE_DRAFT_VISIBLE_USER_IDS', { synchronize: false })
@Index('IDX_NOTE_DRAFT_SCHEDULED', ['scheduledAt', 'id'], { where: '"isActuallyScheduled" = true' })
export class MiNoteDraft {
	@pkId() public id: string;
	@Index('IDX_NOTE_DRAFT_REPLY_ID')
	@colIdN({ comment: 'The ID of reply target.' }) public replyId: MiNote['id'] | null;
	@fkMany(() => MiNote, { createForeignKeyConstraints: false }) public reply: MiNote | null;
	@Index('IDX_NOTE_DRAFT_RENOTE_ID')
	@colIdN({ comment: 'The ID of renote target.' }) public renoteId: MiNote['id'] | null;
	@fkMany(() => MiNote, { createForeignKeyConstraints: false }) public renote: MiNote | null;
	@txtN() public text: string | null;
	@vcN(512) public cw: string | null;
	@Index('IDX_NOTE_DRAFT_USER_ID')
	@colId({ comment: 'The ID of author.' }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@bool(false) public localOnly: boolean;
	@vcN(64) public reactionAcceptance: typeof noteReactionAcceptances[number];
	@en(noteVisibilities) public visibility: typeof noteVisibilities[number];
	@Index('IDX_NOTE_DRAFT_FILE_IDS', { synchronize: false })
	@colIdArr() public fileIds: MiDriveFile['id'][];
	@Index('IDX_NOTE_DRAFT_VISIBLE_USER_IDS', { synchronize: false })
	@colIdArr() public visibleUserIds: MiUser['id'][];
	@vcN(128) public hashtag: string | null;
	@Index('IDX_NOTE_DRAFT_CHANNEL_ID')
	@colIdN({ comment: 'The ID of source channel.' }) public channelId: MiChannel['id'] | null;
	@fkMany(() => MiChannel, { createForeignKeyConstraints: false }) public channel: MiChannel | null;
	@bool(false) public hasPoll: boolean;
	@vcArr(256) public pollChoices: string[];
	@bool() public pollMultiple: boolean;
	@tsN() public pollExpiresAt: Date | null;
	@Column('bigint', { nullable: true }) public pollExpiredAfter: number | null;
	@tsN() public scheduledAt: Date | null;
	@bool(false) public isActuallyScheduled: boolean;
	@int(0) public scheduleRevision: number;
}
