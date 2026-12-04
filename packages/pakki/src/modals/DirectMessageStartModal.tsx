/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n } from '@/core/i18n.js';
import { alertDialog } from '@/core/overlay.js';
import { getPakkiCopy } from '@/core/pakki-copy.js';
import { getAccount, getInstance } from '@/core/session.js';
import { AcctText, Avatar, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input, Modal, Spinner } from '@/ui/index.js';
import styles from '@/views/chat.module.scss';

export type DirectMessageStartResult =
	| { kind: 'user'; userId: string }
	| { kind: 'room'; roomId: string }
	| { kind: 'direct'; participantIds: string[] };

export const DirectMessageStartModal = memo(({
	open,
	onClose,
	onStarted,
}: {
	open: boolean;
	onClose: () => void;
	onStarted: (result: DirectMessageStartResult) => void;
}) => {
	const me = getAccount();
	const instance = getInstance();
	const canFederated = instance.federation !== 'none';
	const canLocalRoom = me?.policies.chatAvailability === 'available';

	const [query, setQuery] = useState('');
	const [roomName, setRoomName] = useState('');
	const [recentUsers, setRecentUsers] = useState<Misskey.entities.UserLite[]>([]);
	const [searchResults, setSearchResults] = useState<Misskey.entities.UserLite[]>([]);
	const [selectedUsers, setSelectedUsers] = useState<Misskey.entities.UserLite[]>([]);
	const [loadingRecent, setLoadingRecent] = useState(false);
	const [searching, setSearching] = useState(false);
	const [submitting, setSubmitting] = useState(false);

	const searchSeqRef = useRef(0);

	const filterCandidates = useCallback((list: Misskey.entities.UserLite[]): Misskey.entities.UserLite[] => {
		const seen = new Set<string>();
		const out: Misskey.entities.UserLite[] = [];
		for (const u of list) {
			if (!u || seen.has(u.id)) continue;
			if (me && u.id === me.id) continue;
			if (!canFederated && u.host != null) continue;
			seen.add(u.id);
			out.push(u);
		}
		return out;
	}, [canFederated, me]);

	useEffect(() => {
		if (!open) {
			setQuery('');
			setRoomName('');
			setSearchResults([]);
			setSelectedUsers([]);
			setSearching(false);
			setSubmitting(false);
			return;
		}
		if (!me) {
			setRecentUsers([]);
			setLoadingRecent(false);
			return;
		}
		let alive = true;
		setLoadingRecent(true);
		void pakkiApi<Array<{ followee?: Misskey.entities.UserDetailedNotMe }>>('users/following', {
			userId: me.id,
			limit: 12,
		})
			.then(async (followings) => {
				const fromFollowings = filterCandidates(
					Array.isArray(followings)
						? followings.map((f) => f.followee).filter((u): u is Misskey.entities.UserDetailedNotMe => u != null)
						: [],
				);
				if (fromFollowings.length > 0) {
					return fromFollowings;
				}
				const localFallback = await pakkiApi<Misskey.entities.UserLite[]>('users', {
					limit: 12,
					origin: 'local',
				}).catch(() => []);
				return filterCandidates(Array.isArray(localFallback) ? localFallback : []);
			})
			.then((list) => {
				if (alive) setRecentUsers(list);
			})
			.catch(() => {
				if (alive) setRecentUsers([]);
			})
			.finally(() => {
				if (alive) setLoadingRecent(false);
			});

		return () => {
			alive = false;
		};
	}, [filterCandidates, me?.id, open]);

	useEffect(() => {
		if (!open) return;
		const q = query.trim();
		if (q === '') {
			searchSeqRef.current += 1;
			setSearchResults([]);
			setSearching(false);
			return;
		}
		const seq = ++searchSeqRef.current;
		let alive = true;
		const timer = window.setTimeout(() => {
			setSearching(true);
			const trimmed = q.startsWith('@') ? q.slice(1) : q;
			const atIndex = trimmed.indexOf('@');
			const req = atIndex > 0
				? pakkiApi<Misskey.entities.UserLite[]>('users/search-by-username-and-host', {
					username: trimmed.slice(0, atIndex),
					host: canFederated ? trimmed.slice(atIndex + 1) : '.',
					limit: 12,
					detail: false,
				})
				: pakkiApi<Misskey.entities.UserLite[]>('users/search', {
					query: trimmed,
					origin: canFederated ? 'combined' : 'local',
					limit: 12,
					detail: false,
				});
			void req
				.then((users) => {
					if (!alive || searchSeqRef.current !== seq) return;
					setSearchResults(filterCandidates(Array.isArray(users) ? users : []));
				})
				.catch(() => {
					if (!alive || searchSeqRef.current !== seq) return;
					setSearchResults([]);
				})
				.finally(() => {
					if (alive && searchSeqRef.current === seq) {
						setSearching(false);
					}
				});
		}, 220);

		return () => {
			alive = false;
			window.clearTimeout(timer);
		};
	}, [canFederated, filterCandidates, open, query]);

	const showRoomNameInput = canLocalRoom
		&& selectedUsers.length >= 2
		&& selectedUsers.every((u) => u.host == null);

	const trimmedQuery = query.trim();
	const displayUsers = trimmedQuery !== '' ? searchResults : recentUsers;

	const isSelected = (userId: string) => selectedUsers.some((u) => u.id === userId);

	const removeUser = (userId: string) => {
		setSelectedUsers((prev) => prev.filter((u) => u.id !== userId));
	};

	const toggleUser = (user: Misskey.entities.UserLite) => {
		setSelectedUsers((prev) => (
			prev.some((u) => u.id === user.id)
				? prev.filter((u) => u.id !== user.id)
				: [...prev, user]
		));
	};

	const handleSubmit = async () => {
		if (selectedUsers.length === 0 || submitting) return;
		setSubmitting(true);
		try {
			if (selectedUsers.length === 1) {
				onStarted({ kind: 'user', userId: selectedUsers[0].id });
				onClose();
				return;
			}
			const allLocal = selectedUsers.every((u) => u.host == null);
			if (allLocal && canLocalRoom) {
				const defaultName = selectedUsers.map((u) => u.name || u.username).slice(0, 3).join(', ');
				const createdRoom = await pakkiApi<Misskey.entities.ChatRoom>('chat/rooms/create', {
					name: roomName.trim() || defaultName,
				});
				await Promise.all(selectedUsers.map((u) => pakkiApi('chat/rooms/invitations/create', {
					roomId: createdRoom.id,
					userId: u.id,
				})));
				onStarted({ kind: 'room', roomId: createdRoom.id });
				onClose();
				return;
			}
			const participantIds = [...new Set(selectedUsers.map((u) => u.id))].sort();
			onStarted({ kind: 'direct', participantIds });
			onClose();
		} catch (err) {
			await alertDialog(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<Modal
			open={open}
			onClose={() => { if (!submitting) onClose(); }}
			title={getPakkiCopy('startConversation')}
			icon="messages"
			width={480}
			footer={(
				<div className={styles.dmFooter}>
					<Button variant="ghost" disabled={submitting} onClick={onClose}>
						{i18n.ts.cancel}
					</Button>
					<Button
						variant="primary"
						loading={submitting}
						disabled={selectedUsers.length === 0 || submitting}
						onClick={() => void handleSubmit()}
					>
						{i18n.ts.ok}
					</Button>
				</div>
			)}
		>
			<div className={styles.dmModalStack}>
				<div className={styles.dmHint}>{getPakkiCopy('selectParticipantsHint')}</div>

				{selectedUsers.length > 0 && (
					<div className={styles.dmSelectedList}>
						{selectedUsers.map((u) => {
							const handle = u.host ? `@${u.username}@${u.host}` : `@${u.username}`;
							return (
								<button
									key={u.id}
									type="button"
									className={styles.dmSelectedChip}
									aria-label={`${i18n.ts.remove} ${handle}`}
									onClick={() => removeUser(u.id)}
								>
									<Avatar user={u} className={styles.dmChipAvatar} />
									<span className={styles.dmChipName}>{handle}</span>
									<Icon name="x" size={14} />
								</button>
							);
						})}
					</div>
				)}

				{showRoomNameInput && (
					<Input
						value={roomName}
						onChange={setRoomName}
						label={i18n.ts.name}
						placeholder={getPakkiCopy('groupNameOptional')}
					/>
				)}

				<Input
					autoFocus
					type="search"
					icon="search"
					clearable
					value={query}
					onChange={setQuery}
					placeholder={i18n.ts.search}
				/>

				{searching || (loadingRecent && trimmedQuery === '') ? (
					<div className={styles.dmState}>
						<Spinner size="md" inline />
					</div>
				) : displayUsers.length > 0 ? (
					<div className={styles.dmUserList}>
						{displayUsers.map((user) => {
							const selected = isSelected(user.id);
							return (
								<button
									key={user.id}
									type="button"
									className={cx('_button', styles.dmUserRow, selected && styles.dmUserRowSelected)}
									aria-pressed={selected}
									onClick={() => toggleUser(user)}
								>
									<Avatar user={user} indicator className={styles.dmUserAvatar} />
									<div className={styles.dmUserBody}>
										<span className={styles.dmUserName}><UserNameText user={user} /></span>
										<span className={styles.dmUserAcct}><AcctText user={user} /></span>
									</div>
									{selected && <Icon name="check" className={styles.dmCheckIcon} />}
								</button>
							);
						})}
					</div>
				) : trimmedQuery !== '' ? (
					<div className={styles.dmState}>
						<Icon name="user-off" size={18} />
						<span>{i18n.ts.noUsers}</span>
					</div>
				) : null}
			</div>
		</Modal>
	);
});
