/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import {
	getDirectMessageTransport,
	getReadStateKeyForOtherIds,
	isDirectMessageNoteWithParticipants,
	normalizeChatMessage,
	noteToUnifiedMessage,
	parseDirectParticipantsParam,
	type UnifiedChatMessage,
} from '@/core/direct-message.js';

export type DualStreamState = {
	active: boolean;
	chatCursorId: string | null;
	chatHasMore: boolean;
	chatFloorMs: number | null;
	directCursorId: string | null;
	directHasMore: boolean;
	directFloorMs: number | null;
	buffer: Map<string, UnifiedChatMessage>;
};

export function createEmptyDualStreamState(): DualStreamState {
	return {
		active: false,
		chatCursorId: null,
		chatHasMore: false,
		chatFloorMs: null,
		directCursorId: null,
		directHasMore: false,
		directFloorMs: null,
		buffer: new Map(),
	};
}

export function mergeMessagesAscending(list: UnifiedChatMessage[]): UnifiedChatMessage[] {
	const byId = new Map<string, UnifiedChatMessage>();
	for (const item of list) {
		byId.set(item.id, item);
	}
	return [...byId.values()].sort((a, b) => {
		const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
		return diff !== 0 ? diff : a.id.localeCompare(b.id);
	});
}

export function computeDualVisibleState(state: DualStreamState): { messages: UnifiedChatMessage[]; canMore: boolean } {
	const sorted = mergeMessagesAscending([...state.buffer.values()]);
	const chatFloor = state.chatHasMore && state.chatFloorMs != null ? state.chatFloorMs : -Infinity;
	const directFloor = state.directHasMore && state.directFloorMs != null ? state.directFloorMs : -Infinity;
	const frontierMs = Math.max(chatFloor, directFloor);
	let visible = Number.isFinite(frontierMs)
		? sorted.filter((m) => new Date(m.createdAt).getTime() >= frontierMs)
		: sorted;
	if (visible.length === 0 && sorted.length > 0 && !state.chatHasMore && !state.directHasMore) {
		visible = sorted;
	}
	const heldBack = sorted.length > visible.length;
	return {
		messages: visible,
		canMore: state.chatHasMore || state.directHasMore || heldBack,
	};
}

export async function runScopedConversationSearch(opts: {
	query: string;
	kind: 'user' | 'room' | 'direct' | 'message';
	me: Misskey.entities.MeDetailed;
	peer: Misskey.entities.UserDetailed | null;
	room: Misskey.entities.ChatRoom | null;
	directPeerIds: string[];
	memberMap: ReadonlyMap<string, Misskey.entities.UserLite>;
}): Promise<UnifiedChatMessage[]> {
	const q = opts.query.trim();
	if (!q) return [];
	const { kind, me, peer, room, directPeerIds, memberMap } = opts;
	const canLocalChat = me.policies.chatAvailability !== 'unavailable';

	if (kind === 'direct' || directPeerIds.length >= 2) {
		if (directPeerIds.length === 0) return [];
		const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', {
			query: q,
			participantIds: directPeerIds,
			limit: 20,
		}).catch(() => []);
		return notes
			.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, directPeerIds))
			.map((n) => noteToUnifiedMessage(n, me, memberMap));
	}

	if (peer && getDirectMessageTransport(peer) === 'federated') {
		const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', {
			query: q,
			userId: peer.id,
			limit: 20,
		}).catch(() => []);
		return notes
			.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, [peer.id]))
			.map((n) => noteToUnifiedMessage(n, me, peer));
	}

	if (peer) {
		const [chatRes, directRes] = await Promise.all([
			canLocalChat
				? pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/search', {
					query: q,
					userId: peer.id,
					limit: 20,
				}).catch(() => [])
				: Promise.resolve([] as Misskey.entities.ChatMessage[]),
			pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', {
				query: q,
				userId: peer.id,
				limit: 20,
			}).catch(() => []),
		]);
		const mappedChat = chatRes.map((m) => normalizeChatMessage(m, me, peer));
		const mappedDirect = directRes
			.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, [peer.id]))
			.map((n) => noteToUnifiedMessage(n, me, peer));
		return [...mappedChat, ...mappedDirect].sort(
			(a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
		);
	}

	if (room) {
		if (!canLocalChat) return [];
		const list = await pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/search', {
			query: q,
			roomId: room.id,
			limit: 20,
		}).catch(() => []);
		return list.map((m) => normalizeChatMessage(m, me, null));
	}

	return [];
}

