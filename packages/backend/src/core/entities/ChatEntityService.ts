/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Inject, Injectable } from '@nestjs/common';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import { bindThis } from '@/decorators.js';
import { IdService } from '@/core/IdService.js';
import type { Packed } from '@/misc/json-schema.js';
import type {
	ChatMessagesRepository,
	ChatRoomInvitationsRepository,
	ChatRoomMembershipsRepository,
	ChatRoomsRepository,
	MiChatMessage,
	MiChatRoom,
	MiChatRoomInvitation,
	MiChatRoomMembership,
	MiUser,
} from '@/models/_.js';
import { DriveFileEntityService } from './DriveFileEntityService.js';
import { UserEntityService } from './UserEntityService.js';
import { indexBy, isoIdDate, loadEntity, packUsersToMap } from './entity-helpers.js';

@Injectable()
export class ChatEntityService {
	constructor(
		@Inject(DI.chatMessagesRepository) private chatMessagesRepository: ChatMessagesRepository,
		@Inject(DI.chatRoomsRepository) private chatRoomsRepository: ChatRoomsRepository,
		@Inject(DI.chatRoomInvitationsRepository) private chatRoomInvitationsRepository: ChatRoomInvitationsRepository,
		@Inject(DI.chatRoomMembershipsRepository) private chatRoomMembershipsRepository: ChatRoomMembershipsRepository,
		private userEntityService: UserEntityService,
		private driveFileEntityService: DriveFileEntityService,
		private idService: IdService,
	) {}

	private async resolveMessageFile(
		message: MiChatMessage,
		packedFiles?: Map<MiChatMessage['fileId'], Packed<'DriveFile'> | null>,
	): Promise<Packed<'DriveFile'> | null> {
		if (!message.fileId) return null;
		if (packedFiles?.has(message.fileId)) return packedFiles.get(message.fileId) ?? null;
		return this.driveFileEntityService.pack(message.file ?? message.fileId);
	}

	private async packMessageReactions(
		records: string[],
		packedUsers?: Map<MiUser['id'], Packed<'UserLite'>>,
	): Promise<{ user: Packed<'UserLite'>; reaction: string }[]> {
		const out: { user: Packed<'UserLite'>; reaction: string }[] = [];
		for (const record of records) {
			const [userId, reaction] = record.split('/');
			const user = packedUsers?.get(userId) ?? await this.userEntityService.pack(userId).catch(() => null);
			if (user != null) out.push({ user, reaction });
		}
		return out;
	}

	private async packMessageFilesMap(messages: MiChatMessage[]): Promise<Map<MiChatMessage['fileId'], Packed<'DriveFile'> | null>> {
		const loadedFiles = new Map<string, NonNullable<MiChatMessage['file']>>();
		const missingFileIds = new Set<string>();
		for (const m of messages) {
			if (m.file != null) {
				loadedFiles.set(m.file.id, m.file);
				missingFileIds.delete(m.file.id);
			} else if (m.fileId != null && !loadedFiles.has(m.fileId)) {
				missingFileIds.add(m.fileId);
			}
		}
		const [packedLoaded, packedByIds] = await Promise.all([
			loadedFiles.size > 0 ? this.driveFileEntityService.packMany([...loadedFiles.values()]) : [],
			missingFileIds.size > 0 ? this.driveFileEntityService.packManyByIdsMap([...missingFileIds]) : new Map<string, Packed<'DriveFile'> | null>(),
		]);
		const map = new Map<MiChatMessage['fileId'], Packed<'DriveFile'> | null>(packedByIds);
		for (const file of packedLoaded) map.set(file.id, file);
		return map;
	}

	private collectMessageUserRefs(messages: MiChatMessage[], includeToUser: boolean): (MiUser | MiUser['id'])[] {
		const byId = new Map<MiUser['id'], MiUser | MiUser['id']>();
		const add = (user: MiUser | MiUser['id'] | null | undefined) => {
			if (user == null) return;
			if (typeof user === 'string') {
				if (!byId.has(user)) byId.set(user, user);
			} else {
				byId.set(user.id, user);
			}
		};
		for (const m of messages) {
			add(m.fromUser ?? m.fromUserId);
			if (includeToUser) add(m.toUser ?? m.toUserId);
			for (const reaction of m.reactions) add(reaction.split('/')[0]);
		}
		return [...byId.values()];
	}

