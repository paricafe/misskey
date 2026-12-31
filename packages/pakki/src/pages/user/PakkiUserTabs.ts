/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { getPakkiNote, ingestPakkiNotes } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, usePakkiSnapshotField } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { PakkiTime } from '../../mfm/PakkiMfmLeafNodes.js';
import { PakkiNote } from '../../note/PakkiNote.js';
import { PakkiReactionIcon } from '../../note/PakkiReactionIcon.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import { usePakkiNoteContext } from '../../note/note-context.js';
import { formatPakkiNumber } from '../../note/pakki-note-actions.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiObjectView } from '../../ui/PakkiDisplayPrimitives.js';
import { PakkiFormSection, PakkiKeyValue } from '../../ui/PakkiFormPrimitives.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiTabDeck } from '../../ui/PakkiTabDeck.js';
import { PakkiTabs } from '../../ui/PakkiTabs.js';
import { PakkiVirtualList } from '../../ui/PakkiVirtualList.js';
import { PakkiListMemberAvatars } from '../shared/PakkiListMemberAvatars.js';
import { PakkiLoadMoreSentinel } from '../shared/PakkiLoadMoreSentinel.js';
import { PakkiNotesTimeline } from '../shared/PakkiNotesTimeline.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { acct as formatAcct } from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import styles from './pakki-user.module.scss';
import type { PakkiPaginatorSnapshot } from '../shared/use-pakki-paginator.js';
import type { PakkiVirtualListSnapshot } from '../../ui/PakkiVirtualList.js';
import type { PakkiTabPaneState } from '../../ui/PakkiTabDeck.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type { PakkiNoteContextValue } from '../../note/note-context.js';
import type { PakkiSnapshot } from '../../core/types.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties, MouseEvent as ReactMouseEvent, RefObject } from 'react';

export type PakkiUserTabKey = 'overview' | 'notes' | 'reactions' | 'clips' | 'lists' | 'raw';

export type PakkiUserSavedNoteFeed = {
	page: PakkiPaginatorSnapshot<Misskey.entities.Note>;
	list: PakkiVirtualListSnapshot | null;
};

export type PakkiUserSavedReactionsFeed = {
	page: PakkiPaginatorSnapshot<Misskey.entities.NoteReactionWithNote>;
	list?: PakkiVirtualListSnapshot | null;
	forbidden: boolean;
};

export type PakkiUserSavedListsState = {
	items: Misskey.entities.UserList[];
	remoteRestricted: boolean;
};

export type PakkiUserSavedSession = {
	subTabs: Partial<Record<PakkiUserTabKey, PakkiUserNotesSubTab>>;
	notes: Map<string, PakkiUserSavedNoteFeed>;
	reactions?: PakkiUserSavedReactionsFeed;
	clips?: PakkiPaginatorSnapshot<Misskey.entities.Clip>;
	clipsList?: PakkiVirtualListSnapshot | null;
	lists?: PakkiUserSavedListsState;
	flushers?: Set<() => void>;
};

type PakkiUserPaneContextValue = (PakkiTabPaneState & {
	tab: PakkiUserTabKey;
	initialNotes: Map<PakkiUserNotesSubTab, PakkiPaginatorSnapshot<Misskey.entities.Note>>;
	savedSession?: PakkiUserSavedSession;
}) | null;

export const PakkiUserPaneContext = createContext<PakkiUserPaneContextValue>(null);

export function usePakkiUserPane(ready: boolean) {
	const pane = useContext(PakkiUserPaneContext);
	const { tab, onReady } = pane ?? {};
	useLayoutEffect(() => {
		if (tab && ready) onReady?.(tab, true);
	}, [tab, onReady, ready]);
	useLayoutEffect(() => () => {
		if (tab) onReady?.(tab, false);
	}, [tab, onReady]);
	return pane;
}

export type PakkiUserPageViewer = {
	id?: string;
	username?: string;
	isAdmin?: boolean;
	isModerator?: boolean;
};

