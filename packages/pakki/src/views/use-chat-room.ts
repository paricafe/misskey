/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { connectStreamChannel, pakkiApi, pakkiUploadFile, subscribeNoteUpdates } from '@/core/api.js';
import {
	applyFederatedReactionUpdate,
	formatFederatedDirectMessageText,
	formatGroupDirectMessageText,
	getDirectMessageTransport,
	getReadStateKeyForOtherIds,
	isDirectMessageNoteWithParticipants,
	markFederatedDmRead,
	normalizeChatMessage,
	noteToUnifiedMessage,
	parseDirectParticipantsParam,
	type UnifiedChatMessage,
} from '@/core/direct-message.js';
import { subscribeNoteEvents, type PakkiNoteUpdatedEvent } from '@/core/entity-store.js';
import { usePref, useStoreVal } from '@/core/preferences.js';
import { getAccount } from '@/core/session.js';

function mergeAscending(list: UnifiedChatMessage[]): UnifiedChatMessage[] {
	const byId = new Map<string, UnifiedChatMessage>();
	for (const item of list) {
		byId.set(item.id, item);
	}
	return [...byId.values()].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

export function useChatRoom(kind: 'user' | 'room' | 'direct' | 'message', target?: string) {
	const me = getAccount();
	const realtimeMode = useStoreVal('realtimeMode');
	const uploadFolder = usePref('uploadFolder');
	const [loading, setLoading] = useState(true);
	const [peer, setPeer] = useState<Misskey.entities.UserDetailed | null>(null);
	const [room, setRoom] = useState<Misskey.entities.ChatRoom | null>(null);
	const [members, setMembers] = useState<Misskey.entities.UserDetailed[]>([]);
	const [messages, setMessages] = useState<UnifiedChatMessage[]>([]);
	const [canMore, setCanMore] = useState(false);
	const [loadingMore, setLoadingMore] = useState(false);
	const [text, setText] = useState('');
	const [attachedFile, setAttachedFile] = useState<Misskey.entities.DriveFile | null>(null);
	const [sending, setSending] = useState(false);
	const [searchHits, setSearchHits] = useState<UnifiedChatMessage[]>([]);

	const reqGenRef = useRef(0);
	const noteSubsRef = useRef(new Map<string, () => void>());
	const messagesRef = useRef(messages);
	messagesRef.current = messages;

	const clearNoteSubscriptions = useCallback(() => {
		for (const unsub of noteSubsRef.current.values()) unsub();
		noteSubsRef.current.clear();
	}, []);

	const captureDirectNotes = useCallback((list: readonly UnifiedChatMessage[]) => {
		if (!realtimeMode) return;
		for (const msg of list) {
			if (msg.transport === 'federated' && !noteSubsRef.current.has(msg.id)) {
				noteSubsRef.current.set(msg.id, subscribeNoteUpdates(msg.id));
			}
		}
	}, [realtimeMode]);

	useEffect(() => {
		const gen = ++reqGenRef.current;
		let cancelled = false;
		clearNoteSubscriptions();
		setPeer(null);
		setRoom(null);
		setMembers([]);
		setMessages([]);
		setCanMore(false);
		setLoadingMore(false);
		setAttachedFile(null);
		setSearchHits([]);
		setLoading(true);

		const isCurrent = () => !cancelled && reqGenRef.current === gen;

		const run = async () => {
			if (!me || !target) {
				if (isCurrent()) setLoading(false);
				return;
			}
			try {
				if (kind === 'message') {
					const msg = await pakkiApi<Misskey.entities.ChatMessage>('chat/messages/show', { messageId: target });
					if (!isCurrent()) return;
					if (msg.toRoomId) {
						const rm = await pakkiApi<Misskey.entities.ChatRoom>('chat/rooms/show', { roomId: msg.toRoomId });
						const list = await pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/room-timeline', { roomId: rm.id, limit: 30 });
						if (!isCurrent()) return;
						setRoom(rm);
						setMessages(list.map((m) => normalizeChatMessage(m, me, null)).reverse());
						setCanMore(list.length === 30);
					} else {
						const uid = msg.fromUserId === me.id ? msg.toUserId : msg.fromUserId;
						if (uid) {
							const u = await pakkiApi<Misskey.entities.UserDetailed>('users/show', { userId: uid });
							const list = await pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/user-timeline', { userId: uid, limit: 30 });
							if (!isCurrent()) return;
							setPeer(u);
							setMessages(list.map((m) => normalizeChatMessage(m, me, u)).reverse());
							setCanMore(list.length === 30);
						}
					}
				} else if (kind === 'room') {
					const [rm, list, mems] = await Promise.all([
						pakkiApi<Misskey.entities.ChatRoom>('chat/rooms/show', { roomId: target }),
						pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/room-timeline', { roomId: target, limit: 30 }),
						pakkiApi<Array<{ user: Misskey.entities.UserDetailed }>>('chat/rooms/members', { roomId: target, limit: 30 }).catch(() => []),
					]);
					if (!isCurrent()) return;
					setRoom(rm);
					setMembers(mems.map((m) => m.user));
					setMessages(list.map((m) => normalizeChatMessage(m, me, null)).reverse());
					setCanMore(list.length === 30);
				} else if (kind === 'direct') {
					const limit = 20;
					const peerIds = parseDirectParticipantsParam(target, me.id);
					const peers = peerIds.length > 0
						? await pakkiApi<Misskey.entities.UserDetailed[]>('users/show', { userIds: peerIds })
						: [];
					const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { participantIds: peerIds, limit });
					if (!isCurrent()) return;
					const onlyOthers = peers.filter((u) => u.id !== me.id);
					const peerMap = new Map(onlyOthers.map((u) => [u.id, u]));
					setMembers(onlyOthers);
					setPeer(onlyOthers.length === 1 ? onlyOthers[0] : null);
					const ordered = notes
						.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, peerIds))
						.map((n) => noteToUnifiedMessage(n, me, peerMap))
						.reverse();
					setMessages(ordered);
					setCanMore(notes.length === limit);
					captureDirectNotes(ordered);
					if (ordered.length > 0) {
						markFederatedDmRead(getReadStateKeyForOtherIds(peerIds), ordered[ordered.length - 1].createdAt);
					}
				} else {
					const limit = 20;
					const u = await pakkiApi<Misskey.entities.UserDetailed>('users/show', { userId: target });
					if (!isCurrent()) return;
					if (getDirectMessageTransport(u) === 'federated') {
						const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { userId: u.id, limit });
						if (!isCurrent()) return;
						setPeer(u);
						const ordered = notes
							.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, [u.id]))
							.map((n) => noteToUnifiedMessage(n, me, u))
							.reverse();
						setMessages(ordered);
						setCanMore(notes.length === limit);
						captureDirectNotes(ordered);
						if (ordered.length > 0) {
							markFederatedDmRead(u.id, ordered[ordered.length - 1].createdAt);
						}
					} else {
						const canLocalChat = me.policies.chatAvailability !== 'unavailable';
						const [chatRes, directRes] = await Promise.allSettled([
							canLocalChat
								? pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/user-timeline', { userId: u.id, limit })
								: Promise.resolve([] as Misskey.entities.ChatMessage[]),
							pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { userId: u.id, limit }),
						]);
						if (!isCurrent()) return;
						setPeer(u);
						const chatList = chatRes.status === 'fulfilled' ? chatRes.value.map((m) => normalizeChatMessage(m, me, u)) : [];
						const directList = directRes.status === 'fulfilled'
							? directRes.value.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, [u.id])).map((n) => noteToUnifiedMessage(n, me, u))
							: [];
						const merged = mergeAscending([...chatList, ...directList]);
						setMessages(merged);
						setCanMore(chatList.length === limit || directList.length === limit);
						captureDirectNotes(directList);
						if (directList.length > 0) {
							const latest = directList.reduce((a, b) => (new Date(a.createdAt) > new Date(b.createdAt) ? a : b));
							markFederatedDmRead(u.id, latest.createdAt);
						}
					}
				}
			} catch {
			} finally {
				if (isCurrent()) setLoading(false);
			}
		};

		void run();
		return () => {
			cancelled = true;
			clearNoteSubscriptions();
		};
	}, [captureDirectNotes, clearNoteSubscriptions, kind, me?.id, target]);

	const directPeerIds = useMemo(
		() => (kind === 'direct' && me ? parseDirectParticipantsParam(target, me.id) : peer ? [peer.id] : []),
		[kind, me?.id, peer?.id, target],
	);
	const memberMap = useMemo(() => new Map(members.map((u) => [u.id, u])), [members]);

	useEffect(() => {
		if (!me || !realtimeMode) return;
		const disposers: Array<() => void> = [];

		const handleChatEvent = (evType: string, payload: any) => {
			if (evType === 'message' && payload) {
				const msg = normalizeChatMessage(payload as Misskey.entities.ChatMessageLite, me, peer);
				setMessages((prev) => mergeAscending([...prev, msg]));
			} else if (evType === 'deleted' && payload) {
				const delId = typeof payload === 'string' ? payload : String(payload.id ?? '');
				setMessages((prev) => prev.filter((m) => m.id !== delId));
			} else if (evType === 'react' && payload) {
				setMessages((prev) => prev.map((m) => {
					if (m.id !== payload.messageId) return m;
					const actor = room == null ? (m.fromUserId === me.id && peer ? peer : me) : (payload.user ?? memberMap.get(payload.userId) ?? me);
					return { ...m, reactions: [...m.reactions, { reaction: payload.reaction, user: actor }] };
				}));
			} else if (evType === 'unreact' && payload) {
				setMessages((prev) => prev.map((m) => {
					if (m.id !== payload.messageId) return m;
					const idx = m.reactions.findIndex((r) => r.reaction === payload.reaction && (!payload.user || r.user.id === payload.user.id));
					if (idx === -1) return m;
					return { ...m, reactions: [...m.reactions.slice(0, idx), ...m.reactions.slice(idx + 1)] };
				}));
			}
		};

		if (room) {
			disposers.push(connectStreamChannel('chatRoom', { roomId: room.id }, handleChatEvent));
		} else if (peer && getDirectMessageTransport(peer) === 'chat' && me.policies.chatAvailability !== 'unavailable') {
			disposers.push(connectStreamChannel('chatUser', { otherId: peer.id }, handleChatEvent));
		}

		if (kind === 'direct' || peer != null) {
			disposers.push(connectStreamChannel('main', undefined, (evType, payload) => {
				if (evType !== 'mention' || !payload || typeof payload !== 'object') return;
				const note = payload as Misskey.entities.Note;
				if (!isDirectMessageNoteWithParticipants(note, me.id, directPeerIds)) return;
				const msg = noteToUnifiedMessage(note, me, kind === 'direct' || !peer ? memberMap : peer);
				setMessages((prev) => mergeAscending([...prev, msg]));
				captureDirectNotes([msg]);
				if (kind === 'direct') {
					markFederatedDmRead(getReadStateKeyForOtherIds(directPeerIds), msg.createdAt);
				} else if (peer) {
					markFederatedDmRead(peer.id, msg.createdAt);
				}
			}));

			disposers.push(subscribeNoteEvents((ev: PakkiNoteUpdatedEvent) => {
				if (ev.type === 'deleted') {
					setMessages((prev) => prev.filter((m) => m.id !== ev.id));
					const unsub = noteSubsRef.current.get(ev.id);
					if (unsub) {
						unsub();
						noteSubsRef.current.delete(ev.id);
					}
					return;
				}
				if (ev.type === 'reacted' || ev.type === 'unreacted') {
					const actor = ev.body.userId === me.id ? me : (memberMap.get(ev.body.userId) ?? peer ?? me);
					setMessages((prev) => prev.map((m) => (
						m.id === ev.id ? applyFederatedReactionUpdate(m, actor, ev.body.reaction, ev.type === 'reacted') : m
					)));
				}
			}));
		}

		return () => {
			for (const dispose of disposers) dispose();
		};
	}, [captureDirectNotes, directPeerIds, kind, me?.id, memberMap, peer?.id, peer?.host, realtimeMode, room?.id]);

	const loadMore = useCallback(async () => {
		const oldest = messagesRef.current[0];
		if (!me || loading || loadingMore || !canMore || !oldest) return;
		const gen = reqGenRef.current;
		setLoadingMore(true);
		const limit = 30;
		try {
			if (kind === 'direct') {
				const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { participantIds: directPeerIds, limit, untilId: oldest.id });
				if (reqGenRef.current !== gen) return;
				const mapped = notes.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, directPeerIds)).map((n) => noteToUnifiedMessage(n, me, memberMap)).reverse();
				captureDirectNotes(mapped);
				setMessages((prev) => mergeAscending([...mapped, ...prev]));
				setCanMore(notes.length === limit);
			} else if (peer && getDirectMessageTransport(peer) === 'federated') {
				const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { userId: peer.id, limit, untilId: oldest.id });
				if (reqGenRef.current !== gen) return;
				const mapped = notes.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, [peer.id])).map((n) => noteToUnifiedMessage(n, me, peer)).reverse();
				captureDirectNotes(mapped);
				setMessages((prev) => mergeAscending([...mapped, ...prev]));
				setCanMore(notes.length === limit);
			} else if (peer) {
				const canLocalChat = me.policies.chatAvailability !== 'unavailable';
				const [chatRes, directRes] = await Promise.all([
					canLocalChat
						? pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/user-timeline', { userId: peer.id, limit, untilId: oldest.id })
						: Promise.resolve([] as Misskey.entities.ChatMessage[]),
					pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { userId: peer.id, limit, untilId: oldest.id }),
				]);
				if (reqGenRef.current !== gen) return;
				const olderChat = chatRes.map((m) => normalizeChatMessage(m, me, peer));
				const olderDirect = directRes.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, [peer.id])).map((n) => noteToUnifiedMessage(n, me, peer));
				captureDirectNotes(olderDirect);
				setMessages((prev) => mergeAscending([...olderChat, ...olderDirect, ...prev]));
				setCanMore(chatRes.length === limit || directRes.length === limit);
			} else if (room) {
				const older = await pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/room-timeline', { roomId: room.id, limit, untilId: oldest.id });
				if (reqGenRef.current !== gen) return;
				setMessages((prev) => mergeAscending([...older.map((m) => normalizeChatMessage(m, me, null)).reverse(), ...prev]));
				setCanMore(older.length === limit);
			}
		} catch {
		} finally {
			if (reqGenRef.current === gen) setLoadingMore(false);
		}
	}, [canMore, captureDirectNotes, directPeerIds, kind, loading, loadingMore, me, memberMap, peer, room]);

	const canSend = Boolean(
		me && !loading && !sending && (text.trim().length > 0 || attachedFile != null)
		&& (room != null || peer != null || (kind === 'direct' && members.length > 0)),
	);

	const sendMessage = useCallback(async () => {
		if (!canSend || !me) return;
		const gen = reqGenRef.current;
		setSending(true);
		try {
			const isFederated = kind === 'direct' || (peer != null && getDirectMessageTransport(peer) === 'federated');
			if (isFederated) {
				const recipients = kind === 'direct' ? members : (peer ? [peer] : []);
				if (recipients.length === 0) return;
				const formatted = recipients.length > 1
					? formatGroupDirectMessageText(text, recipients)
					: peer
						? formatFederatedDirectMessageText(text, peer)
						: text.trim();
				const res = await pakkiApi<{ createdNote: Misskey.entities.Note }>('notes/create', {
					visibility: 'specified',
					visibleUserIds: recipients.map((r) => r.id),
					text: formatted,
					...(attachedFile ? { fileIds: [attachedFile.id] } : {}),
				});
				if (reqGenRef.current !== gen) return;
				const nextMsg = noteToUnifiedMessage(res.createdNote, me, new Map(recipients.map((r) => [r.id, r])));
				captureDirectNotes([nextMsg]);
				setMessages((prev) => mergeAscending([...prev, nextMsg]));
			} else if (room) {
				const created = await pakkiApi<Misskey.entities.ChatMessage>('chat/messages/create-to-room', {
					toRoomId: room.id,
					text: text.trim() || undefined,
					fileId: attachedFile?.id,
				});
				if (reqGenRef.current !== gen) return;
				setMessages((prev) => mergeAscending([...prev, normalizeChatMessage(created, me, null)]));
			} else if (peer) {
				const created = await pakkiApi<Misskey.entities.ChatMessage>('chat/messages/create-to-user', {
					toUserId: peer.id,
					text: text.trim() || undefined,
					fileId: attachedFile?.id,
				});
				if (reqGenRef.current !== gen) return;
				setMessages((prev) => mergeAscending([...prev, normalizeChatMessage(created, me, peer)]));
			}
			if (reqGenRef.current === gen) {
				setText('');
				setAttachedFile(null);
			}
		} finally {
			if (reqGenRef.current === gen) setSending(false);
		}
	}, [attachedFile, canSend, captureDirectNotes, kind, me, members, peer, room, text]);

	const reactToMessage = useCallback(async (msg: UnifiedChatMessage, reaction: string) => {
		if (!me) return;
		if (msg.transport === 'federated') {
			await pakkiApi('notes/reactions/create', { noteId: msg.id, reaction });
			setMessages((prev) => prev.map((m) => (m.id === msg.id ? applyFederatedReactionUpdate(m, me, reaction, true) : m)));
		} else {
			await pakkiApi('chat/messages/react', { messageId: msg.id, reaction });
			setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, reactions: [...m.reactions, { reaction, user: me }] } : m)));
		}
	}, [me]);

	const uploadAttachment = useCallback(async (file: File) => {
		const gen = reqGenRef.current;
		const uploaded = await pakkiUploadFile(file, { folderId: uploadFolder }).catch(() => null);
		if (uploaded && reqGenRef.current === gen) setAttachedFile(uploaded);
	}, [uploadFolder]);

	return {
		me,
		loading,
		peer,
		room,
		members,
		messages,
		setMessages,
		canMore,
		text,
		setText,
		attachedFile,
		setAttachedFile,
		canSend,
		sendMessage,
		loadMore,
		reactToMessage,
		uploadAttachment,
		searchHits,
		setSearchHits,
	};
}
