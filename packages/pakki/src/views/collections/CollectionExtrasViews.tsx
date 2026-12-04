/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, showToast } from '@/core/overlay.js';
import { SwipeableView } from '@/motion/gestures.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { NoteCard } from '@/note/NoteCard.js';
import { Avatar, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Spinner, Tabs } from '@/ui/index.js';
import styles from '@/views/collections/collections.module.scss';
import { PageWithHeader } from '@/views/PageWithHeader.js';
import cardStyles from '@/views/user-cards.module.scss';

type FavoriteRecord = {
	id: string;
	createdAt: string;
	noteId: string;
	note: Misskey.entities.Note;
};

type FollowRequestRecord = {
	id: string;
	follower: Misskey.entities.UserDetailed;
	followee: Misskey.entities.UserDetailed;
};

export const FavoritesView = memo(() => {
	const [records, setRecords] = useState<FavoriteRecord[] | null>(null);
	const [loadingMore, setLoadingMore] = useState(false);
	const [hasMore, setHasMore] = useState(false);

	const loadInitial = useCallback(async (opts?: { silent?: boolean }) => {
		try {
			const res = await pakkiApi<FavoriteRecord[]>('i/favorites', { limit: 20 });
			const list = Array.isArray(res) ? res : [];
			setRecords(list);
			setHasMore(list.length >= 20);
		} catch {
			if (!opts?.silent) {
				setRecords([]);
				setHasMore(false);
			}
		}
	}, []);

	useEffect(() => {
		void loadInitial();
	}, [loadInitial]);

	const loadMore = async () => {
		const tail = records?.at(-1);
		if (!tail || loadingMore || !hasMore) return;
		setLoadingMore(true);
		try {
			const res = await pakkiApi<FavoriteRecord[]>('i/favorites', { limit: 20, untilId: tail.id });
			const list = Array.isArray(res) ? res : [];
			setRecords((prev) => {
				if (!prev) return list;
				const seen = new Set(prev.map((x) => x.id));
				return [...prev, ...list.filter((x) => !seen.has(x.id))];
			});
			setHasMore(list.length >= 20);
		} finally {
			setLoadingMore(false);
		}
	};

	const unfavorite = async (rec: FavoriteRecord) => {
		const ok = await confirmDialog(i18n.ts.unfavorite);
		if (!ok) return;
		await pakkiApi('notes/favorites/delete', { noteId: rec.note.id });
		setRecords((prev) => prev?.filter((x) => x.id !== rec.id) ?? null);
		showToast(i18n.ts.done);
	};

	return (
		<PageWithHeader title={i18n.ts.favorites} icon="bookmarks">
			<PullToRefresh onRefresh={() => loadInitial({ silent: true })}>
				<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
					{records == null ? (
						<div className={styles.centerBox}><Spinner size="md" inline /></div>
					) : records.length === 0 ? (
						<div className={styles.centerBox}>
							<Icon name="bookmarks" size={28} />
							<span>{i18n.ts.noNotes}</span>
						</div>
					) : (
						<div className={styles.stack}>
							{records.map((rec) => (
								<div key={rec.id} className={styles.stackSm}>
									<NoteCard note={rec.note} />
									<div className={styles.rowBetween}>
										<span />
										<Button size="sm" variant="ghost" icon="star-off" onClick={() => void unfavorite(rec)}>
											{i18n.ts.unfavorite}
										</Button>
									</div>
								</div>
							))}
							{hasMore && (
								<div className={styles.centerBox}>
									<Button variant="tonal" loading={loadingMore} onClick={() => void loadMore()}>
										{i18n.ts.loadMore}
									</Button>
								</div>
							)}
						</div>
					)}
				</div>
			</PullToRefresh>
		</PageWithHeader>
	);
});

const FOLLOW_REQ_TABS = ['received', 'sent'] as const;

