/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import type { UnifiedChatMessage } from '@/core/direct-message.js';
import { i18n } from '@/core/i18n.js';
import { openContextMenu, openDrivePicker, openReactionPicker, showToast } from '@/core/overlay.js';
import { copyToClipboard } from '@/core/pakki-copy.js';
import { usePref } from '@/core/preferences.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { NoteMediaGrid } from '@/note/NoteMediaGrid.js';
import { ReactionIcon } from '@/note/NoteReactions.js';
import { Avatar, TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { getSeparatorInfo, isSeparatorNeeded } from '@/timeline/date-separator.js';
import { Button, Icon, Input, Spinner } from '@/ui/index.js';
import { useAutosizeTextarea } from '@/ui/use-autosize-textarea.js';
import styles from '@/views/chat.module.scss';
import { ChatRoomInfoPanel, ChatRoomMembersPanel } from '@/views/features/ChatRoomPanels.js';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader, type PakkiPageHeaderTab } from '@/views/PageWithHeader.js';
import { FukidashiBubble } from '@/views/SharedFeed.js';
import { useChatRoom } from '@/views/use-chat-room.js';

export const ChatRoomView = memo(({ kind, target }: { kind: 'user' | 'room' | 'direct' | 'message'; target?: string }) => {
	const showSenderName = usePref('chat.showSenderName');
	const sendOnEnter = usePref('chat.sendOnEnter');
	const [tab, setTab] = useState<'chat' | 'search' | 'members' | 'info'>('chat');
	const [searchQuery, setSearchQuery] = useState('');
	const [submittedQuery, setSubmittedQuery] = useState('');
	const [searching, setSearching] = useState(false);
	const [roomOverride, setRoomOverride] = useState<Misskey.entities.ChatRoom | null>(null);
	const [reactionOverrides, setReactionOverrides] = useState<Record<string, Record<string, boolean>>>({});
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const textAreaRef = useRef<HTMLTextAreaElement | null>(null);
	const searchSeqRef = useRef(0);

	const {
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
	} = useChatRoom(kind, target);

	useEffect(() => {
		setRoomOverride(room);
	}, [room]);

	useEffect(() => {
		searchSeqRef.current += 1;
		setSearchQuery('');
		setSubmittedQuery('');
		setSearching(false);
	}, [kind, target]);

	useAutosizeTextarea(textAreaRef, text, {
		enabled: tab === 'chat',
		minHeight: 40,
		maxHeight: 160,
	});

	const insertEmojiAtCursor = useCallback((snippet: string) => {
		const el = textAreaRef.current;
		if (!el) {
			setText((prev) => `${prev}${snippet}`);
			return;
		}
		const start = el.selectionStart ?? el.value.length;
		const end = el.selectionEnd ?? start;
		setText((prev) => {
			const safeStart = Math.max(0, Math.min(start, prev.length));
			const safeEnd = Math.max(safeStart, Math.min(end, prev.length));
			return `${prev.slice(0, safeStart)}${snippet}${prev.slice(safeEnd)}`;
		});
		window.requestAnimationFrame(() => {
			el.focus();
			const caret = start + snippet.length;
			el.setSelectionRange(caret, caret);
		});
	}, [setText]);

	const handlePickDriveFile = useCallback(async () => {
		const picked = await openDrivePicker(false);
		const f = picked[0];
		if (!f) return;
		const full = await pakkiApi<Misskey.entities.DriveFile>('drive/files/show', { fileId: f.id }).catch(() => null);
		if (full) setAttachedFile(full);
	}, [setAttachedFile]);

	const handleSearch = useCallback(async () => {
		const q = searchQuery.trim();
		if (!q) return;
		const seq = ++searchSeqRef.current;
		setSubmittedQuery(q);
		setSearching(true);
		try {
			await searchConversation(q);
		} finally {
			if (searchSeqRef.current === seq) {
				setSearching(false);
			}
		}
	}, [searchConversation, searchQuery]);

	const activeRoom = roomOverride ?? room;

	const getVisibleReactions = (msg: UnifiedChatMessage) => {
		const ov = reactionOverrides[msg.id];
		if (!ov || !me) return msg.reactions;
		const out = msg.reactions.filter((r) => !(r.user.id === me.id && ov[r.reaction] === false));
		for (const [reaction, present] of Object.entries(ov)) {
			if (present && !out.some((r) => r.user.id === me.id && r.reaction === reaction)) {
				out.push({ reaction, user: me });
			}
		}
		return out;
	};

	const toggleReaction = async (msg: UnifiedChatMessage, reaction: string) => {
		if (!me) return;
		const visible = getVisibleReactions(msg);
		const mine = visible.some((r) => r.user.id === me.id && r.reaction === reaction);
		setReactionOverrides((prev) => ({
			...prev,
			[msg.id]: { ...prev[msg.id], [reaction]: !mine },
		}));
		try {
			if (mine) {
				if (msg.transport === 'federated') {
					await pakkiApi('notes/reactions/delete', { noteId: msg.id });
				} else {
					await pakkiApi('chat/messages/unreact', { messageId: msg.id, reaction });
				}
			} else {
				await reactToMessage(msg, reaction);
			}
		} catch {
			setReactionOverrides((prev) => ({
				...prev,
				[msg.id]: { ...prev[msg.id], [reaction]: mine },
			}));
		}
	};

	const openMsgMenu = (ev: React.MouseEvent<HTMLButtonElement>, msg: UnifiedChatMessage) => {
		const rect = ev.currentTarget.getBoundingClientRect();
		openContextMenu([
			{
				text: i18n.ts.reaction,
				icon: 'ti ti-mood-happy',
				action: () => {
					openReactionPicker(ev.currentTarget, (reaction) => { void toggleReaction(msg, reaction); });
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
					await deleteMessage(msg);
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
		if (activeRoom || kind === 'direct') {
			out.push({ key: 'members', title: i18n.ts.members, icon: 'ti ti-users' });
		}
		if (activeRoom) {
			out.push({ key: 'info', title: i18n.ts.info, icon: 'ti ti-info-circle' });
		}
		return out;
	}, [activeRoom, kind]);

	const title = activeRoom ? activeRoom.name : peer ? (peer.name || `@${peer.username}`) : members.map((m) => m.name || m.username).join(', ') || i18n.ts.directMessage;

	return (
		<PageWithHeader
			title={title}
			avatar={peer ?? activeRoom?.owner ?? null}
			reversed={tab === 'chat'}
			tabs={tabs}
			activeTab={tab}
			onChangeTab={(k) => setTab(k as typeof tab)}
			footer={tab === 'chat' ? (
				<div className={styles.composerFooter}>
					<div className={styles.composerCard}>
						<textarea
							ref={textAreaRef}
							rows={1}
							className={styles.composerTextarea}
							value={text}
							placeholder={i18n.ts.inputMessageHere}
							aria-label={i18n.ts.inputMessageHere}
							onChange={(ev) => setText(ev.target.value)}
							onKeyDown={(ev) => {
								if (ev.nativeEvent.isComposing || ev.key === 'Process' || ev.keyCode === 229) return;
								if (ev.key === 'Enter' && ((sendOnEnter && !ev.shiftKey) || (!sendOnEnter && (ev.ctrlKey || ev.metaKey)))) {
									ev.preventDefault();
									void sendMessage();
								}
							}}
						/>
						{attachedFile && (
							<div className={styles.attachedRow}>
								<button
									type="button"
									className={cx('_button', styles.attachedFileChip)}
									aria-label={`${i18n.ts.remove}: ${attachedFile.name}`}
									onClick={() => setAttachedFile(null)}
								>
									<Icon name="paperclip" size={14} />
									<span className={styles.attachedFileName}>{attachedFile.name}</span>
									<Icon name="x" size={14} />
								</button>
							</div>
						)}
						<div className={styles.composerBar}>
							<button
								type="button"
								className={cx('_button', styles.composerBtn)}
								aria-label={`${i18n.ts.attachFile} (${i18n.ts.upload})`}
								title={`${i18n.ts.attachFile} (${i18n.ts.upload})`}
								onClick={() => fileInputRef.current?.click()}
							>
								<Icon name="photo-plus" />
							</button>
							<button
								type="button"
								className={cx('_button', styles.composerBtn)}
								aria-label={`${i18n.ts.attachFile} (${i18n.ts.fromDrive})`}
								title={`${i18n.ts.attachFile} (${i18n.ts.fromDrive})`}
								onClick={() => void handlePickDriveFile()}
							>
								<Icon name="cloud" />
							</button>
							<button
								type="button"
								className={cx('_button', styles.composerBtn)}
								aria-label={i18n.ts.emoji}
								title={i18n.ts.emoji}
								onClick={(ev) => {
									openReactionPicker(ev.currentTarget, insertEmojiAtCursor, { mode: 'emoji' });
								}}
							>
								<Icon name="mood-happy" />
							</button>
							<button
								type="button"
								disabled={!canSend}
								className={cx('_button', styles.composerBtn, styles.composerSend)}
								aria-label={i18n.ts.send}
								title={i18n.ts.send}
								onClick={() => void sendMessage()}
							>
								<Icon name="send" />
							</button>
						</div>
						<input
							ref={fileInputRef}
							type="file"
							style={{ display: 'none' }}
							onChange={async (ev) => {
								const f = ev.target.files?.[0];
								if (f) await uploadAttachment(f);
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
						<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
					) : messages.length === 0 ? (
						<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts._chat.noMessagesYet}</div>
					) : (
						<div className={styles.timeline}>
							{canMore && (
								<button type="button" className={cx('_button', headerStyles.moreMutedBtn)} onClick={() => void loadMore()}>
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
								const visibleReactions = getVisibleReactions(msg);
								return (
									<div key={msg.id}>
										{sep && (
											<div className={styles.dateDivider}>
												<span><Icon name="chevron-up" /> {sep.prevText}</span>
												<span className={styles.dateHairline} />
												<span>{sep.nextText} <Icon name="chevron-down" /></span>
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
													<button
														type="button"
														className="_textButton"
														style={{ color: 'currentColor' }}
														aria-label={i18n.ts.more}
														onClick={(ev) => openMsgMenu(ev, msg)}
													>
														<Icon name="dots-circle-horizontal" />
													</button>
													<TimeText time={msg.createdAt} />
												</div>
												{visibleReactions.length > 0 && (
													<div className={styles.msgReactions}>
														{visibleReactions.map((r, rIdx) => (
															<button
																key={`${r.reaction}-${r.user.id}-${rIdx}`}
																type="button"
																className={cx('_button', styles.msgReactionChip, me && r.user.id === me.id && styles.msgReactionMine)}
																onClick={() => void toggleReaction(msg, r.reaction)}
															>
																<Avatar user={r.user} className={styles.msgReactionAvatar} />
																<span style={{ display: 'inline-flex', width: '24px', height: '24px', alignItems: 'center', justifyContent: 'center' }}>
																	<ReactionIcon reaction={r.reaction.replace(/^:(\w+):$/, ':$1@.:')} />
																</span>
															</button>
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
							className={styles.searchForm}
							onSubmit={(ev) => {
								ev.preventDefault();
								void handleSearch();
							}}
						>
							<div className={styles.searchInputWrap}>
								<Input
									type="search"
									value={searchQuery}
									placeholder={i18n.ts._chat.searchMessages}
									onChange={setSearchQuery}
								/>
							</div>
							<Button
								type="submit"
								variant="primary"
								icon="search"
								loading={searching}
								disabled={searching || !searchQuery.trim()}
							>
								{i18n.ts.search}
							</Button>
						</form>
						{searching ? (
							<div className={styles.searchState}>
								<Spinner size="md" />
							</div>
						) : submittedQuery && searchHits.length === 0 ? (
							<div className={styles.searchState}>
								<Icon name="search" size={24} className={styles.searchStateIcon} />
								<div className={styles.searchStateText}>{i18n.ts._pakki.noResults}</div>
							</div>
						) : !submittedQuery && searchHits.length === 0 ? (
							<div className={styles.searchState}>
								<Icon name="search" size={22} className={styles.searchStateIcon} />
								<div className={styles.searchStateText}>{i18n.ts._chat.searchMessages}</div>
							</div>
						) : (
							<div className={styles.searchResultsList}>
								{searchHits.map((m) => {
									const hitFiles = m.noteFiles ?? (m.file ? [m.file] : []);
									return (
										<div key={m.id} className={styles.searchHitItem}>
											<Avatar user={m.fromUser} className={styles.searchHitAvatar} />
											<div className={styles.searchHitMain}>
												<div className={styles.searchHitHeader}>
													<div className={styles.historyTitle}><UserNameText user={m.fromUser} /></div>
													<div className={styles.historyTime}><TimeText time={m.createdAt} /></div>
												</div>
												{m.text && <div className={styles.searchHitBody}>{m.text}</div>}
												{hitFiles.length > 0 && (
													<div className={styles.searchHitAttachment}>
														<Icon name="paperclip" size={13} />
														<span>{hitFiles.map((f) => f.name).join(', ')}</span>
													</div>
												)}
											</div>
										</div>
									);
								})}
							</div>
						)}
					</div>
				) : tab === 'members' ? (
					<ChatRoomMembersPanel room={activeRoom} members={members} me={me} />
				) : activeRoom ? (
					<ChatRoomInfoPanel room={activeRoom} me={me} onRoomUpdated={setRoomOverride} />
				) : null}
			</div>
		</PageWithHeader>
	);
});
