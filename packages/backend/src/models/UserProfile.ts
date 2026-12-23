/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Column, Entity, Index } from 'typeorm';
import { followingVisibilities, followersVisibilities, notificationTypes } from '@/types.js';
import { bool, colIdN, en, fkOne, intN, jsonb, pkId, vc, vcArr, vcN } from './util/columns.js';
import { MiPage } from './content-models.js';
import { MiUser } from './User.js';
import type { MiUserList } from './social-models.js';

@Entity('user_profile')
@Index('IDX_fcb770976ff8240af5799e3ffc', { synchronize: false })
@Index('IDX_USERPROFILE_BIRTHDAY_DATE', { synchronize: false })
@Index('IDX_user_profile_email', ['email'], { where: '"email" IS NOT NULL' })
@Index('IDX_user_profile_emailVerifyCode', ['emailVerifyCode'], { where: '"emailVerifyCode" IS NOT NULL' })
export class MiUserProfile {
	@pkId() public userId: MiUser['id'];
	@fkOne(() => MiUser) public user: MiUser | null;
	@vcN(128, { comment: 'The location of the User.' }) public location: string | null;
	@Column('char', { length: 10, nullable: true, comment: 'The birthday (YYYY-MM-DD) of the User.' }) public birthday: string | null;
	@vcN(2048, { comment: 'The description (bio) of the User.' }) public description: string | null;
	@vcN(256) public followedMessage: string | null;
	@jsonb([]) public fields: { name: string; value: string }[];
	@vcArr() public verifiedLinks: string[];
	@vcN(32) public lang: string | null;
	@vcN(512, { comment: 'Remote URL of the user.' }) public url: string | null;
	@vcN(128, { comment: 'The email address of the User.' }) public email: string | null;
	@vcN(128) public emailVerifyCode: string | null;
	@bool(false) public emailVerified: boolean;
	@jsonb(['follow', 'receiveFollowRequest']) public emailNotificationTypes: string[];
	@bool(true) public publicReactions: boolean;
	@en(followingVisibilities, { default: 'public' }) public followingVisibility: typeof followingVisibilities[number];
	@en(followersVisibilities, { default: 'public' }) public followersVisibility: typeof followersVisibilities[number];
	@vcN(128) public twoFactorTempSecret: string | null;
	@vcN(128) public twoFactorSecret: string | null;
	@vc(undefined, { nullable: true, array: true }) public twoFactorBackupSecret: string[] | null;
	@bool(false) public twoFactorEnabled: boolean;
	@bool(false) public securityKeysAvailable: boolean;
	@bool(false) public usePasswordLessLogin: boolean;
	@vcN(128, { comment: 'The password hash of the User. It will be null if the origin of the user is remote.' }) public password: string | null;
	@vc(8192, { default: '' }) public moderationNote: string | null;
	@jsonb({}, { comment: 'The client-specific data of the User.' }) public clientData: Record<string, any>;
	@jsonb({}, { comment: 'The room data of the User.' }) public room: Record<string, any>;
	@bool(false) public autoAcceptFollowed: boolean;
	@intN() public followApprovalLocalSeconds: number | null;
	@intN() public followApprovalRemoteSeconds: number | null;
	@bool(false, { comment: 'Whether reject index by crawler.' }) public noCrawle: boolean;
	@bool(true) public preventAiLearning: boolean;
	@bool(false) public alwaysMarkNsfw: boolean;
	@bool(false) public autoSensitive: boolean;
	@bool(false) public carefulBot: boolean;
	@bool(true) public injectFeaturedNote: boolean;
	@bool(true) public receiveAnnouncementEmail: boolean;
	@colIdN() public pinnedPageId: MiPage['id'] | null;
	@fkOne(() => MiPage, { onDelete: 'SET NULL' }) public pinnedPage: MiPage | null;
	@bool(false, { select: false }) public enableWordMute: boolean;
	@jsonb([]) public mutedWords: (string[] | string)[];
	@jsonb([]) public hardMutedWords: (string[] | string)[];
	@jsonb([], { comment: 'List of instances muted by the user.' }) public mutedInstances: string[];
	@jsonb({}) public notificationRecieveConfig: {
		[notificationType in typeof notificationTypes[number]]?:
			| { type: 'all' | 'never' | 'following' | 'follower' | 'mutualFollow' | 'followingOrFollower' }
			| { type: 'list'; userListId: MiUserList['id'] };
	};
	@vcArr(32) public loggedInDates: string[];
	@jsonb([]) public achievements: { name: typeof ACHIEVEMENT_TYPES[number]; unlockedAt: number }[];
	@vcN(128, { idx: true, comment: '[Denormalized]' }) public userHost: string | null;

	constructor(data: Partial<MiUserProfile>) { if (data) Object.assign(this, data); }
}

export const ACHIEVEMENT_TYPES = [
	'notes1', 'notes10', 'notes100', 'notes500', 'notes1000', 'notes5000', 'notes10000', 'notes20000',
	'notes30000', 'notes40000', 'notes50000', 'notes60000', 'notes70000', 'notes80000', 'notes90000', 'notes100000',
	'login3', 'login7', 'login15', 'login30', 'login60', 'login100', 'login200', 'login300',
	'login400', 'login500', 'login600', 'login700', 'login800', 'login900', 'login1000',
	'passedSinceAccountCreated1', 'passedSinceAccountCreated2', 'passedSinceAccountCreated3',
	'loggedInOnBirthday', 'loggedInOnNewYearsDay', 'noteClipped1', 'noteFavorited1', 'myNoteFavorited1',
	'profileFilled', 'markedAsCat', 'following1', 'following10', 'following50', 'following100', 'following300',
	'followers1', 'followers10', 'followers50', 'followers100', 'followers300', 'followers500', 'followers1000',
	'collectAchievements30', 'viewAchievements3min', 'iLoveMisskey', 'foundTreasure', 'client30min', 'client60min',
	'noteDeletedWithin1min', 'postedAtLateNight', 'postedAt0min0sec', 'selfQuote', 'htl20npm', 'viewInstanceChart',
	'outputHelloWorldOnScratchpad', 'open3windows', 'driveFolderCircularReference', 'reactWithoutRead',
	'clickedClickHere', 'justPlainLucky', 'setNameToSyuilo', 'cookieClicked', 'brainDiver',
	'smashTestNotificationButton', 'tutorialCompleted', 'bubbleGameExplodingHead', 'bubbleGameDoubleExplodingHead',
] as const;