export function resolvePakkiUserViewer(
	snapshot: Pick<PakkiSnapshot, 'user'> | PakkiSnapshot['user'] | null | undefined,
	noteCtx: PakkiNoteContextValue | null | undefined,
): PakkiUserPageViewer | null {
	const user = snapshot && typeof snapshot === 'object' && 'user' in snapshot
		? snapshot.user
		: snapshot;
	if (user) {
		return {
			id: user.id,
			username: user.username,
			isAdmin: user.isAdmin,
			isModerator: user.isModerator ?? noteCtx?.isModerator,
		};
	}
	if (noteCtx?.currentUser) {
		return {
			id: noteCtx.currentUser.id,
			username: noteCtx.currentUser.username,
			isModerator: noteCtx.isModerator,
		};
	}
	return null;
}

export function isViewerMatchingPakkiUser(
	user: Pick<Misskey.entities.UserDetailed, 'id' | 'username' | 'host'>,
	viewer: PakkiUserPageViewer | null | undefined,
): boolean {
	if (!viewer) return false;
	if (viewer.id != null) return viewer.id === user.id;
	return user.host == null && viewer.username != null && viewer.username === user.username;
}

export function isPakkiUserReactionsVisibleForMe(
	user: Misskey.entities.UserDetailed,
	viewer: PakkiUserPageViewer | null | undefined,
): boolean {
	if (viewer && (isViewerMatchingPakkiUser(user, viewer) || viewer.isAdmin || viewer.isModerator)) {
		return true;
	}
	return Boolean(user.publicReactions);
}

function getApiErrorCode(err: unknown): { id: string | null; code: string | null; status: number | null } {
	if (!err || typeof err !== 'object') {
		return { id: null, code: null, status: null };
	}
	const candidate = err as {
		id?: unknown;
		code?: unknown;
		status?: unknown;
		statusCode?: unknown;
		httpStatusCode?: unknown;
		info?: { id?: unknown; code?: unknown };
	};
	const id = typeof candidate.id === 'string'
		? candidate.id
		: typeof candidate.info?.id === 'string'
			? candidate.info.id
			: null;
	const code = typeof candidate.code === 'string'
		? candidate.code
		: typeof candidate.info?.code === 'string'
			? candidate.info.code
			: null;
	const status = typeof candidate.status === 'number'
		? candidate.status
		: typeof candidate.statusCode === 'number'
			? candidate.statusCode
			: typeof candidate.httpStatusCode === 'number'
				? candidate.httpStatusCode
				: null;
	return { id, code, status };
}

export function isPakkiUserDeleted(user: Misskey.entities.UserDetailed | null | undefined): boolean {
	if (!user) return false;
	return 'isDeleted' in user && Boolean((user as { isDeleted?: boolean }).isDeleted);
}

export type PakkiUserNotesSubTab = 'featured' | 'notes' | 'all' | 'files';

export type PakkiUserNotesTimelineProps = {
	user: Misskey.entities.UserDetailed;
	withControl?: boolean;
	pullToRefresh?: boolean;
	refreshNotes?: RefObject<(() => Promise<void>) | null>;
	noGap?: boolean;
};

export function PakkiUserNotesTimeline(props: PakkiUserNotesTimelineProps) {
	const animation = usePakkiSnapshotField('animation');
	const enableHorizontalSwipe = usePakkiSnapshotField('enableHorizontalSwipe');
	const rawPane = useContext(PakkiUserPaneContext);
	const [subTab, setSubTabState] = useState<PakkiUserNotesSubTab>(() => (
		(rawPane?.tab ? rawPane.savedSession?.subTabs[rawPane.tab] : undefined) ?? 'all'
	));
	const [loaded, setLoaded] = useState(false);
	const pane = usePakkiUserPane(loaded);
	const setSubTab = useCallback((next: PakkiUserNotesSubTab) => {
		if (rawPane?.savedSession && rawPane.tab) {
			rawPane.savedSession.subTabs[rawPane.tab] = next;
		}
		setSubTabState(next);
	}, [rawPane]);
	const subTabs = useMemo<readonly PakkiTab<PakkiUserNotesSubTab>[]>(() => [
		{ key: 'featured', title: pakkiI18n.ts.featured },
		{ key: 'notes', title: pakkiI18n.ts.notes },
		{ key: 'all', title: pakkiI18n.ts.all },
		{ key: 'files', title: pakkiI18n.ts.withFiles },
	], []);

	return h('div', { 'data-pakki-user-notes-feed': subTab },
		h(PakkiTabDeck<PakkiUserNotesSubTab>, {
			kind: 'user-notes',
			className: styles.notesSwiper,
			active: pane?.active,
			handoffAtEdges: pane?.active,
			tabs: subTabs,
			selected: subTab,
			tab: subTab,
			onTabChange: setSubTab,
			animation: animation ?? true,
			enableHorizontalSwipe: enableHorizontalSwipe ?? true,
			header: h(PakkiTabs<PakkiUserNotesSubTab>, {
				tabs: subTabs,
				tab: subTab,
				tabDeck: 'user-notes',
				centered: true,
				className: styles.notesSubTabs,
				onTabChange: setSubTab,
			}),
			renderPane: (key, state) => h(PakkiUserNotesPane, {
				...props, ...state, filter: key as PakkiUserNotesSubTab, setLoaded,
			}),
		}),
	);
}