export async function fetchOlderDualStreamPage(opts: {
	dual: DualStreamState;
	peer: Misskey.entities.UserDetailed;
	me: Misskey.entities.MeDetailed;
	limit: number;
	captureDirectNotes: (list: readonly UnifiedChatMessage[]) => void;
}): Promise<{ messages: UnifiedChatMessage[]; canMore: boolean }> {
	const { dual, peer, me, limit, captureDirectNotes } = opts;
	const fetchChat = dual.chatHasMore && dual.chatCursorId
		? pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/user-timeline', {
			userId: peer.id,
			limit,
			untilId: dual.chatCursorId,
		})
		: Promise.resolve<Misskey.entities.ChatMessage[] | null>(null);
	const fetchDirect = dual.directHasMore && dual.directCursorId
		? pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', {
			userId: peer.id,
			limit,
			untilId: dual.directCursorId,
		})
		: Promise.resolve<Misskey.entities.Note[] | null>(null);
	const [rawChat, rawDirect] = await Promise.all([fetchChat, fetchDirect]);
	if (rawChat !== null) {
		dual.chatHasMore = rawChat.length === limit;
		if (rawChat.length > 0) {
			dual.chatCursorId = rawChat[rawChat.length - 1].id;
			dual.chatFloorMs = new Date(rawChat[rawChat.length - 1].createdAt).getTime();
		}
		for (const item of rawChat.map((m) => normalizeChatMessage(m, me, peer))) {
			dual.buffer.set(item.id, item);
		}
	}
	if (rawDirect !== null) {
		dual.directHasMore = rawDirect.length === limit;
		if (rawDirect.length > 0) {
			dual.directCursorId = rawDirect[rawDirect.length - 1].id;
			dual.directFloorMs = new Date(rawDirect[rawDirect.length - 1].createdAt).getTime();
		}
		const mappedDirect = rawDirect
			.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, [peer.id]))
			.map((n) => noteToUnifiedMessage(n, me, peer));
		captureDirectNotes(mappedDirect);
		for (const item of mappedDirect) {
			dual.buffer.set(item.id, item);
		}
	}
	return computeDualVisibleState(dual);
}

export type InitialChatLoadResult = {
	peer: Misskey.entities.UserDetailed | null;
	room: Misskey.entities.ChatRoom | null;
	members: Misskey.entities.UserLite[];
	messages: UnifiedChatMessage[];
	canMore: boolean;
	singleCursorId: string | null;
	dualState: DualStreamState;
	directNotesToCapture: UnifiedChatMessage[];
	readMark?: { key: string; timestamp: string };
};

async function loadRoomConversation(
	roomId: string,
	me: Misskey.entities.MeDetailed,
	ensureMessageId?: string,
): Promise<InitialChatLoadResult> {
	const dual = createEmptyDualStreamState();
	const [rm, initialList, mems] = await Promise.all([
		pakkiApi<Misskey.entities.ChatRoom>('chat/rooms/show', { roomId }),
		pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/room-timeline', { roomId, limit: 30 }),
		pakkiApi<Array<{ user: Misskey.entities.UserDetailed }>>('chat/rooms/members', { roomId, limit: 30 }).catch(() => []),
	]);
	const allRaw = [...initialList];
	let lastBatch = initialList;
	let guard = 0;
	while (ensureMessageId && !allRaw.some((m) => m.id === ensureMessageId) && lastBatch.length === 30 && guard < 4) {
		guard += 1;
		const cursor = lastBatch[lastBatch.length - 1].id;
		lastBatch = await pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/room-timeline', {
			roomId,
			limit: 30,
			untilId: cursor,
		});
		if (lastBatch.length === 0) break;
		allRaw.push(...lastBatch);
	}
	const deduped = new Map<string, Misskey.entities.ChatMessage>();
	for (const m of allRaw) deduped.set(m.id, m);
	const memberList: Misskey.entities.UserLite[] = [];
	const seenMemberIds = new Set<string>();
	if (rm.owner) {
		seenMemberIds.add(rm.owner.id);
		memberList.push(rm.owner);
	}
	for (const entry of mems) {
		if (entry.user && !seenMemberIds.has(entry.user.id)) {
			seenMemberIds.add(entry.user.id);
			memberList.push(entry.user);
		}
	}
	return {
		peer: null,
		room: rm,
		members: memberList,
		messages: mergeMessagesAscending([...deduped.values()].map((m) => normalizeChatMessage(m, me, null))),
		canMore: lastBatch.length === 30,
		singleCursorId: lastBatch.length > 0 ? lastBatch[lastBatch.length - 1].id : null,
		dualState: dual,
		directNotesToCapture: [],
	};
}

