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
import { computeChatDraftKey, deleteChatDraft, readChatDraft, writeChatDraft } from '@/core/drafts.js';
import { subscribeNoteEvents, type PakkiNoteUpdatedEvent } from '@/core/entity-store.js';
import { i18n } from '@/core/i18n.js';
import { alertDialog } from '@/core/overlay.js';
import { usePref, useStoreVal } from '@/core/preferences.js';
import { getAccount, refreshCurrentAccount } from '@/core/session.js';
import {
	createEmptyDualStreamState,
	fetchOlderDualStreamPage,
	fetchOlderSingleStreamPage,
	loadInitialChatConversation,
	mergeMessagesAscending,
	runScopedConversationSearch,
	type DualStreamState,
} from '@/views/chat-room-helpers.js';

export function useChatRoom(kind: 'user' | 'room' | 'direct' | 'message', target?: string) {
	const me = getAccount();
	const realtimeMode = useStoreVal('realtimeMode');
	const uploadFolder = usePref('uploadFolder');

	const initialDraftKey = computeChatDraftKey(kind, target, me?.id);
	const initialDraft = readChatDraft(initialDraftKey);

	const [loading, setLoading] = useState(true);
	const [peer, setPeer] = useState<Misskey.entities.UserDetailed | null>(null);
	const [room, setRoom] = useState<Misskey.entities.ChatRoom | null>(null);
	const [members, setMembers] = useState<Misskey.entities.UserLite[]>([]);
	const [messages, setMessages] = useState<UnifiedChatMessage[]>([]);
	const [canMore, setCanMore] = useState(false);
	const [loadingMore, setLoadingMore] = useState(false);
	const [text, setTextState] = useState(() => initialDraft?.text ?? '');
	const [attachedFile, setAttachedFileState] = useState<Misskey.entities.DriveFile | null>(() => initialDraft?.file ?? null);
	const [sending, setSending] = useState(false);
	const [searchHits, setSearchHits] = useState<UnifiedChatMessage[]>([]);

	const reqGenRef = useRef(0);
	const noteSubsRef = useRef(new Map<string, () => void>());
	const messagesRef = useRef(messages);
	messagesRef.current = messages;
	const singleCursorRef = useRef<string | null>(null);
	const dualRef = useRef<DualStreamState>(createEmptyDualStreamState());
	const hydratedDraftKeyRef = useRef<string | null>(initialDraftKey);
	const draftEditedRef = useRef(false);

	const draftKey = computeChatDraftKey(kind, target, me?.id, peer?.id, room?.id);
	const latestDraftRef = useRef<{ draftKey: string | null; text: string; attachedFile: Misskey.entities.DriveFile | null }>({
		draftKey,
		text,
		attachedFile,
	});
	latestDraftRef.current = { draftKey, text, attachedFile };

	const setText = useCallback((next: string | ((prev: string) => string)) => {
		draftEditedRef.current = true;
		setTextState(next);
	}, []);

	const setAttachedFile = useCallback((next: Misskey.entities.DriveFile | null) => {
		draftEditedRef.current = true;
		setAttachedFileState(next);
	}, []);

	const appendConversationMessage = useCallback((msg: UnifiedChatMessage) => {
		if (dualRef.current.active) {
			dualRef.current.buffer.set(msg.id, msg);
		}
		setMessages((prev) => mergeMessagesAscending([...prev, msg]));
	}, []);

	const removeConversationMessage = useCallback((messageId: string) => {
		if (dualRef.current.active) {
			dualRef.current.buffer.delete(messageId);
		}
		setMessages((prev) => prev.filter((m) => m.id !== messageId));
	}, []);

	const mapConversationMessages = useCallback((updater: (m: UnifiedChatMessage) => UnifiedChatMessage) => {
		if (dualRef.current.active) {
			for (const [id, msg] of dualRef.current.buffer) {
				dualRef.current.buffer.set(id, updater(msg));
			}
		}
		setMessages((prev) => prev.map(updater));
	}, []);

	useEffect(() => {
		if (!draftKey || hydratedDraftKeyRef.current === draftKey) return;
		hydratedDraftKeyRef.current = draftKey;
		if (draftEditedRef.current) return;
		const draft = readChatDraft(draftKey);
		if (draft) {
			setTextState(draft.text);
			setAttachedFileState(draft.file);
		}
	}, [draftKey]);

	useEffect(() => {
		if (!draftKey || hydratedDraftKeyRef.current !== draftKey) return;
		if (!draftEditedRef.current) return;
		writeChatDraft(draftKey, text, attachedFile);
	}, [attachedFile, draftKey, text]);

	useEffect(() => {
		const flushDraft = () => {
			if (!draftEditedRef.current) return;
			const cur = latestDraftRef.current;
			writeChatDraft(cur.draftKey, cur.text, cur.attachedFile);
		};
		window.addEventListener('pagehide', flushDraft);
		return () => {
			window.removeEventListener('pagehide', flushDraft);
			flushDraft();
		};
	}, []);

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
		dualRef.current = createEmptyDualStreamState();
		singleCursorRef.current = null;
		setPeer(null);
		setRoom(null);
		setMembers([]);
		setMessages([]);
		setCanMore(false);
		setLoadingMore(false);
		setSearchHits([]);
		setLoading(true);

		const isCurrent = () => !cancelled && reqGenRef.current === gen;

		const run = async () => {
			if (!me || !target) {
				if (isCurrent()) setLoading(false);
				return;
			}
			try {
				const loaded = await loadInitialChatConversation({ kind, target, me });
				if (!isCurrent()) return;
				setPeer(loaded.peer);
				setRoom(loaded.room);
				setMembers(loaded.members);
				singleCursorRef.current = loaded.singleCursorId;
				dualRef.current = loaded.dualState;
				setMessages(loaded.messages);
				setCanMore(loaded.canMore);
				if (loaded.directNotesToCapture.length > 0) {
					captureDirectNotes(loaded.directNotesToCapture);
				}
				if (loaded.readMark) {
					markFederatedDmRead(loaded.readMark.key, loaded.readMark.timestamp);
				}
				if (getAccount()?.hasUnreadChatMessages) {
					void refreshCurrentAccount();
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

		const markActiveConversationRead = () => {
			if (typeof window !== 'undefined' && window.document.hidden) return;
			const req = room
				? pakkiApi('chat/messages/room-timeline', { roomId: room.id, limit: 1 })
				: kind === 'direct' && directPeerIds.length > 0
					? pakkiApi('notes/direct-messages', { participantIds: directPeerIds, limit: 1 })
					: peer
						? getDirectMessageTransport(peer) === 'federated'
							? pakkiApi('notes/direct-messages', { userId: peer.id, limit: 1 })
							: Promise.all([
								me.policies.chatAvailability !== 'unavailable'
									? pakkiApi('chat/messages/user-timeline', { userId: peer.id, limit: 1 }).catch(() => [])
									: Promise.resolve([]),
								pakkiApi('notes/direct-messages', { userId: peer.id, limit: 1 }).catch(() => []),
							])
						: null;
			if (req) {
				void Promise.resolve(req).then(() => refreshCurrentAccount()).catch(() => {});
			}
		};

		const handleChatEvent = (evType: string, payload: any) => {
			if (evType === 'message' && payload) {
				const incoming = normalizeChatMessage(payload as Misskey.entities.ChatMessageLite, me, peer);
				appendConversationMessage(incoming);
				if (incoming.fromUserId !== me.id) {
					markActiveConversationRead();
				}
			} else if (evType === 'deleted' && payload) {
				const delId = typeof payload === 'string' ? payload : String(payload.id ?? '');
				removeConversationMessage(delId);
			} else if (evType === 'react' && payload) {
				mapConversationMessages((m) => {
					if (m.id !== payload.messageId) return m;
					const actor = room == null ? (m.fromUserId === me.id && peer ? peer : me) : (payload.user ?? memberMap.get(payload.userId) ?? me);
					return { ...m, reactions: [...m.reactions, { reaction: payload.reaction, user: actor }] };
				});
			} else if (evType === 'unreact' && payload) {
				mapConversationMessages((m) => {
					if (m.id !== payload.messageId) return m;
					const idx = m.reactions.findIndex((r) => r.reaction === payload.reaction && (!payload.user || r.user.id === payload.user.id));
					if (idx === -1) return m;
					return { ...m, reactions: [...m.reactions.slice(0, idx), ...m.reactions.slice(idx + 1)] };
				});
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
				appendConversationMessage(msg);
				captureDirectNotes([msg]);
				if (typeof window === 'undefined' || !window.document.hidden) {
					if (kind === 'direct') {
						markFederatedDmRead(getReadStateKeyForOtherIds(directPeerIds), msg.createdAt);
					} else if (peer) {
						markFederatedDmRead(peer.id, msg.createdAt);
					}
					if (note.userId !== me.id) {
						markActiveConversationRead();
					}
				}
			}));

			disposers.push(subscribeNoteEvents((ev: PakkiNoteUpdatedEvent) => {
				if (ev.type === 'deleted') {
					removeConversationMessage(ev.id);
					const unsub = noteSubsRef.current.get(ev.id);
					if (unsub) {
						unsub();
						noteSubsRef.current.delete(ev.id);
					}
					return;
				}
				if (ev.type === 'reacted' || ev.type === 'unreacted') {
					const actor = ev.body.userId === me.id ? me : (memberMap.get(ev.body.userId) ?? peer ?? me);
					mapConversationMessages((m) => (
						m.id === ev.id ? applyFederatedReactionUpdate(m, actor, ev.body.reaction, ev.type === 'reacted') : m
					));
				}
			}));
		}

		const onVisibilityChange = () => {
			if (typeof window === 'undefined' || window.document.hidden) return;
			const latest = messagesRef.current.at(-1);
			if (latest && (kind === 'direct' || peer != null)) {
				if (kind === 'direct') {
					markFederatedDmRead(getReadStateKeyForOtherIds(directPeerIds), latest.createdAt);
				} else if (peer) {
					markFederatedDmRead(peer.id, latest.createdAt);
				}
			}
			if (getAccount()?.hasUnreadChatMessages) {
				markActiveConversationRead();
			}
		};
		if (typeof window !== 'undefined') {
			window.document.addEventListener('visibilitychange', onVisibilityChange);
			disposers.push(() => window.document.removeEventListener('visibilitychange', onVisibilityChange));
		}

		return () => {
			for (const dispose of disposers) dispose();
		};
	}, [
		appendConversationMessage,
		captureDirectNotes,
		directPeerIds,
		kind,
		mapConversationMessages,
		me?.id,
		memberMap,
		peer?.id,
		peer?.host,
		realtimeMode,
		removeConversationMessage,
		room?.id,
	]);

	const loadMore = useCallback(async () => {
		if (!me || loading || loadingMore || !canMore) return;
		const gen = reqGenRef.current;
		const dual = dualRef.current;
		const limit = 30;
		if (dual.active && peer) {
			setLoadingMore(true);
			try {
				const viewState = await fetchOlderDualStreamPage({
					dual,
					peer,
					me,
					limit,
					captureDirectNotes,
				});
				if (reqGenRef.current !== gen) return;
				setMessages(viewState.messages);
				setCanMore(viewState.canMore);
			} catch {
			} finally {
				if (reqGenRef.current === gen) setLoadingMore(false);
			}
			return;
		}

		const oldestId = singleCursorRef.current ?? messagesRef.current[0]?.id;
		if (!oldestId) return;
		setLoadingMore(true);
		try {
			const page = await fetchOlderSingleStreamPage({
				kind,
				me,
				peer,
				room,
				directPeerIds,
				memberMap,
				oldestId,
				limit,
				captureDirectNotes,
			});
			if (reqGenRef.current !== gen) return;
			if (page.nextCursorId) singleCursorRef.current = page.nextCursorId;
			setMessages((prev) => mergeMessagesAscending([...page.olderMessages, ...prev]));
			setCanMore(page.canMore);
		} catch {
		} finally {
			if (reqGenRef.current === gen) setLoadingMore(false);
		}
	}, [canMore, captureDirectNotes, directPeerIds, kind, loading, loadingMore, me, memberMap, peer, room]);

	const canSend = Boolean(
		me && !loading && !sending && (text.trim().length > 0 || attachedFile != null)
		&& ((room != null && me.policies.chatAvailability === 'available') || peer != null || (kind === 'direct' && members.length > 0)),
	);

	const sendMessage = useCallback(async () => {
		if (!canSend || !me) return;
		const gen = reqGenRef.current;
		const sentText = text;
		const sentFile = attachedFile;
		const sentFileId = sentFile?.id ?? null;
		setSending(true);
		try {
			const sendAsFederatedNote = kind === 'direct'
				|| (peer != null && (getDirectMessageTransport(peer) === 'federated' || me.policies.chatAvailability !== 'available'));
			if (sendAsFederatedNote) {
				const recipients = kind === 'direct' ? members.filter((m) => m.id !== me.id) : (peer ? [peer] : []);
				if (recipients.length === 0) return;
				const isLocalOnly = recipients.every((r) => r.host == null);
				const formatted = recipients.length > 1
					? formatGroupDirectMessageText(sentText, recipients)
					: peer
						? formatFederatedDirectMessageText(sentText, peer)
						: sentText.trim();
				let latestDirectNoteId: string | undefined;
				for (let i = messagesRef.current.length - 1; i >= 0; i--) {
					if (messagesRef.current[i].transport === 'federated') {
						latestDirectNoteId = messagesRef.current[i].id;
						break;
					}
				}
				const res = await pakkiApi<{ createdNote: Misskey.entities.Note }>('notes/create', {
					visibility: 'specified',
					visibleUserIds: recipients.map((r) => r.id),
					...(latestDirectNoteId ? { replyId: latestDirectNoteId } : {}),
					localOnly: isLocalOnly,
					text: formatted,
					...(sentFileId ? { fileIds: [sentFileId] } : {}),
				});
				if (reqGenRef.current !== gen) return;
				const nextMsg = noteToUnifiedMessage(res.createdNote, me, new Map(recipients.map((r) => [r.id, r])));
				captureDirectNotes([nextMsg]);
				appendConversationMessage(nextMsg);
			} else if (room) {
				if (me.policies.chatAvailability !== 'available') return;
				const created = await pakkiApi<Misskey.entities.ChatMessage>('chat/messages/create-to-room', {
					toRoomId: room.id,
					text: sentText.trim() || undefined,
					fileId: sentFileId ?? undefined,
				});
				if (reqGenRef.current !== gen) return;
				appendConversationMessage(normalizeChatMessage(created, me, null));
			} else if (peer) {
				const created = await pakkiApi<Misskey.entities.ChatMessage>('chat/messages/create-to-user', {
					toUserId: peer.id,
					text: sentText.trim() || undefined,
					fileId: sentFileId ?? undefined,
				});
				if (reqGenRef.current !== gen) return;
				appendConversationMessage(normalizeChatMessage(created, me, peer));
			}
			if (reqGenRef.current === gen) {
				const cur = latestDraftRef.current;
				const textUnchanged = cur.text === sentText;
				const fileUnchanged = (cur.attachedFile?.id ?? null) === sentFileId;
				if (textUnchanged && fileUnchanged) {
					draftEditedRef.current = false;
					deleteChatDraft(cur.draftKey);
				}
				if (textUnchanged) setTextState('');
				if (fileUnchanged) setAttachedFileState(null);
			}
		} catch (err) {
			if (reqGenRef.current === gen) {
				await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
			}
		} finally {
			if (reqGenRef.current === gen) setSending(false);
		}
	}, [appendConversationMessage, attachedFile, canSend, captureDirectNotes, kind, me, members, peer, room, text]);

	const reactToMessage = useCallback(async (msg: UnifiedChatMessage, reaction: string) => {
		if (!me) return;
		if (msg.transport === 'federated') {
			await pakkiApi('notes/reactions/create', { noteId: msg.id, reaction });
			mapConversationMessages((m) => (m.id === msg.id ? applyFederatedReactionUpdate(m, me, reaction, true) : m));
		} else {
			await pakkiApi('chat/messages/react', { messageId: msg.id, reaction });
			mapConversationMessages((m) => (m.id === msg.id ? { ...m, reactions: [...m.reactions, { reaction, user: me }] } : m));
		}
	}, [mapConversationMessages, me]);

	const deleteMessage = useCallback(async (msg: UnifiedChatMessage) => {
		await pakkiApi(
			msg.transport === 'federated' ? 'notes/delete' : 'chat/messages/delete',
			msg.transport === 'federated' ? { noteId: msg.id } : { messageId: msg.id },
		);
		removeConversationMessage(msg.id);
	}, [removeConversationMessage]);

	const searchConversation = useCallback(async (query: string) => {
		const gen = reqGenRef.current;
		if (!me || !query.trim()) return;
		const hits = await runScopedConversationSearch({
			query,
			kind,
			me,
			peer,
			room,
			directPeerIds,
			memberMap,
		});
		if (reqGenRef.current === gen) setSearchHits(hits);
	}, [directPeerIds, kind, me, memberMap, peer, room]);

	const uploadAttachment = useCallback(async (file: File) => {
		const gen = reqGenRef.current;
		const uploaded = await pakkiUploadFile(file, { folderId: uploadFolder }).catch(() => null);
		if (uploaded && reqGenRef.current === gen) {
			setAttachedFile(uploaded);
		}
	}, [setAttachedFile, uploadFolder]);

	return {
		me,
		loading,
		peer,
		room,
		members,
		messages,
		canMore,
		text,
		setText,
		attachedFile,
		setAttachedFile,
		canSend,
		sendMessage,
		loadMore,
		reactToMessage,
		deleteMessage,
		uploadAttachment,
		searchHits,
		searchConversation,
	};
}
