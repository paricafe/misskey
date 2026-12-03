/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { formatRelativeTime } from '../../components/note/note-format.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import {
	canAccessDirectMessages,
	getDirectMessageConversationKey,
	getDirectMessageOtherIds,
	getReadStateKeyForOtherIds,
	isFederatedDmRead,
	makeDirectConversationPath,
	stripLeadingDirectMentions,
} from '../../core/direct-message.js';
import viewStyles from '../views.module.scss';
import styles from './chat.module.scss';
import type { entities } from 'misskey-js';

type HistoryEntry = {
	key: string;
	path: string;
	title: string;
	avatarUrl: string | null;
	preview: string;
	createdAt: string;
	unread: boolean;
	badge?: string;
};

export function ChatHomeView() {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [entries, setEntries] = useState<HistoryEntry[]>([]);
	const [invitations, setInvitations] = useState<entities.ChatRoomInvitation[]>([]);
	const [loading, setLoading] = useState(true);

	const me = sessionState.account;
	const hasAccess = canAccessDirectMessages(me, sessionState.meta.federation);

	const loadAll = useCallback(async () => {
		if (!me || !hasAccess) {
			setEntries([]);
			setLoading(false);
			return;
		}
		setLoading(true);
		const client = session.getClient();
		const merged = new Map<string, HistoryEntry>();

		const [localHistory, roomInvites, fedNotes] = await Promise.all([
			me.policies.chatAvailability !== 'unavailable'
				? client.request('chat/history', { limit: 40 }).catch(() => [] as entities.ChatMessage[])
				: Promise.resolve([] as entities.ChatMessage[]),
			me.policies.chatAvailability !== 'unavailable'
				? client.request('chat/rooms/invitations/inbox', { limit: 20 }).catch(() => [] as entities.ChatRoomInvitation[])
				: Promise.resolve([] as entities.ChatRoomInvitation[]),
			sessionState.meta.federation !== 'none'
				? client.request('notes/direct-messages', { history: true, limit: 40 }).catch(() => [] as entities.Note[])
				: Promise.resolve([] as entities.Note[]),
		]);

		setInvitations(roomInvites);

		for (const msg of localHistory) {
			if (msg.toRoomId && msg.toRoom) {
				merged.set(`room:${msg.toRoomId}`, {
					key: `room:${msg.toRoomId}`,
					path: `/chat/room/${encodeURIComponent(msg.toRoomId)}`,
					title: msg.toRoom.name,
					avatarUrl: msg.toRoom.owner.avatarUrl ?? null,
					preview: msg.text || (msg.file ? `[${msg.file.name}]` : ''),
					createdAt: msg.createdAt,
					unread: msg.fromUserId !== me.id && !msg.isRead,
					badge: t('chatRoomBadge'),
				});
				continue;
			}
			const peer = msg.fromUserId === me.id ? msg.toUser : msg.fromUser;
			if (!peer) continue;
			merged.set(`user:${peer.id}`, {
				key: `user:${peer.id}`,
				path: `/chat/user/${encodeURIComponent(peer.id)}`,
				title: peer.name || `@${peer.username}`,
				avatarUrl: peer.avatarUrl,
				preview: msg.text || (msg.file ? `[${msg.file.name}]` : ''),
				createdAt: msg.createdAt,
				unread: msg.fromUserId !== me.id && !msg.isRead,
			});
		}

		const unknownPeerIds = new Set<string>();
		for (const note of fedNotes) {
			for (const id of getDirectMessageOtherIds(note, me.id)) {
				if (note.userId !== id) unknownPeerIds.add(id);
			}
		}
		const peerUsersById = new Map<string, entities.UserLite>();
		if (unknownPeerIds.size > 0) {
			try {
				const fetched = await client.request('users/show', { userIds: Array.from(unknownPeerIds) });
				for (const u of fetched) peerUsersById.set(u.id, u);
			} catch (err) {
				overlay.toast(err instanceof Error ? err.message : 'Failed to resolve participant', 'error');
			}
		}

		for (const note of fedNotes) {
			const convKey = getDirectMessageConversationKey(note, me.id);
			if (!convKey) continue;
			const otherIds = getDirectMessageOtherIds(note, me.id);
			if (otherIds.length === 1 && merged.has(`user:${otherIds[0]}`)) continue;

			if (!peerUsersById.has(note.userId) && note.userId !== me.id) {
				peerUsersById.set(note.userId, note.user);
			}
			const otherUsers = otherIds
				.map((id) => peerUsersById.get(id))
				.filter((u): u is entities.UserLite => u != null);

			const isGroup = otherIds.length > 1;
			const firstPeer = otherUsers[0] ?? (note.userId !== me.id ? note.user : null);
			const readKey = getReadStateKeyForOtherIds(otherIds);
			const title = isGroup
				? (otherUsers.map((u) => u.name || u.username).join(', ') || `${otherIds.length} participants`)
				: (firstPeer?.name || `@${firstPeer?.username ?? otherIds[0]}`);
			const preview = stripLeadingDirectMentions(note.text, otherUsers) || (note.files?.[0]?.name ? `[${note.files[0].name}]` : '');
			const path = isGroup
				? makeDirectConversationPath(otherIds)
				: firstPeer?.host != null
					? `/chat/direct/${encodeURIComponent(firstPeer.id)}`
					: `/chat/user/${encodeURIComponent(otherIds[0])}`;

			const existing = merged.get(convKey);
			if (!existing || Date.parse(note.createdAt) > Date.parse(existing.createdAt)) {
				merged.set(convKey, {
					key: convKey,
					path,
					title,
					avatarUrl: firstPeer?.avatarUrl ?? null,
					preview,
					createdAt: note.createdAt,
					unread: note.userId !== me.id && !isFederatedDmRead(readKey, note.createdAt),
					badge: t('chatFederatedBadge'),
				});
			}
		}

		const sorted = Array.from(merged.values()).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
		setEntries(sorted);
		setLoading(false);
	}, [hasAccess, me, session, sessionState.meta.federation, t]);

	useEffect(() => {
		void loadAll();
	}, [loadAll]);

	const handleInviteAction = async (roomId: string, accept: boolean) => {
		await session.getClient().request(accept ? 'chat/rooms/join' : 'chat/rooms/invitations/ignore', {
			roomId,
		});
		if (accept) {
			router.navigate(`/chat/room/${encodeURIComponent(roomId)}`, 'push');
		} else {
			setInvitations((prev) => prev.filter((inv) => inv.roomId !== roomId));
		}
	};

	if (!me) {
		return (
			<div className={viewStyles.emptyMsg}>
				<button type="button" className={viewStyles.primaryActionBtn} onClick={() => overlay.openSignInDialog()}>
					{t('signIn')}
				</button>
			</div>
		);
	}

	if (!hasAccess) {
		return <div className={viewStyles.emptyMsg}>{t('chatUnavailable')}</div>;
	}

	return (
		<div className={styles.chatRoot} data-pakki-chat-home="true">
			<div className={styles.chatHeader}>
				<strong>{t('navChat')}</strong>
				<button
					type="button"
					className={viewStyles.primaryActionBtn}
					data-pakki-chat-new-btn="true"
					onClick={() => overlay.openDmStartDialog(() => {})}
				>
					<i className="ti ti-plus" aria-hidden="true" />
					<span>{t('chatNewDmBtn')}</span>
				</button>
			</div>

			{invitations.length > 0 ? (
				<div className={styles.inviteBox}>
					<strong>{t('chatInvitationsTitle')}</strong>
					{invitations.map((inv) => (
						<div key={inv.id} className={styles.inviteRow}>
							<span>{inv.room.name}</span>
							<div style={{ display: 'inline-flex', gap: '6px' }}>
								<button type="button" className={viewStyles.primaryActionBtn} onClick={() => void handleInviteAction(inv.roomId, true)}>
									{t('chatAcceptInvite')}
								</button>
								<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => void handleInviteAction(inv.roomId, false)}>
									{t('chatIgnoreInvite')}
								</button>
							</div>
						</div>
					))}
				</div>
			) : null}

			{loading ? <div className={viewStyles.emptyMsg}>{t('loading')}</div> : null}

			{!loading && entries.length === 0 ? (
				<div className={viewStyles.emptyMsg}>{t('chatEmptyHistory')}</div>
			) : null}

			{entries.map((item) => (
				<div
					key={item.key}
					className={styles.chatHistoryRow}
					data-pakki-chat-entry={item.key}
					onClick={() => router.navigate(item.path, 'push')}
				>
					{item.avatarUrl ? <img src={item.avatarUrl} alt="" className={styles.chatAvatar} /> : null}
					<div className={styles.chatHistoryMain}>
						<div className={styles.chatHistoryTop}>
							<span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
								<strong>{item.title}</strong>
								{item.badge ? <span className={viewStyles.subtleBadge}>{item.badge}</span> : null}
							</span>
							<span className={viewStyles.subtleBadge}>{formatRelativeTime(item.createdAt)}</span>
						</div>
						<div className={styles.chatPreviewText}>{item.preview}</div>
					</div>
					{item.unread ? <span className={styles.unreadDot} aria-label="Unread" /> : null}
				</div>
			))}
		</div>
	);
}
