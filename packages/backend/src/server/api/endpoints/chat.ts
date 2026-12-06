/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { ChatMessageAccessError } from '@/core/ChatService.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';

export const chatEndpoints = {
	'chat/history': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'read:chat',
		res: s.arr(s.ref('ChatMessage')),
		errors: {},
	}, p.obj({
		limit: p.int({ minimum: 1, maximum: 100, default: 10 }),
		room: p.bool({ default: false }),
	}), async (ps, me, ctx) => {
		await ctx.chatService.checkChatAvailability(me.id, 'read');

		const history = ps.room ? await ctx.chatService.roomHistory(me.id, ps.limit) : await ctx.chatService.userHistory(me.id, ps.limit);

		const packedMessages = await ctx.chatEntityService.packMessagesDetailed(history, me);

		if (ps.room) {
			const roomIds = history.map(m => m.toRoomId!);
			const readStateMap = await ctx.chatService.getRoomReadStateMap(me.id, roomIds);

			for (const message of packedMessages) {
				message.isRead = readStateMap[message.toRoomId!] ?? false;
			}
		} else {
			const otherIds = history.map(m => m.fromUserId === me.id ? m.toUserId! : m.fromUserId!);
			const readStateMap = await ctx.chatService.getUserReadStateMap(me.id, otherIds);

			for (const message of packedMessages) {
				const otherId = message.fromUserId === me.id ? message.toUserId! : message.fromUserId!;
				message.isRead = readStateMap[otherId] ?? false;
			}
		}

		return packedMessages;
	}),
	'chat/messages/create-to-room': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:chat',
		limit: {
			duration: ms('1hour'),
			max: 500,
		},
		res: s.ref('ChatMessageLiteForRoom'),
		errors: {
			noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '8098520d-2da5-4e8f-8ee1-df78b55a4ec6'),
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'b6accbd3-1d7b-4d9f-bdb7-eb185bac06db'),
			contentRequired: err('CONTENT_REQUIRED', 'Content required. You need to set text or fileId.', '340517b7-6d04-42c0-bac1-37ee804e3594'),
		},
	}, p.obj({ text: p.strN({ maxLength: 2000 }), fileId: p.id(), toRoomId: p.id() }, ['toRoomId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');

		const room = await ctx.chatService.findRoomById(ps.toRoomId);
		if (room == null) {
			throw new ApiError(ext.errors.noSuchRoom);
		}

		let file = null;
		if (ps.fileId != null) {
			file = await ctx.driveFilesRepository.findOneBy({
				id: ps.fileId,
				userId: me.id,
			});

			if (file == null) {
				throw new ApiError(ext.errors.noSuchFile);
			}
		}

		if (ps.text == null && file == null) {
			throw new ApiError(ext.errors.contentRequired);
		}

		return await ctx.chatService.createMessageToRoom(me, room, {
			text: ps.text,
			file: file,
		});
	}),
	'chat/messages/create-to-user': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:chat',
		limit: {
			duration: ms('1hour'),
			max: 500,
		},
		res: s.ref('ChatMessageLiteFor1on1'),
		errors: {
			recipientIsYourself: err('RECIPIENT_IS_YOURSELF', 'You can not send a message to yourself.', '17e2ba79-e22a-4cbc-bf91-d327643f4a7e'),
			noSuchUser: err('NO_SUCH_USER', 'No such user.', '11795c64-40ea-4198-b06e-3c873ed9039d'),
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', '4372b8e2-185d-4146-8749-2f68864a3e5f'),
			contentRequired: err('CONTENT_REQUIRED', 'Content required. You need to set text or fileId.', '25587321-b0e6-449c-9239-f8925092942c'),
			youHaveBeenBlocked: err('YOU_HAVE_BEEN_BLOCKED', 'You cannot send a message because you have been blocked by this user.', 'c15a5199-7422-4968-941a-2a462c478f7d'),
		},
	}, p.obj({ text: p.strN({ maxLength: 2000 }), fileId: p.id(), toUserId: p.id() }, ['toUserId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');

		let file = null;
		if (ps.fileId != null) {
			file = await ctx.driveFilesRepository.findOneBy({
				id: ps.fileId,
				userId: me.id,
			});

			if (file == null) {
				throw new ApiError(ext.errors.noSuchFile);
			}
		}

		if (ps.text == null && file == null) {
			throw new ApiError(ext.errors.contentRequired);
		}

		if (ps.toUserId === me.id) {
			throw new ApiError(ext.errors.recipientIsYourself);
		}

		const toUser = await ctx.getterService.getUser(ps.toUserId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		return await ctx.chatService.createMessageToUser(me, toUser, {
			text: ps.text,
			file: file,
		});
	}),
	'chat/messages/delete': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'write:chat',
		errors: {
			noSuchMessage: err('NO_SUCH_MESSAGE', 'No such message.', '36b67f0e-66a6-414b-83df-992a55294f17'),
		},
	}, p.obj({ messageId: p.id() }, ['messageId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');

		const message = await ctx.chatService.findMyMessageById(me.id, ps.messageId);
		if (message == null) {
			throw new ApiError(ext.errors.noSuchMessage);
		}
		await ctx.chatService.deleteMessage(message);
	}),
	'chat/messages/react': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'write:chat',
		errors: {
			noSuchMessage: err('NO_SUCH_MESSAGE', 'No such message.', '9b5839b9-0ba0-4351-8c35-37082093d200'),
		},
	}, p.obj({ messageId: p.id(), reaction: p.str() }, ['messageId', 'reaction']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');

		try {
			await ctx.chatService.react(ps.messageId, me.id, ps.reaction);
		} catch (e) {
			if (e instanceof ChatMessageAccessError) throw new ApiError(ext.errors.noSuchMessage);
			throw e;
		}
	}),
	'chat/messages/room-timeline': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'read:chat',
		res: s.arr(s.ref('ChatMessageLiteForRoom')),
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', 'c4d9f88c-9270-4632-b032-6ed8cee36f7f') },
	}, p.paged({ roomId: p.id() }, ['roomId']), async (ps, me, ctx, ext) => {
		const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : null);
		const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : null);

		await ctx.chatService.checkChatAvailability(me.id, 'read');

		const room = await ctx.chatService.findRoomById(ps.roomId);
		if (room == null) {
			throw new ApiError(ext.errors.noSuchRoom);
		}

		if (!await ctx.chatService.hasPermissionToViewRoomTimeline(me.id, room)) {
			throw new ApiError(ext.errors.noSuchRoom);
		}

		const messages = await ctx.chatService.roomTimeline(room.id, ps.limit, sinceId, untilId);

		ctx.chatService.readRoomChatMessage(me.id, room.id);

		return await ctx.chatEntityService.packMessagesLiteForRoom(messages);
	}),
	'chat/messages/search': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'read:chat',
		res: s.arr(s.ref('ChatMessage')),
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '460b3669-81b0-4dc9-a997-44442141bf83') },
	}, p.obj({
		query: p.str({ minLength: 1, maxLength: 256 }),
		limit: p.int({ minimum: 1, maximum: 100, default: 10 }),
		userId: p.idN(),
		roomId: p.idN(),
	}, ['query']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'read');

		if (ps.roomId != null) {
			const room = await ctx.chatService.findRoomById(ps.roomId);
			if (room == null) {
				throw new ApiError(ext.errors.noSuchRoom);
			}

			if (!(await ctx.chatService.isRoomMember(room, me.id))) {
				throw new ApiError(ext.errors.noSuchRoom);
			}
		}

		const messages = await ctx.chatService.searchMessages(me.id, ps.query, ps.limit, {
			userId: ps.userId,
			roomId: ps.roomId,
		});

		return await ctx.chatEntityService.packMessagesDetailed(messages, me);
	}),
	'chat/messages/show': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'read:chat',
		res: s.ref('ChatMessage'),
		errors: {
			noSuchMessage: err('NO_SUCH_MESSAGE', 'No such message.', '3710865b-1848-4da9-8d61-cfed15510b93'),
		},
	}, p.obj({ messageId: p.id() }, ['messageId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'read');

		const message = await ctx.chatService.findMessageById(ps.messageId);
		if (message == null) {
			throw new ApiError(ext.errors.noSuchMessage);
		}
		if (message.fromUserId !== me.id && message.toUserId !== me.id && !(await ctx.roleService.isModerator(me))) {
			throw new ApiError(ext.errors.noSuchMessage);
		}
		return ctx.chatEntityService.packMessageDetailed(message, me);
	}),
	'chat/messages/unreact': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'write:chat',
		errors: {
			noSuchMessage: err('NO_SUCH_MESSAGE', 'No such message.', 'c39ea42f-e3ca-428a-ad57-390e0a711595'),
		},
	}, p.obj({ messageId: p.id(), reaction: p.str() }, ['messageId', 'reaction']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');

		try {
			await ctx.chatService.unreact(ps.messageId, me.id, ps.reaction);
		} catch (e) {
			if (e instanceof ChatMessageAccessError) throw new ApiError(ext.errors.noSuchMessage);
			throw e;
		}
	}),
	'chat/messages/user-timeline': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'read:chat',
		res: s.arr(s.ref('ChatMessageLiteFor1on1')),
		errors: { noSuchUser: err('NO_SUCH_USER', 'No such user.', '11795c64-40ea-4198-b06e-3c873ed9039d') },
	}, p.paged({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : null);
		const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : null);

		await ctx.chatService.checkChatAvailability(me.id, 'read');

		const other = await ctx.getterService.getUser(ps.userId).catch(err => {
			if (err.id === '15348ddd-432d-49c2-8a5a-8069753becff') throw new ApiError(ext.errors.noSuchUser);
			throw err;
		});

		const messages = await ctx.chatService.userTimeline(me.id, other.id, ps.limit, sinceId, untilId);

		ctx.chatService.readUserChatMessage(me.id, other.id);

		return await ctx.chatEntityService.packMessagesLiteFor1on1(messages);
	}),
	'chat/read-all': defineEndpoint({ tags: ['chat'], requireCredential: true, kind: 'write:chat', errors: {} }, p.obj({}), async (_ps, me, ctx) => {
		await ctx.chatService.checkChatAvailability(me.id, 'read');

		await ctx.chatService.readAllChatMessages(me.id);
	}),
	'chat/rooms/create': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:chat',
		limit: {
			duration: ms('1day'),
			max: 10,
		},
		res: s.ref('ChatRoom'),
		errors: {},
	}, p.obj({ name: p.str({ maxLength: 256 }), description: p.str({ maxLength: 1024 }) }, ['name']), async (ps, me, ctx) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');

		const room = await ctx.chatService.createRoom(me, {
			name: ps.name,
			description: ps.description ?? '',
		});
		return await ctx.chatEntityService.packRoom(room);
	}),
	'chat/rooms/delete': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'write:chat',
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', 'd4e3753d-97bf-4a19-ab8e-21080fbc0f4b') },
	}, p.obj({ roomId: p.id() }, ['roomId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');

		const room = await ctx.chatService.findRoomById(ps.roomId);
		if (room == null) {
			throw new ApiError(ext.errors.noSuchRoom);
		}

		if (!await ctx.chatService.hasPermissionToDeleteRoom(me.id, room)) {
			throw new ApiError(ext.errors.noSuchRoom);
		}

		await ctx.chatService.deleteRoom(room, me);
	}),
	'chat/rooms/invitations/create': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		prohibitMoved: true,
		kind: 'write:chat',
		limit: {
			duration: ms('1day'),
			max: 50,
		},
		res: s.ref('ChatRoomInvitation'),
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '916f9507-49ba-4e90-b57f-1fd4deaa47a5') },
	}, p.obj({ roomId: p.id(), userId: p.id() }, ['roomId', 'userId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');

		const room = await ctx.chatService.findMyRoomById(me.id, ps.roomId);
		if (room == null) {
			throw new ApiError(ext.errors.noSuchRoom);
		}
		const invitation = await ctx.chatService.createRoomInvitation(me.id, room.id, ps.userId);
		return await ctx.chatEntityService.packRoomInvitation(invitation, me);
	}),
	'chat/rooms/invitations/ignore': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'write:chat',
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '5130557e-5a11-4cfb-9cc5-fe60cda5de0d') },
	}, p.obj({ roomId: p.id() }, ['roomId']), async (ps, me, ctx) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');

		await ctx.chatService.ignoreRoomInvitation(me.id, ps.roomId);
	}),
	'chat/rooms/invitations/inbox': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'read:chat',
		res: s.arr(s.ref('ChatRoomInvitation')),
		errors: {},
	}, p.paged({}, undefined, 30), async (ps, me, ctx) => {
		const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : null);
		const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : null);

		await ctx.chatService.checkChatAvailability(me.id, 'read');

		const invitations = await ctx.chatService.getReceivedRoomInvitationsWithPagination(me.id, ps.limit, sinceId, untilId);
		return ctx.chatEntityService.packRoomInvitations(invitations, me);
	}),
	'chat/rooms/invitations/outbox': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'read:chat',
		res: s.arr(s.ref('ChatRoomInvitation')),
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', 'a3c6b309-9717-4316-ae94-a69b53437237') },
	}, p.paged({ roomId: p.id() }, ['roomId'], 30), async (ps, me, ctx, ext) => {
		const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : null);
		const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : null);

		await ctx.chatService.checkChatAvailability(me.id, 'read');

		const room = await ctx.chatService.findMyRoomById(me.id, ps.roomId);
		if (room == null) {
			throw new ApiError(ext.errors.noSuchRoom);
		}

		const invitations = await ctx.chatService.getSentRoomInvitationsWithPagination(ps.roomId, ps.limit, sinceId, untilId);
		return ctx.chatEntityService.packRoomInvitations(invitations, me);
	}),
	'chat/rooms/join': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'write:chat',
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '84416476-5ce8-4a2c-b568-9569f1b10733') },
	}, p.obj({ roomId: p.id() }, ['roomId']), async (ps, me, ctx) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');

		await ctx.chatService.joinToRoom(me.id, ps.roomId);
	}),
	'chat/rooms/joining': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'read:chat',
		res: s.arr(s.ref('ChatRoomMembership')),
		errors: {},
	}, p.paged({}, undefined, 30), async (ps, me, ctx) => {
		const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : null);
		const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : null);

		await ctx.chatService.checkChatAvailability(me.id, 'read');

		const memberships = await ctx.chatService.getMyMemberships(me.id, ps.limit, sinceId, untilId);

		return ctx.chatEntityService.packRoomMemberships(memberships, me, {
			populateUser: false,
			populateRoom: true,
		});
	}),
	'chat/rooms/leave': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'write:chat',
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', 'cb7f3179-50e8-4389-8c30-dbe2650a67c9') },
	}, p.obj({ roomId: p.id() }, ['roomId']), async (ps, me, ctx) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');

		await ctx.chatService.leaveRoom(me.id, ps.roomId);
	}),
	'chat/rooms/members': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'write:chat',
		res: s.arr(s.ref('ChatRoomMembership')),
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '7b9fe84c-eafc-4d21-bf89-485458ed2c18') },
	}, p.paged({ roomId: p.id() }, ['roomId'], 30), async (ps, me, ctx, ext) => {
		const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : null);
		const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : null);

		await ctx.chatService.checkChatAvailability(me.id, 'read');

		const room = await ctx.chatService.findRoomById(ps.roomId);
		if (room == null) {
			throw new ApiError(ext.errors.noSuchRoom);
		}

		if (!(await ctx.chatService.isRoomMember(room, me.id))) {
			throw new ApiError(ext.errors.noSuchRoom);
		}

		const memberships = await ctx.chatService.getRoomMembershipsWithPagination(room.id, ps.limit, sinceId, untilId);

		return ctx.chatEntityService.packRoomMemberships(memberships, me, {
			populateUser: true,
			populateRoom: false,
		});
	}),
	'chat/rooms/mute': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'write:chat',
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', 'c2cde4eb-8d0f-42f1-8f2f-c4d6bfc8e5df') },
	}, p.obj({ roomId: p.id(), mute: p.bool() }, ['roomId', 'mute']), async (ps, me, ctx) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');

		await ctx.chatService.muteRoom(me.id, ps.roomId, ps.mute);
	}),
	'chat/rooms/owned': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'read:chat',
		res: s.arr(s.ref('ChatRoom')),
		errors: {},
	}, p.paged({}, undefined, 30), async (ps, me, ctx) => {
		const untilId = ps.untilId ?? (ps.untilDate ? ctx.idService.gen(ps.untilDate!) : null);
		const sinceId = ps.sinceId ?? (ps.sinceDate ? ctx.idService.gen(ps.sinceDate!) : null);

		await ctx.chatService.checkChatAvailability(me.id, 'read');

		const rooms = await ctx.chatService.getOwnedRoomsWithPagination(me.id, ps.limit, sinceId, untilId);
		return ctx.chatEntityService.packRooms(rooms, me);
	}),
	'chat/rooms/show': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'read:chat',
		res: s.ref('ChatRoom'),
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '857ae02f-8759-4d20-9adb-6e95fffe4fd7') },
	}, p.obj({ roomId: p.id() }, ['roomId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'read');

		const room = await ctx.chatService.findRoomById(ps.roomId);
		if (room == null) {
			throw new ApiError(ext.errors.noSuchRoom);
		}

		if (!await ctx.chatService.hasPermissionToViewRoomInfo(me.id, room)) {
			throw new ApiError(ext.errors.noSuchRoom);
		}

		return ctx.chatEntityService.packRoom(room, me);
	}),
	'chat/rooms/update': defineEndpoint({
		tags: ['chat'],
		requireCredential: true,
		kind: 'write:chat',
		res: s.ref('ChatRoom'),
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', 'fcdb0f92-bda6-47f9-bd05-343e0e020932') },
	}, p.obj({ roomId: p.id(), name: p.str({ maxLength: 256 }), description: p.str({ maxLength: 1024 }) }, ['roomId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');

		const room = await ctx.chatService.findMyRoomById(me.id, ps.roomId);
		if (room == null) {
			throw new ApiError(ext.errors.noSuchRoom);
		}

		const updated = await ctx.chatService.updateRoom(room, {
			name: ps.name,
			description: ps.description,
		});

		return ctx.chatEntityService.packRoom(updated, me);
	}),
};
