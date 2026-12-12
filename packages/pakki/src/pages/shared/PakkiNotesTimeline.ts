/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Misskey from 'misskey-js';
import { isPakkiNoteDeleted, subscribePakkiNoteDeleted } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiNote } from '../../note/PakkiNote.js';
import { PakkiThreadCard } from '../../note/PakkiThreadCard.js';
import { invalidatePakkiThreadConversationNote } from '../../note/pakki-note-actions.js';
import { Fragment, cx, h } from '../../shell/h.js';
import { buildTimelineThreadEntries } from '../../timeline/timeline-thread.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPullToRefresh } from '../../ui/PakkiPullToRefresh.js';
import { PakkiVirtualList } from '../../ui/PakkiVirtualList.js';
import { getPakkiScrollContainer } from '../../ui/shared-gesture-state.js';
import { PakkiDateSeparator } from './PakkiDateSeparator.js';
import { PakkiPaginationControl } from './PakkiPaginationControl.js';
import { PakkiResult } from './PakkiResult.js';
import { computeDateSeparatorPair } from './use-pakki-paginator.js';
import { usePakkiTimelineMotion } from './use-pakki-timeline-motion.js';
import styles from './pakki-pages-shared.module.scss';
import type { PakkiPaginatorHandle } from './use-pakki-paginator.js';
import type { PakkiTimelineEntry } from '../../timeline/timeline-thread.js';
import type { PakkiVirtualListProps } from '../../ui/PakkiVirtualList.js';

const INFINITE_SCROLL_THROTTLE_MS = 500;

export function isPakkiTimelineItemDeleted(item: Misskey.entities.Note, deleted = isPakkiNoteDeleted): boolean {
	return deleted(item.id) || (Misskey.note.isPureRenote(item) && deleted(item.renoteId));
}

export type PakkiNotesTimelineProps = {
	paginator: PakkiPaginatorHandle<Misskey.entities.Note>;
	listSnapshot?: PakkiVirtualListProps['snapshotRef'];
	live?: boolean;
	postedId?: string;
	withControl?: boolean;
	canSearch?: boolean;
	pullToRefresh?: boolean;
	direction?: 'down' | 'up';
	noGap?: boolean;
	forceDisableInfiniteScroll?: boolean;
	suspended?: boolean;
	emptyText?: string;
	groupThreads?: boolean;
	className?: string;
};

