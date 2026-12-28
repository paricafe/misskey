/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import * as Misskey from 'misskey-js';
import { runTimelineRetry } from '@@/js/telemetry/flows.js';
import { isPakkiTimelineItemDeleted, subscribePakkiNoteDeleted } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, usePakkiSnapshotField } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiNote } from '../../note/PakkiNote.js';
import { PakkiThreadCard } from '../../note/PakkiThreadCard.js';
import { usePakkiNoteContext } from '../../note/note-context.js';
import { checkPakkiNoteWordMute, invalidatePakkiThreadConversationNote } from '../../note/pakki-note-actions.js';
import { Fragment, cx, h } from '../../shell/h.js';
import { buildTimelineThreadEntries } from '../../timeline/timeline-thread.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPullToRefresh } from '../../ui/PakkiPullToRefresh.js';
import { PakkiSyncErrorBanner } from '../../ui/PakkiSyncErrorBanner.js';
import { getPakkiScrollContainer } from '../../ui/shared-gesture-state.js';
import { PakkiVirtualList } from '../../ui/PakkiVirtualList.js';
import { PakkiDateSeparator } from './PakkiDateSeparator.js';
import { PakkiLoadMoreSentinel } from './PakkiLoadMoreSentinel.js';
import { PakkiPaginationControl } from './PakkiPaginationControl.js';
import { PakkiResult } from './PakkiResult.js';
import { computeDateSeparatorPair } from './use-pakki-paginator.js';
import { usePakkiTimelineMotion } from './use-pakki-timeline-motion.js';
import styles from './pakki-pages-shared.module.scss';
import type { ScrollAxis } from '@@/js/dom-scroll-anchor.js';
import type { PakkiPaginatorHandle } from './use-pakki-paginator.js';
import type { PakkiTimelineEntry } from '../../timeline/timeline-thread.js';
import type { PakkiVirtualListProps } from '../../ui/PakkiVirtualList.js';

export type PakkiNotesTimelineProps = {
	paginator: PakkiPaginatorHandle<Misskey.entities.Note>;
	listSnapshot?: PakkiVirtualListProps['snapshotRef'];
	live?: boolean;
	postedId?: string;
	withControl?: boolean;
	canSearch?: boolean;
	pullToRefresh?: boolean;
	direction?: 'down' | 'up';
	scrollAxis?: ScrollAxis;
	noGap?: boolean;
	forceDisableInfiniteScroll?: boolean;
	suspended?: boolean;
	disableMotion?: boolean;
	emptyText?: string;
	groupThreads?: boolean;
	retryingSync?: boolean;
	onRetrySync?: () => Promise<void> | void;
	className?: string;
};

const TimelineRow = memo(({ note, threadTree, previousCreatedAt, noGap }: Pick<PakkiTimelineEntry, 'note' | 'threadTree'> & {
	previousCreatedAt?: string;
	noGap: boolean;
}) => {
	const card = threadTree
		? h(PakkiThreadCard, { tree: threadTree })
		: h(PakkiNote, { note, withHardMute: true, className: styles.timelineNote });
	const sep = computeDateSeparatorPair(previousCreatedAt, note.createdAt);
	if (!sep) return card;

	return h('div', {
		className: noGap ? styles.timelineSepGroupNoGap : styles.timelineSepGroup,
	},
	h(PakkiDateSeparator, { prevText: sep.prevText, nextText: sep.nextText }),
	card,
	);
});

const EMPTY_TIMELINE_ENTRIES: PakkiTimelineEntry<Misskey.entities.Note>[] = [];

