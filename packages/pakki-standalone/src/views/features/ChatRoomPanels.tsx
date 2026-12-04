/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { makeDirectConversationPath } from '@/core/direct-message.js';
import { i18n } from '@/core/i18n.js';
import { alertDialog, confirmDialog, openUserPicker, showToast } from '@/core/overlay.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import { navigateTo } from '@/core/router.js';
import { getInstance, type AccountWithToken } from '@/core/session.js';
import { Avatar, TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Button, Input, Spinner, Switch, Textarea } from '@/ui/index.js';
import styles from '@/views/chat.module.scss';
import { UserCardMini } from '@/views/UserCards.js';

export const ChatRoomMembersPanel = memo(({
	room,
	members,
	me,
}: {
	room: Misskey.entities.ChatRoom | null;
	members: Misskey.entities.UserLite[];
	me: AccountWithToken | null;
}) => {
	const [outbox, setOutbox] = useState<Misskey.entities.ChatRoomInvitation[]>([]);
	const [loadingInvites, setLoadingInvites] = useState(false);
	const [inviting, setInviting] = useState(false);

	const isOwner = Boolean(room && me && room.ownerId === me.id);

	const displayMembers = useMemo(() => {
		const out: Misskey.entities.UserLite[] = [];
		const seen = new Set<string>();
		const push = (user: Misskey.entities.UserLite | null | undefined) => {
			if (!user || seen.has(user.id)) return;
			seen.add(user.id);
			out.push(user);
		};
		if (room) {
			push(room.owner);
			for (const member of members) push(member);
		} else {
			push(me);
			for (const member of members) push(member);
		}
		return out;
	}, [me, members, room]);

	const loadOutbox = useCallback(async () => {
		if (!room || !isOwner) return;
		setLoadingInvites(true);
		try {
			const res = await pakkiApi<Misskey.entities.ChatRoomInvitation[]>('chat/rooms/invitations/outbox', {
				roomId: room.id,
				limit: 30,
			});
			setOutbox(Array.isArray(res) ? res : []);
		} catch {
			setOutbox([]);
		} finally {
			setLoadingInvites(false);
		}
	}, [isOwner, room]);

	useEffect(() => {
		void loadOutbox();
	}, [loadOutbox]);

	const inviteMember = async () => {
		if (!room || !isOwner || inviting) return;
		const picked = await openUserPicker();
		if (!picked || (me && picked.id === me.id)) return;
		if (picked.host != null) {
			if (getInstance().federation === 'none') {
				await alertDialog(i18n.ts._chat.chatNotAvailableInOtherAccount, 'warning');
				return;
			}
			const ok = await confirmDialog(getPakkiCopy('createGroupConfirmRemote'));
			if (!ok) return;
			setInviting(true);
			try {
				const memberships = await pakkiApi<Array<{ userId?: string; user?: Misskey.entities.UserLite }>>('chat/rooms/members', {
					roomId: room.id,
					limit: 50,
				}).catch(() => []);
				const nextPeerIds = [...new Set([
					room.ownerId,
					...members.map((m) => m.id),
					...memberships.map((m) => m.userId ?? m.user?.id).filter((id): id is string => Boolean(id)),
					picked.id,
				])].filter((id) => !me || id !== me.id);
				if (nextPeerIds.length > 0) {
					navigateTo(makeDirectConversationPath(nextPeerIds));
				}
			} finally {
				setInviting(false);
			}
			return;
		}
		setInviting(true);
		try {
			await pakkiApi('chat/rooms/invitations/create', { roomId: room.id, userId: picked.id });
			showToast(i18n.ts.done);
			await loadOutbox();
		} finally {
			setInviting(false);
		}
	};

	return (
		<div className="_gaps">
			{isOwner && (
				<div style={{ display: 'flex', justifyContent: 'flex-end' }}>
					<Button variant="primary" icon="user-plus" loading={inviting} onClick={() => void inviteMember()}>
						{i18n.ts._chat.inviteUser}
					</Button>
				</div>
			)}

			<div className="_gaps_s">
				{displayMembers.map((m) => <UserCardMini key={m.id} user={m} />)}
			</div>

			{isOwner && (
				<div className="_gaps_s">
					<div style={{ fontWeight: 700, fontSize: '0.9em', opacity: 0.78 }}>{i18n.ts._chat.sentInvitations}</div>
					{loadingInvites ? (
						<Spinner size="sm" />
					) : outbox.length === 0 ? (
						<div style={{ opacity: 0.7, fontSize: '0.9em' }}>{i18n.ts._chat.noInvitations}</div>
					) : outbox.map((inv) => (
						<div key={inv.id} className={cx('_panel', styles.invitationRow)} style={{ padding: '10px 12px' }}>
							<Avatar user={inv.user} className={styles.invitationAvatar} />
							<div style={{ flex: 1, minWidth: 0 }}>
								<UserNameText user={inv.user} />
								<div style={{ fontSize: '0.8em', opacity: 0.7 }}><TimeText time={inv.createdAt} /></div>
							</div>
						</div>
					))}
				</div>
			)}
		</div>
	);
});

