/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, Index } from 'typeorm';
import { noteReactionAcceptances, noteVisibilities } from '@/types.js';
import type { Packed } from '@/misc/json-schema.js';
import { bool, colId, colIdArr, colIdN, en, fkMany, jsonb, pkId, smallint, ts, txt, txtN, vcArr, vcN } from './util/columns.js';
import { MiChannel } from './social-models.js';
import { MiUser } from './User.js';
import type { MiDriveFile } from './DriveFile.js';

@Index(['userId', 'id'])
@Index('IDX_note_channelId_id', ['channelId', 'id'], { where: '"channelId" IS NOT NULL' })
@Index('IDX_note_replyId_id', ['replyId', 'id'], { where: '"replyId" IS NOT NULL' })
@Index('IDX_note_renoteId_id', ['renoteId', 'id'], { where: '"renoteId" IS NOT NULL' })
@Index('IDX_note_local_public_id', ['id'], { where: '"userHost" IS NULL AND "visibility" = \'public\'' })
@Index('IDX_note_search_text', { synchronize: false })
@Entity('note')
export class MiNote {
	@pkId() public id: string;
	@ts({ default: null, comment: 'The update time of the Note.' }) public updatedAt: Date | null;
	@jsonb(null, { select: false }) public history: {
		createdAt: string;
		text: string | null;
		cw?: string | null;
		mentions?: MiUser['id'][];
		fileIds?: string[];
		files?: Packed<'DriveFile'>[];
		sensitive?: boolean;
		emojis?: string[];
		emojiUrls?: Record<string, string>;
		poll?: Packed<'Note'>['poll'];
		pollVotersCount?: number;
		renoteId?: MiNote['id'] | null;
		visibility?: typeof noteVisibilities[number];
		visibleUserIds?: MiUser['id'][];
	}[] | null;
	@colIdN({ comment: 'The ID of reply target.' }) public replyId: MiNote['id'] | null;
	@fkMany(() => MiNote, { createForeignKeyConstraints: false }) public reply: MiNote | null;
	@colIdN({ comment: 'The ID of renote target.' }) public renoteId: MiNote['id'] | null;
	@fkMany(() => MiNote, { createForeignKeyConstraints: false }) public renote: MiNote | null;
	@vcN(256) public threadId: string | null;
	@txtN() public text: string | null;
	@vcN(256) public name: string | null;
	@txtN() public cw: string | null;
	@colId({ comment: 'The ID of author.' }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@bool(false) public localOnly: boolean;
	@vcN(64) public reactionAcceptance: typeof noteReactionAcceptances[number];
	@smallint(0) public renoteCount: number;
	@smallint(0) public repliesCount: number;
	@smallint(0) public clippedCount: number;
	@smallint(0) public pageCount: number;
	@jsonb({}) public reactions: Record<string, number>;
	@Column('uuid', { nullable: true }) public lastReactionsBufferId: string | null;
	@en(noteVisibilities) public visibility: typeof noteVisibilities[number];
	@vcN(512, { idx: { unique: true }, comment: 'The URI of a note. it will be null when the note is local.' }) public uri: string | null;
	@vcN(512, { comment: 'The human readable url of a note. it will be null when the note is local.' }) public url: string | null;
	@Index('IDX_NOTE_FILE_IDS', { synchronize: false })
	@colIdArr() public fileIds: MiDriveFile['id'][];
	@vcArr(256) public attachedFileTypes: string[];
	@Index('IDX_NOTE_VISIBLE_USER_IDS', { synchronize: false })
	@colIdArr() public visibleUserIds: MiUser['id'][];
	@Index('IDX_NOTE_MENTIONS', { synchronize: false })
	@colIdArr() public mentions: MiUser['id'][];
	@txt({ default: '[]' }) public mentionedRemoteUsers: string;
	@vcArr(1024) public reactionAndUserPairCache: string[];
	@vcArr(128) public emojis: string[];
	@Index('IDX_NOTE_TAGS', { synchronize: false })
	@vcArr(128) public tags: string[];
	@bool(false) public hasPoll: boolean;
	@colIdN({ comment: 'The ID of source channel.' }) public channelId: MiChannel['id'] | null;
	@fkMany(() => MiChannel) public channel: MiChannel | null;
	@vcN(128, { idx: true, comment: '[Denormalized]' }) public userHost: string | null;
	@colIdN({ comment: '[Denormalized]' }) public replyUserId: MiUser['id'] | null;
	@vcN(128, { comment: '[Denormalized]' }) public replyUserHost: string | null;
	@colIdN({ comment: '[Denormalized]' }) public renoteUserId: MiUser['id'] | null;
	@vcN(128, { comment: '[Denormalized]' }) public renoteUserHost: string | null;
	@colIdN({ comment: '[Denormalized]' }) public renoteChannelId: MiChannel['id'] | null;

	constructor(data: Partial<MiNote>) { if (data) Object.assign(this, data); }
}

export type IMentionedRemoteUsers = { uri: string; url?: string; username: string; host: string }[];
