/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi, pakkiUploadFile } from '@/core/api.js';
import {
	applyFederatedReactionUpdate,
	formatFederatedDirectMessageText,
	formatGroupDirectMessageText,
	getDirectMessageTransport,
	isDirectMessageNoteWithParticipants,
	normalizeChatMessage,
	noteToUnifiedMessage,
	parseDirectParticipantsParam,
	type UnifiedChatMessage,
} from '@/core/direct-message.js';
import { i18n } from '@/core/i18n.js';
import { openContextMenu, openDrivePicker, openReactionPicker, showToast } from '@/core/overlay.js';
import { copyToClipboard } from '@/core/pakki-copy.js';
import { usePref } from '@/core/preferences.js';
import { getAccount } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { NoteMediaGrid } from '@/note/NoteMediaGrid.js';
import { ReactionIcon } from '@/note/NoteReactions.js';
import { Avatar, LoadingSpinner, TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { getSeparatorInfo, isSeparatorNeeded } from '@/timeline/date-separator.js';
import styles from '@/views/chat.module.scss';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader, type PakkiPageHeaderTab } from '@/views/PageWithHeader.js';
import { FukidashiBubble } from '@/views/SharedFeed.js';
import { UserCardMini } from '@/views/UserCards.js';

export const ChatRoomView = memo(({ kind, target }: { kind: 'user' | 'room' | 'direct' | 'message'; target?: string }) => {
	const me = getAccount();
	const showSenderName = usePref('chat.showSenderName');
	const sendOnEnter = usePref('chat.sendOnEnter');

	const [tab, setTab] = useState<'chat' | 'search' | 'members' | 'info'>('chat');
	const [loading, setLoading] = useState(true);
	const [peer, setPeer] = useState<Misskey.entities.UserDetailed | null>(null);
	const [room, setRoom] = useState<Misskey.entities.ChatRoom | null>(null);
	const [members, setMembers] = useState<Misskey.entities.UserDetailed[]>([]);
	const [messages, setMessages] = useState<UnifiedChatMessage[]>([]);
	const [canMore, setCanMore] = useState(false);
	const [text, setText] = useState('');
	const [attachedFile, setAttachedFile] = useState<Misskey.entities.DriveFile | null>(null);
	const [sending, setSending] = useState(false);
	const [searchQuery, setSearchQuery] = useState('');
	const [searchHits, setSearchHits] = useState<UnifiedChatMessage[]>([]);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const textAreaRef = useRef<HTMLTextAreaElement | null>(null);

	const initRoom = useCallback(async () => {
		if (!me || !target) {
			setLoading(false);
			return;
		}
		setLoading(true);
		try {
			if (kind === 'message') {
				const msg = await pakkiApi<Misskey.entities.ChatMessage>('chat/messages/show', { messageId: target });
				if (msg.toRoomId) {
					const rm = await pakkiApi<Misskey.entities.ChatRoom>('chat/rooms/show', { roomId: msg.toRoomId });
					setRoom(rm);
					setPeer(null);
					const list = await pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/room-timeline', { roomId: rm.id, limit: 30 });
					setMessages(list.map((m) => normalizeChatMessage(m, me, null)).reverse());
					setCanMore(list.length > 0);
				} else {
					const uid = msg.fromUserId === me.id ? msg.toUserId : msg.fromUserId;
					if (uid) {
						const u = await pakkiApi<Misskey.entities.UserDetailed>('users/show', { userId: uid });
						setPeer(u);
						setRoom(null);
						const list = await pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/user-timeline', { userId: uid, limit: 30 });
						setMessages(list.map((m) => normalizeChatMessage(m, me, u)).reverse());
						setCanMore(list.length > 0);
					}
				}
			} else if (kind === 'room') {
				const [rm, list, mems] = await Promise.all([
					pakkiApi<Misskey.entities.ChatRoom>('chat/rooms/show', { roomId: target }),
					pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/room-timeline', { roomId: target, limit: 30 }),
					pakkiApi<Array<{ user: Misskey.entities.UserDetailed }>>('chat/rooms/members', { roomId: target, limit: 30 }).catch(() => []),
				]);
				setRoom(rm);
				setPeer(null);
				setMembers(mems.map((m) => m.user));
				setMessages(list.map((m) => normalizeChatMessage(m, me, null)).reverse());
				setCanMore(list.length > 0);
			} else if (kind === 'direct') {
				const limit = 20;
				const peerIds = parseDirectParticipantsParam(target, me.id);
				const peers = peerIds.length > 0
					? await pakkiApi<Misskey.entities.UserDetailed[]>('users/show', { userIds: peerIds })
					: [];
				const peerMap = new Map(peers.map((u) => [u.id, u]));
				setMembers(peers);
				setPeer(peers.length === 1 ? peers[0] : null);
				setRoom(null);
				const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { participantIds: peerIds, limit });
				const matched = notes.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, peerIds));
				setMessages(matched.map((n) => noteToUnifiedMessage(n, me, peerMap)).reverse());
				setCanMore(notes.length === limit);
			} else {
				const limit = 20;
				const u = await pakkiApi<Misskey.entities.UserDetailed>('users/show', { userId: target });
				setPeer(u);
				setRoom(null);
				if (getDirectMessageTransport(u) === 'federated') {
					const notes = await pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { userId: u.id, limit });
					const matched = notes.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, [u.id]));
					setMessages(matched.map((n) => noteToUnifiedMessage(n, me, u)).reverse());
					setCanMore(notes.length === limit);
				} else {
					const canLocalChat = me.policies.chatAvailability !== 'unavailable';
					const [chatRes, directRes] = await Promise.allSettled([
						canLocalChat
							? pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/user-timeline', { userId: u.id, limit })
							: Promise.resolve([] as Misskey.entities.ChatMessage[]),
						pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { userId: u.id, limit }),
					]);
					const chatList = chatRes.status === 'fulfilled'
						? chatRes.value.map((m) => normalizeChatMessage(m, me, u))
						: [];
					const directList = directRes.status === 'fulfilled'
						? directRes.value
							.filter((n) => isDirectMessageNoteWithParticipants(n, me.id, [u.id]))
							.map((n) => noteToUnifiedMessage(n, me, u))
						: [];
					const merged = [...chatList, ...directList].sort(
						(a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
					);
					setMessages(merged);
					setCanMore(chatList.length === limit || directList.length === limit);
				}
			}
		} catch {
		} finally {
			setLoading(false);
		}
	}, [kind, me?.id, target]);

	useEffect(() => {
		void initRoom();
	}, [initRoom]);

	const sendMessage = async () => {
		if (!me || sending || (!text.trim() && !attachedFile)) return;
		setSending(true);
		try {
			const isFederated = kind === 'direct' || (peer != null && getDirectMessageTransport(peer) === 'federated');
			if (isFederated) {
				const recipients = kind === 'direct' ? members : (peer ? [peer] : []);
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
				const peerMap = new Map(recipients.map((r) => [r.id, r]));
				const nextMsg = noteToUnifiedMessage(res.createdNote, me, peerMap);
				setMessages((prev) => [...prev, nextMsg]);
			} else if (room) {
				const created = await pakkiApi<Misskey.entities.ChatMessage>('chat/messages/create-to-room', {
					toRoomId: room.id,
					text: text.trim() || undefined,
					fileId: attachedFile?.id,
				});
				setMessages((prev) => [...prev, normalizeChatMessage(created, me, null)]);
			} else if (peer) {
				const created = await pakkiApi<Misskey.entities.ChatMessage>('chat/messages/create-to-user', {
					toUserId: peer.id,
					text: text.trim() || undefined,
					fileId: attachedFile?.id,
				});
				setMessages((prev) => [...prev, normalizeChatMessage(created, me, peer)]);
			}
			setText('');
			setAttachedFile(null);
		} finally {
			setSending(false);
		}
	};

	const reactToMessage = async (msg: UnifiedChatMessage, reaction: string) => {
		if (!me) return;
		if (msg.transport === 'federated') {
			await pakkiApi('notes/reactions/create', { noteId: msg.id, reaction });
			setMessages((prev) => prev.map((m) => (m.id === msg.id ? applyFederatedReactionUpdate(m, me, reaction, true) : m)));
		} else {
			await pakkiApi('chat/messages/react', { messageId: msg.id, reaction });
			setMessages((prev) => prev.map((m) => (m.id === msg.id ? { ...m, reactions: [...m.reactions, { reaction, user: me }] } : m)));
		}
	};

	const openMsgMenu = (ev: React.MouseEvent<HTMLButtonElement>, msg: UnifiedChatMessage) => {
		const rect = ev.currentTarget.getBoundingClientRect();
		openContextMenu([
			{
				text: i18n.ts.reaction,
				icon: 'ti ti-mood-happy',
				action: () => {
					openReactionPicker(ev.currentTarget, (reaction) => { void reactToMessage(msg, reaction); });
				},
			},
			...(msg.text ? [{
				text: i18n.ts.copy,
				icon: 'ti ti-copy',
				action: () => { void copyToClipboard(msg.text!); },
			}] : []),
			...(me && msg.fromUserId === me.id ? [{
				text: i18n.ts.delete,
				icon: 'ti ti-trash',
				danger: true,
				action: async () => {
					await pakkiApi(msg.transport === 'federated' ? 'notes/delete' : 'chat/messages/delete', msg.transport === 'federated' ? { noteId: msg.id } : { messageId: msg.id });
					setMessages((prev) => prev.filter((m) => m.id !== msg.id));
					showToast(i18n.ts.done);
				},
			}] : []),
		], rect.left, rect.bottom + 6);
	};

	const tabs: PakkiPageHeaderTab[] = useMemo(() => {
		const out: PakkiPageHeaderTab[] = [
			{ key: 'chat', title: i18n.ts._chat.messages, icon: 'ti ti-messages' },
			{ key: 'search', title: i18n.ts.search, icon: 'ti ti-search' },
		];
		if (room || kind === 'direct') {
			out.push({ key: 'members', title: i18n.ts.members, icon: 'ti ti-users' });
		}
		if (room) {
			out.push({ key: 'info', title: i18n.ts.info, icon: 'ti ti-info-circle' });
		}
		return out;
	}, [kind, room]);

	const title = room ? room.name : peer ? (peer.name || `@${peer.username}`) : members.map((m) => m.name || m.username).join(', ') || i18n.ts.directMessage;

	return (
		<PageWithHeader
			title={title}
			avatar={peer ?? room?.owner ?? null}
			reversed={tab === 'chat'}
			tabs={tabs}
			activeTab={tab}
			onChangeTab={(k) => setTab(k as typeof tab)}
			footer={tab === 'chat' ? (
				<div className={styles.composerFooter}>
					<div className={styles.composerCard}>
						<textarea
							ref={textAreaRef}
							className={cx('_acrylic', styles.composerTextarea)}
							value={text}
							placeholder={i18n.ts.inputMessageHere}
							onChange={(ev) => setText(ev.target.value)}
							onKeyDown={(ev) => {
								if (ev.key === 'Enter' && ((sendOnEnter && !ev.shiftKey) || (!sendOnEnter && (ev.ctrlKey || ev.metaKey)))) {
									ev.preventDefault();
									void sendMessage();
								}
							}}
						/>
						{attachedFile && (
							<div className={styles.attachedFileChip} onClick={() => setAttachedFile(null)}>
								<span>{attachedFile.name}</span>
								<i className="ti ti-x" />
							</div>
						)}
						<div className={styles.composerBar}>
							<button type="button" className={cx('_button', styles.composerBtn)} onClick={() => fileInputRef.current?.click()} onContextMenu={(ev) => {
								ev.preventDefault();
								void openDrivePicker(false).then(async (picked) => {
									const f = picked[0];
									if (!f) return;
									const full = await pakkiApi<Misskey.entities.DriveFile>('drive/files/show', { fileId: f.id }).catch(() => null);
									if (full) setAttachedFile(full);
								});
							}}>
								<i className="ti ti-photo-plus" />
							</button>
							<button type="button" className={cx('_button', styles.composerBtn)} onClick={(ev) => {
								openReactionPicker(ev.currentTarget, (emoji) => setText((prev) => `${prev}${emoji}`));
							}}>
								<i className="ti ti-mood-happy" />
							</button>
							<button
								type="button"
								disabled={sending || (!text.trim() && !attachedFile)}
								className={cx('_button', styles.composerBtn, styles.composerSend)}
								title={i18n.ts.send}
								onClick={() => void sendMessage()}
							>
								<i className="ti ti-send" />
							</button>
						</div>
						<input
							ref={fileInputRef}
							type="file"
							style={{ display: 'none' }}
							onChange={async (ev) => {
								const f = ev.target.files?.[0];
								if (!f) return;
								const uploaded = await pakkiUploadFile(f).catch(() => null);
								if (uploaded) setAttachedFile(uploaded);
								ev.target.value = '';
							}}
						/>
					</div>
				</div>
			) : undefined}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': '700px' } as CSSProperties}>
				{tab === 'chat' ? (
					loading ? (
						<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
					) : messages.length === 0 ? (
						<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts._chat.noMessagesYet}</div>
					) : (
						<div className={styles.timeline}>
							{canMore && (
								<button type="button" className={cx('_button', headerStyles.moreMutedBtn)} onClick={async () => {
									const first = messages[0];
									if (!first || !me) return;
									const older = room
										? await pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/room-timeline', { roomId: room.id, untilId: first.id, limit: 30 })
										: peer
											? await pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/user-timeline', { userId: peer.id, untilId: first.id, limit: 30 })
											: [];
									if (older.length === 0) setCanMore(false);
									else setMessages((prev) => [...older.map((m) => normalizeChatMessage(m, me, peer)).reverse(), ...prev]);
								}}>
									{i18n.ts.loadMore}
								</button>
							)}
							{messages.map((msg, idx) => {
								const isMe = me != null && msg.fromUserId === me.id;
								const prev = idx > 0 ? messages[idx - 1] : null;
								const sep = prev && isSeparatorNeeded(prev.createdAt, msg.createdAt)
									? getSeparatorInfo(prev.createdAt, msg.createdAt)
									: null;
								const files = msg.noteFiles ?? (msg.file ? [msg.file] : []);
								return (
									<div key={msg.id}>
										{sep && (
											<div className={styles.dateDivider}>
												<span><i className="ti ti-chevron-up" /> {sep.prevText}</span>
												<span className={styles.dateHairline} />
												<span>{sep.nextText} <i className="ti ti-chevron-down" /></span>
											</div>
										)}
										<div className={cx(styles.msgRoot, isMe && styles.msgMe)}>
											<Avatar user={msg.fromUser} link={!isMe} className={styles.msgAvatar} />
											<div className={cx(styles.msgBody, files.length > 0 && styles.msgBodyFull)}>
												<div className={styles.msgSender}>{!isMe && showSenderName && <UserNameText user={msg.fromUser} />}</div>
												<FukidashiBubble tail={isMe ? 'right' : 'left'} accented={isMe} fullWidth={files.length > 0} className={styles.msgBubble}>
													{msg.text && <MfmRenderer text={msg.text} author={msg.fromUser} emojiUrls={msg.reactionEmojis} />}
													{files.length > 0 && <NoteMediaGrid mediaList={files} />}
												</FukidashiBubble>
												<div className={cx(styles.msgFooter, isMe && styles.msgFooterMe)}>
													<button type="button" className="_textButton" style={{ color: 'currentColor' }} onClick={(ev) => openMsgMenu(ev, msg)}>
														<i className="ti ti-dots-circle-horizontal" />
													</button>
													<TimeText time={msg.createdAt} />
												</div>
												{msg.reactions.length > 0 && (
													<div className={styles.msgReactions}>
														{msg.reactions.map((r, rIdx) => (
															<div key={`${r.reaction}-${r.user.id}-${rIdx}`} className={cx(styles.msgReactionChip, me && r.user.id === me.id && styles.msgReactionMine)}>
																<Avatar user={r.user} className={styles.msgReactionAvatar} />
																<span style={{ display: 'inline-flex', width: '24px', height: '24px', alignItems: 'center', justifyContent: 'center' }}>
																	<ReactionIcon reaction={r.reaction.replace(/^:(\w+):$/, ':$1@.:')} />
																</span>
															</div>
														))}
													</div>
												)}
											</div>
										</div>
									</div>
								);
							})}
						</div>
					)
				) : tab === 'search' ? (
					<div className="_gaps">
						<form
							style={{ display: 'flex', gap: '8px' }}
							onSubmit={async (ev) => {
								ev.preventDefault();
								if (!me || !searchQuery.trim()) return;
								const list = await pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/search', {
									query: searchQuery.trim(),
									...(peer ? { userId: peer.id } : {}),
									...(room ? { roomId: room.id } : {}),
									limit: 20,
								}).catch(() => []);
								setSearchHits(list.map((m) => normalizeChatMessage(m, me, peer)));
							}}
						>
							<input className={headerStyles.pakkiInput} type="search" value={searchQuery} placeholder={i18n.ts._chat.searchMessages} onChange={(ev) => setSearchQuery(ev.target.value)} />
							<button type="submit" className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnPrimary)}>{i18n.ts.search}</button>
						</form>
						{searchHits.map((m) => (
							<div key={m.id} className={styles.historyItem}>
								<Avatar user={m.fromUser} className={styles.historyAvatar} />
								<div className={styles.historyMain}>
									<div className={styles.historyTitle}><UserNameText user={m.fromUser} /></div>
									<div className={styles.historyPreview}>{m.text}</div>
								</div>
							</div>
						))}
					</div>
				) : tab === 'members' ? (
					<div className="_gaps_s">
						{members.map((m) => <UserCardMini key={m.id} user={m} />)}
					</div>
				) : room ? (
					<div className="_panel" style={{ padding: '18px' }}>
						<h3 style={{ margin: '0 0 8px' }}>{room.name}</h3>
						<p style={{ margin: 0, opacity: 0.8 }}>{room.description || i18n.ts.nothing}</p>
					</div>
				) : null}
			</div>
		</PageWithHeader>
	);
});