export const ChatRoomInfoPanel = memo(({
	room,
	me,
	onRoomUpdated,
}: {
	room: Misskey.entities.ChatRoom;
	me: AccountWithToken | null;
	onRoomUpdated: (next: Misskey.entities.ChatRoom) => void;
}) => {
	const [name, setName] = useState(room.name);
	const [description, setDescription] = useState(room.description ?? '');
	const [muted, setMuted] = useState(Boolean(room.isMuted));
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		setName(room.name);
		setDescription(room.description ?? '');
		setMuted(Boolean(room.isMuted));
	}, [room.description, room.id, room.isMuted, room.name]);

	const isOwner = Boolean(me && room.ownerId === me.id);

	const saveRoom = async () => {
		if (!isOwner || !name.trim() || saving) return;
		setSaving(true);
		try {
			const updated = await pakkiApi<Misskey.entities.ChatRoom>('chat/rooms/update', {
				roomId: room.id,
				name: name.trim(),
				description: description.trim(),
			});
			onRoomUpdated(updated);
			showToast(i18n.ts.saved);
		} finally {
			setSaving(false);
		}
	};

	const toggleMute = async (next: boolean) => {
		setMuted(next);
		await pakkiApi('chat/rooms/mute', { roomId: room.id, mute: next });
		onRoomUpdated({ ...room, isMuted: next });
		showToast(i18n.ts.done);
	};

	const deleteRoom = async () => {
		const ok = await confirmDialog(i18n.tsx.deleteAreYouSure({ x: room.name }));
		if (!ok) return;
		await pakkiApi('chat/rooms/delete', { roomId: room.id });
		showToast(i18n.ts.done);
		navigateTo('/chat');
	};

	const leaveRoom = async () => {
		const ok = await confirmDialog(i18n.ts.areYouSure, i18n.ts._chat.leave);
		if (!ok) return;
		await pakkiApi('chat/rooms/leave', { roomId: room.id });
		showToast(i18n.ts.done);
		navigateTo('/chat');
	};

	return (
		<div className="_gaps">
			<div className="_panel" style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
				{isOwner ? (
					<>
						<Input value={name} onChange={setName} label={i18n.ts.name} />
						<Textarea value={description} onChange={setDescription} label={i18n.ts.description} />
						<div style={{ display: 'flex', justifyContent: 'flex-end' }}>
							<Button variant="primary" loading={saving} disabled={!name.trim()} onClick={() => void saveRoom()}>
								{i18n.ts.save}
							</Button>
						</div>
					</>
				) : (
					<>
						<h3 style={{ margin: 0 }}>{room.name}</h3>
						<p style={{ margin: 0, opacity: 0.8 }}>{room.description || i18n.ts.nothing}</p>
					</>
				)}
			</div>

			<div className="_panel" style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
				{me && (
					<Switch
						checked={muted}
						onChange={(v) => void toggleMute(v)}
						label={i18n.ts._chat.muteThisRoom}
					/>
				)}
				<div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
					{isOwner ? (
						<Button variant="danger" icon="trash" onClick={() => void deleteRoom()}>
							{i18n.ts._chat.deleteRoom}
						</Button>
					) : me ? (
						<Button variant="danger" icon="logout" onClick={() => void leaveRoom()}>
							{i18n.ts._chat.leave}
						</Button>
					) : null}
				</div>
			</div>
		</div>
	);
});
