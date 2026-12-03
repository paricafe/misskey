/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { NoteCard } from '../../components/note/NoteCard.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import styles from './collections.module.scss';
import type { entities } from 'misskey-js';

export function ListsView(props: { listId?: string }) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [lists, setLists] = useState<entities.UserList[]>([]);
	const [activeList, setActiveList] = useState<entities.UserList | null>(null);
	const [members, setMembers] = useState<entities.UserDetailed[]>([]);
	const [notes, setNotes] = useState<entities.Note[]>([]);
	const [tab, setTab] = useState<'timeline' | 'members'>('timeline');
	const [userQuery, setUserQuery] = useState('');
	const [searchResults, setSearchResults] = useState<entities.UserDetailed[]>([]);
	const [loading, setLoading] = useState(true);

	const loadLists = useCallback(async () => {
		if (!sessionState.account) {
			setLoading(false);
			return;
		}
		setLoading(true);
		try {
			const res = await session.getClient().request('users/lists/list', {});
			setLists(res);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Failed to load lists', 'error');
		} finally {
			setLoading(false);
		}
	}, [overlay, session, sessionState.account]);

	const loadDetail = useCallback(async (listId: string) => {
		setLoading(true);
		const client = session.getClient();
		try {
			const [shown, tl] = await Promise.all([
				client.request('users/lists/show', { listId }),
				client.request('notes/user-list-timeline', { listId, limit: 30 }).catch(() => [] as entities.Note[]),
			]);
			setActiveList(shown);
			setNotes(tl);
			const ids = shown.userIds ?? [];
			if (ids.length > 0) {
				const users = await client.request('users/show', { userIds: ids }).catch(() => [] as entities.UserDetailed[]);
				setMembers(users);
			} else {
				setMembers([]);
			}
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'List not found', 'error');
			setActiveList(null);
		} finally {
			setLoading(false);
		}
	}, [overlay, session]);

	useEffect(() => {
		if (props.listId) {
			void loadDetail(props.listId);
		} else {
			setActiveList(null);
			void loadLists();
		}
	}, [loadDetail, loadLists, props.listId]);

	const handleCreate = async () => {
		const name = await overlay.prompt({ title: t('listsCreatePrompt') });
		if (!name || !name.trim()) return;
		try {
			const created = await session.getClient().request('users/lists/create', { name: name.trim() });
			setLists((prev) => [created, ...prev]);
			router.navigate(`/my/lists/${encodeURIComponent(created.id)}`, 'push');
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Create failed', 'error');
		}
	};

	const handleRename = async () => {
		if (!activeList) return;
		const nextName = await overlay.prompt({ title: t('listsRenameBtn'), initialValue: activeList.name });
		if (!nextName || !nextName.trim()) return;
		try {
			const updated = await session.getClient().request('users/lists/update', {
				listId: activeList.id,
				name: nextName.trim(),
			});
			setActiveList(updated);
			setLists((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Update failed', 'error');
		}
	};

	const handleDelete = async (listId: string) => {
		const ok = await overlay.confirm({ title: t('listsDeleteBtn'), message: t('listsDeleteConfirm') });
		if (!ok) return;
		try {
			await session.getClient().request('users/lists/delete', { listId });
			setLists((prev) => prev.filter((l) => l.id !== listId));
			if (props.listId === listId) router.navigate('/my/lists', 'replace');
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Delete failed', 'error');
		}
	};

	const searchUsersToAdd = async (q: string) => {
		setUserQuery(q);
		const trimmed = q.trim().replace(/^@/, '');
		if (!trimmed) {
			setSearchResults([]);
			return;
		}
		const found = await session.getClient().request('users/search', { query: trimmed, limit: 8, detail: true })
			.catch(() => [] as entities.UserDetailed[]);
		setSearchResults(found as entities.UserDetailed[]);
	};

	const addMember = async (user: entities.UserDetailed) => {
		if (!activeList) return;
		try {
			await session.getClient().request('users/lists/push', { listId: activeList.id, userId: user.id });
			setMembers((prev) => (prev.some((m) => m.id === user.id) ? prev : [...prev, user]));
			setSearchResults([]);
			setUserQuery('');
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Add failed', 'error');
		}
	};

	const removeMember = async (userId: string) => {
		if (!activeList) return;
		try {
			await session.getClient().request('users/lists/pull', { listId: activeList.id, userId });
			setMembers((prev) => prev.filter((m) => m.id !== userId));
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Remove failed', 'error');
		}
	};

	if (!sessionState.account) {
		return (
			<div className={viewStyles.emptyMsg}>
				<button type="button" className={viewStyles.primaryActionBtn} onClick={() => overlay.openSignInDialog()}>
					{t('signIn')}
				</button>
			</div>
		);
	}

	if (props.listId) {
		return (
			<div className={styles.collectionRoot} data-pakki-view="list-detail">
				<div className={viewStyles.viewHeaderBar}>
					<strong>{activeList?.name ?? t('navLists')}</strong>
					{activeList ? (
						<div className={styles.rowActions}>
							<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => void handleRename()}>
								{t('listsRenameBtn')}
							</button>
							<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => void handleDelete(activeList.id)}>
								{t('listsDeleteBtn')}
							</button>
						</div>
					) : null}
				</div>

				<div className={viewStyles.viewTabStrip}>
					<button
						type="button"
						className={`${viewStyles.viewTabBtn} ${tab === 'timeline' ? viewStyles.viewTabBtnActive : ''}`}
						onClick={() => setTab('timeline')}
					>
						{t('listsTimelineTab')}
					</button>
					<button
						type="button"
						data-pakki-list-tab="members"
						className={`${viewStyles.viewTabBtn} ${tab === 'members' ? viewStyles.viewTabBtnActive : ''}`}
						onClick={() => setTab('members')}
					>
						{t('listsMembersTab')} ({members.length})
					</button>
				</div>

				{loading ? <div className={viewStyles.emptyMsg}>{t('loading')}</div> : null}

				{!loading && tab === 'timeline' ? (
					notes.length === 0 ? <div className={viewStyles.emptyMsg}>{t('emptyTimeline')}</div> : notes.map((n) => <NoteCard key={n.id} note={n} />)
				) : null}

				{!loading && tab === 'members' ? (
					<div className={styles.sectionBody}>
						<input
							type="text"
							className={styles.textInput}
							placeholder={t('listsAddMemberPlaceholder')}
							value={userQuery}
							onChange={(ev) => void searchUsersToAdd(ev.target.value)}
						/>
						{searchResults.map((u) => (
							<div key={u.id} className={styles.itemCard}>
								<div className={styles.itemMain}>
									<span className={styles.itemTitle}>{u.name || u.username}</span>
									<span className={styles.itemMeta}>@{u.username}{u.host ? `@${u.host}` : ''}</span>
								</div>
								<button type="button" className={viewStyles.primaryActionBtn} onClick={() => void addMember(u)}>
									{t('listsAddBtn')}
								</button>
							</div>
						))}
						{members.map((m) => (
							<div key={m.id} className={styles.itemCard}>
								<div className={styles.itemMain}>
									<span className={styles.itemTitle}>{m.name || m.username}</span>
									<span className={styles.itemMeta}>@{m.username}{m.host ? `@${m.host}` : ''}</span>
								</div>
								<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => void removeMember(m.id)}>
									{t('listsRemoveBtn')}
								</button>
							</div>
						))}
					</div>
				) : null}
			</div>
		);
	}

	return (
		<div className={styles.collectionRoot} data-pakki-view="lists">
			<div className={viewStyles.viewHeaderBar}>
				<strong>{t('navLists')}</strong>
				<button type="button" className={viewStyles.primaryActionBtn} data-pakki-lists-create="true" onClick={() => void handleCreate()}>
					<i className="ti ti-plus" aria-hidden="true" />
					<span>{t('listsCreateBtn')}</span>
				</button>
			</div>

			{loading ? <div className={viewStyles.emptyMsg}>{t('loading')}</div> : null}
			{!loading && lists.length === 0 ? <div className={viewStyles.emptyMsg}>{t('listsEmpty')}</div> : null}

			{!loading && lists.length > 0 ? (
				<div className={styles.sectionBody}>
					{lists.map((list) => (
						<div
							key={list.id}
							className={`${styles.itemCard} ${styles.itemCardClickable}`}
							data-pakki-list-item={list.id}
							onClick={() => router.navigate(`/my/lists/${encodeURIComponent(list.id)}`, 'push')}
						>
							<div className={styles.itemMain}>
								<span className={styles.itemTitle}>{list.name}</span>
								<span className={styles.itemMeta}>{(list.userIds?.length ?? 0)} {t('listsMembersTitle')}</span>
							</div>
							<button
								type="button"
								className={viewStyles.secondaryActionBtn}
								onClick={(ev) => {
									ev.stopPropagation();
									void handleDelete(list.id);
								}}
							>
								{t('listsDeleteBtn')}
							</button>
						</div>
					))}
				</div>
			) : null}
		</div>
	);
}
