/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { uploadDriveFile } from '../../components/composer/composer-upload.js';
import { CustomEmoji } from '../../components/mfm/CustomEmoji.js';
import { MfmRenderer } from '../../components/mfm/MfmRenderer.js';
import { UnicodeEmoji } from '../../components/mfm/UnicodeEmoji.js';
import { formatRelativeTime } from '../../components/note/note-format.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiSession } from '../../core/context.js';
import {
	formatGroupDirectMessageText,
	getReadStateKeyForOtherIds,
	isDirectMessageNoteWithPeer,
	markFederatedDmRead,
	normalizeChatMessage,
	noteToUnifiedMessage,
	parseDirectParticipantsParam,
} from '../../core/direct-message.js';
import { readJson, writeJson } from '../../core/storage.js';
import viewStyles from '../views.module.scss';
import styles from './chat.module.scss';
import type { UnifiedChatMessage } from '../../core/direct-message.js';
import type { entities } from 'misskey-js';
import type { KeyboardEvent } from 'react';

function loadDraft(key: string): string {
	const map = readJson<Record<string, string>>('chatMessageDrafts');
	return map?.[key] ?? '';
}

function saveDraft(key: string, value: string): void {
	const map = readJson<Record<string, string>>('chatMessageDrafts') ?? {};
	if (value) map[key] = value;
	else delete map[key];
	writeJson('chatMessageDrafts', map);
}

