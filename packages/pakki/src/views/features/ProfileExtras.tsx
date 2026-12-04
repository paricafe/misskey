/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { showToast } from '@/core/overlay.js';
import { navigateTo } from '@/core/router.js';
import { getAccount } from '@/core/session.js';
import { TimeText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input, Modal, Spinner } from '@/ui/index.js';
import styles from '@/views/features/features.module.scss';
import { PagePreviewCard, UserInfoCard } from '@/views/UserCards.js';
import cardStyles from '@/views/user-cards.module.scss';

type FollowEdge = {
	id: string;
	followee?: Misskey.entities.UserDetailed;
	follower?: Misskey.entities.UserDetailed;
};

type AchievementItem = {
	name: string;
	unlockedAt: number;
};

let activeListTarget: Misskey.entities.UserLite | null = null;
const listTargetListeners = new Set<() => void>();
let listHostCount = 0;
let singletonListRoot: Root | null = null;

function emitListTarget(): void {
	for (const fn of listTargetListeners) fn();
}

function subscribeListTarget(fn: () => void): () => void {
	listTargetListeners.add(fn);
	return () => listTargetListeners.delete(fn);
}

function getListTargetSnapshot(): Misskey.entities.UserLite | null {
	return activeListTarget;
}

export function closeAddToListModal(): void {
	activeListTarget = null;
	emitListTarget();
}

export function openAddToListModal(user: Misskey.entities.UserLite): void {
	if (!getAccount()) {
		showToast(i18n.ts.signinRequired, 'info');
		return;
	}
	if (typeof window !== 'undefined' && listHostCount === 0 && !singletonListRoot) {
		const el = window.document.createElement('div');
		el.dataset.pakkiListModalHost = 'true';
		window.document.body.appendChild(el);
		singletonListRoot = createRoot(el);
		singletonListRoot.render(<AddToListModalHost />);
	}
	activeListTarget = user;
	emitListTarget();
}

const AddToListBody = memo(({ user, onClose }: { user: Misskey.entities.UserLite; onClose: () => void }) => {
	const [lists, setLists] = useState<Misskey.entities.UserList[]>([]);
	const [loading, setLoading] = useState(true);
	const [busyId, setBusyId] = useState<string | null>(null);
	const [newName, setNewName] = useState('');
	const [creating, setCreating] = useState(false);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		void pakkiApi<Misskey.entities.UserList[]>('users/lists/list', {})
			.then((res) => { if (!cancelled) setLists(Array.isArray(res) ? res : []); })
			.catch(() => { if (!cancelled) setLists([]); })
			.finally(() => { if (!cancelled) setLoading(false); });
		return () => { cancelled = true; };
	}, [user.id]);

	const toggleMember = async (list: Misskey.entities.UserList) => {
		if (busyId) return;
		setBusyId(list.id);
		const included = Boolean(list.userIds?.includes(user.id));
		try {
			await pakkiApi(included ? 'users/lists/pull' : 'users/lists/push', {
				listId: list.id,
				userId: user.id,
			});
			setLists((prev) => prev.map((l) => {
				if (l.id !== list.id) return l;
				const prevIds = l.userIds ?? [];
				const nextIds = included ? prevIds.filter((x) => x !== user.id) : [...prevIds, user.id];
				return { ...l, userIds: nextIds };
			}));
			showToast(i18n.ts.saved);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setBusyId(null);
		}
	};

	const createAndAdd = async () => {
		if (!newName.trim() || creating) return;
		setCreating(true);
		try {
			const created = await pakkiApi<Misskey.entities.UserList>('users/lists/create', { name: newName.trim() });
			await pakkiApi('users/lists/push', { listId: created.id, userId: user.id });
			setLists((prev) => [{ ...created, userIds: [user.id] }, ...prev]);
			setNewName('');
			showToast(i18n.ts.saved);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setCreating(false);
		}
	};

	return (
		<div className={styles.stack}>
			{loading ? (
				<div className={styles.centerBox}><Spinner size="md" inline /></div>
			) : lists.length === 0 ? (
				<div className={styles.centerBox}>
					<Icon name="list" size={24} />
					<span>{tr(i18n.ts.noLists, i18n.ts.nothing)}</span>
				</div>
			) : (
				<div className={styles.stackSm}>
					{lists.map((l) => {
						const included = Boolean(l.userIds?.includes(user.id));
						return (
							<button
								key={l.id}
								type="button"
								disabled={Boolean(busyId)}
								className={cx(styles.card, styles.cardClickable, styles.rowBetween)}
								style={{ border: 'none', textAlign: 'left', font: 'inherit', width: '100%' }}
								onClick={() => void toggleMember(l)}
							>
								<span className={styles.row}>
									<Icon name="list" size={16} />
									<b>{l.name}</b>
								</span>
								{busyId === l.id ? <Spinner size="xs" inline /> : <Icon name={included ? 'check' : 'plus'} size={17} />}
							</button>
						);
					})}
				</div>
			)}

			<div className={styles.row}>
				<div style={{ flex: 1 }}>
					<Input
						value={newName}
						onChange={setNewName}
						placeholder={i18n.ts.createList}
						onEnter={() => void createAndAdd()}
					/>
				</div>
				<Button variant="primary" icon="plus" loading={creating} disabled={!newName.trim()} onClick={() => void createAndAdd()}>
					{i18n.ts.create}
				</Button>
			</div>

			<div className={styles.rowBetween}>
				<span />
				<Button onClick={onClose}>{i18n.ts.close}</Button>
			</div>
		</div>
	);
});