function PakkiUserNotesPane(props: PakkiUserNotesTimelineProps & PakkiTabPaneState & {
	filter: PakkiUserNotesSubTab;
	setLoaded: (loaded: boolean) => void;
}) {
	const pane = useContext(PakkiUserPaneContext);
	const outerEngaged = pane == null || pane.active || pane.visible || Boolean(pane.selected);
	const engaged = outerEngaged && (props.active || props.visible || Boolean(props.selected));
	const paneNoteKey = `${pane?.tab ?? 'notes'}:${props.filter}`;
	const hasSeededData = Boolean(pane?.savedSession?.notes.has(paneNoteKey) || pane?.initialNotes?.has(props.filter));
	const [activated, setActivated] = useState(() => engaged);
	if (engaged && !activated) {
		setActivated(true);
	}
	useLayoutEffect(() => {
		if (!activated && hasSeededData) {
			props.onReady(props.filter, true);
			if (props.active) props.setLoaded(true);
		}
	}, [activated, hasSeededData, props.active, props.filter, props.onReady, props.setLoaded]);
	useLayoutEffect(() => () => props.onReady(props.filter, false), [props.filter, props.onReady]);

	if (!activated) {
		return h('div', null);
	}
	return h(PakkiUserNotesPaneActive, { ...props, pane, paneNoteKey });
}

function PakkiUserNotesPaneActive({
	user, filter, active, visible, onReady, setLoaded, refreshNotes,
	pane, paneNoteKey,
	withControl = true, pullToRefresh = true, noGap = false,
}: PakkiUserNotesTimelineProps & PakkiTabPaneState & {
	filter: PakkiUserNotesSubTab;
	setLoaded: (loaded: boolean) => void;
	pane: PakkiUserPaneContextValue;
	paneNoteKey: string;
}) {
	const initialNotes = pane?.initialNotes;
	const savedSession = pane?.savedSession;
	const [savedFeed] = useState(() => savedSession?.notes.get(paneNoteKey) ?? null);
	const listSnapshot = useRef<PakkiVirtualListSnapshot | null>(savedFeed?.list ?? null);
	const resumeSnapshot = useMemo(() => {
		if (!savedFeed) return initialNotes?.get(filter);
		const restore = (items: Misskey.entities.Note[]) => items.map((item) => getPakkiNote(item.id) ?? item);
		return {
			...savedFeed.page,
			items: restore(savedFeed.page.items),
			aheadQueueItems: restore(savedFeed.page.aheadQueueItems),
		};
	}, [filter, initialNotes, savedFeed]);
	const paginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: filter === 'featured' ? 'users/featured-notes' : 'users/notes',
		resume: resumeSnapshot,
		historyCache: !savedSession,
		initialLimit: 10,
		reloadKey: `${user.id}:${filter}`,
		params: () => filter === 'featured' ? { userId: user.id } : {
			userId: user.id,
			withRenotes: filter === 'all',
			withReplies: filter === 'all',
			withChannelNotes: filter === 'all',
			withFiles: filter === 'files',
			excludeDirectMessages: true,
		},
	});
	const paginatorRef = useRef(paginator);
	paginatorRef.current = paginator;

	useLayoutEffect(() => {
		if (!savedSession) return;
		const flush = () => {
			const { items, aheadQueueItems, canFetchOlder, canFetchNewer, order, initialDate, searchQuery, fetching, error } = paginatorRef.current;
			if (fetching || error) return;
			savedSession.notes.set(paneNoteKey, {
				page: { items, aheadQueueItems, canFetchOlder, canFetchNewer, order, initialDate, searchQuery },
				list: listSnapshot.current,
			});
		};
		savedSession.flushers?.add(flush);
		return () => {
			savedSession.flushers?.delete(flush);
			flush();
		};
	}, [paneNoteKey, savedSession]);

	useLayoutEffect(() => {
		if (!initialNotes || initialNotes.has(filter) || paginator.fetching || paginator.error) return;
		const { items, aheadQueueItems, canFetchOlder, canFetchNewer } = paginator;
		initialNotes.set(filter, { items, aheadQueueItems, canFetchOlder, canFetchNewer });
	}, [initialNotes, filter, paginator]);
	useLayoutEffect(() => {
		if (!active || !refreshNotes) return;
		refreshNotes.current = () => paginator.reload({ keepItems: true });
		return () => { refreshNotes.current = null; };
	}, [active, refreshNotes, paginator.reload]);
	useLayoutEffect(() => {
		if (paginator.fetching) return;
		onReady(filter, true);
		if (active) setLoaded(true);
	}, [filter, onReady, active, setLoaded, paginator.fetching]);

	return h(PakkiNotesTimeline, {
		paginator,
		listSnapshot: savedSession ? listSnapshot : undefined,
		suspended: !visible || pane?.visible === false,
		forceDisableInfiniteScroll: !active || pane?.active === false,
		withControl,
		pullToRefresh,
		noGap,
	});
}