	@bindThis
	public async packMessageDetailed(
		src: MiChatMessage['id'] | MiChatMessage,
		me?: { id: MiUser['id'] },
		options?: {
			_hint_?: {
				packedFiles?: Map<MiChatMessage['fileId'], Packed<'DriveFile'> | null>;
				packedUsers?: Map<MiChatMessage['id'], Packed<'UserLite'>>;
				packedRooms?: Map<MiChatMessage['toRoomId'], Packed<'ChatRoom'> | null>;
			};
		},
	): Promise<Packed<'ChatMessage'>> {
		const hint = options?._hint_;
		const message = await loadEntity(this.chatMessagesRepository, src);
		const [reactions, fromUser, toUser, toRoom, file] = await Promise.all([
			this.packMessageReactions(message.reactions, hint?.packedUsers),
			hint?.packedUsers?.get(message.fromUserId) ?? this.userEntityService.pack(message.fromUser ?? message.fromUserId, me),
			message.toUserId ? (hint?.packedUsers?.get(message.toUserId) ?? this.userEntityService.pack(message.toUser ?? message.toUserId, me)) : undefined,
			message.toRoomId ? (hint?.packedRooms?.get(message.toRoomId) ?? this.packRoom(message.toRoom ?? message.toRoomId, me)) : undefined,
			this.resolveMessageFile(message, hint?.packedFiles),
		]);
		return {
			id: message.id,
			createdAt: isoIdDate(this.idService, message.id),
			text: message.text,
			fromUserId: message.fromUserId,
			fromUser,
			toUserId: message.toUserId,
			toUser,
			toRoomId: message.toRoomId,
			toRoom,
			fileId: message.fileId,
			file,
			reactions,
		};
	}

	@bindThis
	public async packMessagesDetailed(messages: MiChatMessage[], me: { id: MiUser['id'] }) {
		if (messages.length === 0) return [];
		const [packedUsers, packedFiles, packedRooms] = await Promise.all([
			packUsersToMap(this.userEntityService, this.collectMessageUserRefs(messages, true), me),
			this.packMessageFilesMap(messages),
			this.packRooms(messages.map(m => m.toRoom ?? m.toRoomId).filter(x => x != null), me).then(xs => indexBy(xs, r => r.id)),
		]);
		return Promise.all(messages.map(m => this.packMessageDetailed(m, me, { _hint_: { packedUsers, packedFiles, packedRooms } })));
	}

	@bindThis
	public async packMessageLiteFor1on1(
		src: MiChatMessage['id'] | MiChatMessage,
		options?: { _hint_?: { packedFiles: Map<MiChatMessage['fileId'], Packed<'DriveFile'> | null> } },
	): Promise<Packed<'ChatMessageLiteFor1on1'>> {
		const message = await loadEntity(this.chatMessagesRepository, src);
		return {
			id: message.id,
			createdAt: isoIdDate(this.idService, message.id),
			text: message.text,
			fromUserId: message.fromUserId,
			toUserId: message.toUserId!,
			fileId: message.fileId,
			file: await this.resolveMessageFile(message, options?._hint_?.packedFiles),
			reactions: message.reactions.map(record => ({ reaction: record.split('/')[1] })),
		};
	}

	@bindThis
	public async packMessagesLiteFor1on1(messages: MiChatMessage[]) {
		if (messages.length === 0) return [];
		const packedFiles = await this.packMessageFilesMap(messages);
		return Promise.all(messages.map(m => this.packMessageLiteFor1on1(m, { _hint_: { packedFiles } })));
	}

