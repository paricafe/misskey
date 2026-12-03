/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as Misskey from 'misskey-js';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePakkiCopy, usePakkiOverlay, usePakkiPreferences, usePakkiSession } from '../../core/context.js';
import { isHiddenDirectMessage } from '../../core/direct-message.js';
import { readJson, writeJson } from '../../core/storage.js';
import { buildTimelineThreadEntries } from '../../core/timeline-thread.js';
import { QuickComposer } from '../composer/QuickComposer.js';
import { PullToRefresh } from '../motion/PullToRefresh.js';
import { formatDayDividerLabel, getDayBucketKey } from '../note/note-format.js';
import { NoteCard } from '../note/NoteCard.js';
import { ThreadCard } from './ThreadCard.js';
import styles from './timeline.module.scss';
import { TimelineTopBar } from './TimelineTopBar.js';
import type { PakkiPinnedTimelineSource } from './TimelineCustomizer.js';
import type { PakkiTimelineFilters, PakkiTimelineSource } from './TimelineTopBar.js';
import type { entities } from 'misskey-js';

const PAGE_LIMIT = 20;

const DEFAULT_FILTERS: PakkiTimelineFilters = {
	withRenotes: true,
	withReplies: true,
	withSensitive: true,
	onlyFiles: false,
};

function mergeUniqueNotes(existing: readonly entities.Note[], incoming: readonly entities.Note[], prepend = false): entities.Note[] {
	const seen = new Set<string>();
	const out: entities.Note[] = [];
	const pushIfNew = (note: entities.Note) => {
		if (seen.has(note.id)) return;
		seen.add(note.id);
		out.push(note);
	};
	if (prepend) {
		for (const item of incoming) pushIfNew(item);
		for (const item of existing) pushIfNew(item);
	} else {
		for (const item of existing) pushIfNew(item);
		for (const item of incoming) pushIfNew(item);
	}
	return out;
}

