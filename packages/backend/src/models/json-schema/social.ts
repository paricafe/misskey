/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { s } from '@/misc/schema-dsl.js';

export const packedAntennaSchema = s.bareObj({
	id: s.id(),
	createdAt: s.date(),
	name: s.str(),
	keywords: s.arr(s.arr(s.str())),
	excludeKeywords: s.arr(s.arr(s.str())),
	src: s.en(['home', 'all', 'users', 'list', 'users_blacklist']),
	userListId: s.idN(),
	users: s.arr(s.str()),
	caseSensitive: s.bool({ default: false }),
	localOnly: s.bool({ default: false }),
	excludeBots: s.bool({ default: false }),
	withReplies: s.bool({ default: false }),
	withFile: s.bool(),
	isActive: s.bool(),
	hasUnreadNote: s.bool({ default: false }),
	notify: s.bool({ default: false }),
	excludeNotesInSensitiveChannel: s.bool({ default: false }),
});

export const packedBlockingSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	blockeeId: s.id(),
	blockee: s.ref("UserDetailedNotMe"),
});

export const packedChannelSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	lastNotedAt: s.dateN(),
	name: s.str(),
	description: s.strN(),
	userId: s.idN(),
	bannerUrl: s.urlN(),
	bannerId: s.idN(),
	avatarUrl: s.urlN(),
	avatarId: s.idN(),
	pinnedNoteIds: s.arr({ type: 'string', format: 'id' }),
	color: s.str(),
	isArchived: s.bool(),
	usersCount: s.num(),
	notesCount: s.num(),
	isSensitive: s.bool(),
	allowRenoteToExternal: s.bool(),
	broadcastToPublicTimeline: s.bool(),
	federationEnabled: s.bool(),
	handle: s.strN(),
	postPolicy: s.en(['open', 'followers', 'local_only']),
	federatedAddress: s.strN(),
	isFollowing: s.boolO(),
	isFavorited: s.boolO(),
	isMuting: s.boolO(),
	pinnedNotes: s.arrO(s.ref("Note")),
});

export const packedClipSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	lastClippedAt: s.dateN(),
	userId: s.id(),
	user: s.ref("UserLite"),
	name: s.str(),
	description: s.strN(),
	isPublic: s.bool(),
	favoritedCount: s.num(),
	isFavorited: s.boolO(),
	notesCount: s.intO(),
});

export const packedFollowingSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	followeeId: s.id(),
	followerId: s.id(),
	followee: s.refO("UserDetailedNotMe"),
	follower: s.refO("UserDetailedNotMe"),
});

export const packedHashtagSchema = s.bareObj({
	tag: s.str({ example: 'misskey' }),
	mentionedUsersCount: s.num(),
	mentionedLocalUsersCount: s.num(),
	mentionedRemoteUsersCount: s.num(),
	attachedUsersCount: s.num(),
	attachedLocalUsersCount: s.num(),
	attachedRemoteUsersCount: s.num(),
});

export const packedMutingSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	expiresAt: s.dateN(),
	muteeId: s.id(),
	mutee: s.ref("UserDetailedNotMe"),
});

export const packedRenoteMutingSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	muteeId: s.id(),
	mutee: s.ref("UserDetailedNotMe"),
});

export const packedUserListSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	name: s.str(),
	userIds: s.arrO(s.id()),
	isPublic: s.bool(),
});

export const packedFederationInstanceSchema = s.bareObj({
	id: s.id(),
	firstRetrievedAt: s.date(),
	host: s.str({ example: 'misskey.example.com' }),
	usersCount: s.num(),
	notesCount: s.num(),
	followingCount: s.num(),
	followersCount: s.num(),
	isNotResponding: s.bool(),
	isSuspended: s.bool(),
	suspensionState: s.en([
			'none',
			'manuallySuspended',
			'goneSuspended',
			'autoSuspendedForNotResponding',
			'softwareSuspended',
		]),
	isBlocked: s.bool(),
	softwareName: s.strN({ example: 'misskey' }),
	softwareVersion: s.strN(),
	openRegistrations: s.boolN({ example: true }),
	name: s.strN(),
	description: s.strN(),
	maintainerName: s.strN(),
	maintainerEmail: s.strN(),
	isSilenced: s.bool(),
	isMediaSilenced: s.bool(),
	iconUrl: s.urlN(),
	faviconUrl: s.urlN(),
	themeColor: s.strN(),
	infoUpdatedAt: s.dateN(),
	latestRequestReceivedAt: s.dateN(),
	moderationNote: s.strON(),
});
