/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Entity, Index } from 'typeorm';
import { bool, colId, colIdN, en, fkMany, int, jsonb, pkId, ts, tsN, txtN, vc, vcArr, vcN } from './util/columns.js';
import { MiDriveFile } from './DriveFile.js';
import { MiUser } from './User.js';

@Entity('following')
@Index(['followerId', 'followeeId'], { unique: true })
@Index(['followeeId', 'followerHost', 'isFollowerHibernated'])
@Index('IDX_following_notify_followee', ['followeeId'], { where: '"notify" IS NOT NULL' })
export class MiFollowing {
	@pkId() public id: string;
	@colId({ idx: true, comment: 'The followee user ID.' }) public followeeId: MiUser['id'];
	@fkMany(() => MiUser) public followee: MiUser | null;
	@colId({ idx: true, comment: 'The follower user ID.' }) public followerId: MiUser['id'];
	@fkMany(() => MiUser) public follower: MiUser | null;
	@bool(false) public isFollowerHibernated: boolean;
	@bool(false) public withReplies: boolean;
	@vcN(32) public notify: 'normal' | null;
	@vcN(512, { comment: 'id of Follow Activity.' }) public requestId: string | null;
	@vcN(128, { idx: true, comment: '[Denormalized]' }) public followerHost: string | null;
	@vcN(512, { comment: '[Denormalized]' }) public followerInbox: string | null;
	@vcN(512, { comment: '[Denormalized]' }) public followerSharedInbox: string | null;
	@vcN(128, { idx: true, comment: '[Denormalized]' }) public followeeHost: string | null;
	@vcN(512, { comment: '[Denormalized]' }) public followeeInbox: string | null;
	@vcN(512, { comment: '[Denormalized]' }) public followeeSharedInbox: string | null;
}

@Entity('follow_request')
@Index(['followerId', 'followeeId'], { unique: true })
export class MiFollowRequest {
	@pkId() public id: string;
	@colId({ idx: true, comment: 'The followee user ID.' }) public followeeId: MiUser['id'];
	@fkMany(() => MiUser) public followee: MiUser | null;
	@colId({ idx: true, comment: 'The follower user ID.' }) public followerId: MiUser['id'];
	@fkMany(() => MiUser) public follower: MiUser | null;
	@vcN(128, { comment: 'id of Follow Activity.' }) public requestId: string | null;
	@bool(false) public withReplies: boolean;
	@vcN(128, { comment: '[Denormalized]' }) public followerHost: string | null;
	@vcN(512, { comment: '[Denormalized]' }) public followerInbox: string | null;
	@vcN(512, { comment: '[Denormalized]' }) public followerSharedInbox: string | null;
	@vcN(128, { comment: '[Denormalized]' }) public followeeHost: string | null;
	@vcN(512, { comment: '[Denormalized]' }) public followeeInbox: string | null;
	@vcN(512, { comment: '[Denormalized]' }) public followeeSharedInbox: string | null;
}

@Entity('blocking')
@Index(['blockerId', 'blockeeId'], { unique: true })
export class MiBlocking {
	@pkId() public id: string;
	@colId({ idx: true, comment: 'The blockee user ID.' }) public blockeeId: MiUser['id'];
	@fkMany(() => MiUser) public blockee: MiUser | null;
	@colId({ idx: true, comment: 'The blocker user ID.' }) public blockerId: MiUser['id'];
	@fkMany(() => MiUser) public blocker: MiUser | null;
}

@Entity('muting')
@Index(['muterId', 'muteeId'], { unique: true })
export class MiMuting {
	@pkId() public id: string;
	@tsN({ idx: true }) public expiresAt: Date | null;
	@colId({ idx: true, comment: 'The mutee user ID.' }) public muteeId: MiUser['id'];
	@fkMany(() => MiUser) public mutee: MiUser | null;
	@colId({ idx: true, comment: 'The muter user ID.' }) public muterId: MiUser['id'];
	@fkMany(() => MiUser) public muter: MiUser | null;
}