export const FollowRequestsView = memo(() => {
	const [tab, setTab] = useState<'received' | 'sent'>('received');
	const [received, setReceived] = useState<FollowRequestRecord[] | null>(null);
	const [sent, setSent] = useState<FollowRequestRecord[] | null>(null);
	const [busyId, setBusyId] = useState<string | null>(null);

	const load = useCallback(async (opts?: { silent?: boolean }) => {
		const [recRes, sentRes] = await Promise.all([
			pakkiApi<FollowRequestRecord[]>('following/requests/list', { limit: 30 }).catch(() => null),
			pakkiApi<FollowRequestRecord[]>('following/requests/sent', { limit: 30 }).catch(() => null),
		]);
		if (recRes !== null || !opts?.silent) {
			setReceived(Array.isArray(recRes) ? recRes : []);
		}
		if (sentRes !== null || !opts?.silent) {
			setSent(Array.isArray(sentRes) ? sentRes : []);
		}
	}, []);

	useEffect(() => {
		void load();
	}, [load]);

	const activeList = tab === 'received' ? received : sent;

	const handleAction = async (endpoint: string, userId: string, reqId: string) => {
		setBusyId(reqId);
		try {
			await pakkiApi(endpoint, { userId });
			showToast(i18n.ts.done);
			await load();
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setBusyId(null);
		}
	};

	return (
		<PageWithHeader title={i18n.ts.followRequests} icon="user-plus">
			<PullToRefresh onRefresh={() => load({ silent: true })}>
				<div className="_spacer" style={{ '--MI_SPACER-w': '700px' } as CSSProperties}>
					<div className={styles.stack}>
						<Tabs
							value={tab}
							onChange={setTab}
							items={[
								{
									key: 'received',
									label: tr(i18n.ts._followRequest?.recieved, 'Received'),
									icon: 'user-plus',
									badge: received?.length,
								},
								{
									key: 'sent',
									label: tr(i18n.ts._followRequest?.sent, 'Sent'),
									icon: 'send',
									badge: sent?.length,
								},
							]}
						/>
						<SwipeableView tabs={FOLLOW_REQ_TABS} activeTab={tab} onChangeTab={setTab}>
							{activeList == null ? (
								<div className={styles.centerBox}><Spinner size="md" inline /></div>
							) : activeList.length === 0 ? (
								<div className={styles.centerBox}>
									<Icon name="user-check" size={28} />
									<span>{tr(i18n.ts.noFollowRequests, i18n.ts.nothing)}</span>
								</div>
							) : (
								<div className={styles.stackSm}>
									{activeList.map((r) => {
										const targetUser = tab === 'received' ? r.follower : r.followee;
										const busy = busyId === r.id;
										return (
											<div key={r.id} className={cx(styles.panelCard, styles.row)}>
												<Avatar user={targetUser} link indicator className={cardStyles.userMiniAvatar} />
												<div style={{ flex: 1, minWidth: 0 }}>
													<div style={{ fontWeight: 700 }}>
														<UserNameText user={targetUser} />
													</div>
													<div className={styles.fileMeta}>
														@{targetUser.username}{targetUser.host ? `@${targetUser.host}` : ''}
													</div>
												</div>
												{tab === 'received' ? (
													<div className={styles.row}>
														<Button
															size="sm"
															variant="primary"
															icon="check"
															loading={busy}
															onClick={() => void handleAction('following/requests/accept', targetUser.id, r.id)}
														>
															{i18n.ts.accept}
														</Button>
														<Button
															size="sm"
															variant="danger"
															icon="x"
															loading={busy}
															onClick={() => void handleAction('following/requests/reject', targetUser.id, r.id)}
														>
															{i18n.ts.reject}
														</Button>
													</div>
												) : (
													<Button
														size="sm"
														variant="danger"
														icon="x"
														loading={busy}
														onClick={() => void handleAction('following/requests/cancel', targetUser.id, r.id)}
													>
														{i18n.ts.cancel}
													</Button>
												)}
											</div>
										);
									})}
								</div>
							)}
						</SwipeableView>
					</div>
				</div>
			</PullToRefresh>
		</PageWithHeader>
	);
});
