/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '@/core/api.js';
import { ingestNotes, subscribeNoteDeleted, subscribeNoteUnrenoted } from '@/core/entity-store.js';
import { i18n } from '@/core/i18n.js';
import { usePref } from '@/core/preferences.js';
import { getShellScrollElement } from '@/core/router.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { NoteCard } from '@/note/NoteCard.js';
import { ReactionIcon } from '@/note/NoteReactions.js';
import { Avatar, TimeText } from '@/note/Primitives.js';
import { ThreadCard } from '@/note/ThreadCard.js';
import { cx } from '@/shell/h.js';
import { getSeparatorInfo, isSeparatorNeeded } from '@/timeline/date-separator.js';
import { buildTimelineThreadEntries } from '@/timeline/timeline-thread.js';
import { Icon, Select, Spinner } from '@/ui/index.js';
import headerStyles from '@/views/page-header.module.scss';
import styles from '@/views/shared-feed.module.scss';

function isPureRenoteOf(n: Misskey.entities.Note, targetNoteId: string, userId: string): boolean {
	return n.userId === userId && n.renoteId === targetNoteId && n.replyId == null && n.cw == null && !n.text && !(n.files?.length) && !n.poll;
}

export const PaginatedNoteFeed = memo(({
	endpoint,
	params = {},
	limit = 10,
	offsetMode = false,
	withControl = false,
	direction = 'down',
	initialId,
	initialDirection,
	emptyText,
}: {
	endpoint: string;
	params?: Record<string, unknown>;
	limit?: number;
	offsetMode?: boolean;
	withControl?: boolean;
	direction?: 'up' | 'down';
	initialId?: string;
	initialDirection?: 'newer' | 'older';
	emptyText?: string;
}) => {
	const [order, setOrder] = useState<'newest' | 'oldest'>(initialDirection === 'newer' ? 'oldest' : 'newest');
	const [dateOpen, setDateOpen] = useState(false);
	const [dateTs, setDateTs] = useState<number | null>(null);
	const [items, setItems] = useState<Misskey.entities.Note[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);
	const [canLoadMore, setCanLoadMore] = useState(false);
	const [error, setError] = useState(false);

	const paramsKey = JSON.stringify(params);
	const itemsRef = useRef(items);
	itemsRef.current = items;

	const loadInitial = useCallback(async (opts?: { silent?: boolean }) => {
		if (!opts?.silent) {
			setLoading(true);
			setError(false);
		}
		try {
			const baseBody: Record<string, unknown> = { ...params, limit };
			if (initialId) {
				if (order === 'oldest') baseBody.sinceId = initialId;
				else baseBody.untilId = initialId;
			} else if (dateTs != null) {
				if (order === 'oldest') baseBody.sinceDate = dateTs;
				else baseBody.untilDate = dateTs;
			}
			const res = await pakkiApi<Misskey.entities.Note[]>(endpoint, baseBody);
			const list = Array.isArray(res) ? res : [];
			ingestNotes(list);
			setError(false);
			setItems(list);
			setCanLoadMore(list.length > 0);
		} catch {
			if (!opts?.silent) {
				setError(true);
			}
		} finally {
			setLoading(false);
		}
	}, [dateTs, endpoint, initialId, limit, order, paramsKey]);

	useEffect(() => {
		void loadInitial();
	}, [loadInitial]);

	useEffect(() => {
		const unsubDeleted = subscribeNoteDeleted((noteId) => {
			setItems((prev) => {
				const next = prev.filter((n) => n.id !== noteId);
				return next.length === prev.length ? prev : next;
			});
		});
		const unsubUnrenoted = subscribeNoteUnrenoted((targetNoteId, userId) => {
			setItems((prev) => {
				const next = prev.filter((n) => !isPureRenoteOf(n, targetNoteId, userId));
				return next.length === prev.length ? prev : next;
			});
		});
		return () => {
			unsubDeleted();
			unsubUnrenoted();
		};
	}, []);

	const loadMore = useCallback(async () => {
		if (loadingMore || !canLoadMore || itemsRef.current.length === 0) return;
		setLoadingMore(true);
		try {
			const last = itemsRef.current[itemsRef.current.length - 1];
			const body: Record<string, unknown> = { ...params, limit };
			if (offsetMode) {
				body.offset = itemsRef.current.length;
			} else if (order === 'oldest') {
				body.sinceId = last.id;
			} else {
				body.untilId = last.id;
			}
			const res = await pakkiApi<Misskey.entities.Note[]>(endpoint, body);
			const list = Array.isArray(res) ? res : [];
			if (list.length === 0) {
				setCanLoadMore(false);
				return;
			}
			ingestNotes(list);
			setItems((prev) => {
				const seen = new Set(prev.map((n) => n.id));
				const next = [...prev, ...list.filter((n) => !seen.has(n.id))];
				if (next.length === prev.length) setCanLoadMore(false);
				return next;
			});
		} finally {
			setLoadingMore(false);
		}
	}, [canLoadMore, endpoint, limit, loadingMore, offsetMode, order, paramsKey]);

	const entries = useMemo(() => buildTimelineThreadEntries(items), [items]);
	const infiniteScroll = usePref('enableInfiniteScroll');
	const sentinelRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		if (!infiniteScroll || !canLoadMore || loading || loadingMore) return;
		const el = sentinelRef.current;
		if (!el || typeof window === 'undefined' || typeof window.IntersectionObserver !== 'function') return;
		const io = new window.IntersectionObserver((observed) => {
			if (observed.some((entry) => entry.isIntersecting)) {
				void loadMore();
			}
		}, {
			root: getShellScrollElement(),
			rootMargin: '240px',
		});
		io.observe(el);
		return () => io.disconnect();
	}, [canLoadMore, infiniteScroll, loadMore, loading, loadingMore]);

	const renderMoreButton = () => (
		loadingMore ? (
			<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
		) : canLoadMore ? (
			<div ref={sentinelRef} className={headerStyles.moreCenter}>
				<button type="button" className={cx('_button', headerStyles.moreLoadBtn)} onClick={() => void loadMore()}>
					{i18n.ts.loadMore}
				</button>
			</div>
		) : null
	);

	return (
		<PullToRefresh onRefresh={() => loadInitial({ silent: true })}>
			<div>
				{withControl && (
					<div className={styles.controlRoot}>
						<div className={styles.controlRow}>
							<div className={styles.orderWrap}>
								<Select<'newest' | 'oldest'>
									value={order}
									onChange={setOrder}
									options={[
										{ value: 'newest', label: i18n.ts._order.newest, icon: 'arrows-sort' },
										{ value: 'oldest', label: i18n.ts._order.oldest, icon: 'arrows-sort' },
									]}
								/>
							</div>
							<button
								type="button"
								className={cx('_button', styles.iconBtn, dateOpen && styles.iconBtnActive)}
								aria-label={i18n.ts.dateAndTime}
								onClick={() => {
									setDateOpen((v) => !v);
									if (dateOpen) setDateTs(null);
								}}
							>
								<Icon name="calendar-clock" />
							</button>
							<button
								type="button"
								className={cx('_button', styles.iconBtn)}
								aria-label={i18n.ts.reload}
								onClick={() => void loadInitial()}
							>
								<Icon name="refresh" />
							</button>
						</div>
						{dateOpen && (
							<input
								type="date"
								className={headerStyles.pakkiInput}
								onChange={(ev) => setDateTs(ev.target.value ? new Date(ev.target.value).getTime() : null)}
							/>
						)}
					</div>
				)}

				{loading ? (
					<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
				) : error ? (
					<div className={headerStyles.moreCenter}>
						<button type="button" className={cx('_button', headerStyles.pakkiBtn)} onClick={() => void loadInitial()}>
							{i18n.ts.retry}
						</button>
					</div>
				) : entries.length === 0 ? (
					<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>
						{emptyText ?? i18n.ts.noNotes}
					</div>
				) : (
					<div className={styles.feedGaps}>
						{direction === 'up' && renderMoreButton()}
						{entries.map((entry, idx) => {
							const prevEntry = idx > 0 ? entries[idx - 1] : null;
							const sep = prevEntry && isSeparatorNeeded(prevEntry.note.createdAt, entry.note.createdAt)
								? getSeparatorInfo(prevEntry.note.createdAt, entry.note.createdAt)
								: null;
							const card = entry.threadTree
								? <ThreadCard key={entry.id} tree={entry.threadTree} />
								: <NoteCard key={entry.id} note={entry.note} withHardMute />;
							if (!sep) return card;
							return (
								<div key={entry.id} className={styles.feedGaps}>
									<div className={styles.dateDivider}>
										<span><Icon name="chevron-up" /> {sep.prevText}</span>
										<span className={styles.dateHairline} />
										<span>{sep.nextText} <Icon name="chevron-down" /></span>
									</div>
									{card}
								</div>
							);
						})}
						{direction === 'down' && renderMoreButton()}
					</div>
				)}
			</div>
		</PullToRefresh>
	);
});

