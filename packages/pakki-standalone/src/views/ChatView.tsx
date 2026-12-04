/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { makeDirectConversationPath } from '@/core/direct-message.js';
import { i18n } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import { navigateTo } from '@/core/router.js';
import { getAccount, refreshCurrentAccount } from '@/core/session.js';
import { resolveViewportMode } from '@/core/theme.js';
import { DirectMessageStartModal, type DirectMessageStartResult } from '@/modals/DirectMessageStartModal.js';
import { SwipeableView } from '@/motion/gestures.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { Avatar, TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input, Modal, Spinner, Tabs, Textarea } from '@/ui/index.js';
import styles from '@/views/chat.module.scss';
import {
	loadChatHomeData,
	searchChatHistoryMessages,
	type ChatHistoryEntry,
	type ChatSearchHitEntry,
} from '@/views/features/ChatHistoryData.js';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader } from '@/views/PageWithHeader.js';

export const ChatView = memo(() => {
	const me = getAccount();
	const [tab, setTab] = useState<'home' | 'invitations' | 'joiningRooms' | 'ownedRooms'>('home');
	const [invitations, setInvitations] = useState<Misskey.entities.ChatRoomInvitation[]>([]);
	const [histories, setHistories] = useState<ChatHistoryEntry[]>([]);
	const [rooms, setRooms] = useState<Misskey.entities.ChatRoom[]>([]);
	const [loadingRooms, setLoadingRooms] = useState(false);
	const [searchQuery, setSearchQuery] = useState('');
	const [searchResults, setSearchResults] = useState<ChatSearchHitEntry[] | null>(null);
	const [searching, setSearching] = useState(false);
	const [loading, setLoading] = useState(true);
	const [isMobileViewport, setIsMobileViewport] = useState(() => (
		typeof window !== 'undefined' ? resolveViewportMode() === 'mobile' : false
	));
	const [startOpen, setStartOpen] = useState(false);
	const [createOpen, setCreateOpen] = useState(false);
	const [newRoomName, setNewRoomName] = useState('');
	const [newRoomDesc, setNewRoomDesc] = useState('');
	const [creatingRoom, setCreatingRoom] = useState(false);

	useEffect(() => {
		const onResize = () => setIsMobileViewport(resolveViewportMode() === 'mobile');
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	}, []);

	const loadData = useCallback(async (opts?: { silent?: boolean }) => {
		if (!me) {
			setLoading(false);
			return;
		}
		if (!opts?.silent) {
			setLoading(true);
		}
		try {
			const data = await loadChatHomeData(me);
			setInvitations(data.invitations);
			setHistories(data.histories);
			if (getAccount()?.hasUnreadChatMessages) {
				void refreshCurrentAccount();
			}
		} finally {
			setLoading(false);
		}
	}, [me]);

	useEffect(() => {
		void loadData();
	}, [loadData]);

	const loadRooms = useCallback(async (opts?: { silent?: boolean }) => {
		if (!me || (tab !== 'joiningRooms' && tab !== 'ownedRooms')) return;
		if (!opts?.silent) {
			setLoadingRooms(true);
			setRooms([]);
		}
		const ep = tab === 'joiningRooms' ? 'chat/rooms/joining' : 'chat/rooms/owned';
		try {
			const res = await pakkiApi<Misskey.entities.ChatRoom[]>(ep, { limit: 30 });
			setRooms(Array.isArray(res) ? res : []);
		} catch {
			if (!opts?.silent) {
				setRooms([]);
			}
		} finally {
			setLoadingRooms(false);
		}
	}, [me, tab]);

	useEffect(() => {
		if (!me || (tab !== 'joiningRooms' && tab !== 'ownedRooms')) return;
		let cancelled = false;
		setLoadingRooms(true);
		setRooms([]);
		const ep = tab === 'joiningRooms' ? 'chat/rooms/joining' : 'chat/rooms/owned';
		void pakkiApi<Misskey.entities.ChatRoom[]>(ep, { limit: 30 })
			.then((res) => { if (!cancelled) setRooms(Array.isArray(res) ? res : []); })
			.catch(() => { if (!cancelled) setRooms([]); })
			.finally(() => { if (!cancelled) setLoadingRooms(false); });
		return () => { cancelled = true; };
	}, [me, tab]);

	const handleDirectMessageStarted = useCallback((result: DirectMessageStartResult) => {
		if (result.kind === 'user') {
			navigateTo(makeDirectConversationPath([result.userId]));
		} else if (result.kind === 'room') {
			navigateTo(`/chat/room/${result.roomId}`);
		} else {
			navigateTo(makeDirectConversationPath(result.participantIds));
		}
	}, []);

	const runSearch = async () => {
		const q = searchQuery.trim();
		if (!me || !q) {
			setSearchResults(null);
			return;
		}
		setSearching(true);
		try {
			setSearchResults(await searchChatHistoryMessages(me, q));
		} finally {
			setSearching(false);
		}
	};

	const canLocalChat = Boolean(me && me.policies.chatAvailability !== 'unavailable');
	const tabKeys: Array<'home' | 'invitations' | 'joiningRooms' | 'ownedRooms'> = canLocalChat
		? ['home', 'invitations', 'joiningRooms', 'ownedRooms']
		: ['home'];

	const acceptInvitation = async (roomId: string) => {
		await pakkiApi('chat/rooms/join', { roomId });
		setInvitations((prev) => prev.filter((inv) => inv.room.id !== roomId));
		void refreshCurrentAccount();
		navigateTo(`/chat/room/${roomId}`);
	};

	const ignoreInvitation = async (roomId: string) => {
		await pakkiApi('chat/rooms/invitations/ignore', { roomId });
		setInvitations((prev) => prev.filter((inv) => inv.room.id !== roomId));
		void refreshCurrentAccount();
		showToast(i18n.ts.done);
	};

	const createRoom = async () => {
		if (!newRoomName.trim() || creatingRoom) return;
		setCreatingRoom(true);
		try {
			const created = await pakkiApi<Misskey.entities.ChatRoom>('chat/rooms/create', {
				name: newRoomName.trim(),
				description: newRoomDesc.trim() || undefined,
			});
			setCreateOpen(false);
			setNewRoomName('');
			setNewRoomDesc('');
			navigateTo(`/chat/room/${created.id}`);
		} finally {
			setCreatingRoom(false);
		}
	};

	return (
		<PageWithHeader
			title={i18n.ts.directMessage}
			icon="ti ti-messages"
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': '700px' } as CSSProperties}>
				<div className="_gaps">
					{canLocalChat && (
						<Tabs
							value={tab}
							onChange={setTab}
							items={[
								{ key: 'home', label: i18n.ts._chat.home, icon: 'home' },
								{ key: 'invitations', label: i18n.ts._chat.invitations, icon: 'ticket', badge: invitations.length > 0 ? invitations.length : undefined },
								{ key: 'joiningRooms', label: i18n.ts._chat.joiningRooms, icon: 'users-group' },
								{ key: 'ownedRooms', label: i18n.ts._chat.yourRooms, icon: 'settings' },
							]}
						/>
					)}

					<SwipeableView tabs={tabKeys} activeTab={tab} onChangeTab={setTab} overswipeStart={isMobileViewport}>
						{tab === 'home' ? (
							<PullToRefresh onRefresh={() => loadData({ silent: true })}>
								<div className="_gaps">
									<div className={styles.startRow} style={{ gap: '8px', flexWrap: 'wrap' }}>
										<Button variant="primary" icon="plus" onClick={() => setStartOpen(true)}>
											{i18n.ts.startChat}
										</Button>
										{canLocalChat && (
											<Button icon="users-plus" onClick={() => setCreateOpen(true)}>
												{i18n.ts._chat.createRoom}
											</Button>
										)}
									</div>

									{invitations.length > 0 && (
										<div className={styles.invitationsCard}>
											<div className={styles.invitationsHeader}>
												<Icon name="mail-opened" />
												<span>{getPakkiCopy('pendingInvitations')} ({invitations.length})</span>
											</div>
											<div className="_gaps_s">
												{invitations.map((inv) => (
													<div key={inv.id} className={styles.invitationRow}>
														<Avatar user={inv.room.owner} className={styles.invitationAvatar} />
														<div style={{ flex: 1, minWidth: 0 }}>
															<div style={{ fontWeight: 600 }}>{inv.room.name}</div>
															<div style={{ fontSize: '0.85em', opacity: 0.72 }}><UserNameText user={inv.room.owner} /></div>
														</div>
														<Button size="sm" variant="ghost" onClick={() => void ignoreInvitation(inv.room.id)}>
															{i18n.ts._chat.ignore}
														</Button>
														<Button
															size="sm"
															variant="primary"
															onClick={() => void acceptInvitation(inv.room.id)}
														>
															{i18n.ts._chat.join}
														</Button>
													</div>
												))}
											</div>
										</div>
									)}

									<form
										style={{ display: 'flex', gap: '8px', alignItems: 'center' }}
										onSubmit={(ev) => {
											ev.preventDefault();
											void runSearch();
										}}
									>
										<div style={{ flex: 1 }}>
											<Input
												type="search"
												clearable
												value={searchQuery}
												placeholder={i18n.ts._chat.searchMessages}
												onChange={(next) => {
													setSearchQuery(next);
													if (!next.trim()) {
														setSearchResults(null);
													}
												}}
											/>
										</div>
										{searchQuery.trim().length > 0 && (
											<Button type="submit" variant="primary" icon="search" loading={searching}>
												{i18n.ts.search}
											</Button>
										)}
									</form>

									{searching ? (
										<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
									) : searchResults && (
										<div className="_gaps_s">
											<div className={headerStyles.foldHeader}>
												<span className={headerStyles.foldTitle}>{i18n.ts.searchResult}</span>
												<span className={headerStyles.foldDivider} />
											</div>
											{searchResults.length === 0 ? (
												<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
											) : searchResults.map(({ msg: m, path }) => (
												<a
													key={m.id}
													href={path}
													className={styles.historyItem}
													onClick={(ev) => {
														if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
															ev.preventDefault();
															navigateTo(path);
														}
													}}
												>
													<Avatar user={m.fromUser} className={styles.historyAvatar} />
													<div className={styles.historyMain}>
														<div className={styles.historyHeader}>
															<span className={styles.historyTitle}><UserNameText user={m.fromUser} /></span>
															<span className={styles.historyTime}><TimeText time={m.createdAt} /></span>
														</div>
														<div className={styles.historyPreview}>{m.text}</div>
													</div>
												</a>
											))}
										</div>
									)}

									<div>
										<div className={headerStyles.foldHeader}>
											<span className={headerStyles.foldTitle}>{i18n.ts._chat.history}</span>
											<span className={headerStyles.foldDivider} />
										</div>
										{loading ? (
											<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
										) : histories.length === 0 ? (
											<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts._chat.noMessagesYet}</div>
										) : (
											<div className={styles.historyList}>
												{histories.map((item) => {
													const isUnread = !item.isMe && !item.isRead;
													const collagePeers = item.groupPeers.length >= 2 ? item.groupPeers.slice(0, 3) : null;
													return (
														<a
															key={item.key}
															href={item.path}
															className={cx(styles.historyItem, isUnread && styles.historyItemUnread)}
															onClick={(ev) => {
																if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
																	ev.preventDefault();
																	navigateTo(item.path);
																}
															}}
														>
															{collagePeers ? (
																<div className={styles.historyAvatarCollage}>
																	{collagePeers.length === 2 ? (
																		<>
																			<Avatar user={collagePeers[0]} className={cx(styles.historyCollageItem, styles.historyCollageTwo0)} />
																			<Avatar user={collagePeers[1]} className={cx(styles.historyCollageItem, styles.historyCollageTwo1)} />
																		</>
																	) : (
																		<>
																			<Avatar user={collagePeers[0]} className={cx(styles.historyCollageItem, styles.historyCollageTri0)} />
																			<Avatar user={collagePeers[1]} className={cx(styles.historyCollageItem, styles.historyCollageTri1)} />
																			<Avatar user={collagePeers[2]} className={cx(styles.historyCollageItem, styles.historyCollageTri2)} />
																		</>
																	)}
																</div>
															) : (
																<Avatar user={item.avatarUser} className={styles.historyAvatar} />
															)}
															<div className={styles.historyMain}>
																<div className={styles.historyHeader}>
																	<span className={styles.historyTitle}>
																		{item.isRoom ? (
																			<Icon name="users" size={14} />
																		) : collagePeers ? (
																			<Icon name="users-group" size={14} />
																		) : null}
																		<span className={styles.historyTitleText}>{item.title}</span>
																	</span>
																	<span className={styles.historyHeaderMeta}>
																		<span className={styles.historyTime}><TimeText time={item.createdAt} /></span>
																		{isUnread && <span className={styles.historyUnreadDot} aria-hidden="true" />}
																	</span>
																</div>
																<div className={styles.historyPreview}>
																	{item.isMe && <span className={styles.historyYouSaid}>{i18n.ts.you}:</span>}
																	{item.preview}
																</div>
															</div>
														</a>
													);
												})}
											</div>
										)}
									</div>
								</div>
							</PullToRefresh>
						) : tab === 'invitations' ? (
							<div className="_gaps_s">
								{invitations.length === 0 ? (
									<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
								) : invitations.map((inv) => (
									<div key={inv.id} className={styles.historyItem}>
										<Avatar user={inv.room.owner} className={styles.historyAvatar} />
										<div className={styles.historyMain}>
											<div className={styles.historyTitle}>{inv.room.name}</div>
											<div className={styles.historyPreview}><UserNameText user={inv.room.owner} /></div>
										</div>
										<Button size="sm" variant="ghost" onClick={() => void ignoreInvitation(inv.room.id)}>
											{i18n.ts._chat.ignore}
										</Button>
										<Button
											size="sm"
											variant="primary"
											onClick={() => void acceptInvitation(inv.room.id)}
										>
											{i18n.ts._chat.join}
										</Button>
									</div>
								))}
							</div>
						) : (
							<PullToRefresh onRefresh={() => loadRooms({ silent: true })}>
								<div className="_gaps">
									{tab === 'ownedRooms' && canLocalChat && (
										<div style={{ display: 'flex', justifyContent: 'flex-end' }}>
											<Button variant="primary" icon="plus" onClick={() => setCreateOpen(true)}>
												{i18n.ts._chat.createRoom}
											</Button>
										</div>
									)}
									<div className={styles.historyList}>
										{loadingRooms ? (
											<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
										) : rooms.length === 0 ? (
											<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts._chat.noRooms}</div>
										) : rooms.map((rm) => (
											<a
												key={rm.id}
												href={`/chat/room/${rm.id}`}
												className={styles.historyItem}
												onClick={(ev) => {
													if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
														ev.preventDefault();
														navigateTo(`/chat/room/${rm.id}`);
													}
												}}
											>
												<Avatar user={rm.owner} className={styles.historyAvatar} />
												<div className={styles.historyMain}>
													<div className={styles.historyTitle}>{rm.name}</div>
													<div className={styles.historyPreview}>{rm.description ?? ''}</div>
												</div>
											</a>
										))}
									</div>
								</div>
							</PullToRefresh>
						)}
					</SwipeableView>
				</div>
			</div>

			<DirectMessageStartModal
				open={startOpen}
				onClose={() => setStartOpen(false)}
				onStarted={handleDirectMessageStarted}
			/>

			<Modal open={createOpen} onClose={() => setCreateOpen(false)} title={i18n.ts._chat.createRoom} width={440}>
				<div className="_gaps">
					<Input value={newRoomName} onChange={setNewRoomName} label={i18n.ts.name} autoFocus />
					<Textarea value={newRoomDesc} onChange={setNewRoomDesc} label={i18n.ts.description} />
					<div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
						<Button variant="ghost" onClick={() => setCreateOpen(false)}>{i18n.ts.cancel}</Button>
						<Button variant="primary" loading={creatingRoom} disabled={!newRoomName.trim()} onClick={() => void createRoom()}>
							{i18n.ts.create}
						</Button>
					</div>
				</div>
			</Modal>
		</PageWithHeader>
	);
});
