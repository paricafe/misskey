/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import {
	formatCanonicalMention,
	getDirectMessageConversationKey,
	getDirectMessageOtherIds,
	makeDirectConversationPath,
	noteToUnifiedMessage,
	type UnifiedChatMessage,
} from '@/core/direct-message.js';
import { i18n } from '@/core/i18n.js';
import { openUserPicker } from '@/core/overlay.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import { navigateTo } from '@/core/router.js';
import { getAccount } from '@/core/session.js';
import { Avatar, LoadingSpinner, TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import styles from '@/views/chat.module.scss';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader, type PakkiPageHeaderTab } from '@/views/PageWithHeader.js';

type HistoryEntry = {
	key: string;
	path: string;
	avatarUser: Misskey.entities.UserLite;
	title: string;
	preview: string;
	createdAt: string;
};

export const ChatView = memo(() => {
	const me = getAccount();
	const [tab, setTab] = useState<'home' | 'invitations' | 'joiningRooms' | 'ownedRooms'>('home');
	const [invitations, setInvitations] = useState<Misskey.entities.ChatRoomInvitation[]>([]);
	const [histories, setHistories] = useState<HistoryEntry[]>([]);
	const [rooms, setRooms] = useState<Misskey.entities.ChatRoom[]>([]);
	const [searchQuery, setSearchQuery] = useState('');
	const [searchResults, setSearchResults] = useState<UnifiedChatMessage[] | null>(null);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		if (!me) {
			setLoading(false);
			return;
		}
		let cancelled = false;
		const load = async () => {
			setLoading(true);
			const [invs, localHist, fedNotes] = await Promise.all([
				me.policies.chatAvailability !== 'unavailable'
					? pakkiApi<Misskey.entities.ChatRoomInvitation[]>('chat/rooms/invitations/inbox', {}).catch(() => [])
					: Promise.resolve([]),
				me.policies.chatAvailability !== 'unavailable'
					? pakkiApi<Misskey.entities.ChatMessage[]>('chat/history', { limit: 30 }).catch(() => [])
					: Promise.resolve([]),
				pakkiApi<Misskey.entities.Note[]>('notes/mentions', { visibility: 'specified', limit: 30 }).catch(() => []),
			]);
			if (cancelled) return;
			setInvitations(invs);

			const entryMap = new Map<string, HistoryEntry>();
			for (const msg of localHist) {
				if (msg.toRoom) {
					const k = `room:${msg.toRoomId}`;
					if (!entryMap.has(k)) {
						entryMap.set(k, {
							key: k,
							path: `/chat/room/${msg.toRoomId}`,
							avatarUser: msg.toRoom.owner,
							title: msg.toRoom.name,
							preview: msg.text ?? '',
							createdAt: msg.createdAt,
						});
					}
				} else {
					const peer = msg.fromUserId === me.id ? msg.toUser : msg.fromUser;
					if (!peer) continue;
					const k = `user:${peer.id}`;
					if (!entryMap.has(k)) {
						entryMap.set(k, {
							key: k,
							path: `/chat/user/${peer.id}`,
							avatarUser: peer,
							title: peer.name || formatCanonicalMention(peer),
							preview: msg.text ?? '',
							createdAt: msg.createdAt,
						});
					}
				}
			}

			const peerIds = new Set<string>();
			for (const n of fedNotes) {
				for (const id of getDirectMessageOtherIds(n, me.id)) peerIds.add(id);
			}
			const peerUsers = peerIds.size > 0
				? await pakkiApi<Misskey.entities.UserDetailed[]>('users/show', { userIds: [...peerIds] }).catch(() => [])
				: [];
			const peerMap = new Map<string, Misskey.entities.UserLite>();
			for (const u of peerUsers) peerMap.set(u.id, u);
			for (const n of fedNotes) {
				const key = getDirectMessageConversationKey(n, me.id);
				if (!key || entryMap.has(key)) continue;
				const otherIds = getDirectMessageOtherIds(n, me.id);
				const unified = noteToUnifiedMessage(n, me, peerMap);
				const firstPeer = peerMap.get(otherIds[0]) ?? n.user;
				entryMap.set(key, {
					key,
					path: makeDirectConversationPath(otherIds),
					avatarUser: firstPeer,
					title: otherIds.length > 1
						? otherIds.map((id) => peerMap.get(id)?.name || peerMap.get(id)?.username || id).join(', ')
						: (firstPeer.name || formatCanonicalMention(firstPeer)),
					preview: unified.text ?? '',
					createdAt: n.createdAt,
				});
			}

			const sorted = [...entryMap.values()].sort(
				(a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
			);
			if (!cancelled) {
				setHistories(sorted);
				setLoading(false);
			}
		};
		void load();
		return () => { cancelled = true; };
	}, [me?.id]);

	useEffect(() => {
		if (!me || (tab !== 'joiningRooms' && tab !== 'ownedRooms')) return;
		const ep = tab === 'joiningRooms' ? 'chat/rooms/joining' : 'chat/rooms/owned';
		void pakkiApi<Misskey.entities.ChatRoom[]>(ep, { limit: 30 }).then(setRooms).catch(() => setRooms([]));
	}, [me?.id, tab]);

	const handleStartChat = async () => {
		const target = await openUserPicker();
		if (!target) return;
		navigateTo(makeDirectConversationPath([target.id]));
	};

	const runSearch = async () => {
		if (!me || !searchQuery.trim()) return;
		const msgs = await pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/search', { query: searchQuery.trim(), limit: 20 }).catch(() => []);
		setSearchResults(msgs.map((m) => ({
			...m,
			transport: 'chat' as const,
			fromUser: m.fromUser ?? me,
			reactions: (m.reactions ?? []).map((r) => ({ ...r, user: r.user ?? me })),
		})));
	};

	const tabs: PakkiPageHeaderTab[] = [
		{ key: 'home', title: i18n.ts._chat.home, icon: 'ti ti-home' },
		...(me && me.policies.chatAvailability !== 'unavailable' ? [
			{ key: 'invitations', title: i18n.ts._chat.invitations, icon: 'ti ti-ticket' },
			{ key: 'joiningRooms', title: i18n.ts._chat.joiningRooms, icon: 'ti ti-users-group' },
			{ key: 'ownedRooms', title: i18n.ts._chat.yourRooms, icon: 'ti ti-settings' },
		] : []),
	];

	return (
		<PageWithHeader
			title={i18n.ts.directMessage}
			icon="ti ti-messages"
			tabs={tabs}
			activeTab={tab}
			onChangeTab={(k) => setTab(k as typeof tab)}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': '700px' } as CSSProperties}>
				{tab === 'home' ? (
					<div className="_gaps">
						<div className={styles.startRow}>
							<button type="button" className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnPrimary, headerStyles.pakkiBtnRounded, styles.startBtn)} onClick={() => void handleStartChat()}>
								<i className="ti ti-plus" />
								<span>{i18n.ts.startChat}</span>
							</button>
						</div>

						{invitations.length > 0 && (
							<div className={styles.invitationsCard}>
								<div className={styles.invitationsHeader}>
									<i className="ti ti-mail-opened" />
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
											<button
												type="button"
												className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnPrimary)}
												onClick={async () => {
													await pakkiApi('chat/rooms/join', { roomId: inv.room.id });
													navigateTo(`/chat/room/${inv.room.id}`);
												}}
											>
												{i18n.ts._chat.join}
											</button>
										</div>
									))}
								</div>
							</div>
						)}

						<form
							style={{ display: 'flex', gap: '8px' }}
							onSubmit={(ev) => {
								ev.preventDefault();
								void runSearch();
							}}
						>
							<input
								className={headerStyles.pakkiInput}
								type="search"
								value={searchQuery}
								placeholder={i18n.ts._chat.searchMessages}
								onChange={(ev) => setSearchQuery(ev.target.value)}
							/>
							{searchQuery.trim().length > 0 && (
								<button type="submit" className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnPrimary, headerStyles.pakkiBtnRounded)}>
									{i18n.ts.search}
								</button>
							)}
						</form>

						{searchResults && (
							<div className="_gaps_s">
								<div className={headerStyles.foldHeader}>
									<span className={headerStyles.foldTitle}>{i18n.ts.searchResult}</span>
									<span className={headerStyles.foldDivider} />
								</div>
								{searchResults.map((m) => (
									<div key={m.id} className={styles.historyItem}>
										<Avatar user={m.fromUser} className={styles.historyAvatar} />
										<div className={styles.historyMain}>
											<div className={styles.historyHeader}>
												<span className={styles.historyTitle}><UserNameText user={m.fromUser} /></span>
												<span className={styles.historyTime}><TimeText time={m.createdAt} /></span>
											</div>
											<div className={styles.historyPreview}>{m.text}</div>
										</div>
									</div>
								))}
							</div>
						)}

						<div>
							<div className={headerStyles.foldHeader}>
								<span className={headerStyles.foldTitle}>{i18n.ts._chat.history}</span>
								<span className={headerStyles.foldDivider} />
							</div>
							{loading ? (
								<div className={headerStyles.moreCenter}><LoadingSpinner /></div>
							) : histories.length === 0 ? (
								<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts._chat.noMessagesYet}</div>
							) : (
								<div className={styles.historyList}>
									{histories.map((item) => (
										<a
											key={item.key}
											href={item.path}
											className={styles.historyItem}
											onClick={(ev) => {
												if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
													ev.preventDefault();
													navigateTo(item.path);
												}
											}}
										>
											<Avatar user={item.avatarUser} className={styles.historyAvatar} />
											<div className={styles.historyMain}>
												<div className={styles.historyHeader}>
													<span className={styles.historyTitle}>{item.title}</span>
													<span className={styles.historyTime}><TimeText time={item.createdAt} /></span>
												</div>
												<div className={styles.historyPreview}>{item.preview}</div>
											</div>
										</a>
									))}
								</div>
							)}
						</div>
					</div>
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
								<button type="button" className={cx('_button', headerStyles.pakkiBtn, headerStyles.pakkiBtnPrimary)} onClick={async () => {
									await pakkiApi('chat/rooms/join', { roomId: inv.room.id });
									navigateTo(`/chat/room/${inv.room.id}`);
								}}>{i18n.ts._chat.join}</button>
							</div>
						))}
					</div>
				) : (
					<div className={styles.historyList}>
						{rooms.map((rm) => (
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
				)}
			</div>
		</PageWithHeader>
	);
});
