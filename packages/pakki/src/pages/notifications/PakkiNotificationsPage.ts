/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';
import * as Misskey from 'misskey-js';
import { connectPakkiChannel, pakkiApi, sendPakkiStream } from '../../core/api-client.js';
import { ingestPakkiNotes } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiNote } from '../../note/PakkiNote.js';
import type { PakkiMenuItemInput } from '../../overlays/PakkiMenu.js';
import { pakkiAlert, pakkiPopupMenu, pakkiWaiting } from '../../overlays/PakkiOverlayHost.js';
import { cx, Fragment, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import type { PakkiPageHeaderAction } from '../../ui/PakkiPageHeader.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiPullToRefresh } from '../../ui/PakkiPullToRefresh.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import { PakkiVirtualList } from '../../ui/PakkiVirtualList.js';
import { getPakkiScrollContainer, scrollPakkiToTop } from '../../ui/shared-gesture-state.js';
import {
	PakkiDateSeparator,
	PakkiNotesTimeline,
	PakkiResult,
	computeDateSeparatorPair,
	parsePakkiRouteContext,
	usePakkiPageMetadata,
	usePakkiPaginator,
} from '../shared/index.js';
import { PakkiNotificationItem } from './PakkiNotificationItem.js';
import styles from './pakki-notifications.module.scss';

export type PakkiNotificationsTab = 'all' | 'mentions' | 'directNotes';

export type PakkiStreamingNotificationsTimelineProps = {
	excludeTypes?: readonly (typeof Misskey.notificationTypes)[number][] | null;
	className?: string;
	style?: CSSProperties;
};

export type PakkiNotificationsPageProps = {
	initialTab?: PakkiNotificationsTab;
	query?: URLSearchParams | string | Record<string, string | undefined>;
	className?: string;
	style?: CSSProperties;
};

type NotificationType = (typeof Misskey.notificationTypes)[number];

const NOTIFICATION_PAGE_LIMIT = 20;
const MIN_POLLING_INTERVAL = 1000 * 10;
const INFINITE_SCROLL_THROTTLE_MS = 500;

const VALID_TABS = new Set<PakkiNotificationsTab>(['all', 'mentions', 'directNotes']);
const VALID_NOTIFICATION_TYPES = new Set<string>(Misskey.notificationTypes);

function resolveSearchParams(
	queryProp: PakkiNotificationsPageProps['query'],
	fullPath: string | undefined,
): URLSearchParams {
	if (queryProp instanceof URLSearchParams) {
		return queryProp;
	}
	if (typeof queryProp === 'string') {
		return new URLSearchParams(queryProp.startsWith('?') ? queryProp.slice(1) : queryProp);
	}
	if (queryProp && typeof queryProp === 'object') {
		const params = new URLSearchParams();
		for (const [key, val] of Object.entries(queryProp)) {
			if (val != null) params.set(key, val);
		}
		return params;
	}
	return parsePakkiRouteContext(fullPath ?? '/my/notifications').query;
}

function parseNotificationsTab(raw: string | null): PakkiNotificationsTab | null {
	if (!raw) return null;
	return VALID_TABS.has(raw as PakkiNotificationsTab) ? (raw as PakkiNotificationsTab) : null;
}

function parseFilterTypes(params: URLSearchParams): NotificationType[] | null {
	const collected: NotificationType[] = [];
	const seen = new Set<NotificationType>();
	const addToken = (raw: string) => {
		for (const part of raw.split(',')) {
			const trimmed = part.trim();
			if (VALID_NOTIFICATION_TYPES.has(trimmed) && !seen.has(trimmed as NotificationType)) {
				const typed = trimmed as NotificationType;
				seen.add(typed);
				collected.push(typed);
			}
		}
	};
	for (const val of params.getAll('type')) addToken(val);
	for (const key of ['types', 'includeTypes']) {
		const raw = params.get(key);
		if (raw) addToken(raw);
	}
	return collected.length > 0 ? collected : null;
}

function computePollingIntervalMs(pollingInterval: number | undefined): number {
	if (pollingInterval === 1) return MIN_POLLING_INTERVAL * 1.5 * 1.5;
	if (pollingInterval === 2) return MIN_POLLING_INTERVAL * 1.5;
	return MIN_POLLING_INTERVAL;
}

export function PakkiStreamingNotificationsTimeline({
	excludeTypes = null,
	className,
	style,
}: PakkiStreamingNotificationsTimelineProps) {
	const snapshot = useOptionalPakkiSnapshot();

	const isPakkiUi = snapshot
		? (snapshot.uiMode === 'pakki' || snapshot.uiMode === 'pakki-standalone')
		: true;
	const useGrouped = snapshot?.useGroupedNotifications ?? true;
	const realtimeMode = snapshot?.realtimeMode ?? true;
	const pullToRefreshEnabled = snapshot?.enablePullToRefresh ?? true;
	const infiniteScrollEnabled = snapshot?.enableInfiniteScroll ?? true;

	const [pullRefreshing, setPullRefreshing] = useState(false);

	const rootElRef = useRef<HTMLDivElement | null>(null);
	const scrollContainerRef = useRef<HTMLElement | null>(null);
	const sentinelRef = useRef<HTMLDivElement | null>(null);
	const isPausingUpdateRef = useRef(false);
	const lastInfiniteTriggerAtRef = useRef<number | null>(null);
	const throttleTimerRef = useRef<number | null>(null);
	const isIntersectingRef = useRef(false);

	const excludeTypesRef = useRef(excludeTypes);
	excludeTypesRef.current = excludeTypes;
	const realtimeModeRef = useRef(realtimeMode);
	realtimeModeRef.current = realtimeMode;

	const endpoint = useGrouped ? 'i/notifications-grouped' : 'i/notifications';
	const excludeKey = excludeTypes && excludeTypes.length > 0 ? excludeTypes.join(',') : '';
	const userIdKey = snapshot?.user?.id ?? '';

	const paginator = usePakkiPaginator<Misskey.entities.Notification>({
		endpoint,
		initialLimit: NOTIFICATION_PAGE_LIMIT,
		params: () => (excludeTypesRef.current && excludeTypesRef.current.length > 0
			? { excludeTypes: excludeTypesRef.current }
			: {}),
		reloadKey: `${userIdKey}:${excludeKey}`,
		onItemsFetched: (items) => {
			const notes: Misskey.entities.Note[] = [];
			for (const item of items) {
				if ('note' in item && item.note) {
					notes.push(item.note);
				}
			}
			if (notes.length > 0) {
				ingestPakkiNotes(notes);
			}
		},
	});

	const paginatorRef = useRef(paginator);
	paginatorRef.current = paginator;

	const isTop = useCallback((): boolean => {
		const container = scrollContainerRef.current;
		const rootEl = rootElRef.current;
		if (container == null || rootEl == null) return true;
		const tlTop = rootEl.offsetTop - container.offsetTop;
		return container.scrollTop <= tlTop;
	}, []);

	const releaseQueue = useCallback(() => {
		paginatorRef.current.releaseQueue();
		if (rootElRef.current) {
			scrollPakkiToTop(rootElRef.current);
		}
	}, []);

	useEffect(() => {
		const rootEl = rootElRef.current;
		if (!rootEl || typeof window === 'undefined') return undefined;
		const container = getPakkiScrollContainer(rootEl);
		scrollContainerRef.current = container;
		if (!container) return undefined;

		const onScroll = () => {
			if (paginatorRef.current.aheadQueueCount === 0) return;
			if (isTop()) {
				paginatorRef.current.releaseQueue();
			}
		};
		container.addEventListener('scroll', onScroll, { passive: true });
		return () => {
			container.removeEventListener('scroll', onScroll);
			if (scrollContainerRef.current === container) {
				scrollContainerRef.current = null;
			}
		};
	}, [isTop, paginator.items.length]);

	useEffect(() => {
		if (typeof window === 'undefined' || !window.document) return undefined;
		const onVisibilityChange = () => {
			if (window.document.visibilityState === 'hidden') {
				isPausingUpdateRef.current = true;
			} else {
				isPausingUpdateRef.current = false;
				if (isTop() && paginatorRef.current.aheadQueueCount > 0) {
					releaseQueue();
				}
			}
		};
		window.document.addEventListener('visibilitychange', onVisibilityChange);
		return () => {
			window.document.removeEventListener('visibilitychange', onVisibilityChange);
		};
	}, [isTop, releaseQueue]);

	useEffect(() => {
		if (!realtimeMode) {
			if (typeof window === 'undefined') return undefined;
			const intervalMs = computePollingIntervalMs(snapshot?.pollingInterval);
			const timer = window.setInterval(() => {
				void paginatorRef.current.fetchNewer({ toQueue: false });
			}, intervalMs);
			return () => {
				window.clearInterval(timer);
			};
		}

		let connection: ReturnType<typeof connectPakkiChannel> | null = null;
		const onNotification = (payload: unknown) => {
			if (!payload || typeof payload !== 'object') return;
			const notification = payload as Misskey.entities.Notification;
			if ('note' in notification && notification.note) {
				ingestPakkiNotes([notification.note]);
			}
			const mutedTypes = excludeTypesRef.current;
			const isMuted = mutedTypes
				? mutedTypes.includes(notification.type as NotificationType)
				: false;
			if (isMuted || (typeof window !== 'undefined' && window.document.visibilityState === 'visible')) {
				if (realtimeModeRef.current) {
					sendPakkiStream('readNotification');
				}
			}
			if (!isMuted) {
				if (isTop() && !isPausingUpdateRef.current) {
					paginatorRef.current.prepend(notification);
				} else {
					paginatorRef.current.enqueue(notification);
				}
			}
		};

		const onFlushed = () => {
			void paginatorRef.current.reload();
		};

		try {
			connection = connectPakkiChannel('main');
			connection.on('notification', onNotification);
			connection.on('notificationFlushed', onFlushed);
		} catch {
			// Ignore when realtime channel is unavailable in static/test environments
		}

		return () => {
			connection?.off('notification', onNotification);
			connection?.off('notificationFlushed', onFlushed);
			connection?.dispose();
		};
	}, [isTop, realtimeMode, snapshot?.pollingInterval]);

	const triggerThrottledLoadMore = useCallback(() => {
		const current = paginatorRef.current;
		if (!infiniteScrollEnabled || !current.canFetchOlder || current.fetching || current.moreFetching) {
			return;
		}
		const now = Date.now();
		const last = lastInfiniteTriggerAtRef.current;
		const elapsed = last == null ? INFINITE_SCROLL_THROTTLE_MS : now - last;
		if (elapsed >= INFINITE_SCROLL_THROTTLE_MS) {
			lastInfiniteTriggerAtRef.current = now;
			void current.fetchOlder();
			return;
		}
		if (throttleTimerRef.current == null && typeof window !== 'undefined') {
			throttleTimerRef.current = window.setTimeout(() => {
				throttleTimerRef.current = null;
				if (!isIntersectingRef.current) return;
				const latest = paginatorRef.current;
				if (!infiniteScrollEnabled || !latest.canFetchOlder || latest.fetching || latest.moreFetching) return;
				lastInfiniteTriggerAtRef.current = Date.now();
				void latest.fetchOlder();
			}, INFINITE_SCROLL_THROTTLE_MS - elapsed);
		}
	}, [infiniteScrollEnabled]);

	useEffect(() => {
		const sentinelEl = sentinelRef.current;
		if (!sentinelEl || !infiniteScrollEnabled || !paginator.canFetchOlder || paginator.fetching || paginator.moreFetching) {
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
	}, [infiniteScrollEnabled, paginator.canFetchOlder, paginator.fetching, paginator.items.length, paginator.moreFetching, triggerThrottledLoadMore]);

	const handlePullRefresh = useCallback(async () => {
		setPullRefreshing(true);
		try {
			await paginatorRef.current.reload();
		} finally {
			setPullRefreshing(false);
		}
	}, []);

	const renderMoreControl = () => {
		if (!paginator.canFetchOlder) return null;
		if (paginator.moreFetching) {
			return h('div', { className: styles.moreLoading }, h(PakkiLoading, { mini: true }));
		}
		return h('div', {
			ref: sentinelRef,
			className: styles.moreWrap,
			'data-pakki-infinite-sentinel': 'true',
		},
		h(PakkiButton, {
			primary: true,
			rounded: true,
			className: styles.moreButton,
			onClick: () => {
				void paginatorRef.current.fetchOlder();
			},
		}, pakkiI18n.ts.loadMore),
		);
	};

	const renderBody = () => {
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
		if (paginator.items.length === 0) {
			return h(PakkiResult, {
				type: 'empty',
				text: pakkiI18n.ts.noNotifications,
			});
		}

		return h('div', {
			ref: rootElRef,
			className: cx(styles.timelineRoot, className),
			style,
			'data-pakki-notifications-timeline': 'true',
		},
		h(PakkiVirtualList<Misskey.entities.Notification>, {
			items: paginator.items,
			estimatedHeight: 120,
			animate: snapshot?.animation ?? false,
			gap: isPakkiUi ? 10 : 0,
			className: styles.notifications,
			renderItem: (notification, index) => {
				const prev = index > 0 ? paginator.items[index - 1] : null;
				const sep = prev ? computeDateSeparatorPair(prev.createdAt, notification.createdAt) : null;

				const isNoteCard = ['reply', 'quote', 'mention'].includes(notification.type) && 'note' in notification;
				const card = h('div', {
					className: styles.item,
					'data-scroll-anchor': sep ? undefined : notification.id,
				},
				isNoteCard
					? h(PakkiNote, {
						note: notification.note,
						withHardMute: true,
						className: styles.content,
					})
					: h(PakkiNotificationItem, {
						notification,
						withTime: true,
						full: true,
						contentVisibilityAuto: false,
						className: styles.content,
					}),
				);

				if (!sep) return card;

				return h('div', {
					className: styles.sepGroup,
					'data-scroll-anchor': notification.id,
				},
				h(PakkiDateSeparator, {
					prevText: sep.prevText,
					nextText: sep.nextText,
				}),
				card,
				);
			},
		}),
		renderMoreControl(),
		);
	};

	const content = renderBody();
	if (pullToRefreshEnabled) {
		return h(PakkiPullToRefresh, { refresher: handlePullRefresh }, content);
	}
	return content;
}

function PakkiNotificationsNotesTab({ params }: { params: Record<string, unknown> }) {
	const paginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'notes/mentions',
		initialLimit: 10,
		params,
	});
	return h(PakkiNotesTimeline, { paginator });
}

