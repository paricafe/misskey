/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { s } from '@/misc/schema-dsl.js';
import { ACHIEVEMENT_TYPES } from '@/models/UserProfile.js';
import { systemWebhookEventTypes } from '@/models/SystemWebhook.js';
import { webhookEventTypes } from '@/models/Webhook.js';

export const packedAbuseReportNotificationRecipientSchema = s.bareObj({
	id: s.str(),
	isActive: s.bool(),
	updatedAt: s.date(),
	name: s.str(),
	method: s.en(['email', 'webhook']),
	userId: s.strO(),
	user: s.refO("UserLite"),
	systemWebhookId: s.strO(),
	systemWebhook: s.refO("SystemWebhook"),
});

export const packedAchievementNameSchema = { type: 'string', enum: ACHIEVEMENT_TYPES, optional: false } as const;

export const packedAchievementSchema = s.bareObj({ name: { ref: 'AchievementName' }, unlockedAt: { type: 'number', optional: false } });

export const packedAdSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	expiresAt: s.date(),
	startsAt: s.date(),
	place: s.str(),
	priority: s.str(),
	ratio: s.num(),
	url: s.str(),
	imageUrl: s.str(),
	memo: s.str(),
	dayOfWeek: s.int(),
	isSensitive: s.bool(),
});

export const packedAnnouncementSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	updatedAt: s.dateN(),
	text: s.str(),
	title: s.str(),
	imageUrl: s.strN(),
	icon: s.en(['info', 'warning', 'error', 'success']),
	display: s.en(['dialog', 'normal', 'banner']),
	needConfirmationToRead: s.bool(),
	silence: s.bool(),
	forYou: s.bool(),
	isRead: s.boolO(),
});

export const packedAppSchema = s.bareObj({
	id: s.str(),
	name: s.str(),
	callbackUrl: s.strN(),
	permission: s.arr(s.str()),
	secret: s.strO(),
	isAuthorized: s.boolO(),
});

export const packedDriveFileSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	name: s.str({ example: '192.jpg' }),
	type: s.str({ example: 'image/jpeg' }),
	md5: s.str({ format: 'md5', example: '15eca7fba0480996e2245f5185bf39f2' }),
	size: s.num({ example: 51469 }),
	isSensitive: s.bool(),
	blurhash: s.strN(),
	properties: s.obj({
		width: s.numO({ example: 1280 }),
		height: s.numO({ example: 720 }),
		orientation: s.numO({ example: 8 }),
		avgColor: s.strO({ example: 'rgb(40,65,87)' }),
	}),
	url: s.url(),
	thumbnailUrl: s.urlN(),
	comment: s.strN(),
	folderId: s.idN({ example: 'xxxxxxxxxx' }),
	folder: s.refON("DriveFolder"),
	userId: s.idN({ example: 'xxxxxxxxxx' }),
	user: s.refON("UserLite"),
});

export const packedDriveFolderSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	name: s.str(),
	parentId: s.idN({ example: 'xxxxxxxxxx' }),
	foldersCount: s.numO(),
	filesCount: s.numO(),
	parent: s.refON("DriveFolder"),
});

export const packedEmojiSimpleSchema = s.bareObj({
	aliases: s.arr(s.id()),
	name: s.str(),
	category: s.strN(),
	url: s.str(),
	localOnly: s.boolO(),
	isSensitive: s.boolO(),
	roleIdsThatCanBeUsedThisEmojiAsReaction: s.arrO(s.id()),
});

export const packedEmojiDetailedSchema = s.bareObj({
	id: s.id(),
	aliases: s.arr(s.id()),
	name: s.str(),
	category: s.strN(),
	host: s.strN({ description: 'The local host is represented with `null`.' }),
	url: s.str(),
	license: s.strN(),
	isSensitive: s.bool(),
	localOnly: s.bool(),
	roleIdsThatCanBeUsedThisEmojiAsReaction: s.arr(s.id()),
});