export function PakkiNotesTimeline({
	paginator,
	listSnapshot,
	live = false,
	postedId,
	withControl = true,
	canSearch = false,
	pullToRefresh = true,
	direction = 'down',
	scrollAxis = 'normal',
	noGap = false,
	forceDisableInfiniteScroll = false,
	suspended = false,
	disableMotion = false,
	emptyText,
	groupThreads,
	retryingSync,
	onRetrySync,
	className,
}: PakkiNotesTimelineProps) {
	const bridge = useOptionalPakkiBridge();
	const noteCtx = usePakkiNoteContext();
	const uiMode = usePakkiSnapshotField('uiMode');
	const snapshotPullToRefresh = usePakkiSnapshotField('enablePullToRefresh');
	const snapshotInfiniteScroll = usePakkiSnapshotField('enableInfiniteScroll');
	const snapshotAnimation = usePakkiSnapshotField('animation');

	const isPakkiUi = uiMode ? uiMode === 'pakki' : true;
	const shouldGroupThreads = groupThreads ?? isPakkiUi;
	const pullToRefreshEnabled = pullToRefresh && (snapshotPullToRefresh ?? true);
	const infiniteScrollEnabled = !suspended && !forceDisableInfiniteScroll && (snapshotInfiniteScroll ?? true);

	const paginatorRef = useRef(paginator);
	paginatorRef.current = paginator;
	const prevEntriesRef = useRef<PakkiTimelineEntry<Misskey.entities.Note>[]>(EMPTY_TIMELINE_ENTRIES);

	const entries = useMemo<PakkiTimelineEntry<Misskey.entities.Note>[]>(() => {
		if (suspended) {
			if (paginator.items.length === 0) {
				prevEntriesRef.current = EMPTY_TIMELINE_ENTRIES;
				return EMPTY_TIMELINE_ENTRIES;
			}
			return prevEntriesRef.current;
		}
		const me = noteCtx?.currentUser;
		const hardWords = noteCtx?.hardMutedWords;
		const visibleItems = me && hardWords && hardWords.length > 0
			? paginator.items.filter((note) => {
				const appear = Misskey.note.isPureRenote(note) && note.renote != null ? note.renote : note;
				return !checkPakkiNoteWordMute(appear, me, hardWords);
			})
			: paginator.items;
		const computed = shouldGroupThreads
			? buildTimelineThreadEntries(visibleItems, prevEntriesRef.current)
			: visibleItems.map((note) => ({ id: note.id, note, threadTree: null }));
		prevEntriesRef.current = computed;
		return computed;
	}, [noteCtx?.currentUser, noteCtx?.hardMutedWords, paginator.items, shouldGroupThreads, suspended]);

	const { rootRef: timelineRef, captureRemoval } = usePakkiTimelineMotion(entries,
		isPakkiUi && !!snapshotAnimation && !suspended && !disableMotion && !paginator.fetching && !paginator.error,
		paginator.order === 'newest', postedId);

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

	const handlePullRefresh = useCallback(async () => {
		const page = paginatorRef.current;
		if (!live || page.error || page.order !== 'newest' || page.initialDate != null || !page.items.length) {
			return page.reload({ keepItems: true });
		}
		const root = timelineRef.current;
		const scroller = getPakkiScrollContainer(root);
		const reading = () => !root?.isConnected || root.closest('[inert]') != null || (scroller?.scrollTop ?? window.scrollY) > 0;
		await page.fetchNewer({ catchUp: true, fromVisible: true, toQueue: reading });
		if (!reading()) page.releaseQueue(false);
	}, [live]);

	const renderTimelineBody = () => {
		if (suspended && (paginator.fetching || paginator.error || entries.length === 0)) return null;
		if (paginator.fetching) {
			return h(PakkiLoading);
		}
		if (paginator.error) {
			return h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => {
						runTimelineRetry(paginator.timelineTelemetry, () => paginator.init());
					},
				}, pakkiI18n.ts.retry),
			);
		}
		const isLoadingNewer = direction === 'up' ? paginator.order === 'newest' : paginator.order === 'oldest';
		const canContinuePaging = paginator.items.length > 0
			&& (isLoadingNewer ? paginator.canFetchNewer : paginator.canFetchOlder);
		if (entries.length === 0 && !canContinuePaging) {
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
			reversed: scrollAxis === 'column-reverse',
			anchorAtOrigin: direction === 'up',
			gap: isPakkiUi && !noGap ? 12 : 0,
			className: cx(styles.timelineRoot, noGap && styles.timelineRootNoGap),
			renderItem: (entry, index) => h(TimelineRow, {
				note: entry.note,
				threadTree: entry.threadTree,
				previousCreatedAt: entries[index - 1]?.note.createdAt,
				noGap,
			}),
		});

		const moreControlError = isLoadingNewer ? paginator.fetchNewerError : paginator.fetchOlderError;
		const moreControl = !suspended && h(PakkiLoadMoreSentinel, {
			paginator: direction === 'down' && paginator.order === 'newest' && paginator.fetchingOlder != null
				? { ...paginator, moreFetching: paginator.fetchingOlder } : paginator,
			newer: isLoadingNewer,
			automatic: infiniteScrollEnabled && !paginator.syncError && !moreControlError,
			throttled: true,
			lead: 260,
			className: styles.timelineMoreWrap,
			buttonClassName: styles.timelineMoreButton,
		});

		const syncErrorBanner = !suspended && paginator.syncError != null && h(PakkiSyncErrorBanner, {
			kind: paginator.syncError,
			retrying: retryingSync ?? Boolean(paginator.moreFetching),
			onRetry: () => runTimelineRetry(paginator.timelineTelemetry, onRetrySync ?? (() => {
				return paginator.reload({ keepItems: true });
			})),
			className: styles.timelineSyncError,
		});
		const tailErrorBanner = !suspended && moreControlError != null && canContinuePaging && h(PakkiSyncErrorBanner, {
			kind: moreControlError,
			showRetry: false,
			className: styles.timelineSyncError,
		});

		const upwardNewer = paginator.order === 'newest';
		const canFetchUpward = upwardNewer ? paginator.canFetchNewer : paginator.canFetchOlder;
		const topMoreError = upwardNewer ? paginator.fetchNewerError : paginator.fetchOlderError;
		const showTopMore = (!live || Boolean(paginator.hasTrimmedHead)) && direction === 'down' && !suspended && canFetchUpward;
		const topMoreErrorBanner = showTopMore && topMoreError != null && h(PakkiSyncErrorBanner, {
			kind: topMoreError,
			showRetry: false,
			className: styles.timelineSyncError,
		});
		const topMoreControl = showTopMore && h(PakkiLoadMoreSentinel, {
			paginator,
			newer: upwardNewer,
			automatic: false,
			throttled: true,
			className: styles.timelineMoreWrap,
			buttonClassName: styles.timelineMoreButton,
		});

		return h(Fragment, null,
			syncErrorBanner,
			direction === 'up' && tailErrorBanner,
			direction === 'up' && moreControl,
			topMoreErrorBanner,
			topMoreControl,
			virtualList,
			direction === 'down' && !suspended && h('div', { className: styles.timelineTail }, tailErrorBanner, moreControl),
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