export const FukidashiBubble = memo(({
	tail = 'right',
	negativeMargin = false,
	accented = false,
	fullWidth = false,
	className,
	children,
}: {
	tail?: 'left' | 'right' | 'none';
	negativeMargin?: boolean;
	accented?: boolean;
	fullWidth?: boolean;
	className?: string;
	children: ReactNode;
}) => (
	<div
		className={cx(
			styles.fukidashiRoot,
			tail === 'left' ? styles.fukidashiLeft : tail === 'right' ? styles.fukidashiRight : undefined,
			negativeMargin && styles.fukidashiNegativeMargin,
			accented && styles.fukidashiAccented,
			fullWidth && styles.fukidashiFull,
			className,
		)}
	>
		<div className={styles.fukidashiBg}>
			{tail !== 'none' && (
				<svg className={styles.fukidashiTail} viewBox="0 0 14.597 14.58">
					<g transform="translate(-173.71 -87.184)">
						<path
							d="m188.19 87.657c-1.469 2.3218-3.9315 3.8312-6.667 4.0865-2.2309-1.7379-4.9781-2.6816-7.8061-2.6815h-5.1e-4v12.702h12.702v-5.1e-4c2e-5 -1.9998-0.47213-3.9713-1.378-5.754 2.0709-1.6834 3.2732-4.2102 3.273-6.8791-6e-5 -0.49375-0.0413-0.98662-0.1235-1.4735z"
							fillRule="evenodd"
						/>
					</g>
				</svg>
			)}
			<div className={styles.fukidashiContent}>
				{children}
			</div>
		</div>
	</div>
));