export const packedEmojiDetailedAdminSchema = s.bareObj({
	id: s.id(),
	updatedAt: s.dateN(),
	name: s.str(),
	host: s.strN({ description: 'The local host is represented with `null`.' }),
	publicUrl: s.str(),
	originalUrl: s.str(),
	uri: s.strN(),
	type: s.strN(),
	aliases: s.arr(s.id()),
	category: s.strN(),
	license: s.strN(),
	localOnly: s.bool(),
	isSensitive: s.bool(),
	roleIdsThatCanBeUsedThisEmojiAsReaction: s.bareArr(s.bareObj({ id: s.str({ format: 'misskey:id' }), name: s.str() })),
});

export const packedFlashSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	updatedAt: s.date(),
	userId: s.id(),
	user: s.ref("UserLite"),
	title: s.str(),
	summary: s.str(),
	script: s.str(),
	visibility: s.en(['private', 'public']),
	likedCount: s.num(),
	isLiked: s.boolO(),
});

export const packedGalleryPostSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	updatedAt: s.date(),
	userId: s.id(),
	user: s.ref("UserLite"),
	title: s.str(),
	description: s.strN(),
	fileIds: s.arrO(s.id()),
	files: s.arrO(s.ref("DriveFile")),
	tags: s.arrO(s.str()),
	isSensitive: s.bool(),
	likedCount: s.num(),
	isLiked: s.boolO(),
});

export const packedInviteCodeSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	code: s.str({ example: 'GR6S02ERUA5VR' }),
	expiresAt: s.dateN(),
	createdAt: s.date(),
	createdBy: s.refN("UserLite"),
	usedBy: s.refN("UserLite"),
	usedAt: s.dateN(),
	used: s.bool(),
});

const blockBaseSchema = s.bareObj({ id: s.str(), type: s.str() });

const textBlockSchema = {
	type: 'object',
	properties: {
		...blockBaseSchema.properties,
		type: {
			type: 'string',
			optional: false, nullable: false,
			enum: ['text'],
		},
		text: {
			type: 'string',
			optional: false, nullable: false,
		},
	},
} as const;

const sectionBlockSchema = {
	type: 'object',
	properties: {
		...blockBaseSchema.properties,
		type: {
			type: 'string',
			optional: false, nullable: false,
			enum: ['section'],
		},
		title: {
			type: 'string',
			optional: false, nullable: false,
		},
		children: {
			type: 'array',
			optional: false, nullable: false,
			items: {
				type: 'object',
				optional: false, nullable: false,
				ref: 'PageBlock',
				selfRef: true,
			},
		},
	},
} as const;

const imageBlockSchema = {
	type: 'object',
	properties: {
		...blockBaseSchema.properties,
		type: {
			type: 'string',
			optional: false, nullable: false,
			enum: ['image'],
		},
		fileId: {
			type: 'string',
			optional: false, nullable: true,
		},
	},
} as const;

const noteBlockSchema = {
	type: 'object',
	properties: {
		...blockBaseSchema.properties,
		type: {
			type: 'string',
			optional: false, nullable: false,
			enum: ['note'],
		},
		detailed: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		note: {
			type: 'string',
			optional: false, nullable: true,
		},
	},
} as const;

export const packedPageBlockSchema = {
	type: 'object',
	oneOf: [textBlockSchema, sectionBlockSchema, imageBlockSchema, noteBlockSchema],
} as const;

export const packedPageSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	updatedAt: s.date(),
	userId: s.id(),
	user: s.ref("UserLite"),
	content: s.arr(s.ref("PageBlock")),
	variables: s.arr({ type: 'object', optional: false, nullable: false }),
	title: s.str(),
	name: s.str(),
	summary: s.strN(),
	hideTitleWhenPinned: s.bool(),
	alignCenter: s.bool(),
	font: s.en(['serif', 'sans-serif']),
	script: s.str(),
	eyeCatchingImageId: s.strN(),
	eyeCatchingImage: s.refN("DriveFile"),
	attachedFiles: s.arr(s.ref("DriveFile")),
	likedCount: s.num(),
	isLiked: s.boolO(),
});