export const AddToListModal = memo(() => {
	const user = useSyncExternalStore(subscribeListTarget, getListTargetSnapshot, getListTargetSnapshot);
	return (
		<Modal
			open={Boolean(user)}
			onClose={closeAddToListModal}
			title={i18n.ts.addToList}
			icon="list"
			width={420}
		>
			{user && <AddToListBody user={user} onClose={closeAddToListModal} />}
		</Modal>
	);
});

export const AddToListModalHost = memo(() => {
	useEffect(() => {
		listHostCount += 1;
		return () => {
			listHostCount = Math.max(0, listHostCount - 1);
		};
	}, []);
	return <AddToListModal />;
});

export const ProfilePagesTab = memo(({ userId }: { userId: string }) => {
	const [pages, setPages] = useState<Misskey.entities.Page[] | null>(null);

	useEffect(() => {
		let cancelled = false;
		void pakkiApi<Misskey.entities.Page[]>('users/pages', { userId, limit: 20 })
			.then((res) => { if (!cancelled) setPages(Array.isArray(res) ? res : []); })
			.catch(() => { if (!cancelled) setPages([]); });
		return () => { cancelled = true; };
	}, [userId]);

	if (pages == null) return <div className={styles.centerBox}><Spinner size="md" inline /></div>;
	if (pages.length === 0) return <div className={styles.centerBox}><span>{i18n.ts.nothing}</span></div>;
	return (
		<div className={cardStyles.userGrid}>
			{pages.map((p) => <PagePreviewCard key={p.id} page={p} />)}
		</div>
	);
});

export const ProfileGalleryTab = memo(({ userId }: { userId: string }) => {
	const [posts, setPosts] = useState<Misskey.entities.GalleryPost[] | null>(null);

	useEffect(() => {
		let cancelled = false;
		void pakkiApi<Misskey.entities.GalleryPost[]>('users/gallery/posts', { userId, limit: 20 })
			.then((res) => { if (!cancelled) setPosts(Array.isArray(res) ? res : []); })
			.catch(() => { if (!cancelled) setPosts([]); });
		return () => { cancelled = true; };
	}, [userId]);

	if (posts == null) return <div className={styles.centerBox}><Spinner size="md" inline /></div>;
	if (posts.length === 0) return <div className={styles.centerBox}><span>{i18n.ts.nothing}</span></div>;
	return (
		<div className={styles.galleryGrid}>
			{posts.map((post) => {
				const first = post.files?.[0];
				return (
					<div
						key={post.id}
						className={styles.galleryCard}
						onClick={() => navigateTo(`/gallery/${post.id}`)}
					>
						<div className={styles.galleryThumbWrap}>
							{first ? (
								first.type.startsWith('video/') ? (
									<video
										src={first.url}
										poster={first.thumbnailUrl ?? undefined}
										controls
										preload="metadata"
										className={cx(styles.galleryThumbImg, post.isSensitive && styles.galleryBlur)}
										onClick={(ev) => ev.stopPropagation()}
									/>
								) : first.type.startsWith('audio/') ? (
									<div className={styles.centerBox} style={{ height: '100%', padding: '12px' }} onClick={(ev) => ev.stopPropagation()}>
										<Icon name="music" size={24} />
										<audio src={first.url} controls style={{ width: '100%' }} />
									</div>
								) : first.type.startsWith('image/') ? (
									<img
										src={first.thumbnailUrl ?? first.url}
										alt={post.title}
										className={cx(styles.galleryThumbImg, post.isSensitive && styles.galleryBlur)}
									/>
								) : (
									<div className={styles.centerBox}><Icon name="file" size={24} /></div>
								)
							) : (
								<div className={styles.centerBox}><Icon name="photo" size={24} /></div>
							)}
						</div>
						<b>{post.title}</b>
					</div>
				);
			})}
		</div>
	);
});

