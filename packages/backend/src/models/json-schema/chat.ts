/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { s } from '@/misc/schema-dsl.js';

export const packedChatMessageSchema = s.bareObj({
	id: s.str(),
	createdAt: s.date(),
	fromUserId: s.str(),
	fromUser: s.ref("UserLite"),
	toUserId: s.strON(),
	toUser: s.refON("UserLite"),
	toRoomId: s.strON(),
	toRoom: s.refON("ChatRoom"),
	text: s.strON(),
	fileId: s.strON(),
	file: s.refON("DriveFile"),
	isRead: s.boolO(),
	reactions: s.arr(s.obj({ reaction: s.str(), user: s.ref("UserLite") })),
});

export const packedChatMessageLiteSchema = s.bareObj({
	id: s.str(),
	createdAt: s.date(),
	fromUserId: s.str(),
	fromUser: s.refO("UserLite"),
	toUserId: s.strON(),
	toRoomId: s.strON(),
	text: s.strON(),
	fileId: s.strON(),
	file: s.refON("DriveFile"),
	reactions: s.arr(s.obj({ reaction: s.str(), user: s.refON("UserLite") })),
});

export const packedChatMessageLiteFor1on1Schema = s.bareObj({
	id: s.str(),
	createdAt: s.date(),
	fromUserId: s.str(),
	toUserId: s.str(),
	text: s.strON(),
	fileId: s.strON(),
	file: s.refON("DriveFile"),
	reactions: s.arr(s.obj({ reaction: s.str() })),
});

export const packedChatMessageLiteForRoomSchema = s.bareObj({
	id: s.str(),
	createdAt: s.date(),
	fromUserId: s.str(),
	fromUser: s.ref("UserLite"),
	toRoomId: s.str(),
	text: s.strON(),
	fileId: s.strON(),
	file: s.refON("DriveFile"),
	reactions: s.arr(s.obj({ reaction: s.str(), user: s.ref("UserLite") })),
});

export const packedChatRoomSchema = s.bareObj({
	id: s.str(),
	createdAt: s.date(),
	ownerId: s.str(),
	owner: s.ref("UserLite"),
	name: s.str(),
	description: s.str(),
	isMuted: s.boolO(),
	invitationExists: s.boolO(),
});

export const packedChatRoomInvitationSchema = s.bareObj({
	id: s.str(),
	createdAt: s.date(),
	userId: s.str(),
	user: s.ref("UserLite"),
	roomId: s.str(),
	room: s.ref("ChatRoom"),
});

export const packedChatRoomMembershipSchema = s.bareObj({
	id: s.str(),
	createdAt: s.date(),
	userId: s.str(),
	user: s.refO("UserLite"),
	roomId: s.str(),
	room: s.refO("ChatRoom"),
});
