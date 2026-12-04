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
	normalizeChatMessage,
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

type SearchHitEntry = {
	msg: UnifiedChatMessage;
	path: string;
};

function resolveHistoryCreatedAtMs(value: string): number {
	const ms = new Date(value).getTime();
	return Number.isFinite(ms) ? ms : 0;
}

export const ChatView = memo(() => {
	const me = getAccount();
	const [tab, setTab] = useState<'home' | 'invitations' | 'joiningRooms' | 'ownedRooms'>('home');
	const [invitations, setInvitations] = useState<Misskey.entities.ChatRoomInvitation[]>([]);
	const [histories, setHistories] = useState<HistoryEntry[]>([]);
	const [rooms, setRooms] = useState<Misskey.entities.ChatRoom[]>([]);
	const [searchQuery, setSearchQuery] = useState('');
	const [searchResults, setSearchResults] = useState<SearchHitEntry[] | null>(null);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		if (!me) {
			setLoading(false);
			return;
		}
		let cancelled = false;
		const load = async () => {
			setLoading(true);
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
			if (cancelled) return;
			setInvitations(invs);

			const entryMap = new Map<string, HistoryEntry>();
			for (const msg of [...userMessages, ...roomMessages]) {
				if (msg.toRoomId && msg.toRoom) {
					const k = `room:${msg.toRoomId}`;
					const prev = entryMap.get(k);
					if (!prev || resolveHistoryCreatedAtMs(msg.createdAt) > resolveHistoryCreatedAtMs(prev.createdAt)) {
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
					const prev = entryMap.get(k);
					if (!prev || resolveHistoryCreatedAtMs(msg.createdAt) > resolveHistoryCreatedAtMs(prev.createdAt)) {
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

			const peerMap = new Map<string, Misskey.entities.UserLite>();
			const missingUserIds = new Set<string>();
			for (const n of directNotes) {
				peerMap.set(n.userId, n.user);
			}
			for (const n of directNotes) {
				for (const id of getDirectMessageOtherIds(n, me.id)) {
					if (!peerMap.has(id)) missingUserIds.add(id);
				}
			}
			const fetchedUsers = missingUserIds.size > 0
				? await pakkiApi<Misskey.entities.UserDetailed[]>('users/show', { userIds: [...missingUserIds] }).catch(() => [])
				: [];
			if (cancelled) return;
			for (const u of fetchedUsers) peerMap.set(u.id, u);

			for (const n of directNotes) {
				const otherIds = getDirectMessageOtherIds(n, me.id);
				if (otherIds.length === 0) continue;
				const peers = otherIds
					.map((id) => peerMap.get(id))
					.filter((u): u is Misskey.entities.UserLite => u != null);
				if (peers.length === 0) continue;
				const unified = noteToUnifiedMessage(n, me, peerMap);
				if (otherIds.length === 1) {
					const firstPeer = peers[0];
					const k = `user:${firstPeer.id}`;
					const prev = entryMap.get(k);
					if (!prev || resolveHistoryCreatedAtMs(n.createdAt) > resolveHistoryCreatedAtMs(prev.createdAt)) {
						entryMap.set(k, {
							key: k,
							path: makeDirectConversationPath(otherIds),
							avatarUser: firstPeer,
							title: firstPeer.name || formatCanonicalMention(firstPeer),
							preview: unified.text ?? '',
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
							title: `${visibleNames.join(', ')}${suffix}`,
							preview: unified.text ?? '',
							createdAt: n.createdAt,
						});
					}
				}
			}

			const sorted = [...entryMap.values()].sort(
				(a, b) => resolveHistoryCreatedAtMs(b.createdAt) - resolveHistoryCreatedAtMs(a.createdAt),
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
		const q = searchQuery.trim();
		if (!me || !q) return;
		const canLocalChat = me.policies.chatAvailability !== 'unavailable';
		const [chatMsgs, directNotes] = await Promise.all([
			canLocalChat
				? pakkiApi<Misskey.entities.ChatMessage[]>('chat/messages/search', { query: q, limit: 20 }).catch(() => [])
				: Promise.resolve([] as Misskey.entities.ChatMessage[]),
			pakkiApi<Misskey.entities.Note[]>('notes/direct-messages', { query: q, limit: 20 }).catch(() => []),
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
		const hits: SearchHitEntry[] = [];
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
		setSearchResults(hits);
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
								{searchResults.map(({ msg: m, path }) => (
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