export function PakkiNotificationsPage({
	initialTab,
	query,
	className,
	style,
}: PakkiNotificationsPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const searchParams = useMemo(
		() => resolveSearchParams(query, snapshot?.fullPath),
		[query, snapshot?.fullPath],
	);
	const urlTab = parseNotificationsTab(searchParams.get('tab'));
	const initialFilterTypes = useMemo(() => parseFilterTypes(searchParams), [searchParams]);

	const [tab, setTab] = useState<PakkiNotificationsTab>(() => initialTab ?? urlTab ?? 'all');
	const [includeTypes, setIncludeTypes] = useState<NotificationType[] | null>(() => initialFilterTypes);

	const prevUrlTabRef = useRef(urlTab);
	useEffect(() => {
		if (urlTab !== prevUrlTabRef.current) {
			prevUrlTabRef.current = urlTab;
			if (!initialTab) {
				setTab(urlTab ?? 'all');
			}
		}
	}, [initialTab, urlTab]);

	const excludeTypes = useMemo<NotificationType[] | null>(() => (
		includeTypes ? Misskey.notificationTypes.filter((t) => !includeTypes.includes(t)) : null
	), [includeTypes]);

	const isSignedIn = Boolean(snapshot?.user);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.notifications,
		icon: 'ti ti-bell',
	}), []);
	usePakkiPageMetadata(metadata);

	const handleOpenFilterMenu = useCallback((ev: ReactMouseEvent<HTMLButtonElement>) => {
		const typeItems: PakkiMenuItemInput[] = Misskey.notificationTypes.map((t) => ({
			type: 'button',
			text: pakkiI18n.ts._notification._types[t],
			active: includeTypes != null && includeTypes.includes(t),
			action: () => {
				setIncludeTypes([t]);
			},
		}));
		const items: PakkiMenuItemInput[] = includeTypes != null
			? [
				{
					type: 'button',
					icon: 'ti ti-x',
					text: pakkiI18n.ts.clear,
					action: () => {
						setIncludeTypes(null);
					},
				},
				{ type: 'divider' },
				...typeItems,
			]
			: typeItems;
		void pakkiPopupMenu(items, ev.currentTarget ?? (ev.target as HTMLElement | null));
	}, [includeTypes]);

	const handleMarkAllAsRead = useCallback(async () => {
		const done = pakkiWaiting();
		try {
			await pakkiApi('notifications/mark-all-as-read', {});
			done({ success: true });
		} catch (err) {
			done({ success: false });
			const message = err instanceof Error
				? err.message
				: (typeof err === 'object' && err != null && 'message' in err && typeof (err as { message?: unknown }).message === 'string')
					? (err as { message: string }).message
					: pakkiI18n.ts.somethingHappened;
			void pakkiAlert({
				type: 'error',
				text: message,
			});
		}
	}, []);

	const headerTabs = useMemo<PakkiTab<PakkiNotificationsTab>[]>(() => (
		isSignedIn
			? [
				{ key: 'all', title: pakkiI18n.ts.all, icon: 'ti ti-point' },
				{ key: 'mentions', title: pakkiI18n.ts.mentions, icon: 'ti ti-at' },
				{ key: 'directNotes', title: pakkiI18n.ts.directNotes, icon: 'ti ti-mail' },
			]
			: []
	), [isSignedIn]);

	const headerActions = useMemo<PakkiPageHeaderAction[]>(() => {
		if (!isSignedIn || tab !== 'all') return [];
		return [
			{
				text: pakkiI18n.ts.filter,
				icon: 'ti ti-filter',
				highlighted: includeTypes != null,
				handler: handleOpenFilterMenu,
			},
			{
				text: pakkiI18n.ts.markAllAsRead,
				icon: 'ti ti-check',
				handler: () => {
					void handleMarkAllAsRead();
				},
			},
		];
	}, [handleMarkAllAsRead, handleOpenFilterMenu, includeTypes, isSignedIn, tab]);

	const directNotesParams = useMemo(() => ({ visibility: 'specified' }), []);
	const mentionsParams = useMemo(() => ({}), []);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab: isSignedIn ? tab : undefined,
		onTabChange: isSignedIn ? ((next) => setTab(next as PakkiNotificationsTab)) : undefined,
		actions: headerActions,
		swipable: isSignedIn,
		enableHorizontalSwipe: snapshot?.enableHorizontalSwipe ?? true,
		className,
		style,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '800px' },
		'data-pakki-notifications-page': 'true',
	},
	!isSignedIn
		? h(PakkiResult, {
			type: 'empty',
			text: pakkiI18n.ts.signinRequired,
		},
		h(PakkiButton, {
			primary: true,
			rounded: true,
			inline: true,
			onClick: () => {
				void bridge?.actions.openSignin();
			},
		}, pakkiI18n.ts.login),
		)
		: h(Fragment, null,
			tab === 'all' && h(PakkiStreamingNotificationsTimeline, {
				excludeTypes,
				className: styles.pageNotifications,
			}),
			tab === 'mentions' && h(PakkiNotificationsNotesTab, {
				key: 'mentions',
				params: mentionsParams,
			}),
			tab === 'directNotes' && h(PakkiNotificationsNotesTab, {
				key: 'directNotes',
				params: directNotesParams,
			}),
		),
	),
	);
}
