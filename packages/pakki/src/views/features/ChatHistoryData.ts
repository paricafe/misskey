/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import {
	formatCanonicalMention,
	getDirectMessageConversationKey,
	getDirectMessageOtherIds,
	makeDirectConversationPath,
	normalizeChatMessage,
	noteToUnifiedMessage,
	type UnifiedChatMessage,
} from '@/core/direct-message.js';
import type { AccountWithToken } from '@/core/session.js';

export type ChatHistoryEntry = {
	key: string;
	path: string;
	avatarUser: Misskey.entities.UserLite;
	groupPeers: Misskey.entities.UserLite[];
	isRoom: boolean;
	isMe: boolean;
	isRead: boolean;
	title: string;
	preview: string;
	createdAt: string;
};

export type ChatSearchHitEntry = {
	msg: UnifiedChatMessage;
	path: string;
};

function resolveHistoryCreatedAtMs(value: string): number {
	const ms = new Date(value).getTime();
	return Number.isFinite(ms) ? ms : 0;
}

export async function loadChatHomeData(me: AccountWithToken): Promise<{
	invitations: Misskey.entities.ChatRoomInvitation[];
	histories: ChatHistoryEntry[];
}> {
	const canLocalChat = me.policies.chatAvailability !== 'unavailable';
	const [invs, userMessages, roomMessages, directNotes] = await Promise.all([
		canLocalChat
			? pakkiApi<Misskey.entities.ChatRoomInvitation[]>('chat/rooms/invitations/inbox', {}).catch(() => [])
			: Promise.resolve([] as Misskey.entities.ChatRoomInvitation[]),
		canLocalChat
			? pakkiApi<Misskey.entities.ChatMessage[]>('chat/history', { room: false }).catch(() => [])
			: Promise.resolve([] as Misskey.entities.ChatMessage[]),
		canLocalChat
			? pakkiApi<Misskey.entities.ChatMessage[]>('chat/history', { room: true }).catch(() => [])
			: Promise.resolve([] as Misskey.entities.ChatMessage[]),
		pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { history: true, limit: 30 }).catch(() => []),
	]);

	const entryMap = new Map<string, ChatHistoryEntry>();
	for (const msg of [...userMessages, ...roomMessages]) {
		const isMe = msg.fromUserId === me.id;
		const isRead = isMe || Boolean(msg.isRead);
		const preview = msg.text ?? (msg.file ? msg.file.name : '');
		if (msg.toRoomId && msg.toRoom) {
			const k = `room:${msg.toRoomId}`;
			const prev = entryMap.get(k);
			if (!prev || resolveHistoryCreatedAtMs(msg.createdAt) > resolveHistoryCreatedAtMs(prev.createdAt)) {
				entryMap.set(k, {
					key: k,
					path: `/chat/room/${msg.toRoomId}`,
					avatarUser: msg.fromUser ?? msg.toRoom.owner,
					groupPeers: [],
					isRoom: true,
					isMe,
					isRead,
					title: msg.toRoom.name,
					preview,
					createdAt: msg.createdAt,
				});
			}
		} else {
			const peer = isMe ? msg.toUser : msg.fromUser;
			if (!peer) continue;
			const k = `user:${peer.id}`;
			const prev = entryMap.get(k);
			if (!prev || resolveHistoryCreatedAtMs(msg.createdAt) > resolveHistoryCreatedAtMs(prev.createdAt)) {
				entryMap.set(k, {
					key: k,
					path: `/chat/user/${peer.id}`,
					avatarUser: peer,
					groupPeers: [],
					isRoom: false,
					isMe,
					isRead,
					title: peer.name || formatCanonicalMention(peer),
					preview,
					createdAt: msg.createdAt,
				});
			}
		}
	}

	const peerMap = new Map<string, Misskey.entities.UserLite>();
	const missingUserIds = new Set<string>();
	for (const n of directNotes) peerMap.set(n.userId, n.user);
	for (const n of directNotes) {
		for (const id of getDirectMessageOtherIds(n, me.id)) {
			if (!peerMap.has(id)) missingUserIds.add(id);
		}
	}
	const fetchedUsers = missingUserIds.size > 0
		? await pakkiApi<Misskey.entities.UserDetailed[]>('users/show', { userIds: [...missingUserIds] }).catch(() => [])
		: [];
	for (const u of fetchedUsers) peerMap.set(u.id, u);

	for (const n of directNotes) {
		const otherIds = getDirectMessageOtherIds(n, me.id);
		if (otherIds.length === 0) continue;
		const peers = otherIds
			.map((id) => peerMap.get(id))
			.filter((u): u is Misskey.entities.UserLite => u != null);
		if (peers.length === 0) continue;
		const unified = noteToUnifiedMessage(n, me, peerMap);
		const isMe = n.userId === me.id;
		const isRead = isMe || Boolean(unified.isRead);
		const preview = unified.text ?? (unified.file ? unified.file.name : '');
		if (otherIds.length === 1) {
			const firstPeer = peers[0];
			const k = `user:${firstPeer.id}`;
			const prev = entryMap.get(k);
			if (!prev || resolveHistoryCreatedAtMs(n.createdAt) > resolveHistoryCreatedAtMs(prev.createdAt)) {
				entryMap.set(k, {
					key: k,
					path: makeDirectConversationPath(otherIds),
					avatarUser: firstPeer,
					groupPeers: [],
					isRoom: false,
					isMe,
					isRead,
					title: firstPeer.name || formatCanonicalMention(firstPeer),
					preview,
					createdAt: n.createdAt,
				});
			}
		} else {
			const convKey = getDirectMessageConversationKey(n, me.id);
			if (!convKey) continue;
			const prev = entryMap.get(convKey);
			if (!prev || resolveHistoryCreatedAtMs(n.createdAt) > resolveHistoryCreatedAtMs(prev.createdAt)) {
				const visibleNames = peers.slice(0, 3).map((u) => u.name || `@${u.username}`);
				const suffix = peers.length > 3 ? ` (+${peers.length - 3})` : '';
				entryMap.set(convKey, {
					key: convKey,
					path: makeDirectConversationPath(otherIds),
					avatarUser: peers[0],
					groupPeers: peers,
					isRoom: false,
					isMe,
					isRead,
					title: `${visibleNames.join(', ')}${suffix}`,
					preview,
					createdAt: n.createdAt,
				});
			}
		}
	}

	const histories = [...entryMap.values()].sort(
		(a, b) => resolveHistoryCreatedAtMs(b.createdAt) - resolveHistoryCreatedAtMs(a.createdAt),
	);
	return { invitations: invs, histories };
}