@Entity('renote_muting')
@Index(['muterId', 'muteeId'], { unique: true })
export class MiRenoteMuting {
	@pkId() public id: string;
	@colId({ idx: true, comment: 'The mutee user ID.' }) public muteeId: MiUser['id'];
	@fkMany(() => MiUser) public mutee: MiUser | null;
	@colId({ idx: true, comment: 'The muter user ID.' }) public muterId: MiUser['id'];
	@fkMany(() => MiUser) public muter: MiUser | null;
}

@Entity('user_list')
export class MiUserList {
	@pkId() public id: string;
	@colId({ idx: true, comment: 'The owner ID.' }) public userId: MiUser['id'];
	@bool(false, { idx: true }) public isPublic: boolean;
	@fkMany(() => MiUser) public user: MiUser | null;
	@vc(128, { comment: 'The name of the UserList.' }) public name: string;
}

@Entity('user_list_favorite')
@Index(['userId', 'userListId'], { unique: true })
export class MiUserListFavorite {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId() public userListId: MiUserList['id'];
	@fkMany(() => MiUserList) public userList: MiUserList | null;
}

@Entity('user_list_membership')
@Index(['userId', 'userListId'], { unique: true })
export class MiUserListMembership {
	@pkId() public id: string;
	@colId({ idx: true, comment: 'The user ID.' }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId({ idx: true, comment: 'The list ID.' }) public userListId: MiUserList['id'];
	@fkMany(() => MiUserList) public userList: MiUserList | null;
	@bool(false) public withReplies: boolean;
	@colId() public userListUserId: MiUser['id'];
}

export const ANTENNA_KEYWORD_GROUPS_MAX = 100;
export const ANTENNA_KEYWORDS_PER_GROUP_MAX = 16;
export const ANTENNA_KEYWORD_LENGTH_MAX = 128;
export const ANTENNA_USERS_MAX = 1000;

export const antennaKeywordsSchema = {
	type: 'array',
	maxItems: ANTENNA_KEYWORD_GROUPS_MAX,
	items: {
		type: 'array',
		maxItems: ANTENNA_KEYWORDS_PER_GROUP_MAX,
		items: {
			type: 'string',
			maxLength: ANTENNA_KEYWORD_LENGTH_MAX,
		},
	},
} as const;

export const antennaUsersSchema = {
	type: 'array',
	maxItems: ANTENNA_USERS_MAX,
	items: {
		type: 'string',
		maxLength: 1024,
	},
} as const;

@Entity('antenna')
export class MiAntenna {
	@pkId() public id: string;
	@ts({ idx: true }) public lastUsedAt: Date;
	@colId({ idx: true, comment: 'The owner ID.' }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@vc(128, { comment: 'The name of the Antenna.' }) public name: string;
	@en(['home', 'all', 'users', 'list', 'users_blacklist']) public src: 'home' | 'all' | 'users' | 'list' | 'users_blacklist';
	@colIdN() public userListId: MiUserList['id'] | null;
	@fkMany(() => MiUserList) public userList: MiUserList | null;
	@vcArr(1024) public users: string[];
	@jsonb([]) public keywords: string[][];
	@jsonb([]) public excludeKeywords: string[][];
	@bool(false) public caseSensitive: boolean;
	@bool(false) public excludeBots: boolean;
	@bool(false) public withReplies: boolean;
	@bool() public withFile: boolean;
	@vcN(2048) public expression: string | null;
	@bool(true, { idx: true }) public isActive: boolean;
	@bool(false) public localOnly: boolean;
	@bool(false) public excludeNotesInSensitiveChannel: boolean;
}

export type ChannelPostPolicy = 'open' | 'followers' | 'local_only';

@Entity('channel')
@Index('IDX_channel_handleLower', ['handleLower'], { unique: true, where: '"handleLower" IS NOT NULL' })
export class MiChannel {
	@pkId() public id: string;
	@tsN({ idx: true }) public lastNotedAt: Date | null;
	@colIdN({ idx: true, comment: 'The owner ID.' }) public userId: MiUser['id'] | null;
	@fkMany(() => MiUser, { onDelete: 'SET NULL' }) public user: MiUser | null;
	@vc(128, { comment: 'The name of the Channel.' }) public name: string;
	@vcN(2048, { comment: 'The description of the Channel.' }) public description: string | null;
	@colIdN({ comment: 'The ID of banner Channel.' }) public bannerId: MiDriveFile['id'] | null;
	@fkMany(() => MiDriveFile, { onDelete: 'SET NULL' }) public banner: MiDriveFile | null;
	@colIdN({ comment: 'The ID of avatar DriveFile for federated Channel actor.' }) public avatarId: MiDriveFile['id'] | null;
	@fkMany(() => MiDriveFile, { onDelete: 'SET NULL' }) public avatar: MiDriveFile | null;
	@vcArr(128) public pinnedNoteIds: string[];
	@vc(16, { default: '#86b300' }) public color: string;
	@bool(false, { idx: true }) public isArchived: boolean;
	@int(0, { idx: true, comment: 'The count of notes.' }) public notesCount: number;
	@int(0, { idx: true, comment: 'The count of users.' }) public usersCount: number;
	@bool(false) public isSensitive: boolean;
	@bool(true) public allowRenoteToExternal: boolean;
	@bool(false, { idx: true, comment: 'Whether public notes in this channel are broadcast to local/hybrid/global timelines and author followers.' }) public broadcastToPublicTimeline: boolean;
	@bool(false, { idx: true }) public federationEnabled: boolean;
	@vcN(64, { comment: 'ActivityPub Group handle (ch_<slug>).' }) public handle: string | null;
	@vcN(64, { comment: 'Lowercased ActivityPub Group handle.' }) public handleLower: string | null;
	@vc(32, { default: 'followers', comment: 'Inbound remote post policy.' }) public postPolicy: ChannelPostPolicy;
	@txtN({ comment: 'ActivityPub Group RSA public key PEM.' }) public publicKeyPem: string | null;
	@txtN({ comment: 'ActivityPub Group RSA private key PEM.' }) public privateKeyPem: string | null;
}

@Entity('channel_block')
@Index('IDX_channel_block_channelId_userId', ['channelId', 'userId'], { unique: true, where: '"userId" IS NOT NULL' })
@Index('IDX_channel_block_channelId_host', ['channelId', 'host'], { unique: true, where: '"host" IS NOT NULL' })
export class MiChannelBlock {
	@pkId() public id: string;
	@colId({ idx: true }) public channelId: MiChannel['id'];
	@fkMany(() => MiChannel) public channel: MiChannel | null;
	@colIdN({ idx: true }) public userId: MiUser['id'] | null;
	@fkMany(() => MiUser, { onDelete: 'CASCADE', nullable: true }) public user: MiUser | null;
	@vcN(128, { idx: true }) public host: string | null;
}

@Entity('channel_following')
@Index(['followerId', 'followeeId'], { unique: true })
export class MiChannelFollowing {
	@pkId() public id: string;
	@colId({ idx: true, comment: 'The followee channel ID.' }) public followeeId: MiChannel['id'];
	@fkMany(() => MiChannel) public followee: MiChannel | null;
	@colId({ idx: true, comment: 'The follower user ID.' }) public followerId: MiUser['id'];
	@fkMany(() => MiUser) public follower: MiUser | null;
}

@Entity('channel_favorite')
@Index(['userId', 'channelId'], { unique: true })
export class MiChannelFavorite {
	@pkId() public id: string;
	@colId({ idx: true }) public channelId: MiChannel['id'];
	@fkMany(() => MiChannel) public channel: MiChannel | null;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
}

@Entity('channel_muting')
@Index(['userId', 'channelId'], {})
export class MiChannelMuting {
	@pkId() public id: string;
	@colId({ idx: true }) public userId: MiUser['id'];
	@fkMany(() => MiUser) public user: MiUser | null;
	@colId({ idx: true }) public channelId: MiChannel['id'];
	@fkMany(() => MiChannel) public channel: MiChannel | null;
	@tsN({ idx: true }) public expiresAt: Date | null;
}