function PakkiUserReactionsTab({ user }: { user: Misskey.entities.UserDetailed }) {
	const snapshotUser = usePakkiSnapshotField('user');
	const noteCtx = usePakkiNoteContext();
	const rawPane = useContext(PakkiUserPaneContext);
	const savedSession = rawPane?.savedSession;
	const [savedReactions] = useState(() => savedSession?.reactions ?? null);
	const listSnapshot = useRef<PakkiVirtualListSnapshot | null>(savedReactions?.list ?? null);
	const viewer = resolvePakkiUserViewer(snapshotUser, noteCtx);
	const canViewReactions = isPakkiUserReactionsVisibleForMe(user, viewer);
	const paneEngaged = rawPane == null || Boolean(rawPane.active || rawPane.visible || rawPane.selected);
	const [activated, setActivated] = useState(() => paneEngaged || savedReactions != null);
	if (paneEngaged && !activated) {
		setActivated(true);
	}
	const [settled, setSettled] = useState(() => savedReactions != null);
	const settledRef = useRef(settled);
	settledRef.current = settled;
	const prevUserIdRef = useRef(user.id);
	useEffect(() => {
		if (prevUserIdRef.current === user.id) return;
		prevUserIdRef.current = user.id;
		settledRef.current = false;
		setSettled(false);
	}, [user.id]);
	const [forbidden, setForbidden] = useState(() => savedReactions?.forbidden ?? false);
	const forbiddenRef = useRef(forbidden);
	forbiddenRef.current = forbidden;
	const prevReactionAccessKeyRef = useRef(`${user.id}:${canViewReactions ? '1' : '0'}`);

	useEffect(() => {
		const nextKey = `${user.id}:${canViewReactions ? '1' : '0'}`;
		if (prevReactionAccessKeyRef.current === nextKey) return;
		prevReactionAccessKeyRef.current = nextKey;
		setForbidden(false);
	}, [user.id, canViewReactions]);

	const resumeReactions = useMemo(() => {
		if (!savedReactions || savedReactions.forbidden) return undefined;
		const restore = (items: Misskey.entities.NoteReactionWithNote[]) => items.map((item) => {
			const liveNote = getPakkiNote(item.note.id);
			return liveNote && liveNote !== item.note ? { ...item, note: liveNote } : item;
		});
		return {
			...savedReactions.page,
			items: restore(savedReactions.page.items),
			aheadQueueItems: restore(savedReactions.page.aheadQueueItems),
		};
	}, [savedReactions]);

	const paginator = usePakkiPaginator<Misskey.entities.NoteReactionWithNote>({
		endpoint: 'users/reactions',
		resume: resumeReactions,
		historyCache: !savedSession,
		initialLimit: 20,
		subsequentLimit: 20,
		enabled: Boolean(paneEngaged || activated) && canViewReactions && !savedReactions?.forbidden,
		reloadKey: user.id,
		onInit: (phase) => {
			if (phase === 'success' || phase === 'error') {
				settledRef.current = true;
				setSettled(true);
			}
		},
		params: () => ({
			userId: user.id,
		}),
		fetcher: async (endpoint, params, signal) => {
			try {
				const res = await pakkiApi<Misskey.entities.NoteReactionWithNote[]>(endpoint, params, signal);
				setForbidden(false);
				return res;
			} catch (err) {
				const { code, id, status } = getApiErrorCode(err);
				if (
					code === 'REACTIONS_NOT_PUBLIC'
					|| id === '673a7dd2-6924-1093-e0c0-e68456ceae5c'
					|| status === 403
				) {
					setForbidden(true);
				}
				throw err;
			}
		},
		onItemsFetched: (items) => {
			ingestPakkiNotes(items.map((item) => item.note));
			return items;
		},
	});
	const paginatorRef = useRef(paginator);
	paginatorRef.current = paginator;

	useLayoutEffect(() => {
		if (!savedSession) return;
		const flush = () => {
			const { items, aheadQueueItems, canFetchOlder, canFetchNewer, fetching, error } = paginatorRef.current;
			if ((!settledRef.current && !paginatorRef.current.resumedFromHistory) || fetching || (error && !forbiddenRef.current)) return;
			savedSession.reactions = {
				page: { items, aheadQueueItems, canFetchOlder, canFetchNewer },
				list: listSnapshot.current,
				forbidden: forbiddenRef.current,
			};
		};
		savedSession.flushers?.add(flush);
		return () => {
			savedSession.flushers?.delete(flush);
			flush();
		};
	}, [savedSession]);

	const waitingFirstLoad = canViewReactions && !forbidden && !paginator.resumedFromHistory && (paginator.fetching || !settled);
	const pane = usePakkiUserPane(!waitingFirstLoad);
	if (!canViewReactions || forbidden) {
		return h('div', {
			className: cx('_spacer', styles.tabsSpacer),
			'data-pakki-user-tab-panel': 'reactions',
		}, h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.private }));
	}

	return h('div', {
		className: cx('_spacer', styles.tabsSpacer),
		'data-pakki-user-tab-panel': 'reactions',
	},
	waitingFirstLoad
		? (pane?.visible === false ? null : h(PakkiLoading))
		: paginator.error
			? h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => { void paginator.init(); },
				}, pakkiI18n.ts.retry),
			)
			: paginator.items.length === 0
				? h(PakkiResult, { type: 'empty' })
				: h('div', { className: styles.reactionsList },
					pane?.active !== false && paginator.canFetchNewer && h(PakkiLoadMoreSentinel, {
						paginator,
						newer: true,
						automatic: false,
						className: styles.moreSentinelWrap,
					}),
					h(PakkiVirtualList<Misskey.entities.NoteReactionWithNote>, {
						items: paginator.items,
						snapshotRef: savedSession ? listSnapshot : undefined,
						estimatedHeight: 200,
						suspended: pane?.visible === false,
						renderItem: (item) => h('div', {
							className: styles.reactionCard,
							'data-pakki-user-reaction': item.id,
							'data-scroll-anchor': item.id,
						},
						h('div', { className: styles.reactionHeader },
							h(PakkiAvatar, { user, className: styles.reactionAvatar }),
							h(PakkiReactionIcon, {
								reaction: item.type,
								noStyle: true,
								withTooltip: true,
								className: styles.reactionIcon,
							}),
							h('span', { className: styles.reactionCreatedAt },
								h(PakkiTime, { time: item.createdAt }),
							),
						),
						h(PakkiNote, { note: item.note }),
						),
					}),
					pane?.active !== false && h(PakkiLoadMoreSentinel, { paginator, className: styles.moreSentinelWrap }),
				),
	);
}

