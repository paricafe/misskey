/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Entity, Index } from 'typeorm';
import { noteVisibilities } from '@/types.js';
import { bool, colId, colIdArr, colIdN, en, fkMany, fkOne, int, jsonb, pkId, ts, tsN, vc, vcArr, vcN } from './util/columns.js';
import { MiDriveFile } from './DriveFile.js';
import { MiNote } from './Note.js';
import { MiUser } from './User.js';
import type { MiChannel } from './social-models.js';

@Entity('drive_folder')
export class MiDriveFolder {
	@pkId() public id: string;
	@vc(128, { comment: 'The name of the DriveFolder.' }) public name: string;
	@colIdN({ idx: true, comment: 'The owner ID.' }) public userId: MiUser['id'] | null;
	@fkMany(() => MiUser) public user: MiUser | null;
	@colIdN({ idx: true, comment: 'The parent folder ID. If null, it means the DriveFolder is located in root.' }) public parentId: MiDriveFolder['id'] | null;
	@fkMany(() => MiDriveFolder, { onDelete: 'SET NULL' }) public parent: MiDriveFolder | null;
}

@Entity('hashtag')
@Index('IDX_hashtag_name_pattern', { synchronize: false })
export class MiHashtag {
	@pkId() public id: string;
	@vc(128, { idx: { unique: true } }) public name: string;
	@colId({ default: [], array: true }) public mentionedUserIds: MiUser['id'][];
	@int(0, { idx: true }) public mentionedUsersCount: number;
	@colId({ default: [], array: true }) public mentionedLocalUserIds: MiUser['id'][];
	@int(0, { idx: true }) public mentionedLocalUsersCount: number;
	@colId({ default: [], array: true }) public mentionedRemoteUserIds: MiUser['id'][];
	@int(0, { idx: true }) public mentionedRemoteUsersCount: number;
	@colId({ default: [], array: true }) public attachedUserIds: MiUser['id'][];
	@int(0, { idx: true }) public attachedUsersCount: number;
	@colId({ default: [], array: true }) public attachedLocalUserIds: MiUser['id'][];
	@int(0, { idx: true }) public attachedLocalUsersCount: number;
	@colId({ default: [], array: true }) public attachedRemoteUserIds: MiUser['id'][];
	@int(0, { idx: true }) public attachedRemoteUsersCount: number;
}

@Entity('note_favorite')
@Index(['userId', 'noteId'], { unique: true })
@Index('IDX_note_favorite_userId_id', ['userId', 'id'])
export class MiNoteFavorite {
	@pkId() public id: string;
	@colId() public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId({ idx: true }) public noteId: MiNote['id'];
	@fkMany(() => MiNote) public note: MiNote | null;
}

@Entity('note_reaction')
@Index(['userId', 'noteId'], { unique: true })
@Index('IDX_note_reaction_userId_id', ['userId', 'id'])
export class MiNoteReaction {
	@pkId() public id: string;
	@colId() public userId: MiUser['id'];
	@fkMany(() => MiUser) public user?: MiUser | null;
	@colId({ idx: true }) public noteId: MiNote['id'];
	@fkMany(() => MiNote) public note?: MiNote | null;
	@vc(260) public reaction: string;
}

@Entity('note_thread_muting')
@Index(['userId', 'threadId'], { unique: true })
export class MiNoteThreadMuting {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@vc(256, { idx: true }) public threadId: string;
}

@Entity('poll')
export class MiPoll {
	@pkId() public noteId: MiNote['id'];
	@fkOne(() => MiNote) public note: MiNote | null;
	@tsN() public expiresAt: Date | null;
	@bool() public multiple: boolean;
	@vcArr(256) public choices: string[];
	@int(undefined, { array: true }) public votes: number[];
	@en(noteVisibilities, { comment: '[Denormalized]' }) public noteVisibility: typeof noteVisibilities[number];
	@colId({ idx: true, comment: '[Denormalized]' }) public userId: MiUser['id'];
	@vcN(128, { idx: true, comment: '[Denormalized]' }) public userHost: string | null;
	@colIdN({ idx: true, comment: '[Denormalized]' }) public channelId: MiChannel['id'] | null;
	constructor(data: Partial<MiPoll>) { if (data) Object.assign(this, data); }
}

export type IPoll = { choices: string[]; votes?: number[]; multiple: boolean; expiresAt: Date | null };

@Entity('poll_vote')
@Index(['userId', 'noteId', 'choice'], { unique: true })
export class MiPollVote {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId({ idx: true }) public noteId: MiNote['id'];
	@fkMany(() => MiNote) public note: MiNote | null;
	@int() public choice: number;
}

@Entity('promo_note')
export class MiPromoNote {
	@pkId() public noteId: MiNote['id'];
	@fkOne(() => MiNote) public note: MiNote | null;
	@ts() public expiresAt: Date;
	@colId({ idx: true, comment: '[Denormalized]' }) public userId: MiUser['id'];
}