export async function searchChatHistoryMessages(me: AccountWithToken, query: string): Promise<ChatSearchHitEntry[]> {
	const canLocalChat = me.policies.chatAvailability !== 'unavailable';
	const [chatMsgs, directNotes] = await Promise.all([
		canLocalChat
			? pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/search', { query, limit: 20 }).catch(() => [])
			: Promise.resolve([] as Misskey.entities.ChatMessage[]),
		pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { query, limit: 20 }).catch(() => []),
	]);
	const peerMap = new Map<string, Misskey.entities.UserLite>();
	for (const n of directNotes) peerMap.set(n.userId, n.user);
	const missingIds = new Set<string>();
	for (const n of directNotes) {
		for (const id of getDirectMessageOtherIds(n, me.id)) {
			if (!peerMap.has(id)) missingIds.add(id);
		}
	}
	if (missingIds.size > 0) {
		const users = await pakkiApi<Misskey.entities.UserDetailed[]>('users/show', { userIds: [...missingIds] }).catch(() => []);
		for (const u of users) peerMap.set(u.id, u);
	}
	const hits: ChatSearchHitEntry[] = [];
	for (const m of chatMsgs) {
		const other = m.fromUserId === me.id ? m.toUser : m.fromUser;
		const path = m.toRoomId
			? `/chat/room/${m.toRoomId}`
			: other
				? `/chat/user/${other.id}`
				: '/chat';
		hits.push({
			msg: normalizeChatMessage(m, me, other ?? null),
			path,
		});
	}
	for (const n of directNotes) {
		const otherIds = getDirectMessageOtherIds(n, me.id);
		if (otherIds.length === 0) continue;
		hits.push({
			msg: noteToUnifiedMessage(n, me, peerMap),
			path: makeDirectConversationPath(otherIds),
		});
	}
	hits.sort((a, b) => resolveHistoryCreatedAtMs(b.msg.createdAt) - resolveHistoryCreatedAtMs(a.msg.createdAt));
	return hits;
}
