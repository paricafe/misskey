/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, Index } from 'typeorm';
import { bool, colIdN, fkOne, int, intN, jsonb, pkId, tsN, vc, vcArr, vcN } from './util/columns.js';
import { MiDriveFile } from './DriveFile.js';

@Entity('user')
@Index('IDX_065d4d8f3b5adb4a08841eae3c', { synchronize: false })
@Index('IDX_user_usernameLower_pgroonga', { synchronize: false })
@Index('IDX_user_usernameLower_pattern', { synchronize: false })
@Index(['usernameLower', 'host'], { unique: true })
export class MiUser {
	@pkId() public id: string;
	@tsN({ idx: true, comment: 'The updated date of the User.' }) public updatedAt: Date | null;
	@tsN() public lastFetchedAt: Date | null;
	@tsN({ idx: true }) public lastActiveDate: Date | null;
	@bool(false) public hideOnlineStatus: boolean;
	@vc(128, { comment: 'The username of the User.' }) public username: string;
	@vc(128, { idx: true, select: false, comment: 'The username (lowercased) of the User.' }) public usernameLower: string;
	@vcN(128, { comment: 'The name of the User.' }) public name: string | null;
	@int(0, { comment: 'The count of followers.' }) public followersCount: number;
	@int(0, { comment: 'The count of following.' }) public followingCount: number;
	@vcN(512, { comment: 'The URI of the new account of the User' }) public movedToUri: string | null;
	@tsN({ comment: 'When the user moved to another account' }) public movedAt: Date | null;
	@Column('simple-array', { nullable: true, comment: 'URIs the user is known as too' }) public alsoKnownAs: string[] | null;
	@int(0, { comment: 'The count of notes.' }) public notesCount: number;
	@colIdN({ comment: 'The ID of avatar DriveFile.' }) public avatarId: MiDriveFile['id'] | null;
	@fkOne(() => MiDriveFile, { onDelete: 'SET NULL' }) public avatar: MiDriveFile | null;
	@colIdN({ comment: 'The ID of banner DriveFile.' }) public bannerId: MiDriveFile['id'] | null;
	@fkOne(() => MiDriveFile, { onDelete: 'SET NULL' }) public banner: MiDriveFile | null;
	@vcN(1024) public avatarUrl: string | null;
	@vcN(512) public bannerUrl: string | null;
	@vcN(128) public avatarBlurhash: string | null;
	@vcN(128) public bannerBlurhash: string | null;
	@jsonb([]) public avatarDecorations: { id: string; angle?: number; flipH?: boolean; offsetX?: number; offsetY?: number }[];
	@Index('IDX_USER_TAGS', { synchronize: false })
	@vcArr(128) public tags: string[];
	@int(0) public score: number;
	@bool(false, { comment: 'Whether the User is suspended.' }) public isSuspended: boolean;
	@bool(false, { comment: 'Whether the User is locked.' }) public isLocked: boolean;
	@bool(false, { comment: 'Whether the User is a bot.' }) public isBot: boolean;
	@bool(false, { comment: 'Whether the User is a cat.' }) public isCat: boolean;
	@bool(true, { idx: true, comment: 'Whether the User is explorable.' }) public isExplorable: boolean;
	@bool(false) public isHibernated: boolean;
	@bool(false) public requireSigninToViewContents: boolean;
	@intN() public makeNotesFollowersOnlyBefore: number | null;
	@intN() public makeNotesHiddenBefore: number | null;
	@bool(false, { comment: 'Whether the User is deleted.' }) public isDeleted: boolean;
	@vcArr(128) public emojis: string[];
	@vc(128, { default: 'mutual' }) public chatScope: 'everyone' | 'followers' | 'following' | 'mutual' | 'none';
	@vcN(128, { idx: true, comment: 'The host of the User. It will be null if the origin of the user is local.' }) public host: string | null;
	@vcN(512, { comment: 'The inbox URL of the User. It will be null if the origin of the user is local.' }) public inbox: string | null;
	@vcN(512, { comment: 'The sharedInbox URL of the User. It will be null if the origin of the user is local.' }) public sharedInbox: string | null;
	@vcN(512, { comment: 'The featured URL of the User. It will be null if the origin of the user is local.' }) public featured: string | null;
	@vcN(512, { idx: true, comment: 'The URI of the User. It will be null if the origin of the user is local.' }) public uri: string | null;
	@vcN(512, { comment: 'The URI of the user Follower Collection. It will be null if the origin of the user is local.' }) public followersUri: string | null;
	@Column('char', { length: 16, nullable: true, unique: true, comment: 'The native access token of the User. It will be null if the origin of the user is local.' })
	public token: string | null;
	@bool(false) public approved: boolean;
	@vcN(1000) public signupReason: string | null;

	constructor(data: Partial<MiUser>) { if (data) Object.assign(this, data); }
}

export type MiLocalUser = MiUser & { host: null; uri: null };
export type MiPartialLocalUser = Partial<MiUser> & { id: MiUser['id']; host: null; uri: null };
export type MiRemoteUser = MiUser & { host: string; uri: string };
export type MiPartialRemoteUser = Partial<MiUser> & { id: MiUser['id']; host: string; uri: string };

export const localUsernameSchema = { type: 'string', pattern: /^\w{1,20}$/.toString().slice(1, -1) } as const;
export const passwordSchema = { type: 'string', minLength: 1 } as const;
export const nameSchema = { type: 'string', minLength: 1, maxLength: 50 } as const;
export const descriptionSchema = { type: 'string', minLength: 1, maxLength: 1500 } as const;
export const followedMessageSchema = { type: 'string', minLength: 1, maxLength: 256 } as const;
export const locationSchema = { type: 'string', minLength: 1, maxLength: 50 } as const;
export const fieldNameSchema = { type: 'string', maxLength: 256 } as const;
export const fieldValueSchema = { type: 'string', maxLength: 1500 } as const;
export const birthdaySchema = { type: 'string', pattern: /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.toString().slice(1, -1) } as const;