	@bindThis
	public async packMessageLiteForRoom(
		src: MiChatMessage['id'] | MiChatMessage,
		options?: { _hint_?: { packedFiles: Map<MiChatMessage['fileId'], Packed<'DriveFile'> | null>; packedUsers: Map<MiUser['id'], Packed<'UserLite'>> } },
	): Promise<Packed<'ChatMessageLiteForRoom'>> {
		const hint = options?._hint_;
		const message = await loadEntity(this.chatMessagesRepository, src);
		const [reactions, fromUser, file] = await Promise.all([
			this.packMessageReactions(message.reactions, hint?.packedUsers),
			hint?.packedUsers?.get(message.fromUserId) ?? this.userEntityService.pack(message.fromUser ?? message.fromUserId),
			this.resolveMessageFile(message, hint?.packedFiles),
		]);
		return {
			id: message.id,
			createdAt: isoIdDate(this.idService, message.id),
			text: message.text,
			fromUserId: message.fromUserId,
			fromUser,
			toRoomId: message.toRoomId!,
			fileId: message.fileId,
			file,
			reactions,
		};
	}

	@bindThis
	public async packMessagesLiteForRoom(messages: MiChatMessage[]) {
		if (messages.length === 0) return [];
		const [packedUsers, packedFiles] = await Promise.all([
			packUsersToMap(this.userEntityService, this.collectMessageUserRefs(messages, false)),
			this.packMessageFilesMap(messages),
		]);
		return Promise.all(messages.map(m => this.packMessageLiteForRoom(m, { _hint_: { packedFiles, packedUsers } })));
	}

	private async fetchRoomUserMap<T extends { roomId: string }>(
		repo: { find(opts: { where: { roomId: ReturnType<typeof In>; userId: string } }): Promise<T[]> },
		roomIds: string[],
		userId: string,
	): Promise<Map<MiChatRoom['id'], T | null>> {
		if (roomIds.length === 0) return new Map();
		const rows = await repo.find({ where: { roomId: In(roomIds), userId } });
		const byRoomId = indexBy(rows, r => r.roomId);
		return new Map(roomIds.map(id => [id, byRoomId.get(id) ?? null]));
	}

	@bindThis
	public async packRoom(
		src: MiChatRoom['id'] | MiChatRoom,
		me?: { id: MiUser['id'] },
		options?: {
			_hint_?: {
				packedOwners: Map<MiChatRoom['id'], Packed<'UserLite'>>;
				myMemberships?: Map<MiChatRoom['id'], MiChatRoomMembership | null | undefined>;
				myInvitations?: Map<MiChatRoom['id'], MiChatRoomInvitation | null | undefined>;
			};
		},
	): Promise<Packed<'ChatRoom'>> {
		const room = await loadEntity(this.chatRoomsRepository, src);
		const checkMe = me && me.id !== room.ownerId;
		const [membership, invitation, owner] = await Promise.all([
			checkMe
				? (options?._hint_?.myMemberships?.has(room.id) ? (options._hint_.myMemberships.get(room.id) ?? null) : this.chatRoomMembershipsRepository.findOneBy({ roomId: room.id, userId: me.id }))
				: null,
			checkMe
				? (options?._hint_?.myInvitations?.has(room.id) ? (options._hint_.myInvitations.get(room.id) ?? null) : this.chatRoomInvitationsRepository.findOneBy({ roomId: room.id, userId: me.id }))
				: null,
			options?._hint_?.packedOwners.get(room.ownerId) ?? this.userEntityService.pack(room.owner ?? room.ownerId, me),
		]);
		return {
			id: room.id,
			createdAt: isoIdDate(this.idService, room.id),
			name: room.name,
			description: room.description,
			ownerId: room.ownerId,
			owner,
			isMuted: membership != null ? membership.isMuted : false,
			invitationExists: invitation != null,
		};
	}

	@bindThis
	public async packRooms(rooms: (MiChatRoom | MiChatRoom['id'])[], me: { id: MiUser['id'] }) {
		if (rooms.length === 0) return [];
		const loadedRoomsById = new Map<MiChatRoom['id'], MiChatRoom>();
		const missingRoomIds = new Set<MiChatRoom['id']>();
		for (const r of rooms) {
			if (typeof r === 'string') {
				if (!loadedRoomsById.has(r)) missingRoomIds.add(r);
			} else {
				loadedRoomsById.set(r.id, r);
				missingRoomIds.delete(r.id);
			}
		}
		const resolvedRooms = [...loadedRoomsById.values()];
		if (missingRoomIds.size > 0) {
			resolvedRooms.push(...await this.chatRoomsRepository.find({ where: { id: In([...missingRoomIds]) }, relations: { owner: true } }));
		}
		const nonOwnedRoomIds = resolvedRooms.filter(r => r.ownerId !== me.id).map(r => r.id);
		const [packedOwners, myMemberships, myInvitations] = await Promise.all([
			packUsersToMap(this.userEntityService, resolvedRooms.map(x => x.owner ?? x.ownerId), me),
			this.fetchRoomUserMap(this.chatRoomMembershipsRepository, nonOwnedRoomIds, me.id),
			this.fetchRoomUserMap(this.chatRoomInvitationsRepository, nonOwnedRoomIds, me.id),
		]);
		return Promise.all(resolvedRooms.map(room => this.packRoom(room, me, { _hint_: { packedOwners, myMemberships, myInvitations } })));
	}

