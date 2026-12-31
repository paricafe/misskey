/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Misskey from 'misskey-js';
import {
	getEntityNewestCursorId,
	maxEntityNewestCursorId,
} from '@@/js/grouped-notification-cursor.js';
import { connectPakkiChannel, pakkiApi, sendPakkiStream } from '../../core/api-client.js';
import { isStreamReconnecting, subscribeStreamStatus } from '../../runtime/api.js';
import { ingestPakkiNotes, visiblePageItems } from '../../core/entity-store.js';
import { isDirectMessageNote } from '../chat/pakki-chat-route.js';
import { useOptionalPakkiBridge, usePakkiSnapshotField } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiNote } from '../../note/PakkiNote.js';
import { pakkiAlert, pakkiPopupMenu, pakkiWaiting } from '../../overlays/PakkiOverlayHost.js';
import { cx, Fragment, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiPullToRefresh } from '../../ui/PakkiPullToRefresh.js';
import { PakkiSyncErrorBanner } from '../../ui/PakkiSyncErrorBanner.js';
import { PakkiVirtualList } from '../../ui/PakkiVirtualList.js';
import { getPakkiScrollContainer, scrollPakkiToTop } from '../../ui/shared-gesture-state.js';
import { PakkiDateSeparator } from '../shared/PakkiDateSeparator.js';
import { PakkiLoadMoreSentinel } from '../shared/PakkiLoadMoreSentinel.js';
import { PakkiNotesTimeline } from '../shared/PakkiNotesTimeline.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { parsePakkiRouteContext, usePakkiPageMetadata } from '../shared/route-url.js';
import { computeDateSeparatorPair, usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import { usePakkiTimelineMotion } from '../shared/use-pakki-timeline-motion.js';
import { PakkiNotificationItem } from './PakkiNotificationItem.js';
import styles from './pakki-notifications.module.scss';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type { PakkiPageHeaderAction } from '../../ui/PakkiPageHeader.js';
import type { PakkiMenuItemInput } from '../../overlays/PakkiMenu.js';
import type { PakkiPaginatorHandle } from '../shared/use-pakki-paginator.js';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';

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
	const uiMode = usePakkiSnapshotField('uiMode');
	const useGroupedNotifications = usePakkiSnapshotField('useGroupedNotifications');
	const realtimeModeField = usePakkiSnapshotField('realtimeMode');
	const enablePullToRefresh = usePakkiSnapshotField('enablePullToRefresh');
	const enableInfiniteScroll = usePakkiSnapshotField('enableInfiniteScroll');
	const snapshotUser = usePakkiSnapshotField('user');
	const animation = usePakkiSnapshotField('animation');
	const pollingInterval = usePakkiSnapshotField('pollingInterval');

	const isPakkiUi = uiMode ? uiMode === 'pakki' : true;
	const useGrouped = useGroupedNotifications ?? true;
	const realtimeMode = realtimeModeField ?? true;
	const pullToRefreshEnabled = enablePullToRefresh ?? true;
	const infiniteScrollEnabled = enableInfiniteScroll ?? true;

	const scrollContainerRef = useRef<HTMLElement | null>(null);
	const isPausingUpdateRef = useRef(false);
	const pendingHiddenRecoveryRef = useRef(false);

	const excludeTypesRef = useRef(excludeTypes);
	excludeTypesRef.current = excludeTypes;
	const realtimeModeRef = useRef(realtimeMode);
	realtimeModeRef.current = realtimeMode;
	const userRef = useRef(snapshotUser);
	userRef.current = snapshotUser;

	const endpoint = useGrouped ? 'i/notifications-grouped' : 'i/notifications';
	const excludeKey = excludeTypes && excludeTypes.length > 0 ? excludeTypes.join(',') : '';
	const userIdKey = snapshotUser?.id ?? '';
	const reloadKey = `${userIdKey}:${excludeKey}`;
	const reloadKeyRef = useRef(reloadKey);
	reloadKeyRef.current = reloadKey;

	const resumeCatchUpPendingRef = useRef(false);
	const reconnectCatchUpPendingRef = useRef(false);
	const emptyReconnectGapRef = useRef(false);
	const recoverInFlightRef = useRef(false);
	const unmountedRef = useRef(false);
	const disconnectEpochRef = useRef(0);
	const initStartEpochRef = useRef(0);
	const reconnectAccountRefreshPendingEpochRef = useRef<number | null>(null);
	const suppressDelayedAccountUnreadEpochRef = useRef<number | null>(null);
	const streamDisconnectedRef = useRef(realtimeMode && isStreamReconnecting());
	const hiddenAtRef = useRef(0);
	const hiddenCursorRef = useRef<string | null>(null);
	const pendingReadAfterCatchUpRef = useRef(false);
	const didResumeCatchUpRef = useRef(false);
	const prevReloadKeyRef = useRef(reloadKey);
	const loadedReloadKeyRef = useRef<string | null>(null);
	const initialAckedKeyRef = useRef<string | null>(null);
	const ackedUnreadSignatureRef = useRef<string | null>(null);
	const markReadInFlightRef = useRef(false);
	const paginatorRef = useRef<PakkiPaginatorHandle<Misskey.entities.Notification>>(null!);

	if (prevReloadKeyRef.current !== reloadKey) {
		prevReloadKeyRef.current = reloadKey;
		loadedReloadKeyRef.current = null;
		reconnectCatchUpPendingRef.current = false;
		emptyReconnectGapRef.current = false;
		reconnectAccountRefreshPendingEpochRef.current = null;
		suppressDelayedAccountUnreadEpochRef.current = null;
	}

	useEffect(() => {
		unmountedRef.current = false;
		return () => {
			unmountedRef.current = true;
		};
	}, []);

	const resolveCurrentNewestCursor = useCallback((): string | null => {
		const cur = paginatorRef.current as PakkiPaginatorHandle<Misskey.entities.Notification> | null;
		if (!cur) return null;
		const liveQueue = cur.getAheadQueueItems ? cur.getAheadQueueItems() : cur.aheadQueueItems;
		if (liveQueue.length > 0) {
			return maxEntityNewestCursorId(liveQueue);
		}
		const liveItems = cur.getItems ? cur.getItems() : cur.items;
		if (liveItems.length > 0) {
			return maxEntityNewestCursorId(liveItems);
		}
		return cur.getHeadCursorId?.() ?? null;
	}, []);

	const markNotificationDisconnectGap = useCallback((cursorOverride?: string | null): void => {
		disconnectEpochRef.current += 1;
		suppressDelayedAccountUnreadEpochRef.current = null;
		reconnectCatchUpPendingRef.current = true;
		const cur = paginatorRef.current as PakkiPaginatorHandle<Misskey.entities.Notification> | null;
		const cursor = cursorOverride !== undefined ? cursorOverride : resolveCurrentNewestCursor();
		if (cursor != null) {
			cur?.seedRetrySinceId?.(cursor);
			cur?.markSnapshotCatchUpPending?.();
		} else {
			emptyReconnectGapRef.current = true;
		}
	}, [resolveCurrentNewestCursor]);

	const hasActiveCatchUpGap = useCallback((): boolean => {
		const cur = paginatorRef.current as PakkiPaginatorHandle<Misskey.entities.Notification> | null;
		if (!cur) return false;
		return cur.getHasCatchUpGap ? cur.getHasCatchUpGap() : Boolean(cur.hasCatchUpGap);
	}, []);

	const shouldHoldServerRead = useCallback((): boolean => (
		(paginatorRef.current?.resumedFromHistory && !didResumeCatchUpRef.current)
		|| Boolean(paginatorRef.current?.getRevalidating ? paginatorRef.current.getRevalidating() : paginatorRef.current?.revalidating)
		|| resumeCatchUpPendingRef.current
		|| reconnectCatchUpPendingRef.current
		|| emptyReconnectGapRef.current
		|| streamDisconnectedRef.current
		|| hasActiveCatchUpGap()
	), [hasActiveCatchUpGap]);

	const paginator = usePakkiPaginator<Misskey.entities.Notification>({
		endpoint,
		initialLimit: NOTIFICATION_PAGE_LIMIT,
		peerSwrCacheKey: 'notifications',
		params: () => (excludeTypesRef.current && excludeTypesRef.current.length > 0
			? { excludeTypes: excludeTypesRef.current, excludeDirectMessages: true, markAsRead: false }
			: { excludeDirectMessages: true, markAsRead: false }),
		reloadKey,
		onInit: (phase) => {
			if (phase === 'start') {
				loadedReloadKeyRef.current = null;
				initStartEpochRef.current = disconnectEpochRef.current;
			} else if (phase === 'error' || phase === 'aborted') {
				loadedReloadKeyRef.current = null;
			} else if (phase === 'success') {
				loadedReloadKeyRef.current = reloadKeyRef.current;
				if (!streamDisconnectedRef.current && disconnectEpochRef.current === initStartEpochRef.current) {
					emptyReconnectGapRef.current = false;
					reconnectCatchUpPendingRef.current = false;
				}
			}
		},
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

	const { rootRef: rootElRef } = usePakkiTimelineMotion(paginator.items,
		isPakkiUi && !!animation && !paginator.fetching && !paginator.error, true);
	paginatorRef.current = paginator;

	const isTop = useCallback((): boolean => {
		const container = scrollContainerRef.current;
		const rootEl = rootElRef.current;
		if (container == null || rootEl == null) return true;
		const tlTop = rootEl.offsetTop - container.offsetTop;
		return container.scrollTop <= tlTop;
	}, [rootElRef]);

	const snapshotLiveIds = useCallback((): Set<string> => {
		const cur = paginatorRef.current;
		const liveItems = cur.getItems ? cur.getItems() : cur.items;
		const liveQueue = cur.getAheadQueueItems ? cur.getAheadQueueItems() : cur.aheadQueueItems;
		const ids = new Set<string>();
		for (const item of liveItems) {
			ids.add(item.id);
			ids.add(getEntityNewestCursorId(item));
		}
		for (const item of liveQueue) {
			ids.add(item.id);
			ids.add(getEntityNewestCursorId(item));
		}
		return ids;
	}, []);

	const hasNewLiveIdsSince = useCallback((beforeIds: ReadonlySet<string>): boolean => {
		const cur = paginatorRef.current;
		const liveItems = cur.getItems ? cur.getItems() : cur.items;
		const liveQueue = cur.getAheadQueueItems ? cur.getAheadQueueItems() : cur.aheadQueueItems;
		return liveItems.some((x) => !beforeIds.has(x.id) || !beforeIds.has(getEntityNewestCursorId(x)))
			|| liveQueue.some((x) => !beforeIds.has(x.id) || !beforeIds.has(getEntityNewestCursorId(x)));
	}, []);

	const flushNotificationReadAck = useCallback((force: boolean): void => {
		const cur = paginatorRef.current as PakkiPaginatorHandle<Misskey.entities.Notification> | null;
		if (!cur) return;
		const isFetchingNow = cur.getFetching ? cur.getFetching() : cur.fetching;
		const isRevalidatingNow = cur.getRevalidating ? cur.getRevalidating() : Boolean(cur.revalidating);
		const hasCurError = cur.getError ? cur.getError() : cur.error;
		if (isFetchingNow || isRevalidatingNow || hasCurError || cur.getSyncError?.() != null || shouldHoldServerRead()) return;
		const currentKey = reloadKeyRef.current;
		if (loadedReloadKeyRef.current !== currentKey) return;
		if (typeof window === 'undefined' || window.document.visibilityState !== 'visible') return;
		const hasFilter = (excludeTypesRef.current?.length ?? 0) > 0;
		if (hasFilter) return;
		const userSnap = userRef.current;
		const hasUnreadFlag = Boolean(
			userSnap?.hasUnreadNotification
			|| (userSnap?.unreadNotificationsCount ?? 0) > 0,
		);
		const unreadSig = `${currentKey}:${userSnap?.hasUnreadNotification ? 1 : 0}:${userSnap?.unreadNotificationsCount ?? 0}`;
		if (
			!force
			&& !pendingReadAfterCatchUpRef.current
			&& initialAckedKeyRef.current === currentKey
			&& hasUnreadFlag
			&& suppressDelayedAccountUnreadEpochRef.current === disconnectEpochRef.current
		) {
			ackedUnreadSignatureRef.current = unreadSig;
			suppressDelayedAccountUnreadEpochRef.current = null;
			return;
		}
		const hasUnackedSnapshot = hasUnreadFlag && ackedUnreadSignatureRef.current !== unreadSig;
		const needsInitial = initialAckedKeyRef.current !== currentKey;
		const shouldSend = pendingReadAfterCatchUpRef.current || force || needsInitial || hasUnackedSnapshot;
		if (!shouldSend) return;
		if (realtimeModeRef.current) {
			pendingReadAfterCatchUpRef.current = false;
			initialAckedKeyRef.current = currentKey;
			ackedUnreadSignatureRef.current = hasUnreadFlag ? unreadSig : null;
			if (!hasUnreadFlag && reconnectAccountRefreshPendingEpochRef.current === disconnectEpochRef.current) {
				suppressDelayedAccountUnreadEpochRef.current = disconnectEpochRef.current;
			} else {
				suppressDelayedAccountUnreadEpochRef.current = null;
			}
			reconnectAccountRefreshPendingEpochRef.current = null;
			sendPakkiStream('readNotification');
		} else {
			if (markReadInFlightRef.current) return;
			markReadInFlightRef.current = true;
			void pakkiApi('notifications/mark-all-as-read', {}).then(() => {
				if (reloadKeyRef.current === currentKey) {
					pendingReadAfterCatchUpRef.current = false;
					initialAckedKeyRef.current = currentKey;
					ackedUnreadSignatureRef.current = hasUnreadFlag ? unreadSig : null;
				}
			}).catch(() => {
				pendingReadAfterCatchUpRef.current = true;
			}).finally(() => {
				markReadInFlightRef.current = false;
			});
		}
	}, [shouldHoldServerRead]);

	const userHasUnread = snapshotUser?.hasUnreadNotification ?? false;
	const userUnreadCount = snapshotUser?.unreadNotificationsCount ?? 0;

	const recoverNotificationsCatchUp = useCallback(() => {
		const cur = paginatorRef.current;
		if (!cur || unmountedRef.current || recoverInFlightRef.current) return;
		const isFetchingNow = cur.getFetching ? cur.getFetching() : cur.fetching;
		const isRevalidatingNow = cur.getRevalidating ? cur.getRevalidating() : Boolean(cur.revalidating);
		if (isFetchingNow || isRevalidatingNow) return;
		if (typeof window !== 'undefined' && window.document.visibilityState === 'hidden') {
			pendingHiddenRecoveryRef.current = true;
			return;
		}
		pendingHiddenRecoveryRef.current = false;
		const hasCurError = cur.getError ? cur.getError() : cur.error;
		recoverInFlightRef.current = true;
		const recoveryEpoch = disconnectEpochRef.current;
		const beforeIds = snapshotLiveIds();
		const curItems = cur.getItems ? cur.getItems() : cur.items;
		if (hasCurError || emptyReconnectGapRef.current || (curItems.length === 0 && !cur.getRetrySinceId?.())) {
			const isReloadKeep = !hasCurError && curItems.length > 0;
			const runPromise = isReloadKeep ? cur.reload({ keepItems: true }) : cur.init();
			void runPromise.finally(() => {
				recoverInFlightRef.current = false;
				if (unmountedRef.current) return;
				const postError = cur.getError ? cur.getError() : cur.error;
				const succeeded = cur.getSyncError?.() == null
					&& !postError
					&& (isReloadKeep || loadedReloadKeyRef.current === reloadKeyRef.current);
				if (!succeeded) return;
				if (disconnectEpochRef.current === recoveryEpoch) {
					emptyReconnectGapRef.current = false;
				}
				if (disconnectEpochRef.current !== recoveryEpoch || hasActiveCatchUpGap()) {
					if (!streamDisconnectedRef.current) {
						recoverNotificationsCatchUp();
					}
					return;
				}
				reconnectCatchUpPendingRef.current = false;
				loadedReloadKeyRef.current = reloadKeyRef.current;
				if (hasNewLiveIdsSince(beforeIds)) {
					pendingReadAfterCatchUpRef.current = true;
				}
				if (!shouldHoldServerRead()) {
					flushNotificationReadAck(false);
				}
			});
			return;
		}
		void cur.fetchNewer({
			catchUp: true,
			requestParams: { markAsRead: false },
			toQueue: () => !isTop(),
		}).finally(() => {
			recoverInFlightRef.current = false;
			if (unmountedRef.current) return;
			const postError = cur.getError ? cur.getError() : cur.error;
			if (disconnectEpochRef.current !== recoveryEpoch || hasActiveCatchUpGap()) {
				if (!streamDisconnectedRef.current && cur.getSyncError?.() == null && !postError) {
					recoverNotificationsCatchUp();
				}
				return;
			}
			if (cur.getSyncError?.() == null && !postError) {
				reconnectCatchUpPendingRef.current = false;
			}
			if (!shouldHoldServerRead() && cur.getSyncError?.() == null && !postError) {
				if (cur.resumedFromHistory) {
					loadedReloadKeyRef.current = reloadKeyRef.current;
				}
				if (hasNewLiveIdsSince(beforeIds)) {
					pendingReadAfterCatchUpRef.current = true;
				}
				flushNotificationReadAck(false);
			}
		});
	}, [flushNotificationReadAck, hasActiveCatchUpGap, hasNewLiveIdsSince, isTop, shouldHoldServerRead, snapshotLiveIds]);

	useEffect(() => {
		if ((userHasUnread || userUnreadCount > 0) && shouldHoldServerRead()) {
			reconnectAccountRefreshPendingEpochRef.current = null;
		}
		if (paginator.fetching || paginator.revalidating || paginator.error) return;
		if ((reconnectCatchUpPendingRef.current || emptyReconnectGapRef.current) && !streamDisconnectedRef.current && paginatorRef.current.getSyncError?.() == null) {
			recoverNotificationsCatchUp();
			return;
		}
		if (shouldHoldServerRead()) return;
		flushNotificationReadAck(false);
	}, [
		flushNotificationReadAck,
		paginator.error,
		paginator.fetching,
		paginator.revalidating,
		paginator.resumedFromHistory,
		recoverNotificationsCatchUp,
		reloadKey,
		shouldHoldServerRead,
		userHasUnread,
		userUnreadCount,
	]);

	useEffect(() => {
		if (!paginator.resumedFromHistory) {
			didResumeCatchUpRef.current = false;
			return undefined;
		}
		if (didResumeCatchUpRef.current) return undefined;
		didResumeCatchUpRef.current = true;
		resumeCatchUpPendingRef.current = true;
		const existingIds = snapshotLiveIds();
		let cancelled = false;
		void paginatorRef.current.fetchNewer({
			catchUp: true,
			requestParams: { markAsRead: false },
			toQueue: () => !isTop(),
		}).finally(() => {
			resumeCatchUpPendingRef.current = false;
			if (cancelled || hasActiveCatchUpGap() || paginatorRef.current.getSyncError?.() != null) return;
			loadedReloadKeyRef.current = reloadKeyRef.current;
			if (hasNewLiveIdsSince(existingIds)) {
				pendingReadAfterCatchUpRef.current = true;
			}
			flushNotificationReadAck(false);
		});
		return () => {
			cancelled = true;
			resumeCatchUpPendingRef.current = false;
		};
	}, [flushNotificationReadAck, hasActiveCatchUpGap, hasNewLiveIdsSince, isTop, paginator.resumedFromHistory, snapshotLiveIds]);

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
				hiddenAtRef.current = Date.now();
				hiddenCursorRef.current = resolveCurrentNewestCursor();
			} else {
				isPausingUpdateRef.current = false;
				const wasStaleHidden = hiddenAtRef.current > 0 && Date.now() - hiddenAtRef.current >= 30_000;
				const staleCursor = hiddenCursorRef.current;
				hiddenAtRef.current = 0;
				hiddenCursorRef.current = null;
				if (wasStaleHidden && paginatorRef.current.getSyncError?.() == null) {
					markNotificationDisconnectGap(staleCursor);
				}
				if (isTop() && paginatorRef.current.aheadQueueCount > 0) {
					releaseQueue();
				}
				if (pendingHiddenRecoveryRef.current || wasStaleHidden) {
					pendingHiddenRecoveryRef.current = false;
					if (
						paginatorRef.current.getSyncError?.() != null
						|| hasActiveCatchUpGap()
						|| reconnectCatchUpPendingRef.current
						|| emptyReconnectGapRef.current
					) {
						recoverNotificationsCatchUp();
						return;
					}
				}
				flushNotificationReadAck(false);
			}
		};
		const onOnline = () => {
			if (realtimeModeRef.current && streamDisconnectedRef.current) return;
			if (
				paginatorRef.current.getSyncError?.() != null
				|| hasActiveCatchUpGap()
				|| reconnectCatchUpPendingRef.current
				|| emptyReconnectGapRef.current
			) {
				recoverNotificationsCatchUp();
			}
		};
		window.document.addEventListener('visibilitychange', onVisibilityChange);
		window.addEventListener('online', onOnline);
		return () => {
			window.document.removeEventListener('visibilitychange', onVisibilityChange);
			window.removeEventListener('online', onOnline);
		};
	}, [flushNotificationReadAck, hasActiveCatchUpGap, isTop, markNotificationDisconnectGap, recoverNotificationsCatchUp, releaseQueue, resolveCurrentNewestCursor, shouldHoldServerRead]);

	useEffect(() => {
		if (!realtimeMode) {
			streamDisconnectedRef.current = false;
			reconnectAccountRefreshPendingEpochRef.current = null;
			suppressDelayedAccountUnreadEpochRef.current = null;
			if (typeof window === 'undefined') return undefined;
			const intervalMs = computePollingIntervalMs(pollingInterval);
			const timer = window.setInterval(() => {
				const silent = paginatorRef.current.getSyncError?.() != null;
				if (shouldHoldServerRead()) {
					recoverNotificationsCatchUp();
					return;
				}
				const beforeIds = snapshotLiveIds();
				void paginatorRef.current.fetchNewer({
					silent,
					includeQueueCursor: true,
					requestParams: { markAsRead: false },
					toQueue: () => !isTop(),
				}).finally(() => {
					if (hasNewLiveIdsSince(beforeIds)) {
						pendingReadAfterCatchUpRef.current = true;
					}
					if (!shouldHoldServerRead() && paginatorRef.current.getSyncError?.() == null) {
						flushNotificationReadAck(false);
					}
				});
			}, intervalMs);
			return () => {
				window.clearInterval(timer);
			};
		}

		let connection: ReturnType<typeof connectPakkiChannel> | null = null;
		const onNotification = (payload: unknown) => {
			if (!payload || typeof payload !== 'object') return;
			const notification = payload as Misskey.entities.Notification;
			if ('note' in notification && isDirectMessageNote(notification.note)) return;
			if ('note' in notification && notification.note) {
				ingestPakkiNotes([notification.note]);
			}
			const mutedTypes = excludeTypesRef.current;
			const hasTypeFilter = Boolean(mutedTypes && mutedTypes.length > 0);
			const isMuted = mutedTypes
				? mutedTypes.includes(notification.type as NotificationType)
				: false;
			if (!hasTypeFilter && !isMuted) {
				suppressDelayedAccountUnreadEpochRef.current = null;
				pendingReadAfterCatchUpRef.current = true;
				flushNotificationReadAck(false);
			}
			if (!isMuted) {
				const [visible] = visiblePageItems([notification]);
				if (!visible) return;
				if (isTop() && !isPausingUpdateRef.current) {
					paginatorRef.current.prepend(visible);
				} else {
					paginatorRef.current.enqueue(visible);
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

		let wasReconnecting = isStreamReconnecting();
		streamDisconnectedRef.current = wasReconnecting;
		let disconnectCursor: string | null = wasReconnecting ? resolveCurrentNewestCursor() : null;
		if (wasReconnecting) {
			markNotificationDisconnectGap(disconnectCursor);
		}
		const unsubStreamStatus = subscribeStreamStatus(() => {
			const nowReconnecting = isStreamReconnecting();
			streamDisconnectedRef.current = nowReconnecting;
			if (!wasReconnecting && nowReconnecting) {
				disconnectCursor = resolveCurrentNewestCursor();
				markNotificationDisconnectGap(disconnectCursor);
			} else if (wasReconnecting && !nowReconnecting) {
				markNotificationDisconnectGap(disconnectCursor);
				reconnectAccountRefreshPendingEpochRef.current = disconnectEpochRef.current;
				disconnectCursor = null;
				recoverNotificationsCatchUp();
			}
			wasReconnecting = nowReconnecting;
		});

		return () => {
			unsubStreamStatus();
			connection?.off('notification', onNotification);
			connection?.off('notificationFlushed', onFlushed);
			connection?.dispose();
		};
	}, [flushNotificationReadAck, hasActiveCatchUpGap, hasNewLiveIdsSince, isTop, markNotificationDisconnectGap, pollingInterval, realtimeMode, recoverNotificationsCatchUp, resolveCurrentNewestCursor, shouldHoldServerRead, snapshotLiveIds]);

	const handlePullRefresh = useCallback(async () => {
		const page = paginatorRef.current;
		const beforeIds = snapshotLiveIds();
		if (shouldHoldServerRead() && !emptyReconnectGapRef.current && (page.getItems ? page.getItems().length : page.items.length) > 0) {
			await page.fetchNewer({
				catchUp: true,
				requestParams: { markAsRead: false },
				toQueue: () => !isTop(),
			});
		} else {
			await page.reload({ keepItems: true });
		}
		const postError = page.getError ? page.getError() : page.error;
		if (page.getSyncError?.() == null && !postError && !hasActiveCatchUpGap()) {
			emptyReconnectGapRef.current = false;
			reconnectCatchUpPendingRef.current = false;
		}
		if (!shouldHoldServerRead() && page.getSyncError?.() == null && !postError) {
			loadedReloadKeyRef.current = reloadKeyRef.current;
			if (hasNewLiveIdsSince(beforeIds)) {
				pendingReadAfterCatchUpRef.current = true;
			}
			flushNotificationReadAck(false);
		}
		if (isTop() && page.getSyncError?.() == null && !postError && !page.getHasCatchUpGap?.()) {
			page.releaseQueue(false);
		}
	}, [flushNotificationReadAck, hasActiveCatchUpGap, hasNewLiveIdsSince, isTop, shouldHoldServerRead, snapshotLiveIds]);

	const renderBody = () => {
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
						void paginator.init();
					},
				}, pakkiI18n.ts.retry),
			);
		}
		if (paginator.items.length === 0) {
			return h(PakkiResult, {
				type: 'empty',
				emptyIcon: 'notifications',
				text: pakkiI18n.ts.noNotifications,
			});
		}

		return h('div', {
			ref: rootElRef,
			className: cx(styles.timelineRoot, className),
			style,
			'data-pakki-notifications-timeline': 'true',
		},
		paginator.syncError != null && h(PakkiSyncErrorBanner, {
			kind: paginator.syncError,
			retrying: paginator.moreFetching,
			onRetry: () => {
				void handlePullRefresh();
			},
			className: styles.syncError,
		}),
		h(PakkiVirtualList<Misskey.entities.Notification>, {
			items: paginator.items,
			estimatedHeight: 120,
			gap: isPakkiUi ? 10 : 0,
			className: styles.notifications,
			renderItem: (notification, index) => {
				const prev = index > 0 ? paginator.items[index - 1] : null;
				const sep = prev ? computeDateSeparatorPair(prev.createdAt, notification.createdAt) : null;

				const isNoteCard = ['reply', 'quote', 'mention'].includes(notification.type) && 'note' in notification;
				const card = h('div', {
					className: styles.item,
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
				},
				h(PakkiDateSeparator, {
					prevText: sep.prevText,
					nextText: sep.nextText,
				}),
				card,
				);
			},
		}),
		paginator.fetchOlderError != null && paginator.canFetchOlder && h(PakkiSyncErrorBanner, {
			kind: paginator.fetchOlderError,
			showRetry: false,
			className: styles.syncError,
		}),
		h(PakkiLoadMoreSentinel, {
			paginator,
			automatic: infiniteScrollEnabled && !paginator.syncError && !paginator.fetchOlderError,
			throttled: true,
			className: styles.moreWrap,
			buttonClassName: styles.moreButton,
			loadingClassName: styles.moreLoading,
			mini: true,
		}),
		);
	};

	const content = renderBody();
	if (pullToRefreshEnabled) {
		return h(PakkiPullToRefresh, { refresher: handlePullRefresh }, content);
	}
	return content;
}

function PakkiNotificationsNotesTab({ direct }: { direct: boolean }) {
	const params = useMemo(() => direct ? { receivedOnly: true } : { excludeDirectMessages: true }, [direct]);
	const paginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: direct ? 'notes/direct-messages' : 'notes/mentions',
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
	const fullPath = usePakkiSnapshotField('fullPath');
	const snapshotUser = usePakkiSnapshotField('user');
	const enableHorizontalSwipe = usePakkiSnapshotField('enableHorizontalSwipe');

	const searchParams = useMemo(
		() => resolveSearchParams(query, fullPath),
		[query, fullPath],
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

	const isSignedIn = Boolean(snapshotUser);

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

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab: isSignedIn ? tab : undefined,
		onTabChange: isSignedIn ? ((next) => setTab(next as PakkiNotificationsTab)) : undefined,
		actions: headerActions,
		swipable: isSignedIn,
		enableHorizontalSwipe: enableHorizontalSwipe ?? true,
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
				direct: false,
			}),
			tab === 'directNotes' && h(PakkiNotificationsNotesTab, {
				key: 'directNotes',
				direct: true,
			}),
		),
	),
	);
}