function PakkiUserClipsTab({ user }: { user: Misskey.entities.UserDetailed }) {
	const bridge = useOptionalPakkiBridge();
	const rawPane = useContext(PakkiUserPaneContext);
	const savedSession = rawPane?.savedSession;
	const [savedClips] = useState(() => savedSession?.clips);
	const listSnapshot = useRef<PakkiVirtualListSnapshot | null>(savedSession?.clipsList ?? null);
	const paneEngaged = rawPane == null || Boolean(rawPane.active || rawPane.visible || rawPane.selected);
	const [activated, setActivated] = useState(() => paneEngaged || savedClips != null);
	if (paneEngaged && !activated) {
		setActivated(true);
	}
	const [settled, setSettled] = useState(() => savedClips != null);
	const settledRef = useRef(settled);
	settledRef.current = settled;
	const prevUserIdRef = useRef(user.id);
	useEffect(() => {
		if (prevUserIdRef.current === user.id) return;
		prevUserIdRef.current = user.id;
		settledRef.current = false;
		setSettled(false);
	}, [user.id]);

	const paginator = usePakkiPaginator<Misskey.entities.Clip>({
		endpoint: 'users/clips',
		resume: savedClips,
		historyCache: !savedSession,
		initialLimit: 20,
		subsequentLimit: 20,
		enabled: Boolean(paneEngaged || activated),
		reloadKey: user.id,
		onInit: (phase) => {
			if (phase === 'success' || phase === 'error') {
				settledRef.current = true;
				setSettled(true);
			}
		},
		params: () => ({
			userId: user.id,
		}),
	});
	const paginatorRef = useRef(paginator);
	paginatorRef.current = paginator;

	useLayoutEffect(() => {
		if (!savedSession) return;
		const flush = () => {
			const { items, aheadQueueItems, canFetchOlder, canFetchNewer, fetching, error } = paginatorRef.current;
			if ((!settledRef.current && !paginatorRef.current.resumedFromHistory) || fetching || error) return;
			savedSession.clips = { items, aheadQueueItems, canFetchOlder, canFetchNewer };
			savedSession.clipsList = listSnapshot.current;
		};
		savedSession.flushers?.add(flush);
		return () => {
			savedSession.flushers?.delete(flush);
			flush();
		};
	}, [savedSession]);

	const waitingFirstLoad = !paginator.resumedFromHistory && (paginator.fetching || !settled);
	const pane = usePakkiUserPane(!waitingFirstLoad);
	const handleNavigate = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>, path: string) => {
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		bridge?.actions.navigate(path);
	}, [bridge]);

	return h('div', {
		className: cx('_spacer', styles.tabsSpacer),
		'data-pakki-user-tab-panel': 'clips',
	},
	waitingFirstLoad
		? (pane?.visible === false ? null : h(PakkiLoading))
		: paginator.error
			? h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => { void paginator.init(); },
				}, pakkiI18n.ts.retry),
			)
			: paginator.items.length === 0
				? h(PakkiResult, { type: 'empty' })
				: h('div', { className: styles.clipsList },
					pane?.active !== false && paginator.canFetchNewer && h(PakkiLoadMoreSentinel, {
						paginator,
						newer: true,
						automatic: false,
						className: styles.moreSentinelWrap,
					}),
					h(PakkiVirtualList<Misskey.entities.Clip>, {
						items: paginator.items,
						snapshotRef: savedSession ? listSnapshot : undefined,
						estimatedHeight: 96,
						suspended: pane?.visible === false,
						renderItem: (clip) => {
							const clipPath = `/clips/${clip.id}`;
							return h('a', {
								href: clipPath,
								className: styles.clipCard,
								'data-pakki-user-clip': clip.id,
								'data-scroll-anchor': clip.id,
								onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleNavigate(ev, clipPath),
							},
							h('div', { className: styles.clipHeaderRow },
								h('b', null, clip.name),
								clip.notesCount != null && h('span', { className: styles.clipMetaCount },
									formatPakkiNumber(clip.notesCount),
								),
							),
							clip.description != null && clip.description !== '' && h('div', { className: styles.clipDescription },
								h(PakkiMfm, { text: clip.description, plain: true }),
							),
							);
						},
					}),
					pane?.active !== false && h(PakkiLoadMoreSentinel, { paginator, className: styles.moreSentinelWrap }),
				),
	);
}

