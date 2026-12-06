/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { s } from '@/misc/schema-dsl.js';

export const notificationRecieveConfig = {
	type: 'object',
	oneOf: [
		{
			type: 'object',
			nullable: false,
			properties: {
			type: {
				type: 'string',
				nullable: false,
				enum: ['all', 'following', 'follower', 'mutualFollow', 'followingOrFollower', 'never'],
			},
		},
			required: ['type'],
		},
		{
			type: 'object',
			nullable: false,
			properties: {
			type: { type: 'string', nullable: false, enum: ['list'] },
			userListId: { type: 'string', format: 'misskey:id' },
		},
			required: ['type', 'userListId'],
		},
	],
} as const;

export const packedUserLiteSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	name: s.strN({ example: '藍' }),
	username: s.str({ example: 'ai' }),
	host: s.strN({
		example: 'misskey.example.com',
		description: 'The local host is represented with `null`.',
	}),
	avatarUrl: s.url(),
	avatarBlurhash: s.strN(),
	avatarDecorations: s.arr(s.obj({
			id: s.id(),
			angle: s.numO(),
			flipH: s.boolO(),
			url: s.url(),
			offsetX: s.numO(),
			offsetY: s.numO(),
		})),
	isBot: s.boolO(),
	isCat: s.boolO(),
	requireSigninToViewContents: s.boolO(),
	makeNotesFollowersOnlyBefore: s.numON(),
	makeNotesHiddenBefore: s.numON(),
	instance: s.objO({
		name: s.strN(),
		softwareName: s.strN(),
		softwareVersion: s.strN(),
		iconUrl: s.strN(),
		faviconUrl: s.strN(),
		themeColor: s.strN(),
	}),
	emojis: s.rec({ type: 'string' }),
	onlineStatus: s.en(['unknown', 'online', 'active', 'offline']),
	badgeRoles: s.arrO(s.obj({ name: s.str(), iconUrl: s.strN(), displayOrder: s.num() })),
});

export const packedUserDetailedNotMeOnlySchema = s.bareObj({
	url: s.urlN(),
	uri: s.strN({ format: 'uri' }),
	movedTo: s.strN({ format: 'uri' }),
	alsoKnownAs: s.arrN(s.id()),
	createdAt: s.date(),
	updatedAt: s.dateN(),
	lastFetchedAt: s.dateN(),
	bannerUrl: s.urlN(),
	bannerBlurhash: s.strN(),
	isLocked: s.bool(),
	isSilenced: s.bool(),
	isSuspended: s.bool({ example: false }),
	description: s.strN({ example: 'Hi masters, I am Ai!' }),
	location: s.strN(),
	birthday: s.strN({ example: '2018-03-12' }),
	lang: s.strN({ example: 'ja-JP' }),
	fields: s.arr(s.obj({ name: s.str(), value: s.str() }), { maxItems: 16 }),
	verifiedLinks: s.arr(s.url()),
	followersCount: s.num(),
	followingCount: s.num(),
	notesCount: s.num(),
	pinnedNoteIds: s.arr(s.id()),
	pinnedNotes: s.arr(s.ref("Note")),
	pinnedPageId: s.strN(),
	pinnedPage: s.refN("Page"),
	publicReactions: s.bool(),
	followingVisibility: s.en(['public', 'followers', 'private']),
	followersVisibility: s.en(['public', 'followers', 'private']),
	chatScope: s.en(['everyone', 'following', 'followers', 'mutual', 'none']),
	canChat: s.bool(),
	roles: s.arr(s.ref("RoleLite")),
	followedMessage: s.strON(),
	memo: s.strN(),
	moderationNote: s.strO(),
	twoFactorEnabled: s.boolO(),
	usePasswordLessLogin: s.boolO(),
	securityKeys: s.boolO(),
	isFollowing: s.boolO(),
	isFollowed: s.boolO(),
	hasPendingFollowRequestFromYou: s.boolO(),
	hasPendingFollowRequestToYou: s.boolO(),
	isBlocking: s.boolO(),
	isBlocked: s.boolO(),
	isMuted: s.boolO(),
	isRenoteMuted: s.boolO(),
	notify: s.enO(['normal', 'none']),
	withReplies: s.boolO(),
});