export const ProfileAchievementsTab = memo(({ userId }: { userId: string }) => {
	const [items, setItems] = useState<AchievementItem[] | null>(null);

	useEffect(() => {
		let cancelled = false;
		void pakkiApi<AchievementItem[]>('users/achievements', { userId })
			.then((res) => { if (!cancelled) setItems(Array.isArray(res) ? res : []); })
			.catch(() => { if (!cancelled) setItems([]); });
		return () => { cancelled = true; };
	}, [userId]);

	if (items == null) return <div className={styles.centerBox}><Spinner size="md" inline /></div>;
	if (items.length === 0) return <div className={styles.centerBox}><span>{i18n.ts.nothing}</span></div>;

	const typesMap = (i18n.ts._achievements?._types ?? {}) as Record<string, { title?: string; description?: string }>;

	return (
		<div className={styles.stackSm}>
			{items.map((a) => {
				const info = typesMap[`_${a.name}`];
				return (
					<div key={a.name} className={styles.achieveCard}>
						<Icon name="trophy" size={24} />
						<div style={{ flex: 1, minWidth: 0 }}>
							<div style={{ fontWeight: 700 }}>{info?.title ?? a.name}</div>
							{info?.description && (
								<div style={{ fontSize: '0.84rem', color: 'var(--pakki-fg-muted)' }}>{info.description}</div>
							)}
						</div>
						<span className={styles.badgePill}>
							<TimeText time={a.unlockedAt} />
						</span>
					</div>
				);
			})}
		</div>
	);
});

export const ProfileFollowTab = memo(({ userId, kind }: { userId: string; kind: 'following' | 'followers' }) => {
	const [edges, setEdges] = useState<FollowEdge[] | null>(null);
	const [loadingMore, setLoadingMore] = useState(false);
	const [hasMore, setHasMore] = useState(false);

	const endpoint = kind === 'following' ? 'users/following' : 'users/followers';

	const loadInitial = useCallback(async () => {
		const res = await pakkiApi<FollowEdge[]>(endpoint, { userId, limit: 30 }).catch(() => []);
		const list = Array.isArray(res) ? res : [];
		setEdges(list);
		setHasMore(list.length >= 30);
	}, [endpoint, userId]);

	useEffect(() => {
		setEdges(null);
		void loadInitial();
	}, [loadInitial]);

	const loadMore = async () => {
		const tail = edges?.at(-1);
		if (!tail || loadingMore || !hasMore) return;
		setLoadingMore(true);
		try {
			const res = await pakkiApi<FollowEdge[]>(endpoint, { userId, limit: 30, untilId: tail.id });
			const list = Array.isArray(res) ? res : [];
			setEdges((prev) => {
				if (!prev) return list;
				const seen = new Set(prev.map((x) => x.id));
				return [...prev, ...list.filter((x) => !seen.has(x.id))];
			});
			setHasMore(list.length >= 30);
		} finally {
			setLoadingMore(false);
		}
	};

	if (edges == null) return <div className={styles.centerBox}><Spinner size="md" inline /></div>;
	const users = edges
		.map((e) => (kind === 'following' ? e.followee : e.follower))
		.filter((u): u is Misskey.entities.UserDetailed => u != null);

	if (users.length === 0) return <div className={styles.centerBox}><span>{i18n.ts.noUsers}</span></div>;
	return (
		<div className={styles.stack}>
			<div className={cardStyles.userGrid}>
				{users.map((u) => <UserInfoCard key={u.id} user={u} />)}
			</div>
			{hasMore && (
				<div className={styles.centerBox}>
					<Button variant="tonal" loading={loadingMore} onClick={() => void loadMore()}>
						{i18n.ts.loadMore}
					</Button>
				</div>
			)}
		</div>
	);
});