function PakkiUserListsTab({ user }: { user: Misskey.entities.UserDetailed }) {
	const bridge = useOptionalPakkiBridge();
	const snapshotUser = usePakkiSnapshotField('user');
	const noteCtx = usePakkiNoteContext();
	const rawPane = useContext(PakkiUserPaneContext);
	const savedSession = rawPane?.savedSession;
	const [savedLists] = useState(() => savedSession?.lists ?? null);
	const resumedListsRef = useRef(savedLists != null);
	const paneEngaged = rawPane == null || Boolean(rawPane.active || rawPane.visible || rawPane.selected);
	const [activated, setActivated] = useState(() => paneEngaged || savedLists != null);
	if (paneEngaged && !activated) {
		setActivated(true);
	}
	const enabled = Boolean(paneEngaged || activated);
	const viewer = resolvePakkiUserViewer(snapshotUser, noteCtx);
	const isOwnProfile = isViewerMatchingPakkiUser(user, viewer);
	const [lists, setLists] = useState<Misskey.entities.UserList[]>(() => savedLists?.items ?? []);
	const [loading, setLoading] = useState<boolean>(() => savedLists == null && user.host == null);
	const [error, setError] = useState(false);
	const [remoteRestricted, setRemoteRestricted] = useState(() => savedLists?.remoteRestricted ?? false);
	const [reloadSeq, setReloadSeq] = useState(0);
	const listsStateRef = useRef({ lists, loading, error, remoteRestricted });
	listsStateRef.current = { lists, loading, error, remoteRestricted };

	useLayoutEffect(() => {
		if (!savedSession) return;
		const flush = () => {
			const cur = listsStateRef.current;
			if (cur.loading || cur.error) return;
			savedSession.lists = {
				items: cur.lists,
				remoteRestricted: cur.remoteRestricted,
			};
		};
		savedSession.flushers?.add(flush);
		return () => {
			savedSession.flushers?.delete(flush);
			flush();
		};
	}, [savedSession]);

	useEffect(() => {
		if (user.host != null) {
			setLists([]);
			setLoading(false);
			setError(false);
			setRemoteRestricted(true);
			return undefined;
		}
		if (!enabled) {
			return undefined;
		}
		if (resumedListsRef.current) {
			resumedListsRef.current = false;
			return undefined;
		}
		let cancelled = false;
		setLoading(true);
		setError(false);
		setRemoteRestricted(false);

		void pakkiApi<Misskey.entities.UserList[]>(
			'users/lists/list',
			isOwnProfile ? {} : { userId: user.id },
		).then((res) => {
			if (cancelled) return;
			setLists(Array.isArray(res) ? res : []);
			setLoading(false);
		}).catch((err) => {
			if (cancelled) return;
			const { code, id } = getApiErrorCode(err);
			if (code === 'REMOTE_USER_NOT_ALLOWED' || id === '53858f1b-3315-4a01-81b7-db9b48d4b79a') {
				setRemoteRestricted(true);
			} else {
				setError(true);
			}
			setLists([]);
			setLoading(false);
		});

		return () => {
			cancelled = true;
		};
	}, [enabled, isOwnProfile, reloadSeq, user.host, user.id]);

	const handleNavigate = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>, path: string) => {
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		bridge?.actions.navigate(path);
	}, [bridge]);

	const pane = usePakkiUserPane(!loading);
	if (user.host != null || remoteRestricted) {
		return h('div', {
			className: cx('_spacer', styles.tabsSpacer),
			'data-pakki-user-tab-panel': 'lists',
		}, h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.noLists }));
	}

	return h('div', {
		className: cx('_spacer', styles.tabsSpacer),
		'data-pakki-user-tab-panel': 'lists',
	},
	loading
		? (pane?.visible === false ? null : h(PakkiLoading))
		: error
			? h(PakkiResult, { type: 'error' },
				h(PakkiButton, {
					primary: true,
					rounded: true,
					inline: true,
					onClick: () => setReloadSeq((n) => n + 1),
				}, pakkiI18n.ts.retry),
			)
			: lists.length === 0
				? h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.noLists })
				: h('div', { className: styles.listsList },
					lists.map((list) => {
						const listPath = `/list/${list.id}`;
						return h('a', {
							key: list.id,
							href: listPath,
							className: styles.listCard,
							'data-pakki-user-list-item': list.id,
							onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleNavigate(ev, listPath),
						},
						h('div', { className: styles.listHeaderRow },
							h('b', null, list.name),
							list.userIds && h('span', { className: styles.listMetaCount },
								formatPakkiNumber(list.userIds.length),
							),
						),
						list.userIds != null && list.userIds.length > 0 && h(PakkiListMemberAvatars, {
							userIds: list.userIds,
						}),
						);
					}),
				),
	);
}