export function ChatRoomView(props: {
	kind: 'user' | 'room' | 'direct';
	targetId: string;
}) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();
	const me = sessionState.account;
	const draftKey = `${props.kind}:${props.targetId}`;

	const [roomTitle, setRoomTitle] = useState(props.targetId);
	const [peers, setPeers] = useState<entities.UserLite[]>([]);
	const [messages, setMessages] = useState<UnifiedChatMessage[]>([]);
	const [text, setText] = useState(() => loadDraft(draftKey));
	const [sending, setSending] = useState(false);
	const [attachedFile, setAttachedFile] = useState<entities.DriveFile | null>(null);
	const [loading, setLoading] = useState(true);

	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const scrollRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		setText(loadDraft(draftKey));
		setAttachedFile(null);
	}, [draftKey]);

	useEffect(() => {
		saveDraft(draftKey, text);
	}, [draftKey, text]);

	const participantIds = useMemo(() => (
		me && props.kind === 'direct'
			? parseDirectParticipantsParam(props.targetId, me.id)
			: props.kind === 'user'
				? [props.targetId]
				: []
	), [me, props.kind, props.targetId]);

	const loadConversation = useCallback(async () => {
		if (!me) {
			setLoading(false);
			return;
		}
		setLoading(true);
		const client = session.getClient();
		try {
			if (props.kind === 'room') {
				const [room, rawMsgs] = await Promise.all([
					client.request('chat/rooms/show', { roomId: props.targetId }),
					client.request('chat/messages/room-timeline', { roomId: props.targetId, limit: 40 }),
				]);
				setRoomTitle(room.name);
				const ordered = [...rawMsgs].reverse().map((m) => normalizeChatMessage(m, me, null));
				setMessages(ordered);
				return;
			}

			const userIdsToFetch = participantIds;
			const fetchedUsers = userIdsToFetch.length > 0
				? await client.request('users/show', { userIds: userIdsToFetch }).catch(() => [] as entities.UserDetailed[])
				: [];
			setPeers(fetchedUsers);
			setRoomTitle(
				fetchedUsers.length > 0
					? fetchedUsers.map((u) => u.name || `@${u.username}`).join(', ')
					: props.targetId,
			);
			const peersById = new Map<string, entities.UserLite>(fetchedUsers.map((u) => [u.id, u]));

			const unified: UnifiedChatMessage[] = [];
			if (props.kind === 'user' && me.policies.chatAvailability !== 'unavailable') {
				const peerObj = peersById.get(props.targetId) ?? null;
				if (!peerObj || peerObj.host == null) {
					const localRaw = await client.request('chat/messages/user-timeline', { userId: props.targetId, limit: 40 }).catch(() => []);
					for (const item of localRaw) unified.push(normalizeChatMessage(item, me, peerObj));
				}
			}

			if (sessionState.meta.federation !== 'none' && participantIds.length > 0) {
				const dmQuery = participantIds.length === 1
					? { userId: participantIds[0], limit: 40 }
					: { participantIds, limit: 40 };
				const fedNotes = await client.request('notes/direct-messages', dmQuery).catch(() => [] as entities.Note[]);
				for (const note of fedNotes) {
					unified.push(noteToUnifiedMessage(note, me, peersById));
				}
				const latest = fedNotes[0];
				if (latest) {
					markFederatedDmRead(getReadStateKeyForOtherIds(participantIds), latest.createdAt);
				}
			}

			unified.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
			setMessages(unified);
		} finally {
			setLoading(false);
		}
	}, [me, participantIds, props.kind, props.targetId, session, sessionState.meta.federation]);

	useEffect(() => {
		void loadConversation();
	}, [loadConversation]);

	useEffect(() => {
		if (!me || (props.kind !== 'user' && props.kind !== 'room')) return;
		const onMessage = (incoming: entities.ChatMessageLite) => {
			const peerObj = peers[0] ?? null;
			const msg = normalizeChatMessage(incoming, me, peerObj);
			setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
		};
		if (props.kind === 'user') {
			const conn = session.useChannel('chatUser', { otherId: props.targetId });
			if (!conn) return;
			conn.on('message', onMessage);
			return () => {
				conn.off('message', onMessage);
				conn.dispose();
			};
		}
		const conn = session.useChannel('chatRoom', { roomId: props.targetId });
		if (!conn) return;
		conn.on('message', onMessage);
		return () => {
			conn.off('message', onMessage);
			conn.dispose();
		};
	}, [me, peers, props.kind, props.targetId, session]);

	useEffect(() => {
		const el = scrollRef.current;
		if (el) el.scrollTop = el.scrollHeight;
	}, [messages.length]);

	const useFederatedTransport = props.kind === 'direct'
		|| me?.policies.chatAvailability === 'unavailable'
		|| Boolean(peers[0]?.host != null);

	const sendMessage = async () => {
		if (!me || sending || (!text.trim() && !attachedFile)) return;
		setSending(true);
		const client = session.getClient();
		try {
			if (props.kind === 'room') {
				const created = await client.request('chat/messages/create-to-room', {
					toRoomId: props.targetId,
					text: text.trim() || null,
					fileId: attachedFile?.id,
				});
				const msg = normalizeChatMessage(created, me, null);
				setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
			} else if (useFederatedTransport) {
				const recipients = peers;
				const formatted = formatGroupDirectMessageText(text, recipients);
				const res = await client.request('notes/create', {
					text: formatted,
					visibility: 'specified',
					visibleUserIds: participantIds,
					fileIds: attachedFile ? [attachedFile.id] : undefined,
				});
				const peersById = new Map<string, entities.UserLite>(peers.map((u) => [u.id, u]));
				const msg = noteToUnifiedMessage(res.createdNote, me, peersById);
				if (isDirectMessageNoteWithPeer(res.createdNote, me.id, participantIds[0]) || participantIds.length > 1) {
					setMessages((prev) => [...prev, msg]);
					markFederatedDmRead(getReadStateKeyForOtherIds(participantIds), res.createdNote.createdAt);
				}
			} else {
				const created = await client.request('chat/messages/create-to-user', {
					toUserId: props.targetId,
					text: text.trim() || null,
					fileId: attachedFile?.id,
				});
				const msg = normalizeChatMessage(created, me, peers[0] ?? null);
				setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
			}
			setText('');
			setAttachedFile(null);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Failed to send message', 'error');
		} finally {
			setSending(false);
		}
	};

	const handleReact = async (msg: UnifiedChatMessage, reaction: string) => {
		const client = session.getClient();
		try {
			if (msg.transport === 'federated') {
				await client.request('notes/reactions/create', { noteId: msg.id, reaction });
			} else {
				await client.request('chat/messages/react', { messageId: msg.id, reaction });
			}
			void loadConversation();
		} catch (err) {
			const code = (err && typeof err === 'object' && 'code' in err) ? String((err as { code: unknown }).code) : '';
			if (code !== 'ALREADY_REACTED') {
				overlay.toast(err instanceof Error ? err.message : 'Reaction failed', 'error');
			}
		}
	};

	const handleDelete = async (msg: UnifiedChatMessage) => {
		const client = session.getClient();
		if (msg.transport === 'federated') {
			await client.request('notes/delete', { noteId: msg.id });
		} else {
			await client.request('chat/messages/delete', { messageId: msg.id });
		}
		setMessages((prev) => prev.filter((item) => item.id !== msg.id));
	};

	const onKeyDown = (ev: KeyboardEvent<HTMLTextAreaElement>) => {
		if (ev.key === 'Enter' && !ev.shiftKey) {
			ev.preventDefault();
			void sendMessage();
		}
	};

	const uploadAttachment = async (file: File) => {
		try {
			const uploaded = await uploadDriveFile({ client: session.getClient(), file });
			setAttachedFile(uploaded);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Upload failed', 'error');
		}
	};

	const renderMsgReaction = (reaction: string, reactionEmojis?: Record<string, string>) => {
		if (reaction.startsWith(':') && reaction.endsWith(':')) {
			return <CustomEmoji name={reaction.slice(1, -1).replace(/@\.$/, '')} emojiUrls={reactionEmojis} />;
		}
		return <UnicodeEmoji emoji={reaction} />;
	};

	return (
		<div className={styles.chatRoot} data-pakki-chat-room="true">
			<div className={styles.chatHeader}>
				<div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
					<strong>{roomTitle}</strong>
					{useFederatedTransport && props.kind !== 'room' ? (
						<span className={viewStyles.subtleBadge}>{t('chatFederatedBadge')}</span>
					) : null}
				</div>
			</div>

			<div ref={scrollRef} className={styles.roomMessages}>
				{loading ? <div className={viewStyles.emptyMsg}>{t('loading')}</div> : null}
				{messages.map((msg) => {
					const isMine = msg.fromUserId === me?.id;
					return (
						<div key={msg.id} className={`${styles.msgRow} ${isMine ? styles.msgRowMine : ''}`} data-pakki-chat-msg="true">
							<div className={`${styles.msgBubble} ${isMine ? styles.msgBubbleMine : ''}`}>
								{msg.text ? <MfmRenderer text={msg.text} nyaize={false} /> : null}
								{msg.file && msg.file.type.startsWith('image/') ? (
									<img src={msg.file.thumbnailUrl ?? msg.file.url} alt="" className={styles.msgAttachmentImg} />
								) : msg.file ? (
									<a href={msg.file.url} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>
										{msg.file.name}
									</a>
								) : null}
							</div>
							<div className={styles.msgMetaRow}>
								<span>{formatRelativeTime(msg.createdAt)}</span>
								{msg.reactions.map((r, idx) => (
									<span key={`${msg.id}-r-${idx}`}>{renderMsgReaction(r.reaction, msg.reactionEmojis)}</span>
								))}
								{!(isMine && msg.transport === 'chat') ? (
									<button
										type="button"
										className={styles.msgReactionBtn}
										onClick={() => overlay.openReactionPicker((emoji) => void handleReact(msg, emoji))}
									>
										+
									</button>
								) : null}
								{isMine ? (
									<button
										type="button"
										className={styles.msgReactionBtn}
										aria-label={t('deleteNote')}
										onClick={() => void handleDelete(msg)}
									>
										<i className="ti ti-trash" aria-hidden="true" />
									</button>
								) : null}
							</div>
						</div>
					);
				})}
			</div>

			<div className={styles.composerBar}>
				<input
					ref={fileInputRef}
					type="file"
					style={{ display: 'none' }}
					onChange={(ev) => {
						const f = ev.target.files?.[0];
						if (f) void uploadAttachment(f);
						ev.target.value = '';
					}}
				/>
				<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => fileInputRef.current?.click()}>
					<i className="ti ti-paperclip" aria-hidden="true" />
				</button>
				<textarea
					rows={1}
					className={styles.composerInput}
					placeholder={attachedFile ? `[${attachedFile.name}] ${t('chatMessagePlaceholder')}` : t('chatMessagePlaceholder')}
					value={text}
					data-pakki-chat-input="true"
					onChange={(ev) => setText(ev.target.value)}
					onKeyDown={onKeyDown}
				/>
				<button
					type="button"
					disabled={sending || (!text.trim() && !attachedFile)}
					className={viewStyles.primaryActionBtn}
					data-pakki-chat-send="true"
					onClick={() => void sendMessage()}
				>
					{t('chatSend')}
				</button>
			</div>
		</div>
	);
}
