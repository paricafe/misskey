/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Misskey from 'misskey-js';
import { connectStreamChannel, pakkiApi } from '@/core/api.js';
import { getDirectMessageOtherIds } from '@/core/direct-message.js';
import { applyNoteUpdatedEvent, ingestNote, ingestNotes, subscribeNoteDeleted, subscribeNoteUnrenoted, type PakkiNoteUpdatedEvent } from '@/core/entity-store.js';
import { i18n } from '@/core/i18n.js';
import { getPref, getStoreVal, setStoreVal, usePref, useStoreVal } from '@/core/preferences.js';
import { navigateTo, scrollShellToTop } from '@/core/router.js';
import { getAccount, getInstance } from '@/core/session.js';
import { resolveViewportMode } from '@/core/theme.js';
import type { PakkiTimelineSrc } from '@/core/types.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { SwipeableView } from '@/motion/gestures.js';
import { NoteCard } from '@/note/NoteCard.js';
import { ThreadCard } from '@/note/ThreadCard.js';
import { buildTimelineTabs, isAvailableBasicTimeline } from '@/shell/nav-model.js';
import { resolvePakkiTimelineSrc } from '@/shell/timeline-sources.js';
import { getSeparatorInfo, isSeparatorNeeded } from '@/timeline/date-separator.js';
import { invalidateThreadConversationNote } from '@/timeline/thread-conversation-cache.js';
import styles from '@/timeline/timeline.module.scss';
import { buildTimelineThreadEntries, type PakkiTimelineEntry } from '@/timeline/timeline-thread.js';
import { VirtualizedFeed } from '@/timeline/VirtualizedFeed.js';
import { Icon, Spinner } from '@/ui/index.js';

const FIRST_FETCH_LIMIT = 15;
const SECOND_FETCH_LIMIT = 30;

function isPureRenoteOf(n: Misskey.entities.Note, targetNoteId: string, userId: string): boolean {
	return n.userId === userId && n.renoteId === targetNoteId && n.replyId == null && n.cw == null && !n.text && !(n.files?.length) && !n.poll;
}

function resolveEndpoint(
	src: string,
	tl: { withRenotes: boolean; withReplies: boolean; onlyFiles: boolean },
	listId?: string,
	antennaId?: string,
): { endpoint: string; body: Record<string, unknown> } {
	const [kind] = src.split(':');
	switch (kind) {
		case 'antenna':
			return { endpoint: 'antennas/notes', body: { antennaId } };
		case 'home':
			return {
				endpoint: 'notes/timeline',
				body: { withRenotes: tl.withRenotes, withFiles: tl.onlyFiles ? true : undefined },
			};
		case 'local':
			return {
				endpoint: 'notes/local-timeline',
				body: { withRenotes: tl.withRenotes, withReplies: tl.withReplies, withFiles: tl.onlyFiles ? true : undefined },
			};
		case 'social':
			return {
				endpoint: 'notes/hybrid-timeline',
				body: { withRenotes: tl.withRenotes, withReplies: tl.withReplies, withFiles: tl.onlyFiles ? true : undefined },
			};
		case 'list':
			return {
				endpoint: 'notes/user-list-timeline',
				body: { listId, withRenotes: tl.withRenotes, withFiles: tl.onlyFiles ? true : undefined },
			};
		default:
			return {
				endpoint: 'notes/global-timeline',
				body: { withRenotes: tl.withRenotes, withFiles: tl.onlyFiles ? true : undefined },
			};
	}
}