	@bindThis
	public async packRoomInvitation(
		src: MiChatRoomInvitation['id'] | MiChatRoomInvitation,
		me: { id: MiUser['id'] },
		options?: { _hint_?: { packedRooms: Map<MiChatRoomInvitation['roomId'], Packed<'ChatRoom'>>; packedUsers: Map<MiChatRoomInvitation['id'], Packed<'UserLite'>> } },
	): Promise<Packed<'ChatRoomInvitation'>> {
		const invitation = await loadEntity(this.chatRoomInvitationsRepository, src);
		const [room, user] = await Promise.all([
			options?._hint_?.packedRooms.get(invitation.roomId) ?? this.packRoom(invitation.room ?? invitation.roomId, me),
			options?._hint_?.packedUsers.get(invitation.userId) ?? this.userEntityService.pack(invitation.user ?? invitation.userId, me),
		]);
		return {
			id: invitation.id,
			createdAt: isoIdDate(this.idService, invitation.id),
			roomId: invitation.roomId,
			room,
			userId: invitation.userId,
			user,
		};
	}

	@bindThis
	public async packRoomInvitations(invitations: MiChatRoomInvitation[], me: { id: MiUser['id'] }) {
		if (invitations.length === 0) return [];
		const [packedRooms, packedUsers] = await Promise.all([
			this.packRooms(invitations.map(i => i.room ?? i.roomId), me).then(xs => indexBy(xs, r => r.id)),
			packUsersToMap(this.userEntityService, invitations.map(i => i.user ?? i.userId), me),
		]);
		return Promise.all(invitations.map(i => this.packRoomInvitation(i, me, { _hint_: { packedRooms, packedUsers } })));
	}

	@bindThis
	public async packRoomMembership(
		src: MiChatRoomMembership['id'] | MiChatRoomMembership,
		me: { id: MiUser['id'] },
		options?: { populateUser?: boolean; populateRoom?: boolean; _hint_?: { packedRooms: Map<MiChatRoomMembership['roomId'], Packed<'ChatRoom'>>; packedUsers: Map<MiChatRoomMembership['id'], Packed<'UserLite'>> } },
	): Promise<Packed<'ChatRoomMembership'>> {
		const membership = await loadEntity(this.chatRoomMembershipsRepository, src);
		const [user, room] = await Promise.all([
			options?.populateUser ? (options._hint_?.packedUsers.get(membership.userId) ?? this.userEntityService.pack(membership.user ?? membership.userId, me)) : undefined,
			options?.populateRoom ? (options._hint_?.packedRooms.get(membership.roomId) ?? this.packRoom(membership.room ?? membership.roomId, me)) : undefined,
		]);
		return { id: membership.id, createdAt: isoIdDate(this.idService, membership.id), userId: membership.userId, user, roomId: membership.roomId, room };
	}

	@bindThis
	public async packRoomMemberships(
		memberships: MiChatRoomMembership[],
		me: { id: MiUser['id'] },
		options: { populateUser?: boolean; populateRoom?: boolean } = {},
	) {
		if (memberships.length === 0) return [];
		const [packedUsers, packedRooms] = await Promise.all([
			packUsersToMap(this.userEntityService, memberships.map(x => x.user ?? x.userId), me),
			this.packRooms(memberships.map(x => x.room ?? x.roomId), me).then(xs => indexBy(xs, r => r.id)),
		]);
		return Promise.all(memberships.map(m => this.packRoomMembership(m, me, { ...options, _hint_: { packedUsers, packedRooms } })));
	}
}