export function PakkiNotesTimeline({
	paginator,
	listSnapshot,
	live = false,
	postedId,
	withControl = true,
	canSearch = false,
	pullToRefresh = true,
	direction = 'down',
	noGap = false,
	forceDisableInfiniteScroll = false,
	suspended = false,
	emptyText,
	groupThreads,
	className,
}: PakkiNotesTimelineProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const isPakkiUi = snapshot ? snapshot.uiMode === 'pakki' : true;
	const shouldGroupThreads = groupThreads ?? isPakkiUi;
	const pullToRefreshEnabled = pullToRefresh && (snapshot?.enablePullToRefresh ?? true);
	const infiniteScrollEnabled = !suspended && !forceDisableInfiniteScroll && (snapshot?.enableInfiniteScroll ?? true);

	const [pullRefreshing, setPullRefreshing] = useState(false);
	const sentinelRef = useRef<HTMLDivElement | null>(null);
	const lastInfiniteTriggerAtRef = useRef<number | null>(null);
	const throttleTimerRef = useRef<number | null>(null);
	const isIntersectingRef = useRef(false);

	const paginatorRef = useRef(paginator);
	paginatorRef.current = paginator;

	const entries = useMemo<PakkiTimelineEntry<Misskey.entities.Note>[]>(() => (
		shouldGroupThreads
			? buildTimelineThreadEntries(paginator.items)
			: paginator.items.map((note) => ({ id: note.id, note, threadTree: null }))
	), [paginator.items, shouldGroupThreads]);

	const { rootRef: timelineRef, captureRemoval } = usePakkiTimelineMotion(entries,
		isPakkiUi && !!snapshot?.animation && !suspended && !paginator.fetching && !paginator.error,
		live && paginator.order === 'newest', postedId);

	useEffect(() => {
		const removeMatching = (matches: (item: Misskey.entities.Note) => boolean) => {
			const current = paginatorRef.current;
			for (const item of current.items) {
				if (matches(item)) captureRemoval(item.id, current.items);
			}
			current.removeWhere(matches);
		};
		const handleDeleted = (noteId: string) => {
			invalidatePakkiThreadConversationNote(noteId);
			const deleted = (id: string) => id === noteId;
			removeMatching(item => isPakkiTimelineItemDeleted(item, deleted));
		};
		const handleUnrenoted = ({ noteId, userId }: { noteId: string; userId: string }) => {
			removeMatching(item => item.userId === userId && item.renoteId === noteId && Misskey.note.isPureRenote(item));
		};

		const unsubGlobalDeleted = bridge?.actions.subscribeGlobalEvent?.('noteDeleted', handleDeleted);
		const unsubGlobalUnrenoted = bridge?.actions.subscribeGlobalEvent?.('noteUnrenoted', handleUnrenoted);
		const unsubStoreDeleted = subscribePakkiNoteDeleted(handleDeleted);

		return () => {
			unsubGlobalDeleted?.();
			unsubGlobalUnrenoted?.();
			unsubStoreDeleted();
		};
	}, [bridge, captureRemoval]);

	const moreVisible = direction === 'up'
		? (paginator.order === 'oldest' ? paginator.canFetchOlder : paginator.canFetchNewer)
		: (paginator.order === 'oldest' ? paginator.canFetchNewer : paginator.canFetchOlder);

	const loadMore = useCallback(() => {
		const current = paginatorRef.current;
		if (direction === 'up') {
			return current.order === 'oldest' ? current.fetchOlder() : current.fetchNewer();
		}
		return current.order === 'oldest' ? current.fetchNewer() : current.fetchOlder();
	}, [direction]);

	const triggerThrottledLoadMore = useCallback(() => {
		if (!infiniteScrollEnabled || !moreVisible || paginatorRef.current.fetching || paginatorRef.current.moreFetching) {
			return;
		}
		const now = Date.now();
		const last = lastInfiniteTriggerAtRef.current;
		const elapsed = last == null ? INFINITE_SCROLL_THROTTLE_MS : now - last;
		if (elapsed >= INFINITE_SCROLL_THROTTLE_MS) {
			lastInfiniteTriggerAtRef.current = now;
			void loadMore();
			return;
		}
		if (throttleTimerRef.current == null && typeof window !== 'undefined') {
			throttleTimerRef.current = window.setTimeout(() => {
				throttleTimerRef.current = null;
				if (!isIntersectingRef.current) return;
				if (!infiniteScrollEnabled || paginatorRef.current.fetching || paginatorRef.current.moreFetching) return;
				lastInfiniteTriggerAtRef.current = Date.now();
				void loadMore();
			}, INFINITE_SCROLL_THROTTLE_MS - elapsed);
		}
	}, [infiniteScrollEnabled, loadMore, moreVisible]);

	useEffect(() => {
		const sentinelEl = sentinelRef.current;
		if (!sentinelEl || !infiniteScrollEnabled || !moreVisible || paginator.fetching || paginator.moreFetching) {
			isIntersectingRef.current = false;
			if (throttleTimerRef.current != null && typeof window !== 'undefined') {
				window.clearTimeout(throttleTimerRef.current);
				throttleTimerRef.current = null;
			}
			return undefined;
		}
		if (typeof window === 'undefined' || typeof window.IntersectionObserver !== 'function') {
			return undefined;
		}

		const observer = new window.IntersectionObserver((observed) => {
			const intersecting = observed.some((entry) => entry.isIntersecting);
			isIntersectingRef.current = intersecting;
			if (intersecting) {
				triggerThrottledLoadMore();
			} else if (throttleTimerRef.current != null) {
				window.clearTimeout(throttleTimerRef.current);
				throttleTimerRef.current = null;
			}
		}, {
			root: getPakkiScrollContainer(sentinelEl),
		});

		observer.observe(sentinelEl);
		return () => {
			isIntersectingRef.current = false;
			observer.disconnect();
			if (throttleTimerRef.current != null) {
				window.clearTimeout(throttleTimerRef.current);
				throttleTimerRef.current = null;
			}
		};
	}, [entries.length, infiniteScrollEnabled, moreVisible, paginator.fetching, paginator.moreFetching, triggerThrottledLoadMore]);

	const handlePullRefresh = useCallback(async () => {
		setPullRefreshing(true);
		try {
			await paginatorRef.current.reload();
		} finally {
			setPullRefreshing(false);
		}
	}, []);

	const renderMoreControl = () => {
		if (!moreVisible || suspended) return null;
		if (paginator.moreFetching) {
			return h('div', { className: styles.timelineMoreWrap }, h(PakkiLoading));
		}
		return h('div', {
			ref: sentinelRef,
			className: styles.timelineMoreWrap,
			'data-pakki-infinite-sentinel': 'true',
		},
		h(PakkiButton, {
			primary: true,
			rounded: true,
			className: styles.timelineMoreButton,
			onClick: () => {
				void loadMore();
			},
		}, pakkiI18n.ts.loadMore),
		);
	};

	const renderTimelineBody = () => {
		if (suspended && (paginator.fetching || paginator.error || entries.length === 0)) return null;
		if (paginator.fetching && !pullRefreshing) {
			return h(PakkiLoading);
		}
		if (paginator.fetching) {
			return h('div', { 'data-pakki-pull-refreshing': 'true' });
		}
		if (paginator.error) {
			return h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => {
						void paginator.init();
					},
				}, pakkiI18n.ts.retry),
			);
		}
		if (entries.length === 0) {
			return h(PakkiResult, {
				type: 'empty',
				emptyIcon: 'notes',
				text: emptyText ?? pakkiI18n.ts.noNotes,
			});
		}

		const virtualList = h(PakkiVirtualList<PakkiTimelineEntry<Misskey.entities.Note>>, {
			items: entries,
			snapshotRef: listSnapshot,
			suspended,
			reversed: direction === 'up',
			gap: isPakkiUi && !noGap ? 12 : 0,
			className: cx(styles.timelineRoot, noGap && styles.timelineRootNoGap),
			renderItem: (entry, index) => {
				const prevEntry = index > 0 ? entries[index - 1] : null;
				const sep = prevEntry
					? computeDateSeparatorPair(prevEntry.note.createdAt, entry.note.createdAt)
					: null;

				const card = entry.threadTree
					? h(PakkiThreadCard, { tree: entry.threadTree })
					: h(PakkiNote, {
						note: entry.note,
						withHardMute: true,
						className: styles.timelineNote,
					});

				if (!sep) return card;

				return h('div', {
					className: cx(!noGap ? styles.timelineSepGroup : styles.timelineSepGroupNoGap),
					'data-scroll-anchor': entry.id,
				},
				h(PakkiDateSeparator, {
					prevText: sep.prevText,
					nextText: sep.nextText,
				}),
				card,
				);
			},
		});

		return h(Fragment, null,
			direction === 'up' && renderMoreControl(),
			virtualList,
			direction === 'down' && renderMoreControl(),
		);
	};

	const content = h('div', {
		ref: timelineRef,
		className: cx(styles.timelinePagination, className),
		'data-pakki-notes-timeline': 'true',
	},
	withControl && h(PakkiPaginationControl, { paginator, canSearch }),
	renderTimelineBody(),
	);

	if (pullToRefreshEnabled) {
		return h(PakkiPullToRefresh, { refresher: handlePullRefresh }, content);
	}
	return content;
}