async function loadUserConversation(
	userId: string,
	me: Misskey.entities.MeDetailed,
	ensureMessageId?: string,
): Promise<InitialChatLoadResult> {
	const dual = createEmptyDualStreamState();
	const limit = 20;
	const u = await pakkiApi<Misskey.entities.UserDetailed>('users/show', { userId });
	if (getDirectMessageTransport(u) === 'federated') {
		const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { userId: u.id, limit });
		const ordered = notes
			.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, [u.id]))
			.map((n) => noteToUnifiedMessage(n, me, u))
			.reverse();
		return {
			peer: u,
			room: null,
			members: [],
			messages: ordered,
			canMore: notes.length === limit,
			singleCursorId: notes.length > 0 ? notes[notes.length - 1].id : null,
			dualState: dual,
			directNotesToCapture: ordered,
			readMark: ordered.length > 0
				? { key: u.id, timestamp: ordered[ordered.length - 1].createdAt }
				: undefined,
		};
	}

	const canLocalChat = me.policies.chatAvailability !== 'unavailable';
	const [rawChat, rawDirect] = await Promise.all([
		canLocalChat
			? pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/user-timeline', { userId: u.id, limit }).catch(() => [])
			: Promise.resolve([] as Misskey.entities.ChatMessage[]),
		pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { userId: u.id, limit }).catch(() => []),
	]);
	const chatList = rawChat.map((m) => normalizeChatMessage(m, me, u));
	const directList = rawDirect
		.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, [u.id]))
		.map((n) => noteToUnifiedMessage(n, me, u));
	dual.active = true;
	dual.chatCursorId = rawChat.length > 0 ? rawChat[rawChat.length - 1].id : null;
	dual.chatHasMore = canLocalChat && rawChat.length === limit;
	dual.chatFloorMs = rawChat.length > 0 ? new Date(rawChat[rawChat.length - 1].createdAt).getTime() : null;
	dual.directCursorId = rawDirect.length > 0 ? rawDirect[rawDirect.length - 1].id : null;
	dual.directHasMore = rawDirect.length === limit;
	dual.directFloorMs = rawDirect.length > 0 ? new Date(rawDirect[rawDirect.length - 1].createdAt).getTime() : null;
	for (const item of [...chatList, ...directList]) {
		dual.buffer.set(item.id, item);
	}
	let guard = 0;
	let viewState = computeDualVisibleState(dual);
	while (
		ensureMessageId
		&& !viewState.messages.some((m) => m.id === ensureMessageId)
		&& (dual.chatHasMore || dual.directHasMore)
		&& guard < 4
	) {
		guard += 1;
		viewState = await fetchOlderDualStreamPage({
			dual,
			peer: u,
			me,
			limit: 30,
			captureDirectNotes: () => {},
		});
	}
	const latest = [...dual.buffer.values()]
		.filter((m) => m.transport === 'federated')
		.reduce<UnifiedChatMessage | null>((best, cur) => (
			!best || new Date(cur.createdAt) > new Date(best.createdAt) ? cur : best
		), null);
	return {
		peer: u,
		room: null,
		members: [],
		messages: viewState.messages,
		canMore: viewState.canMore,
		singleCursorId: null,
		dualState: dual,
		directNotesToCapture: [...dual.buffer.values()].filter((m) => m.transport === 'federated'),
		readMark: latest ? { key: u.id, timestamp: latest.createdAt } : undefined,
	};
}