function PakkiUserRawTab({ user }: { user: Misskey.entities.UserDetailed }) {
	usePakkiUserPane(true);
	const isModerator = Boolean('isModerator' in user && (user as { isModerator?: boolean }).isModerator);
	const isSilenced = Boolean(user.isSilenced);
	const isSuspended = Boolean(user.isSuspended);

	return h('div', {
		className: cx('_spacer', styles.rawSpacer),
		'data-pakki-user-tab-panel': 'raw',
	},
	h('div', { className: styles.rawRoot },
		h('div', { className: styles.rawUserHeader },
			h(PakkiAvatar, {
				user,
				indicator: true,
				link: true,
				preview: true,
				className: styles.rawAvatar,
			}),
			h('div', { className: styles.rawMeta },
				h('span', { className: styles.rawName }, h(PakkiUserName, { user })),
				h('span', { className: cx('_monospace', styles.rawSub) }, `@${formatAcct(user)}`),
				(isSuspended || isSilenced || isModerator) && h('div', { className: styles.rawStates },
					isSuspended && h('span', { className: cx(styles.rawStateLabel, styles.rawStateSuspended) }, pakkiI18n.ts._pakki.userSuspended),
					isSilenced && h('span', { className: cx(styles.rawStateLabel, styles.rawStateSilenced) }, pakkiI18n.ts._pakki.userSilenced),
					isModerator && h('span', { className: cx(styles.rawStateLabel, styles.rawStateModerator) }, pakkiI18n.ts.moderator),
				),
			),
		),
		h('div', { className: styles.rawMetaRows },
			h(PakkiKeyValue, {
				keyLabel: 'ID',
				value: h('span', { className: cx('_monospace', styles.tabularText) }, user.id),
				copy: user.id,
				oneline: true,
			}),
			h(PakkiKeyValue, {
				keyLabel: pakkiI18n.ts.createdAt,
				value: h('span', { className: cx('_monospace', styles.tabularText) },
					h(PakkiTime, { time: user.createdAt, mode: 'detail' }),
				),
				oneline: true,
			}),
		),
		h(PakkiFormSection, { label: pakkiI18n.ts._pakki.rawData },
			h(PakkiObjectView, { value: user }),
		),
	),
	);
}

export type PakkiUserTabsProps = {
	user: Misskey.entities.UserDetailed;
	tab: Exclude<PakkiUserTabKey, 'overview'>;
	className?: string;
	style?: CSSProperties;
};

export function PakkiUserTabs({
	user,
	tab,
	className,
	style,
}: PakkiUserTabsProps) {
	if (tab === 'notes') {
		return h('div', {
			className: cx('_spacer', styles.pageSpacer, className),
			style,
			'data-pakki-user-tab-panel': 'notes',
			'data-pakki-tab-stack': '',
		}, h(PakkiUserNotesTimeline, { user, withControl: true, pullToRefresh: true }));
	}
	if (tab === 'reactions') {
		return h('div', { className, style }, h(PakkiUserReactionsTab, { user }));
	}
	if (tab === 'clips') {
		return h('div', { className, style }, h(PakkiUserClipsTab, { user }));
	}
	if (tab === 'lists') {
		return h('div', { className, style }, h(PakkiUserListsTab, { user }));
	}
	return h('div', { className, style }, h(PakkiUserRawTab, { user }));
}