@Entity('promo_read')
@Index(['userId', 'noteId'], { unique: true })
export class MiPromoRead {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId() public noteId: MiNote['id'];
	@fkMany(() => MiNote) public note: MiNote | null;
}

@Entity('page')
@Index(['userId', 'name'], { unique: true })
export class MiPage {
	@pkId() public id: string;
	@ts({ idx: true, comment: 'The updated date of the Page.' }) public updatedAt: Date;
	@vc(256) public title: string;
	@vc(256, { idx: true }) public name: string;
	@vcN(256) public summary: string | null;
	@bool() public alignCenter: boolean;
	@bool(false) public hideTitleWhenPinned: boolean;
	@vc(32) public font: 'serif' | 'sans-serif';
	@colId({ idx: true, comment: 'The ID of author.' }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colIdN() public eyeCatchingImageId: MiDriveFile['id'] | null;
	@fkMany(() => MiDriveFile, { onDelete: 'SET NULL' }) public eyeCatchingImage: MiDriveFile | null;
	@jsonb([]) public content: Record<string, any>[];
	@jsonb([]) public variables: Record<string, any>[];
	@vc(16384, { default: '' }) public script: string;
	@en(['public', 'followers', 'specified']) public visibility: 'public' | 'followers' | 'specified';
	@colIdArr({ idx: true }) public visibleUserIds: MiUser['id'][];
	@int(0) public likedCount: number;
	constructor(data: Partial<MiPage>) { if (data) Object.assign(this, data); }
}

export const pageNameSchema = { type: 'string', pattern: /^[^\s:\/?#\[\]@!$&'()*+,;=\\%\x00-\x20]{1,256}$/.source } as const;

@Entity('page_like')
@Index(['userId', 'pageId'], { unique: true })
export class MiPageLike {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId() public pageId: MiPage['id'];
	@fkMany(() => MiPage) public page: MiPage | null;
}

@Entity('gallery_post')
export class MiGalleryPost {
	@pkId() public id: string;
	@ts({ idx: true, comment: 'The updated date of the GalleryPost.' }) public updatedAt: Date;
	@vc(256) public title: string;
	@vcN(2048) public description: string | null;
	@colId({ idx: true, comment: 'The ID of author.' }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colIdArr({ idx: true }) public fileIds: MiDriveFile['id'][];
	@bool(false, { idx: true, comment: 'Whether the post is sensitive.' }) public isSensitive: boolean;
	@int(0, { idx: true }) public likedCount: number;
	@vcArr(128, { idx: true }) public tags: string[];
	constructor(data: Partial<MiGalleryPost>) { if (data) Object.assign(this, data); }
}

@Entity('gallery_like')
@Index(['userId', 'postId'], { unique: true })
export class MiGalleryLike {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId() public postId: MiGalleryPost['id'];
	@fkMany(() => MiGalleryPost) public post: MiGalleryPost | null;
}

export const flashVisibility = ['public', 'private'] as const;
export type FlashVisibility = typeof flashVisibility[number];

@Entity('flash')
export class MiFlash {
	@pkId() public id: string;
	@ts({ idx: true, comment: 'The updated date of the Flash.' }) public updatedAt: Date;
	@vc(256) public title: string;
	@vc(1024) public summary: string;
	@colId({ idx: true, comment: 'The ID of author.' }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@vc(65536) public script: string;
	@vcArr(256) public permissions: string[];
	@int(0) public likedCount: number;
	@vc(512, { default: 'public' }) public visibility: FlashVisibility;
}

@Entity('flash_like')
@Index(['userId', 'flashId'], { unique: true })
export class MiFlashLike {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId() public flashId: MiFlash['id'];
	@fkMany(() => MiFlash) public flash: MiFlash | null;
}

@Entity('clip')
export class MiClip {
	@pkId() public id: string;
	@tsN({ idx: true }) public lastClippedAt: Date | null;
	@colId({ idx: true, comment: 'The owner ID.' }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@vc(128, { comment: 'The name of the Clip.' }) public name: string;
	@bool(false) public isPublic: boolean;
	@vcN(2048, { comment: 'The description of the Clip.' }) public description: string | null;
}

@Entity('clip_note')
@Index(['noteId', 'clipId'], { unique: true })
export class MiClipNote {
	@pkId() public id: string;
	@colId({ idx: true, comment: 'The note ID.' }) public noteId: MiNote['id'];
	@fkMany(() => MiNote) public note: MiNote | null;
	@colId({ idx: true, comment: 'The clip ID.' }) public clipId: MiClip['id'];
	@fkMany(() => MiClip) public clip: MiClip | null;
}

@Entity('clip_favorite')
@Index(['userId', 'clipId'], { unique: true })
export class MiClipFavorite {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId() public clipId: MiClip['id'];
	@fkMany(() => MiClip) public clip: MiClip | null;
}