export async function loadInitialChatConversation(opts: {
	kind: 'user' | 'room' | 'direct' | 'message';
	target: string;
	me: Misskey.entities.MeDetailed;
}): Promise<InitialChatLoadResult> {
	const { kind, target, me } = opts;
	const dual = createEmptyDualStreamState();

	if (kind === 'message') {
		const msg = await pakkiApi<Misskey.entities.ChatMessage>('chat/messages/show', { messageId: target });
		if (msg.toRoomId) {
			return loadRoomConversation(msg.toRoomId, me, msg.id);
		}
		const uid = msg.fromUserId === me.id ? msg.toUserId : msg.fromUserId;
		if (uid) {
			return loadUserConversation(uid, me, msg.id);
		}
		return {
			peer: null,
			room: null,
			members: [],
			messages: [],
			canMore: false,
			singleCursorId: null,
			dualState: dual,
			directNotesToCapture: [],
		};
	}

	if (kind === 'room') {
		return loadRoomConversation(target, me);
	}

	if (kind === 'direct') {
		const limit = 20;
		const peerIds = parseDirectParticipantsParam(target, me.id);
		const peers = peerIds.length > 0
			? await pakkiApi<Misskey.entities.UserDetailed[]>('users/show', { userIds: peerIds })
			: [];
		const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { participantIds: peerIds, limit });
		const onlyOthers = peers.filter((u) => u.id !== me.id);
		const peerMap = new Map(onlyOthers.map((u) => [u.id, u]));
		const ordered = notes
			.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, peerIds))
			.map((n) => noteToUnifiedMessage(n, me, peerMap))
			.reverse();
		return {
			peer: onlyOthers.length === 1 ? onlyOthers[0] : null,
			room: null,
			members: onlyOthers,
			messages: ordered,
			canMore: notes.length === limit,
			singleCursorId: notes.length > 0 ? notes[notes.length - 1].id : null,
			dualState: dual,
			directNotesToCapture: ordered,
			readMark: ordered.length > 0
				? { key: getReadStateKeyForOtherIds(peerIds), timestamp: ordered[ordered.length - 1].createdAt }
				: undefined,
		};
	}

	return loadUserConversation(target, me);
}

export async function fetchOlderSingleStreamPage(opts: {
	kind: 'user' | 'room' | 'direct' | 'message';
	me: Misskey.entities.MeDetailed;
	peer: Misskey.entities.UserDetailed | null;
	room: Misskey.entities.ChatRoom | null;
	directPeerIds: string[];
	memberMap: ReadonlyMap<string, Misskey.entities.UserLite>;
	oldestId: string;
	limit: number;
	captureDirectNotes: (list: readonly UnifiedChatMessage[]) => void;
}): Promise<{ olderMessages: UnifiedChatMessage[]; nextCursorId: string | null; canMore: boolean }> {
	const { kind, me, peer, room, directPeerIds, memberMap, oldestId, limit, captureDirectNotes } = opts;
	if (kind === 'direct') {
		const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', {
			participantIds: directPeerIds,
			limit,
			untilId: oldestId,
		});
		const mapped = notes
			.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, directPeerIds))
			.map((n) => noteToUnifiedMessage(n, me, memberMap))
			.reverse();
		captureDirectNotes(mapped);
		return {
			olderMessages: mapped,
			nextCursorId: notes.length > 0 ? notes[notes.length - 1].id : null,
			canMore: notes.length === limit,
		};
	}
	if (room) {
		const older = await pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/room-timeline', {
			roomId: room.id,
			limit,
			untilId: oldestId,
		});
		return {
			olderMessages: older.map((m) => normalizeChatMessage(m, me, null)).reverse(),
			nextCursorId: older.length > 0 ? older[older.length - 1].id : null,
			canMore: older.length === limit,
		};
	}
	if (peer) {
		const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', {
			userId: peer.id,
			limit,
			untilId: oldestId,
		});
		const mapped = notes
			.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, [peer.id]))
			.map((n) => noteToUnifiedMessage(n, me, peer))
			.reverse();
		captureDirectNotes(mapped);
		return {
			olderMessages: mapped,
			nextCursorId: notes.length > 0 ? notes[notes.length - 1].id : null,
			canMore: notes.length === limit,
		};
	}
	return { olderMessages: [], nextCursorId: null, canMore: false };
}
