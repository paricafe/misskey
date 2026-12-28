/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import ms from 'ms';
import { ChatMessageAccessError } from '@/core/ChatService.js';
import { canTokenReadDirectMessages } from '@/misc/is-direct-message-note.js';
import { err, p, s } from '@/misc/schema-dsl.js';
import { defineEndpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import { type ApiErrorSpec, getUserOr, pageBounds } from '@/server/api/endpoint-helpers.js';
import { fetchDirectMessageHistory } from './notes-dm.js';
import type { BackendContext } from '@/server/api/endpoint-context.js';
import type { MiChatRoom } from '@/models/_.js';
import type { MiLocalUser } from '@/models/User.js';

async function resolveChatAttachment(ctx: BackendContext, me: MiLocalUser, ps: { text?: string | null; fileId?: string | null }, noSuchFile: ApiErrorSpec, contentRequired: ApiErrorSpec) {
	const file = ps.fileId != null ? await ctx.driveFilesRepository.findOneBy({ id: ps.fileId, userId: me.id }) : null;
	if (ps.fileId != null && file == null) throw new ApiError(noSuchFile);
	if (ps.text == null && file == null) throw new ApiError(contentRequired);
	return file;
}

async function getRoomAuthorized(ctx: BackendContext, roomId: string, noSuchRoom: ApiErrorSpec, check: (room: MiChatRoom) => Promise<boolean>) {
	const room = await ctx.chatService.findRoomById(roomId);
	if (room == null || !await check(room)) throw new ApiError(noSuchRoom);
	return room;
}

async function reactOrThrow(op: Promise<unknown>, noSuchMessage: ApiErrorSpec) {
	try { await op; } catch (e) { if (e instanceof ChatMessageAccessError) throw new ApiError(noSuchMessage); throw e; }
}

async function fetchChatHistory(ctx: BackendContext, me: MiLocalUser, room: boolean, limit: number) {
	const history = room ? await ctx.chatService.roomHistory(me.id, limit) : await ctx.chatService.userHistory(me.id, limit);
	const packed = await ctx.chatEntityService.packMessagesDetailed(history, me);
	const readStateMap = room
		? await ctx.chatService.getRoomReadStateMap(me.id, history.map(m => m.toRoomId!))
		: await ctx.chatService.getUserReadStateMap(me.id, history.map(m => m.fromUserId === me.id ? m.toUserId! : m.fromUserId!));
	for (const msg of packed) {
		const key = room ? msg.toRoomId! : (msg.fromUserId === me.id ? msg.toUserId! : msg.fromUserId!);
		msg.isRead = readStateMap[key] ?? false;
	}
	return packed;
}

export const chatEndpoints = {
	'chat/history': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'read:chat', res: s.arr(s.ref('ChatMessage')), errors: {},
	}, p.obj({ limit: p.int({ minimum: 1, maximum: 100, default: 10 }), room: p.bool({ default: false }) }), async (ps, me, ctx) => {
		await ctx.chatService.checkChatAvailability(me.id, 'read');
		return fetchChatHistory(ctx, me, ps.room, ps.limit);
	}),
	'chat/history-combined': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'read:chat',
		res: s.obj({
			users: s.arrN(s.ref('ChatMessage')),
			rooms: s.arrN(s.ref('ChatMessage')),
			notes: s.arrN(s.ref('Note')),
		}),
	}, p.obj({ limit: p.int({ minimum: 1, maximum: 100, default: 10 }) }), async (ps, me, ctx, ext) => {
		const failed = (message: string) => (error: unknown) => {
			ctx.apiLoggerService.logger.warn({ message, error });
			return null;
		};
		const availability = ctx.chatService.getChatAvailability(me.id).catch(failed('Failed to check chat availability'));
		const localHistory = async (room: boolean) => (await availability)?.read ? fetchChatHistory(ctx, me, room, ps.limit) : null;
		const [users, rooms, notes] = await Promise.all([
			localHistory(false).catch(failed('Failed to load user chat history')),
			localHistory(true).catch(failed('Failed to load room chat history')),
			canTokenReadDirectMessages(ext.token) ? fetchDirectMessageHistory(ctx, me, ps.limit).catch(failed('Failed to load direct message history')) : null,
		]);
		return { users, rooms, notes };
	}),
	'chat/messages/create-to-room': defineEndpoint({
		tags: ['chat'], requireCredential: true, prohibitMoved: true, kind: 'write:chat', limit: { duration: ms('1hour'), max: 500 },
		res: s.ref('ChatMessageLiteForRoom'),
		errors: {
			noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '8098520d-2da5-4e8f-8ee1-df78b55a4ec6'),
			noSuchFile: err('NO_SUCH_FILE', 'No such file.', 'b6accbd3-1d7b-4d9f-bdb7-eb185bac06db'),
			contentRequired: err('CONTENT_REQUIRED', 'Content required. You need to set text or fileId.', '340517b7-6d04-42c0-bac1-37ee804e3594'),
		},
	}, p.obj({ text: p.strN({ maxLength: 2000 }), fileId: p.id(), toRoomId: p.id() }, ['toRoomId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');
		const room = await ctx.chatService.findRoomById(ps.toRoomId);
		if (room == null) throw new ApiError(ext.errors.noSuchRoom);
		const file = await resolveChatAttachment(ctx, me, ps, ext.errors.noSuchFile, ext.errors.contentRequired);
		return await ctx.chatService.createMessageToRoom(me, room, { text: ps.text, file });
	}),
	'chat/messages/create-to-user': defineEndpoint({
		tags: ['chat'], requireCredential: true, prohibitMoved: true, kind: 'write:chat', limit: { duration: ms('1hour'), max: 500 },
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
		const file = await resolveChatAttachment(ctx, me, ps, ext.errors.noSuchFile, ext.errors.contentRequired);
		if (ps.toUserId === me.id) throw new ApiError(ext.errors.recipientIsYourself);
		const toUser = await getUserOr(ctx, ps.toUserId, ext.errors.noSuchUser);
		return await ctx.chatService.createMessageToUser(me, toUser, { text: ps.text, file });
	}),
	'chat/messages/delete': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'write:chat',
		errors: { noSuchMessage: err('NO_SUCH_MESSAGE', 'No such message.', '36b67f0e-66a6-414b-83df-992a55294f17') },
	}, p.obj({ messageId: p.id() }, ['messageId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');
		const message = await ctx.chatService.findMyMessageById(me.id, ps.messageId);
		if (message == null) throw new ApiError(ext.errors.noSuchMessage);
		await ctx.chatService.deleteMessage(message);
	}),
	'chat/messages/react': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'write:chat',
		errors: { noSuchMessage: err('NO_SUCH_MESSAGE', 'No such message.', '9b5839b9-0ba0-4351-8c35-37082093d200') },
	}, p.obj({ messageId: p.id(), reaction: p.str() }, ['messageId', 'reaction']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');
		await reactOrThrow(ctx.chatService.react(ps.messageId, me.id, ps.reaction), ext.errors.noSuchMessage);
	}),
	'chat/messages/room-timeline': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'read:chat', res: s.arr(s.ref('ChatMessageLiteForRoom')),
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', 'c4d9f88c-9270-4632-b032-6ed8cee36f7f') },
	}, p.paged({ roomId: p.id() }, ['roomId']), async (ps, me, ctx, ext) => {
		const { untilId, sinceId } = pageBounds(ps, ctx);
		await ctx.chatService.checkChatAvailability(me.id, 'read');
		const room = await getRoomAuthorized(ctx, ps.roomId, ext.errors.noSuchRoom, r => ctx.chatService.hasPermissionToViewRoomTimeline(me.id, r));
		const messages = await ctx.chatService.roomTimeline(room.id, ps.limit, sinceId, untilId);
		await ctx.chatService.readRoomChatMessage(me.id, room.id);
		return await ctx.chatEntityService.packMessagesLiteForRoom(messages);
	}),
	'chat/messages/search': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'read:chat', res: s.arr(s.ref('ChatMessage')),
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '460b3669-81b0-4dc9-a997-44442141bf83') },
	}, p.obj({ query: p.str({ minLength: 1, maxLength: 256 }), limit: p.int({ minimum: 1, maximum: 100, default: 10 }), userId: p.idN(), roomId: p.idN() }, ['query']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'read');
		if (ps.roomId != null) await getRoomAuthorized(ctx, ps.roomId, ext.errors.noSuchRoom, r => ctx.chatService.isRoomMember(r, me.id));
		return await ctx.chatEntityService.packMessagesDetailed(await ctx.chatService.searchMessages(me.id, ps.query, ps.limit, { userId: ps.userId, roomId: ps.roomId }), me);
	}),
	'chat/messages/show': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'read:chat', res: s.ref('ChatMessage'),
		errors: { noSuchMessage: err('NO_SUCH_MESSAGE', 'No such message.', '3710865b-1848-4da9-8d61-cfed15510b93') },
	}, p.obj({ messageId: p.id() }, ['messageId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'read');
		const message = await ctx.chatService.findMessageById(ps.messageId);
		if (message == null || (message.fromUserId !== me.id && message.toUserId !== me.id && !await ctx.roleService.isModerator(me))) throw new ApiError(ext.errors.noSuchMessage);
		return ctx.chatEntityService.packMessageDetailed(message, me);
	}),
	'chat/messages/unreact': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'write:chat',
		errors: { noSuchMessage: err('NO_SUCH_MESSAGE', 'No such message.', 'c39ea42f-e3ca-428a-ad57-390e0a711595') },
	}, p.obj({ messageId: p.id(), reaction: p.str() }, ['messageId', 'reaction']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');
		await reactOrThrow(ctx.chatService.unreact(ps.messageId, me.id, ps.reaction), ext.errors.noSuchMessage);
	}),
	'chat/messages/user-timeline': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'read:chat', res: s.arr(s.ref('ChatMessageLiteFor1on1')),
		errors: { noSuchUser: err('NO_SUCH_USER', 'No such user.', '11795c64-40ea-4198-b06e-3c873ed9039d') },
	}, p.paged({ userId: p.id() }, ['userId']), async (ps, me, ctx, ext) => {
		const { untilId, sinceId } = pageBounds(ps, ctx);
		await ctx.chatService.checkChatAvailability(me.id, 'read');
		const other = await getUserOr(ctx, ps.userId, ext.errors.noSuchUser);
		const messages = await ctx.chatService.userTimeline(me.id, other.id, ps.limit, sinceId, untilId);
		await ctx.chatService.readUserChatMessage(me.id, other.id);
		return await ctx.chatEntityService.packMessagesLiteFor1on1(messages);
	}),
	'chat/read-all': defineEndpoint({ tags: ['chat'], requireCredential: true, kind: 'write:chat', errors: {} }, p.obj({
		includeDirectMessages: p.bool({ default: false }),
	}), async (ps, me, ctx) => {
		await ctx.chatService.readAllChatMessages(me.id, ps.includeDirectMessages);
	}),
	'chat/rooms/create': defineEndpoint({
		tags: ['chat'], requireCredential: true, prohibitMoved: true, kind: 'write:chat', limit: { duration: ms('1day'), max: 10 },
		res: s.ref('ChatRoom'), errors: {},
	}, p.obj({ name: p.str({ maxLength: 256 }), description: p.str({ maxLength: 1024 }) }, ['name']), async (ps, me, ctx) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');
		return await ctx.chatEntityService.packRoom(await ctx.chatService.createRoom(me, { name: ps.name, description: ps.description ?? '' }));
	}),
	'chat/rooms/delete': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'write:chat',
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', 'd4e3753d-97bf-4a19-ab8e-21080fbc0f4b') },
	}, p.obj({ roomId: p.id() }, ['roomId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');
		await ctx.chatService.deleteRoom(await getRoomAuthorized(ctx, ps.roomId, ext.errors.noSuchRoom, r => ctx.chatService.hasPermissionToDeleteRoom(me.id, r)), me);
	}),
	'chat/rooms/invitations/create': defineEndpoint({
		tags: ['chat'], requireCredential: true, prohibitMoved: true, kind: 'write:chat', limit: { duration: ms('1day'), max: 50 },
		res: s.ref('ChatRoomInvitation'), errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '916f9507-49ba-4e90-b57f-1fd4deaa47a5') },
	}, p.obj({ roomId: p.id(), userId: p.id() }, ['roomId', 'userId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');
		const room = await ctx.chatService.findMyRoomById(me.id, ps.roomId);
		if (room == null) throw new ApiError(ext.errors.noSuchRoom);
		return await ctx.chatEntityService.packRoomInvitation(await ctx.chatService.createRoomInvitation(me.id, room.id, ps.userId), me);
	}),
	'chat/rooms/invitations/ignore': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'write:chat', errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '5130557e-5a11-4cfb-9cc5-fe60cda5de0d') },
	}, p.obj({ roomId: p.id() }, ['roomId']), async (ps, me, ctx) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');
		await ctx.chatService.ignoreRoomInvitation(me.id, ps.roomId);
	}),
	'chat/rooms/invitations/inbox': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'read:chat', res: s.arr(s.ref('ChatRoomInvitation')), errors: {},
	}, p.paged({}, undefined, 30), async (ps, me, ctx) => {
		const { untilId, sinceId } = pageBounds(ps, ctx);
		await ctx.chatService.checkChatAvailability(me.id, 'read');
		return ctx.chatEntityService.packRoomInvitations(await ctx.chatService.getReceivedRoomInvitationsWithPagination(me.id, ps.limit, sinceId, untilId), me);
	}),
	'chat/rooms/invitations/outbox': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'read:chat', res: s.arr(s.ref('ChatRoomInvitation')),
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', 'a3c6b309-9717-4316-ae94-a69b53437237') },
	}, p.paged({ roomId: p.id() }, ['roomId'], 30), async (ps, me, ctx, ext) => {
		const { untilId, sinceId } = pageBounds(ps, ctx);
		await ctx.chatService.checkChatAvailability(me.id, 'read');
		const room = await ctx.chatService.findMyRoomById(me.id, ps.roomId);
		if (room == null) throw new ApiError(ext.errors.noSuchRoom);
		return ctx.chatEntityService.packRoomInvitations(await ctx.chatService.getSentRoomInvitationsWithPagination(ps.roomId, ps.limit, sinceId, untilId), me);
	}),
	'chat/rooms/join': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'write:chat', errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '84416476-5ce8-4a2c-b568-9569f1b10733') },
	}, p.obj({ roomId: p.id() }, ['roomId']), async (ps, me, ctx) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');
		await ctx.chatService.joinToRoom(me.id, ps.roomId);
	}),
	'chat/rooms/joining': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'read:chat', res: s.arr(s.ref('ChatRoomMembership')), errors: {},
	}, p.paged({}, undefined, 30), async (ps, me, ctx) => {
		const { untilId, sinceId } = pageBounds(ps, ctx);
		await ctx.chatService.checkChatAvailability(me.id, 'read');
		return ctx.chatEntityService.packRoomMemberships(await ctx.chatService.getMyMemberships(me.id, ps.limit, sinceId, untilId), me, { populateUser: false, populateRoom: true });
	}),
	'chat/rooms/leave': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'write:chat', errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', 'cb7f3179-50e8-4389-8c30-dbe2650a67c9') },
	}, p.obj({ roomId: p.id() }, ['roomId']), async (ps, me, ctx) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');
		await ctx.chatService.leaveRoom(me.id, ps.roomId);
	}),
	'chat/rooms/members': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'write:chat', res: s.arr(s.ref('ChatRoomMembership')),
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '7b9fe84c-eafc-4d21-bf89-485458ed2c18') },
	}, p.paged({ roomId: p.id() }, ['roomId'], 30), async (ps, me, ctx, ext) => {
		const { untilId, sinceId } = pageBounds(ps, ctx);
		await ctx.chatService.checkChatAvailability(me.id, 'read');
		const room = await getRoomAuthorized(ctx, ps.roomId, ext.errors.noSuchRoom, r => ctx.chatService.isRoomMember(r, me.id));
		return ctx.chatEntityService.packRoomMemberships(await ctx.chatService.getRoomMembershipsWithPagination(room.id, ps.limit, sinceId, untilId), me, { populateUser: true, populateRoom: false });
	}),
	'chat/rooms/mute': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'write:chat', errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', 'c2cde4eb-8d0f-42f1-8f2f-c4d6bfc8e5df') },
	}, p.obj({ roomId: p.id(), mute: p.bool() }, ['roomId', 'mute']), async (ps, me, ctx) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');
		await ctx.chatService.muteRoom(me.id, ps.roomId, ps.mute);
	}),
	'chat/rooms/owned': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'read:chat', res: s.arr(s.ref('ChatRoom')), errors: {},
	}, p.paged({}, undefined, 30), async (ps, me, ctx) => {
		const { untilId, sinceId } = pageBounds(ps, ctx);
		await ctx.chatService.checkChatAvailability(me.id, 'read');
		return ctx.chatEntityService.packRooms(await ctx.chatService.getOwnedRoomsWithPagination(me.id, ps.limit, sinceId, untilId), me);
	}),
	'chat/rooms/show': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'read:chat', res: s.ref('ChatRoom'),
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', '857ae02f-8759-4d20-9adb-6e95fffe4fd7') },
	}, p.obj({ roomId: p.id() }, ['roomId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'read');
		return ctx.chatEntityService.packRoom(await getRoomAuthorized(ctx, ps.roomId, ext.errors.noSuchRoom, r => ctx.chatService.hasPermissionToViewRoomInfo(me.id, r)), me);
	}),
	'chat/rooms/update': defineEndpoint({
		tags: ['chat'], requireCredential: true, kind: 'write:chat', res: s.ref('ChatRoom'),
		errors: { noSuchRoom: err('NO_SUCH_ROOM', 'No such room.', 'fcdb0f92-bda6-47f9-bd05-343e0e020932') },
	}, p.obj({ roomId: p.id(), name: p.str({ maxLength: 256 }), description: p.str({ maxLength: 1024 }) }, ['roomId']), async (ps, me, ctx, ext) => {
		await ctx.chatService.checkChatAvailability(me.id, 'write');
		const room = await ctx.chatService.findMyRoomById(me.id, ps.roomId);
		if (room == null) throw new ApiError(ext.errors.noSuchRoom);
		return ctx.chatEntityService.packRoom(await ctx.chatService.updateRoom(room, { name: ps.name, description: ps.description }), me);
	}),
};