type UserReactionRecord = {
	id: string;
	createdAt: string;
	type: string;
	note?: Misskey.entities.Note | null;
};

export const UserReactionsFeed = memo(({ user }: { user: Misskey.entities.UserDetailed }) => {
	const [items, setItems] = useState<UserReactionRecord[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);
	const [canLoadMore, setCanLoadMore] = useState(false);
	const [error, setError] = useState(false);

	const itemsRef = useRef(items);
	itemsRef.current = items;

	const loadInitial = useCallback(async (opts?: { silent?: boolean }) => {
		if (!opts?.silent) {
			setLoading(true);
			setError(false);
		}
		try {
			const res = await pakkiApi<UserReactionRecord[]>('users/reactions', { userId: user.id, limit: 20 });
			const valid = Array.isArray(res) ? res.filter((r) => r != null && r.note != null) : [];
			ingestNotes(valid.map((r) => r.note!));
			setError(false);
			setItems(valid);
			setCanLoadMore(Array.isArray(res) && res.length >= 20);
		} catch {
			if (!opts?.silent) {
				setError(true);
			}
		} finally {
			setLoading(false);
		}
	}, [user.id]);

	useEffect(() => {
		void loadInitial();
	}, [loadInitial]);

	useEffect(() => {
		const unsubDeleted = subscribeNoteDeleted((noteId) => {
			setItems((prev) => {
				const next = prev.filter((r) => r.note?.id !== noteId);
				return next.length === prev.length ? prev : next;
			});
		});
		const unsubUnrenoted = subscribeNoteUnrenoted((targetNoteId, userId) => {
			setItems((prev) => {
				const next = prev.filter((r) => !r.note || !isPureRenoteOf(r.note, targetNoteId, userId));
				return next.length === prev.length ? prev : next;
			});
		});
		return () => {
			unsubDeleted();
			unsubUnrenoted();
		};
	}, []);

	const loadMore = useCallback(async () => {
		if (loadingMore || !canLoadMore || itemsRef.current.length === 0) return;
		setLoadingMore(true);
		try {
			const last = itemsRef.current[itemsRef.current.length - 1];
			const res = await pakkiApi<UserReactionRecord[]>('users/reactions', {
				userId: user.id,
				limit: 20,
				untilId: last.id,
			});
			const valid = Array.isArray(res) ? res.filter((r) => r != null && r.note != null) : [];
			if (valid.length === 0) {
				setCanLoadMore(false);
				return;
			}
			ingestNotes(valid.map((r) => r.note!));
			setItems((prev) => {
				const seen = new Set(prev.map((x) => x.id));
				const next = [...prev, ...valid.filter((x) => !seen.has(x.id))];
				if (next.length === prev.length || !Array.isArray(res) || res.length < 20) {
					setCanLoadMore(false);
				}
				return next;
			});
		} finally {
			setLoadingMore(false);
		}
	}, [canLoadMore, loadingMore, user.id]);

	if (loading) {
		return <div className={headerStyles.moreCenter}><Spinner size="md" /></div>;
	}
	if (error) {
		return (
			<div className={headerStyles.moreCenter}>
				<button type="button" className={cx('_button', headerStyles.pakkiBtn)} onClick={() => void loadInitial()}>
					{i18n.ts.retry}
				</button>
			</div>
		);
	}
	if (items.length === 0) {
		return <div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>;
	}

	return (
		<PullToRefresh onRefresh={() => loadInitial({ silent: true })}>
			<div className={styles.feedGaps}>
				{items.map((item) => (
					<div key={item.id} className="_panel">
						<div className={styles.reactionHeader}>
							<Avatar user={user} className={styles.reactionAvatar} />
							<span className={styles.reactionGlyph}>
								<ReactionIcon reaction={item.type.replace(/^:([\w-]+):$/, ':$1@.:')} noStyle />
							</span>
							<span className={styles.reactionCreatedAt}><TimeText time={item.createdAt} /></span>
						</div>
						{item.note && <NoteCard note={item.note} />}
					</div>
				))}
				{loadingMore ? (
					<div className={headerStyles.moreCenter}><Spinner size="md" /></div>
				) : canLoadMore ? (
					<div className={headerStyles.moreCenter}>
						<button type="button" className={cx('_button', headerStyles.moreLoadBtn)} onClick={() => void loadMore()}>
							{i18n.ts.loadMore}
						</button>
					</div>
				) : null}
			</div>
		</PullToRefresh>
	);
});