export const packedQueueCountSchema = s.bareObj({ waiting: s.num(), active: s.num(), completed: s.num(), failed: s.num(), delayed: s.num() });

export const packedQueueMetricsSchema = s.bareObj({
	meta: s.obj({ count: s.num(), prevTS: s.num(), prevCount: s.num() }),
	data: s.arr(s.num()),
	count: s.num(),
});

export const packedQueueJobSchema = s.bareObj({
	id: s.str(),
	name: s.str(),
	data: { type: 'object', optional: false, nullable: false },
	opts: { type: 'object', optional: false, nullable: false },
	timestamp: s.num(),
	processedOn: s.numO(),
	processedBy: s.strO(),
	finishedOn: s.numO(),
	progress: { type: 'object', optional: false, nullable: false },
	attempts: s.num(),
	delay: s.num(),
	failedReason: s.str(),
	stacktrace: s.arr(s.str()),
	returnValue: { type: 'object', optional: false, nullable: false },
	isFailed: s.bool(),
});

export const packedReversiGameLiteSchema = s.bareObj({
	id: s.id(),
	createdAt: s.date(),
	startedAt: s.dateN(),
	endedAt: s.dateN(),
	isStarted: s.bool(),
	isEnded: s.bool(),
	user1Id: s.id(),
	user2Id: s.id(),
	user1: s.ref("UserLite"),
	user2: s.ref("UserLite"),
	winnerId: s.idN(),
	winner: s.refN("UserLite"),
	surrenderedUserId: s.idN(),
	timeoutUserId: s.idN(),
	black: s.numN(),
	bw: s.en(['random', '1', '2']),
	noIrregularRules: s.bool(),
	isLlotheo: s.bool(),
	canPutEverywhere: s.bool(),
	loopedBoard: s.bool(),
	timeLimitForEachTurn: s.num(),
});

export const packedReversiGameDetailedSchema = s.bareObj({
	id: s.id(),
	createdAt: s.date(),
	startedAt: s.dateN(),
	endedAt: s.dateN(),
	isStarted: s.bool(),
	isEnded: s.bool(),
	form1: { type: 'object', optional: false, nullable: true },
	form2: { type: 'object', optional: false, nullable: true },
	user1Ready: s.bool(),
	user2Ready: s.bool(),
	user1Id: s.id(),
	user2Id: s.id(),
	user1: s.ref("UserLite"),
	user2: s.ref("UserLite"),
	winnerId: s.idN(),
	winner: s.refN("UserLite"),
	surrenderedUserId: s.idN(),
	timeoutUserId: s.idN(),
	black: s.numN(),
	bw: s.en(['random', '1', '2']),
	noIrregularRules: s.bool(),
	isLlotheo: s.bool(),
	canPutEverywhere: s.bool(),
	loopedBoard: s.bool(),
	timeLimitForEachTurn: s.num(),
	logs: s.arr(s.arr({ type: 'number' })),
	map: s.arr(s.str()),
});

export const packedSigninSchema = s.bareObj({
	id: s.str(),
	createdAt: s.date(),
	ip: s.str(),
	headers: { type: 'object', optional: false, nullable: false },
	success: s.bool(),
});

export const packedSystemWebhookSchema = s.bareObj({
	id: s.str(),
	isActive: s.bool(),
	updatedAt: s.date(),
	latestSentAt: s.dateN(),
	latestStatus: s.numN(),
	name: s.str(),
	on: s.bareArr(s.en(systemWebhookEventTypes)),
	url: s.str(),
	secret: s.str(),
});

export const packedUserWebhookSchema = s.bareObj({
	id: s.id(),
	userId: s.id(),
	name: s.str(),
	on: s.bareArr(s.en(webhookEventTypes)),
	url: s.str(),
	secret: s.str(),
	active: s.bool(),
	latestSentAt: s.dateN(),
	latestStatus: s.intN(),
});