export const TimelineView = memo(() => {
	const tlState = useStoreVal('tl');
	const disableSep = !usePref('enableInfiniteScroll');
	void disableSep;
	const enableInfiniteScroll = usePref('enableInfiniteScroll');
	const pinnedLists = usePref('pinnedUserLists');
	const pinnedAntennas = usePref('pinnedAntennas');
	const me = getAccount();
	const inst = getInstance();
	void inst;

	const rawSrc: PakkiTimelineSrc = me ? tlState.src : (isAvailableBasicTimeline('local') ? 'local' : 'global');
	const activeSrc = resolvePakkiTimelineSrc(rawSrc);
	const [kind] = activeSrc.split(':');
	const listId = activeSrc.startsWith('list:') ? activeSrc.slice('list:'.length) : undefined;
	const antennaId = activeSrc.startsWith('antenna:') ? activeSrc.slice('antenna:'.length) : undefined;
	const [isMobileViewport, setIsMobileViewport] = useState(() => (
		typeof window !== 'undefined' ? resolveViewportMode() === 'mobile' : false
	));
	const loadSeqRef = useRef(0);

	useEffect(() => {
		const onResize = () => setIsMobileViewport(resolveViewportMode() === 'mobile');
		window.addEventListener('resize', onResize, { passive: true });
		return () => window.removeEventListener('resize', onResize);
	}, []);

	const filterKey = `${activeSrc}|${tlState.filter.withRenotes ? 1 : 0}|${tlState.filter.withReplies ? 1 : 0}|${tlState.filter.onlyFiles ? 1 : 0}|${tlState.filter.withSensitive ? 1 : 0}`;

	const [items, setItems] = useState<Misskey.entities.Note[]>([]);
	const [queuedAhead, setQueuedAhead] = useState<Misskey.entities.Note[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadingOlder, setLoadingOlder] = useState(false);
	const [hasMore, setHasMore] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const atTopRef = useRef(true);
	const itemsRef = useRef(items);
	itemsRef.current = items;
	const loadingOlderRef = useRef(loadingOlder);
	loadingOlderRef.current = loadingOlder;
	const hasMoreRef = useRef(hasMore);
	hasMoreRef.current = hasMore;

	const { endpoint, body } = useMemo(
		() => resolveEndpoint(activeSrc, tlState.filter, listId, antennaId),
		[activeSrc, antennaId, listId, tlState.filter],
	);

	const loadInitial = useCallback(async (opts?: { silent?: boolean }) => {
		const seq = ++loadSeqRef.current;
		const isPullRefresh = Boolean(opts?.silent);
		loadingOlderRef.current = false;
		setLoadingOlder(false);
		if (!isPullRefresh) {
			setLoading(true);
			setError(null);
		}
		setQueuedAhead([]);
		try {
			const res = await pakkiApi<Misskey.entities.Note[]>(endpoint, { ...body, limit: FIRST_FETCH_LIMIT });
			if (seq !== loadSeqRef.current) return;
			ingestNotes(res);
			setItems(res);
			setError(null);
			setHasMore(res.length >= FIRST_FETCH_LIMIT);
		} catch (err) {
			if (seq !== loadSeqRef.current) return;
			if (!isPullRefresh || itemsRef.current.length === 0) {
				setError(err instanceof Error ? err.message : i18n.ts.somethingHappened);
			}
		} finally {
			if (seq === loadSeqRef.current) {
				setLoading(false);
			}
		}
	}, [body, endpoint]);

	const fetchOlder = useCallback(async () => {
		if (loadingOlderRef.current || !hasMoreRef.current) return;
		const tail = itemsRef.current.at(-1);
		if (!tail) return;
		const seq = loadSeqRef.current;
		loadingOlderRef.current = true;
		setLoadingOlder(true);
		try {
			const res = await pakkiApi<Misskey.entities.Note[]>(endpoint, {
				...body,
				limit: SECOND_FETCH_LIMIT,
				untilId: tail.id,
			});
			if (seq !== loadSeqRef.current) return;
			ingestNotes(res);
			setItems((prev) => {
				const seen = new Set(prev.map((n) => n.id));
				const next = res.filter((n) => !seen.has(n.id));
				return next.length > 0 ? [...prev, ...next] : prev;
			});
			setHasMore(res.length >= SECOND_FETCH_LIMIT);
		} finally {
			if (seq === loadSeqRef.current) {
				loadingOlderRef.current = false;
				setLoadingOlder(false);
			}
		}
	}, [body, endpoint]);

	useEffect(() => {
		void loadInitial();
	}, [filterKey, loadInitial]);

	useEffect(() => {
		const channelName = kind === 'home' ? 'homeTimeline'
			: kind === 'local' ? 'localTimeline'
			: kind === 'social' ? 'hybridTimeline'
			: kind === 'list' ? 'userList'
			: kind === 'antenna' ? 'antenna'
			: 'globalTimeline';
		const channelParams = kind === 'list' ? { listId } : kind === 'antenna' ? { antennaId } : {};

		const unsubChannel = connectStreamChannel(channelName, channelParams, (type, payload) => {
			if (type === 'note' && payload && typeof payload === 'object') {
				const note = ingestNote(payload as Misskey.entities.Note);
				if (!note) return;
				if (atTopRef.current) {
					setItems((prev) => (prev.some((x) => x.id === note.id) ? prev : [note, ...prev]));
				} else {
					setQueuedAhead((prev) => (prev.some((x) => x.id === note.id) ? prev : [note, ...prev]));
				}
			} else if (type === 'noteUpdated' && payload && typeof payload === 'object') {
				applyNoteUpdatedEvent(payload as PakkiNoteUpdatedEvent, me?.id);
			}
		});

		const onNotePosted = (ev: Event) => {
			const note = (ev as CustomEvent<Misskey.entities.Note | undefined>).detail;
			if (!note) return;
			ingestNote(note);
			setItems((prev) => (prev.some((x) => x.id === note.id) ? prev : [note, ...prev]));
		};
		const onReload = () => {
			void loadInitial();
		};
		const unsubDeleted = subscribeNoteDeleted((noteId) => {
			invalidateThreadConversationNote(noteId);
			setItems((prev) => {
				const next = prev.filter((n) => n.id !== noteId);
				return next.length === prev.length ? prev : next;
			});
			setQueuedAhead((prev) => {
				const next = prev.filter((n) => n.id !== noteId);
				return next.length === prev.length ? prev : next;
			});
		});
		const unsubUnrenoted = subscribeNoteUnrenoted((targetNoteId, userId) => {
			setItems((prev) => {
				const next = prev.filter((n) => !isPureRenoteOf(n, targetNoteId, userId));
				return next.length === prev.length ? prev : next;
			});
			setQueuedAhead((prev) => {
				const next = prev.filter((n) => !isPureRenoteOf(n, targetNoteId, userId));
				return next.length === prev.length ? prev : next;
			});
		});

		window.addEventListener('pakki:note-posted', onNotePosted);
		window.addEventListener('pakki:timeline-reload', onReload);
		return () => {
			unsubChannel();
			unsubDeleted();
			unsubUnrenoted();
			window.removeEventListener('pakki:note-posted', onNotePosted);
			window.removeEventListener('pakki:timeline-reload', onReload);
		};
	}, [antennaId, kind, listId, loadInitial, me?.id]);

	const releaseQueue = useCallback(() => {
		setQueuedAhead((q) => {
			if (q.length === 0) return q;
			setItems((prev) => {
				const seen = new Set(prev.map((n) => n.id));
				const fresh = q.filter((n) => !seen.has(n.id));
				return fresh.length > 0 ? [...fresh, ...prev] : prev;
			});
			return [];
		});
	}, []);

	const virtualItems = useMemo<PakkiTimelineEntry<Misskey.entities.Note>[]>(() => {
		const visible = items.filter((note) => {
			if (note.visibility !== 'specified') return true;
			return getDirectMessageOtherIds(note, me?.id ?? '').length === 0;
		});
		return buildTimelineThreadEntries(visible);
	}, [items, me?.id]);

	const swipeTabs = useMemo<PakkiTimelineSrc[]>(() => {
		const keys = buildTimelineTabs(me).map((t) => t.key);
		if (!keys.includes(activeSrc)) keys.push(activeSrc);
		return keys;
	}, [activeSrc, me, pinnedAntennas, pinnedLists]);

	const switchTimelineSrc = useCallback((next: PakkiTimelineSrc) => {
		const safeSrc = resolvePakkiTimelineSrc(next);
		const prev = getStoreVal('tl');
		const userList = safeSrc.startsWith('list:')
			? (getPref('pinnedUserLists').find((item) => item.id === safeSrc.slice('list:'.length)) ?? null)
			: prev.userList;
		setStoreVal('tl', { ...prev, src: safeSrc, userList });
	}, []);

	return (
		<div data-pakki-timeline-page="true">
			<div className={styles.spacer} data-pakki-timeline-spacer="true">
				<PullToRefresh onRefresh={() => loadInitial({ silent: true })}>
					<SwipeableView
						tabs={swipeTabs}
						activeTab={activeSrc}
						onChangeTab={switchTimelineSrc}
						overswipeStart={isMobileViewport}
					>
						{loading ? (
							<div style={{ display: 'flex', justifyContent: 'center', padding: '32px' }}>
								<Spinner size="md" />
							</div>
						) : error ? (
							<div className={styles.emptyWrap}>
								<p>{error}</p>
								<div className={styles.emptyBtns}>
									<button type="button" className={styles.emptyActionBtn} onClick={() => { void loadInitial(); }}>
										{i18n.ts.retry}
									</button>
								</div>
							</div>
						) : virtualItems.length === 0 ? (
							<div className={styles.emptyWrap}>
								<p>{me && kind === 'home' ? i18n.ts._signup.homeTimelineEmptyHint : i18n.ts.noNotes}</p>
								{me && kind === 'home' && (
									<div className={styles.emptyBtns}>
										{isAvailableBasicTimeline('local') && (
											<button type="button" className={styles.emptyActionBtn} onClick={() => switchTimelineSrc('local')}>
												{i18n.ts._signup.viewLocalTimeline}
											</button>
										)}
										<button type="button" className={styles.emptySecondaryBtn} onClick={() => navigateTo('/explore')}>
											{i18n.ts.explore}
										</button>
									</div>
								)}
							</div>
						) : (
							<div className={styles.timelineRoot}>
								{queuedAhead.length > 0 && (
									<div className={styles.newWrap}>
										<button
											type="button"
											className={styles.newButton}
											onClick={() => {
												releaseQueue();
												scrollShellToTop('smooth');
											}}
										>
											<Icon name="circle-arrow-up" /> {i18n.ts.newNote} ({queuedAhead.length})
										</button>
									</div>
								)}

								<VirtualizedFeed
									items={virtualItems}
									canLoadMore={enableInfiniteScroll && hasMore}
									onLoadMore={() => { void fetchOlder(); }}
									onAtTopChange={(atTop) => {
										atTopRef.current = atTop;
										if (atTop) releaseQueue();
									}}
									renderItem={(entry, idx) => {
										const prevEntry = idx > 0 ? virtualItems[idx - 1] : null;
										const sep = prevEntry && isSeparatorNeeded(prevEntry.note.createdAt, entry.note.createdAt)
											? getSeparatorInfo(prevEntry.note.createdAt, entry.note.createdAt)
											: null;
										const card = entry.threadTree
											? <ThreadCard tree={entry.threadTree} sensitiveAllowed={tlState.filter.withSensitive} />
											: <NoteCard note={entry.note} withHardMute sensitiveAllowed={tlState.filter.withSensitive} />;
										if (!sep) return card;
										return (
											<div>
												<div className={styles.date}>
													<span><Icon name="chevron-up" /> {sep.prevText}</span>
													<span className={styles.dateDivider} />
													<span>{sep.nextText} <Icon name="chevron-down" /></span>
												</div>
												{card}
											</div>
										);
									}}
								/>

								{loadingOlder ? (
									<div className={styles.moreLoading}>
										<Spinner size="sm" inline />
									</div>
								) : hasMore ? (
									<button type="button" className={styles.moreBtn} onClick={() => { void fetchOlder(); }}>
										{i18n.ts.loadMore}
									</button>
								) : null}
							</div>
						)}
					</SwipeableView>
				</PullToRefresh>
			</div>
		</div>
	);
});
