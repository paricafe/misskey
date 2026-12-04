/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, openUserPicker, promptDialog, showToast } from '@/core/overlay.js';
import { commitPref, setStoreVal, usePref } from '@/core/preferences.js';
import { navigateTo } from '@/core/router.js';
import { SwipeableView } from '@/motion/gestures.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { Avatar, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input, Spinner, Switch, Tabs } from '@/ui/index.js';
import styles from '@/views/collections/collections.module.scss';
import { PageWithHeader, type PakkiPageHeaderAction } from '@/views/PageWithHeader.js';
import { PaginatedNoteFeed } from '@/views/SharedFeed.js';
import cardStyles from '@/views/user-cards.module.scss';

type ListMembership = {
	id: string;
	userId: string;
	user: Misskey.entities.UserDetailed;
	withReplies: boolean;
};

const LIST_TABS = ['timeline', 'members'] as const;

export const ListsEditor = memo(({ listId }: { listId?: string }) => {
	const [lists, setLists] = useState<Misskey.entities.UserList[] | null>(null);
	const [activeList, setActiveList] = useState<Misskey.entities.UserList | null>(null);
	const [members, setMembers] = useState<ListMembership[]>([]);
	const [tab, setTab] = useState<'timeline' | 'members'>('timeline');
	const [editName, setEditName] = useState('');
	const [editPublic, setEditPublic] = useState(false);
	const [saving, setSaving] = useState(false);

	const load = useCallback(async (opts?: { silent?: boolean }) => {
		if (listId) {
			const [listRes, memRes] = await Promise.all([
				pakkiApi<Misskey.entities.UserList>('users/lists/show', { listId }).catch(() => null),
				pakkiApi<ListMembership[]>('users/lists/get-memberships', { listId, limit: 60 }).catch(() => null),
			]);
			if (listRes !== null || !opts?.silent) {
				setActiveList(listRes);
				setEditName(listRes?.name ?? '');
				setEditPublic(Boolean(listRes?.isPublic));
			}
			if (memRes !== null || !opts?.silent) {
				setMembers(Array.isArray(memRes) ? memRes : []);
			}
		} else {
			const res = await pakkiApi<Misskey.entities.UserList[]>('users/lists/list', {}).catch(() => null);
			if (res !== null || !opts?.silent) {
				setLists(Array.isArray(res) ? res : []);
			}
		}
	}, [listId]);

	useEffect(() => {
		void load();
	}, [load]);

	const pinnedLists = usePref('pinnedUserLists');
	const isPinned = listId != null && pinnedLists.some((l) => l.id === listId);

	const togglePin = () => {
		if (!activeList) return;
		const next = isPinned
			? pinnedLists.filter((l) => l.id !== activeList.id)
			: [...pinnedLists, activeList];
		commitPref('pinnedUserLists', next);
		if (!isPinned) {
			setStoreVal('tl', {
				src: `list:${activeList.id}`,
				userList: activeList,
				filter: { withReplies: true, withRenotes: true, withSensitive: true, onlyFiles: false },
			});
		}
		showToast(i18n.ts.saved);
	};

	const createList = async () => {
		const name = await promptDialog({ title: i18n.ts.createList, text: tr(i18n.ts.enterListName, 'List name') });
		if (!name?.trim()) return;
		const created = await pakkiApi<Misskey.entities.UserList>('users/lists/create', { name: name.trim() });
		showToast(i18n.ts.saved);
		navigateTo(`/my/lists/${created.id}`);
	};

	const saveListSettings = async () => {
		if (!activeList || !editName.trim() || saving) return;
		setSaving(true);
		try {
			const updated = await pakkiApi<Misskey.entities.UserList>('users/lists/update', {
				listId: activeList.id,
				name: editName.trim(),
				isPublic: editPublic,
			});
			setActiveList(updated);
			showToast(i18n.ts.saved);
		} finally {
			setSaving(false);
		}
	};

	const deleteList = async () => {
		if (!activeList) return;
		const ok = await confirmDialog(i18n.tsx.deleteAreYouSure({ x: activeList.name }));
		if (!ok) return;
		await pakkiApi('users/lists/delete', { listId: activeList.id });
		if (isPinned) {
			commitPref('pinnedUserLists', pinnedLists.filter((l) => l.id !== activeList.id));
		}
		showToast(i18n.ts.done);
		navigateTo('/my/lists');
	};

	const addMember = async () => {
		if (!activeList) return;
		const user = await openUserPicker();
		if (!user) return;
		await pakkiApi('users/lists/push', { listId: activeList.id, userId: user.id });
		showToast(i18n.ts.saved);
		await load();
	};

	const removeMember = async (userId: string) => {
		if (!activeList) return;
		await pakkiApi('users/lists/pull', { listId: activeList.id, userId });
		setMembers((prev) => prev.filter((m) => m.userId !== userId));
		showToast(i18n.ts.done);
	};

	const toggleMemberReplies = async (mem: ListMembership, nextVal: boolean) => {
		if (!activeList) return;
		await pakkiApi('users/lists/update-membership', {
			listId: activeList.id,
			userId: mem.userId,
			withReplies: nextVal,
		});
		setMembers((prev) => prev.map((m) => (m.id === mem.id ? { ...m, withReplies: nextVal } : m)));
	};

	const actions: PakkiPageHeaderAction[] = activeList
		? [
			{
				icon: isPinned ? 'pinned-off' : 'pin',
				text: i18n.ts.pin,
				highlighted: isPinned,
				handler: togglePin,
			},
			{
				icon: 'user-plus',
				text: i18n.ts.add,
				handler: () => { void addMember(); },
			},
		]
		: [{
			icon: 'plus',
			text: i18n.ts.createList,
			handler: () => { void createList(); },
		}];

	return (
		<PageWithHeader title={activeList ? activeList.name : i18n.ts.lists} icon="list" actions={actions}>
			<PullToRefresh onRefresh={() => load({ silent: true })}>
				<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
					{listId ? (
						<div className={styles.stack}>
							<Tabs
								value={tab}
								onChange={setTab}
								items={[
									{ key: 'timeline', label: i18n.ts.timeline, icon: 'list' },
									{ key: 'members', label: i18n.ts.members, icon: 'users', badge: members.length },
								]}
							/>
							<SwipeableView tabs={LIST_TABS} activeTab={tab} onChangeTab={setTab}>
								{tab === 'timeline' ? (
									<PaginatedNoteFeed endpoint="notes/user-list-timeline" params={{ listId }} limit={10} />
								) : (
									<div className={styles.stack}>
										<div className={cx(styles.panelCard, styles.stackSm)}>
											<Input
												value={editName}
												onChange={setEditName}
												label={i18n.ts.name}
											/>
											<Switch
												checked={editPublic}
												onChange={setEditPublic}
												label={i18n.ts.public}
											/>
											<div className={styles.rowBetween}>
												<Button size="sm" variant="danger" icon="trash" onClick={() => void deleteList()}>
													{i18n.ts.delete}
												</Button>
												<div className={styles.row}>
													<Button size="sm" icon="user-plus" onClick={() => void addMember()}>
														{i18n.ts.add}
													</Button>
													<Button size="sm" variant="primary" icon="check" loading={saving} disabled={!editName.trim()} onClick={() => void saveListSettings()}>
														{i18n.ts.save}
													</Button>
												</div>
											</div>
										</div>

										{members.length === 0 ? (
											<div className={styles.centerBox}>
												<Icon name="users" size={26} />
												<span>{i18n.ts.noUsers}</span>
											</div>
										) : (
											<div className={styles.stackSm}>
												{members.map((m) => (
													<div key={m.id} className={styles.memberRow}>
														<Avatar user={m.user} link className={cardStyles.userMiniAvatar} />
														<div style={{ flex: 1, minWidth: 0 }}>
															<div style={{ fontWeight: 700 }}><UserNameText user={m.user} /></div>
															<div className={styles.fileMeta}>@{m.user.username}{m.user.host ? `@${m.user.host}` : ''}</div>
														</div>
														<Switch
															checked={m.withReplies}
															onChange={(v) => void toggleMemberReplies(m, v)}
															label={i18n.ts.replies}
														/>
														<Button size="sm" variant="ghost" icon="x" onClick={() => void removeMember(m.userId)} />
													</div>
												))}
											</div>
										)}
									</div>
								)}
							</SwipeableView>
						</div>
					) : lists == null ? (
						<div className={styles.centerBox}><Spinner size="md" inline /></div>
					) : lists.length === 0 ? (
						<div className={styles.centerBox}>
							<Icon name="list" size={28} />
							<span>{tr(i18n.ts.youHaveNoLists, i18n.ts.nothing)}</span>
							<Button variant="primary" icon="plus" onClick={() => void createList()}>
								{i18n.ts.createList}
							</Button>
						</div>
					) : (
						<div className={styles.stackSm}>
							{lists.map((l) => (
								<div
									key={l.id}
									className={cx(styles.panelCard, styles.panelCardClickable, styles.rowBetween)}
									onClick={() => navigateTo(`/my/lists/${l.id}`)}
								>
									<div className={styles.row}>
										<Icon name="list" size={18} />
										<b>{l.name}</b>
										{l.isPublic && <span className={styles.pillTag}>{i18n.ts.public}</span>}
									</div>
									<span className={styles.pillTag}>{l.userIds?.length ?? 0}</span>
								</div>
							))}
						</div>
					)}
				</div>
			</PullToRefresh>
		</PageWithHeader>
	);
});
