/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { s } from '@/misc/schema-dsl.js';

export const packedNoteSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	updatedAt: s.dateON(),
	history: s.arrON(s.obj({
			createdAt: s.date(),
			text: s.strN(),
			cw: s.strON(),
			mentions: s.arrO(s.id()),
			fileIds: s.arrO(s.id()),
			files: s.arrO(s.ref("DriveFile")),
			sensitive: s.boolO(),
			emojis: s.arrO(s.str()),
			emojiUrls: s.recO({ anyOf: [{ type: 'string' }] }),
			poll: s.objON({
				expiresAt: s.dateON(),
				multiple: s.bool(),
				choices: s.arr(s.obj({ isVoted: s.bool(), text: s.str(), votes: s.num() })),
			}),
			pollVotersCount: s.numO(),
			renoteId: s.idON(),
		})),
	deletedAt: s.dateON(),
	text: s.strN(),
	cw: s.strON(),
	userId: s.id(),
	user: s.ref("UserLite"),
	replyId: s.idON({ example: 'xxxxxxxxxx' }),
	renoteId: s.idON({ example: 'xxxxxxxxxx' }),
	threadId: s.idON(),
	reply: s.refON("Note"),
	renote: s.refON("Note"),
	threadRoot: s.refON("Note"),
	isHidden: s.boolO(),
	visibility: s.en(['public', 'home', 'followers', 'specified']),
	mentions: s.arrO(s.id()),
	visibleUserIds: s.arrO(s.id()),
	fileIds: s.arrO(s.id()),
	files: s.arrO(s.ref("DriveFile")),
	tags: s.arrO(s.str()),
	poll: s.objON({
		expiresAt: s.dateON(),
		multiple: s.bool(),
		choices: s.arr(s.obj({ isVoted: s.bool(), text: s.str(), votes: s.num() })),
	}),
	emojis: s.recO({ anyOf: [{ type: 'string' }] }),
	channelId: s.idON({ example: 'xxxxxxxxxx' }),
	channel: s.objON({
		id: s.str(),
		name: s.str(),
		color: s.str(),
		isSensitive: s.bool(),
		allowRenoteToExternal: s.bool(),
		federationEnabled: s.boolO(),
		userId: s.strN(),
	}),
	localOnly: s.boolO(),
	reactionAcceptance: s.enN([
			'likeOnly',
			'likeOnlyForRemote',
			'nonSensitiveOnly',
			'nonSensitiveOnlyForLocalLikeOnlyForRemote',
			null,
		]),
	reactionEmojis: s.rec({ anyOf: [{ type: 'string' }] }),
	reactions: s.rec({ anyOf: [{ type: 'number' }] }),
	reactionCount: s.num(),
	renoteCount: s.num(),
	repliesCount: s.num(),
	uri: s.strO(),
	url: s.strO(),
	reactionAndUserPairCache: s.arrO(s.str()),
	clippedCount: s.numO(),
	hasPoll: s.boolO(),
	myReaction: s.strON(),
});

export const packedNoteDraftSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	text: s.strN(),
	cw: s.strN(),
	userId: s.id(),
	user: s.ref("UserLite"),
	replyId: s.idN(),
	renoteId: s.idN(),
	reply: s.refON("Note"),
	renote: s.refON("Note"),
	visibility: s.en(['public', 'home', 'followers', 'specified']),
	visibleUserIds: s.arr(s.id()),
	fileIds: s.arr(s.id()),
	files: s.arrO(s.ref("DriveFile")),
	hashtag: s.strN(),
	poll: s.objN({
		expiresAt: s.dateON(),
		expiredAfter: s.numON(),
		multiple: s.bool(),
		choices: s.arr(s.str()),
	}),
	channelId: s.idN(),
	channel: s.objON({
		id: s.str(),
		name: s.str(),
		color: s.str(),
		isSensitive: s.bool(),
		allowRenoteToExternal: s.bool(),
		federationEnabled: s.boolO(),
		userId: s.strN(),
	}),
	localOnly: s.bool(),
	reactionAcceptance: s.enN([
			'likeOnly',
			'likeOnlyForRemote',
			'nonSensitiveOnly',
			'nonSensitiveOnlyForLocalLikeOnlyForRemote',
			null,
		]),
	scheduledAt: s.numN(),
	isActuallyScheduled: s.bool(),
});

export const packedNoteReactionSchema = s.bareObj({ id: s.id(), createdAt: s.date(), user: s.ref("UserLite"), type: s.str() });

export const packedNoteReactionWithNoteSchema = s.bareObj({
	id: s.id(),
	createdAt: s.date(),
	user: s.ref("UserLite"),
	type: s.str(),
	note: s.ref("Note"),
});

export const packedNoteFavoriteSchema = s.bareObj({
	id: s.id({ example: 'xxxxxxxxxx' }),
	createdAt: s.date(),
	note: s.ref("Note"),
	noteId: s.id(),
});