export function TimelineView(props: {
	initialSourceKey?: string;
}) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { state: prefs } = usePakkiPreferences();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();
	const signedIn = Boolean(sessionState.account);
	const myId = sessionState.account?.id ?? null;

	const [pinnedSources, setPinnedSources] = useState<PakkiPinnedTimelineSource[]>(() => {
		const raw = readJson<PakkiPinnedTimelineSource[]>('pakkiPinnedTimelineSources');
		return Array.isArray(raw) ? raw : [];
	});
	const [filters, setFilters] = useState<PakkiTimelineFilters>(() => {
		const raw = readJson<Partial<PakkiTimelineFilters>>('pakkiTimelineFilters');
		return { ...DEFAULT_FILTERS, ...(raw ?? {}) };
	});

	const availableSources = useMemo<PakkiTimelineSource[]>(() => {
		const base: PakkiTimelineSource[] = [];
		if (signedIn) {
			base.push({ key: 'home', kind: 'home', label: t('timelineHome') });
		}
		base.push({ key: 'local', kind: 'local', label: t('timelineLocal') });
		base.push({ key: 'global', kind: 'global', label: t('timelineGlobal') });
		if (signedIn) {
			for (const pin of pinnedSources) {
				base.push({
					key: `${pin.kind}:${pin.id}`,
					kind: pin.kind,
					id: pin.id,
					label: pin.title,
				});
			}
		}
		return base;
	}, [pinnedSources, signedIn, t]);

	const [sourceKey, setSourceKey] = useState<string>(() => (
		props.initialSourceKey || (signedIn ? 'home' : 'local')
	));

	const activeSource = useMemo(
		() => availableSources.find((s) => s.key === sourceKey) ?? availableSources[0],
		[availableSources, sourceKey],
	);

	useEffect(() => {
		if (activeSource && activeSource.key !== sourceKey) {
			setSourceKey(activeSource.key);
		}
	}, [activeSource, sourceKey]);

	const [notes, setNotes] = useState<entities.Note[]>([]);
	const [queuedNotes, setQueuedNotes] = useState<entities.Note[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);
	const [hasMore, setHasMore] = useState(true);
	const rootRef = useRef<HTMLDivElement | null>(null);
	const sentinelRef = useRef<HTMLDivElement | null>(null);
	const fetchGenRef = useRef(0);

	const noteMatchesClientFilters = useCallback((note: entities.Note) => {
		if (isHiddenDirectMessage(note, myId)) return false;
		if (!filters.withRenotes && Misskey.note.isPureRenote(note)) return false;
		if (!filters.withReplies && note.replyId != null && !Misskey.note.isPureRenote(note)) return false;
		if (!filters.withSensitive && (note.files ?? []).some((f) => f.isSensitive)) return false;
		if (filters.onlyFiles && (note.files ?? []).length === 0) return false;
		return true;
	}, [filters, myId]);

	const fetchPage = useCallback(async (src: PakkiTimelineSource, untilId?: string): Promise<entities.Note[]> => {
		const client = session.getClient();
		if (src.kind === 'home') {
			return client.request('notes/timeline', {
				limit: PAGE_LIMIT,
				untilId,
				withRenotes: filters.withRenotes,
				withFiles: filters.onlyFiles,
			});
		}
		if (src.kind === 'local') {
			return client.request('notes/local-timeline', {
				limit: PAGE_LIMIT,
				untilId,
				withRenotes: filters.withRenotes,
				withReplies: filters.withReplies,
				withFiles: filters.onlyFiles,
			});
		}
		if (src.kind === 'global') {
			return client.request('notes/global-timeline', {
				limit: PAGE_LIMIT,
				untilId,
				withRenotes: filters.withRenotes,
				withFiles: filters.onlyFiles,
			});
		}
		if (src.kind === 'list') {
			return client.request('notes/user-list-timeline', {
				listId: src.id,
				limit: PAGE_LIMIT,
				untilId,
				withRenotes: filters.withRenotes,
				withFiles: filters.onlyFiles,
			});
		}
		return client.request('antennas/notes', {
			antennaId: src.id,
			limit: PAGE_LIMIT,
			untilId,
		});
	}, [filters.onlyFiles, filters.withRenotes, filters.withReplies, session]);

	const reload = useCallback(async () => {
		if (!activeSource) return;
		const gen = ++fetchGenRef.current;
		setLoading(true);
		setQueuedNotes([]);
		try {
			const page = await fetchPage(activeSource);
			if (gen !== fetchGenRef.current) return;
			setNotes(page);
			setHasMore(page.length >= PAGE_LIMIT);
		} catch (err) {
			if (gen === fetchGenRef.current) {
				overlay.toast(err instanceof Error ? err.message : 'Failed to load timeline', 'error');
			}
		} finally {
			if (gen === fetchGenRef.current) setLoading(false);
		}
	}, [activeSource, fetchPage, overlay]);

	useEffect(() => {
		void reload();
	}, [reload]);

	const loadMore = useCallback(async () => {
		if (!activeSource || loading || loadingMore || !hasMore || notes.length === 0) return;
		const gen = fetchGenRef.current;
		const lastId = notes[notes.length - 1].id;
		setLoadingMore(true);
		try {
			const page = await fetchPage(activeSource, lastId);
			if (gen !== fetchGenRef.current) return;
			setNotes((prev) => mergeUniqueNotes(prev, page, false));
			setHasMore(page.length >= PAGE_LIMIT);
		} finally {
			if (gen === fetchGenRef.current) setLoadingMore(false);
		}
	}, [activeSource, fetchPage, hasMore, loading, loadingMore, notes]);

	useEffect(() => {
		const el = sentinelRef.current;
		if (!el || typeof IntersectionObserver === 'undefined') return;
		const io = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) {
				void loadMore();
			}
		}, { rootMargin: '280px' });
		io.observe(el);
		return () => io.disconnect();
	}, [loadMore]);

	useEffect(() => {
		if (!activeSource) return;
		const onNote = (incoming: entities.Note) => {
			if (!noteMatchesClientFilters(incoming)) return;
			const nearTop = typeof window !== 'undefined' ? window.scrollY < 140 : true;
			if (prefs.realtimeMode === 'realtime' && nearTop) {
				setNotes((prev) => mergeUniqueNotes(prev, [incoming], true));
			} else {
				setQueuedNotes((prev) => mergeUniqueNotes(prev, [incoming], true));
			}
		};
		const attach = (
			c: { on: (ev: 'note', cb: (n: entities.Note) => void) => void; off: (ev: 'note', cb: (n: entities.Note) => void) => void; dispose: () => void } | null,
		): (() => void) | undefined => {
			if (!c) return undefined;
			c.on('note', onNote);
			return () => {
				c.off('note', onNote);
				c.dispose();
			};
		};
		if (activeSource.kind === 'home' && signedIn) {
			return attach(session.useChannel('homeTimeline', {
				withRenotes: filters.withRenotes,
				withFiles: filters.onlyFiles,
			}));
		}
		if (activeSource.kind === 'local') {
			return attach(session.useChannel('localTimeline', {
				withRenotes: filters.withRenotes,
				withReplies: filters.withReplies,
				withFiles: filters.onlyFiles,
			}));
		}
		if (activeSource.kind === 'global') {
			return attach(session.useChannel('globalTimeline', {
				withRenotes: filters.withRenotes,
				withFiles: filters.onlyFiles,
			}));
		}
		if (activeSource.kind === 'list') {
			return attach(session.useChannel('userList', {
				listId: activeSource.id,
				withRenotes: filters.withRenotes,
				withFiles: filters.onlyFiles,
			}));
		}
		if (activeSource.kind === 'antenna') {
			return attach(session.useChannel('antenna', {
				antennaId: activeSource.id,
			}));
		}
		return undefined;
	}, [activeSource, filters.onlyFiles, filters.withRenotes, filters.withReplies, noteMatchesClientFilters, prefs.realtimeMode, session, signedIn]);

	useEffect(() => {
		if (typeof window === 'undefined') return;
		const onKeyDown = (ev: KeyboardEvent) => {
			const target = ev.target as HTMLElement | null;
			if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
			if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
			if (ev.key !== 'j' && ev.key !== 'k') return;
			const container = rootRef.current;
			if (!container) return;
			const cards = Array.from(container.querySelectorAll<HTMLElement>('[data-pakki-note-card="true"]'));
			if (cards.length === 0) return;
			const curIdx = cards.findIndex((c) => c === window.document.activeElement || c.contains(window.document.activeElement));
			const nextIdx = ev.key === 'j'
				? Math.min(cards.length - 1, curIdx + 1)
				: curIdx <= 0 ? 0 : curIdx - 1;
			ev.preventDefault();
			cards[nextIdx]?.focus();
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, []);

	const flushQueued = () => {
		if (queuedNotes.length === 0) return;
		setNotes((prev) => mergeUniqueNotes(prev, queuedNotes, true));
		setQueuedNotes([]);
		if (typeof window !== 'undefined') {
			window.scrollTo({ top: 0, behavior: 'smooth' });
		}
	};

	const visibleNotes = useMemo(
		() => notes.filter(noteMatchesClientFilters),
		[noteMatchesClientFilters, notes],
	);

	const entries = useMemo(
		() => buildTimelineThreadEntries(visibleNotes),
		[visibleNotes],
	);

	const handleChangeFilters = (next: PakkiTimelineFilters) => {
		setFilters(next);
		writeJson('pakkiTimelineFilters', next);
	};

	const handleTogglePin = (src: PakkiPinnedTimelineSource) => {
		setPinnedSources((prev) => {
			const exists = prev.some((item) => item.kind === src.kind && item.id === src.id);
			const next = exists
				? prev.filter((item) => !(item.kind === src.kind && item.id === src.id))
				: [...prev, src];
			writeJson('pakkiPinnedTimelineSources', next);
			return next;
		});
	};

	return (
		<div ref={rootRef} className={styles.timelineRoot} data-pakki-timeline-view="true">
			<TimelineTopBar
				sources={availableSources}
				activeKey={activeSource?.key ?? sourceKey}
				filters={filters}
				pinnedSources={pinnedSources}
				reloading={loading}
				signedIn={signedIn}
				onSelectSource={setSourceKey}
				onChangeFilters={handleChangeFilters}
				onTogglePinSource={handleTogglePin}
				onReload={() => { void reload(); }}
			/>

			{queuedNotes.length > 0 ? (
				<div className={styles.newNotesBannerWrap}>
					<button type="button" className={styles.newNotesPill} data-pakki-new-notes-pill="true" onClick={flushQueued}>
						<i className="ti ti-arrow-up" aria-hidden="true" />
						<span>{t('newNotesBanner')} ({queuedNotes.length})</span>
					</button>
				</div>
			) : null}

			<PullToRefresh onRefresh={reload}>
				<div className={styles.feedList} data-pakki-timeline-feed="true">
					<QuickComposer
						onSubmitted={(created) => {
							setNotes((prev) => mergeUniqueNotes(prev, [created], true));
						}}
					/>

					{loading && entries.length === 0 ? (
						<div className={styles.emptyState}>
							<span>{t('loading')}</span>
						</div>
					) : null}

					{!loading && entries.length === 0 ? (
						<div className={styles.emptyState} data-pakki-timeline-empty="true">
							<h3 className={styles.emptyTitle}>{t('emptyTimelineTitle')}</h3>
							<p>{t('emptyTimelineHint')}</p>
						</div>
					) : null}

					{entries.map((entry, idx) => {
						const curDay = getDayBucketKey(entry.note.createdAt);
						const prevDay = idx > 0 ? getDayBucketKey(entries[idx - 1].note.createdAt) : curDay;
						const showDivider = idx > 0 && curDay !== prevDay;
						return (
							<Fragment key={entry.id}>
								{showDivider ? (
									<div className={styles.dateDivider}>
										<span>{formatDayDividerLabel(entry.note.createdAt)}</span>
									</div>
								) : null}
								{entry.threadTree ? (
									<ThreadCard tree={entry.threadTree} />
								) : (
									<NoteCard
										note={entry.note}
										onRemoved={(id) => setNotes((prev) => prev.filter((item) => item.id !== id))}
									/>
								)}
							</Fragment>
						);
					})}

					{entries.length > 0 && hasMore ? (
						<div ref={sentinelRef} className={styles.loadMoreFooter}>
							<button
								type="button"
								disabled={loadingMore}
								className={styles.loadMoreBtn}
								data-pakki-load-more="true"
								onClick={() => { void loadMore(); }}
							>
								{loadingMore ? t('loading') : t('loadMore')}
							</button>
						</div>
					) : null}
				</div>
			</PullToRefresh>
		</div>
	);
}