export const packedMeDetailedOnlySchema = s.bareObj({
	avatarId: s.idN(),
	bannerId: s.idN(),
	followedMessage: s.strN(),
	isModerator: s.bool(),
	isAdmin: s.bool(),
	injectFeaturedNote: s.bool(),
	receiveAnnouncementEmail: s.bool(),
	alwaysMarkNsfw: s.bool(),
	autoSensitive: s.bool(),
	carefulBot: s.bool(),
	autoAcceptFollowed: s.bool(),
	followApprovalLocalSeconds: s.numN(),
	followApprovalRemoteSeconds: s.numN(),
	noCrawle: s.bool(),
	preventAiLearning: s.bool(),
	isExplorable: s.bool(),
	isDeleted: s.bool(),
	twoFactorBackupCodesStock: s.en(['full', 'partial', 'none']),
	hideOnlineStatus: s.bool(),
	hasUnreadSpecifiedNotes: s.bool(),
	hasUnreadMentions: s.bool(),
	hasUnreadAnnouncement: s.bool(),
	unreadAnnouncements: s.arr(s.ref("Announcement")),
	hasUnreadAntenna: s.bool(),
	hasUnreadChannel: s.bool(),
	hasUnreadChatMessages: s.bool(),
	hasUnreadNotification: s.bool(),
	hasPendingReceivedFollowRequest: s.bool(),
	pendingReceivedFollowRequestsCount: s.num(),
	unreadNotificationsCount: s.num(),
	mutedWords: s.arr(s.arr(s.str())),
	hardMutedWords: s.arr(s.arr(s.str())),
	mutedInstances: s.arr(s.str()),
	notificationRecieveConfig: s.obj({
		note: {
			optional: true,
			...notificationRecieveConfig,
		},
		follow: {
			optional: true,
			...notificationRecieveConfig,
		},
		mention: {
			optional: true,
			...notificationRecieveConfig,
		},
		reply: {
			optional: true,
			...notificationRecieveConfig,
		},
		renote: {
			optional: true,
			...notificationRecieveConfig,
		},
		quote: {
			optional: true,
			...notificationRecieveConfig,
		},
		reaction: {
			optional: true,
			...notificationRecieveConfig,
		},
		pollEnded: {
			optional: true,
			...notificationRecieveConfig,
		},
		scheduledNotePosted: {
			optional: true,
			...notificationRecieveConfig,
		},
		scheduledNotePostFailed: {
			optional: true,
			...notificationRecieveConfig,
		},
		receiveFollowRequest: {
			optional: true,
			...notificationRecieveConfig,
		},
		followRequestAccepted: {
			optional: true,
			...notificationRecieveConfig,
		},
		roleAssigned: {
			optional: true,
			...notificationRecieveConfig,
		},
		chatRoomInvitationReceived: {
			optional: true,
			...notificationRecieveConfig,
		},
		achievementEarned: {
			optional: true,
			...notificationRecieveConfig,
		},
		app: {
			optional: true,
			...notificationRecieveConfig,
		},
		test: {
			optional: true,
			...notificationRecieveConfig,
		},
		login: {
			optional: true,
			...notificationRecieveConfig,
		},
		createToken: {
			optional: true,
			...notificationRecieveConfig,
		},
		exportCompleted: {
			optional: true,
			...notificationRecieveConfig,
		},
	}),
	emailNotificationTypes: s.arr(s.str()),
	achievements: s.arr({ ref: 'Achievement' }),
	loggedInDays: s.num(),
	policies: s.ref("RolePolicies"),
	twoFactorEnabled: s.bool({ default: false }),
	usePasswordLessLogin: s.bool({ default: false }),
	securityKeys: s.bool({ default: false }),
	email: s.strON(),
	signupReason: s.strON(),
	emailVerified: s.boolON(),
	securityKeysList: s.arrO(s.obj({ id: s.id({ example: 'xxxxxxxxxx' }), name: s.str(), lastUsed: s.date() })),
});

export const packedUserDetailedNotMeSchema = {
	type: 'object',
	allOf: [
		{ type: 'object', ref: 'UserLite' },
		{ type: 'object', ref: 'UserDetailedNotMeOnly' },
	],
} as const;

export const packedMeDetailedSchema = {
	type: 'object',
	allOf: [
		{ type: 'object', ref: 'UserLite' },
		{ type: 'object', ref: 'UserDetailedNotMeOnly' },
		{ type: 'object', ref: 'MeDetailedOnly' },
	],
} as const;

export const packedUserDetailedSchema = {
	oneOf: [{ type: 'object', ref: 'UserDetailedNotMe' }, { type: 'object', ref: 'MeDetailed' }],
} as const;

export const packedUserSchema = { oneOf: [{ type: 'object', ref: 'UserLite' }, { type: 'object', ref: 'UserDetailed' }] } as const;
