<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<component :is="prefer.s.enablePullToRefresh ? MkPullToRefresh : 'div'" ref="outerEl" :refresher="() => refreshNotifications()">
	<MkLoading v-if="paginator.fetching.value"/>

	<MkError v-else-if="paginator.error.value" @retry="reload()"/>

	<div v-else-if="paginator.items.value.length === 0" key="_empty_" ref="emptyEl">
		<slot name="empty"><MkResult type="empty" :text="i18n.ts.noNotifications"/></slot>
	</div>

	<div v-else ref="rootEl" :class="$style.root">
		<div v-if="paginator.syncError.value" :class="$style.syncError">
			<MkSyncErrorBanner
				:kind="paginator.syncError.value"
				:retrying="paginator.refreshing.value || paginator.fetchingNewer.value"
				@retry="retryNotificationsSync()"
			/>
		</div>
		<MkVirtualList v-slot="{ item: notification, index: i }" :items="virtualItems" :estimatedHeight="120" :animate="prefer.s.animation" :class="$style.notifications">
			<div :class="$style.item">
				<div v-if="rowSeparators[i]" :class="$style.date">
					<span><i class="ti ti-chevron-up"></i> {{ rowSeparators[i]!.prevText }}</span>
					<span style="height: 1em; width: 1px; background: var(--MI_THEME-divider);"></span>
					<span>{{ rowSeparators[i]!.nextText }} <i class="ti ti-chevron-down"></i></span>
				</div>
				<MkNote v-if="['reply', 'quote', 'mention'].includes(notification.type) && 'note' in notification" :class="$style.content" :note="notification.note" :withHardMute="true"/>
				<XNotification v-else :class="$style.content" :notification="notification" :withTime="true" :full="true" :contentVisibilityAuto="false"/>
			</div>
		</MkVirtualList>
		<div :class="$style.tail">
			<div v-if="paginator.fetchOlderError.value" :class="$style.syncError">
				<MkSyncErrorBanner
					:kind="paginator.fetchOlderError.value"
					:showRetry="false"
				/>
			</div>
			<div
				v-if="hasAuthoritativeSync && prefer.s.enableInfiniteScroll && paginator.syncError.value == null && paginator.fetchOlderError.value == null && paginator.canFetchOlder.value && !paginator.fetchingOlder.value && !paginator.fetchOlderFailed.value"
				v-appear="paginator.fetchOlder"
				aria-hidden="true"
				:class="$style.sentinel"
			></div>
			<button v-show="hasAuthoritativeSync && paginator.canFetchOlder.value" key="_more_" :disabled="!hasAuthoritativeSync || paginator.fetchingOlder.value" class="_button" :class="$style.more" @click="paginator.fetchOlder">
				<span :class="{ [$style.moreLabelHidden]: paginator.fetchingOlder.value }">{{ i18n.ts.loadMore }}</span>
				<span v-if="paginator.fetchingOlder.value" :class="$style.moreSpinner"><MkLoading :em="true"/></span>
			</button>
		</div>
	</div>
</component>
</template>

<script lang="ts" setup>
import { onUnmounted, onMounted, onActivated, onDeactivated, nextTick, computed, inject, provide, ref, useTemplateRef, markRaw, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { notificationTypes } from 'misskey-js';
import { host } from '@@/js/config.js';
import {
	captureTimelineSnapshotScope,
	isTimelineSnapshotScopeCurrent,
	purgeAccountTimelineSnapshots,
	registerTimelineSnapshotPurgeListener,
} from '@@/js/timeline-snapshot-cache.js';
import type { TimelineSnapshotScope } from '@@/js/timeline-snapshot-cache.js';
import { useInterval } from '@@/js/use-interval.js';
import { useDocumentVisibility } from '@@/js/use-document-visibility.js';
import { createBoundedIncomingBuffer } from '@@/js/bounded-incoming-buffer.js';
import { getScrollContainer, scrollToTop } from '@@/js/scroll.js';
import XNotification from '@/components/MkNotification.vue';
import MkNote from '@/components/MkNote.vue';
import MkSyncErrorBanner from '@/components/MkSyncErrorBanner.vue';
import MkVirtualList from '@/components/MkVirtualList.vue';
import { DI } from '@/di.js';
import { $i } from '@/i.js';
import { isSigningOut } from '@/signout-state.js';
import { clearUnreadNotifications } from '@/accounts.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { useNoteViewStateCache } from '@/composables/use-note-view-cache.js';
import { useStream } from '@/stream.js';
import { isDirectMessageNote } from '@/utility/unified-chat.js';
import { i18n } from '@/i18n.js';
import MkPullToRefresh from '@/components/MkPullToRefresh.vue';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { isSeparatorNeeded, getSeparatorInfo } from '@/utility/timeline-date-separate.js';
import { cloneJsonLike, deepEqual } from '@/utility/deep-equal.js';
import type { JsonLike } from '@/utility/deep-equal.js';
import { Paginator } from '@/utility/paginator.js';
import { onFrontendBootSettled } from '@/utility/route-warmup.js';
import {
	deleteCachedWidgetNotifications,
	readCachedWidgetNotifications,
	writeCachedWidgetNotifications,
} from '@/utility/widget-swr-cache.js';

const props = defineProps<{
	excludeTypes?: typeof notificationTypes[number][] | null;
	deferBoot?: boolean;
}>();

const outerEl = useTemplateRef<HTMLElement | { $el?: HTMLElement }>('outerEl');
const rootEl = useTemplateRef('rootEl');
const emptyEl = useTemplateRef('emptyEl');
const pageScrollRestoring = inject(DI.pageScrollRestoring, null);
let isDeactivated = false;
let isUnmounted = false;
let hasUnacknowledgedStreamNotification = false;
let hasInitialVisibleAck = Boolean(props.deferBoot);
let lastAcknowledgedStateKey: string | null = null;
let markReadInFlight = false;
let pendingCatchUpOnActivate = false;
let pendingOnlineRetryOnActivate = false;
const hasAuthoritativeSync = ref(!props.deferBoot);
let detachBootSettled: (() => void) | null = null;
let detachSnapshotPurge: (() => void) | null = null;
let bootWaitPending = false;
let waitingVisibleOnResize = false;
const currentGroupedFlag = Boolean(prefer.s.useGroupedNotifications);
let activeSnapshotScope: TimelineSnapshotScope | null = props.deferBoot && $i != null
	? captureTimelineSnapshotScope(host, $i.id)
	: null;

function resolveOuterElement(): HTMLElement | null {
	const raw = outerEl.value;
	if (!raw) return null;
	if (raw instanceof HTMLElement) return raw;
	return raw.$el instanceof HTMLElement ? raw.$el : null;
}

function isElementChainVisible(el: HTMLElement | null): boolean {
	if (!el || !el.isConnected) return false;
	let cur: HTMLElement | null = el;
	while (cur) {
		const style = window.getComputedStyle(cur);
		if (style.display === 'none' || style.visibility === 'hidden') return false;
		cur = cur.parentElement;
	}
	return true;
}

function isTimelineActivelyVisible(): boolean {
	if (isDeactivated || window.document.visibilityState !== 'visible') return false;
	const el = rootEl.value ?? emptyEl.value;
	return isElementChainVisible(el);
}

function purgeCurrentNotificationSnapshots(): void {
	const accountId = activeSnapshotScope?.accountId ?? $i?.id ?? null;
	if (accountId) {
		void purgeAccountTimelineSnapshots(host, accountId);
	}
}

const paginator = currentGroupedFlag ? markRaw(new Paginator('i/notifications-grouped', {
	limit: 20,
	computedParams: computed(() => ({
		excludeTypes: props.excludeTypes ?? undefined,
		excludeDirectMessages: true,
		markAsRead: false,
	})),
	useShallowRef: true,
	onAuthError: purgeCurrentNotificationSnapshots,
})) : markRaw(new Paginator('i/notifications', {
	limit: 20,
	computedParams: computed(() => ({
		excludeTypes: props.excludeTypes ?? undefined,
		excludeDirectMessages: true,
		markAsRead: false,
	})),
	useShallowRef: true,
	onAuthError: purgeCurrentNotificationSnapshots,
}));

if (props.deferBoot && activeSnapshotScope != null) {
	const initialCached = readCachedWidgetNotifications({
		scope: activeSnapshotScope,
		grouped: currentGroupedFlag,
		excludeTypes: props.excludeTypes,
	});
	if (initialCached != null) {
		paginator.hydrateFromSnapshot!(initialCached.notifications, {
			canFetchOlder: initialCached.canFetchOlder,
			rawOldestCursor: initialCached.rawOldestCursor,
		});
	}
}

function persistWidgetSnapshot(): void {
	if (!props.deferBoot || !$i || !hasAuthoritativeSync.value || paginator.error.value) return;
	const scope = activeSnapshotScope;
	if (!scope || !isTimelineSnapshotScopeCurrent(scope, isSigningOut)) return;
	if (paginator.items.value.length === 0) {
		deleteCachedWidgetNotifications({
			scope,
			grouped: currentGroupedFlag,
			excludeTypes: props.excludeTypes,
		});
		return;
	}
	writeCachedWidgetNotifications({
		scope,
		grouped: currentGroupedFlag,
		excludeTypes: props.excludeTypes,
		notifications: paginator.items.value,
		canFetchOlder: paginator.canFetchOlder.value,
		rawOldestCursor: paginator.items.value.at(-1)?.id ?? null,
	});
}

const virtualItems = computed(() => [...paginator.items.value]);
const rowSeparators = computed(() => {
	const items = virtualItems.value;
	const list = new Array<ReturnType<typeof getSeparatorInfo>>(items.length);
	list[0] = null;
	for (let i = 1; i < items.length; i++) {
		const prevCreatedAt = items[i - 1].createdAt;
		const currCreatedAt = items[i].createdAt;
		list[i] = isSeparatorNeeded(prevCreatedAt, currCreatedAt)
			? getSeparatorInfo(prevCreatedAt, currCreatedAt)
			: null;
	}
	return list;
});
const notificationNotes = computed(() =>
	paginator.items.value.flatMap(notification => (['reply', 'quote', 'mention'].includes(notification.type) && 'note' in notification ? [notification.note] : [])),
);
provide(DI.noteViewStateCache, useNoteViewStateCache(notificationNotes));

const MIN_POLLING_INTERVAL = 1000 * 10;
const POLLING_INTERVAL =
	prefer.s.pollingInterval === 1 ? MIN_POLLING_INTERVAL * 1.5 * 1.5 :
	prefer.s.pollingInterval === 2 ? MIN_POLLING_INTERVAL * 1.5 :
	prefer.s.pollingInterval === 3 ? MIN_POLLING_INTERVAL :
	MIN_POLLING_INTERVAL;

function acknowledgeVisibleNotifications(options?: { syncServer?: boolean }) {
	if (!hasAuthoritativeSync.value) return;
	if ((props.excludeTypes?.length ?? 0) > 0) return;
	if (
		paginator.fetching.value
		|| paginator.fetchingNewer.value
		|| paginator.refreshing.value
		|| paginator.error.value
		|| paginator.syncError.value != null
	) {
		return;
	}
	if (pendingCatchUpOnActivate || hasNotificationOverflowGap || paginator.hasPendingCatchUpGap()) {
		return;
	}
	if (!isTimelineActivelyVisible()) return;

	const hadUnread = Boolean(
		hasUnacknowledgedStreamNotification
		|| $i?.hasUnreadNotification
		|| ($i?.unreadNotificationsCount ?? 0) > 0,
	);
	const needsInitialAck = !hasInitialVisibleAck;

	if (options?.syncServer && (hadUnread || needsInitialAck)) {
		const stateKey = currentNotificationStateKey();
		if (store.s.realtimeMode) {
			hasInitialVisibleAck = true;
			hasUnacknowledgedStreamNotification = false;
			lastAcknowledgedStateKey = stateKey;
			useStream().send('readNotification');
		} else {
			if (markReadInFlight) return;
			markReadInFlight = true;
			void misskeyApi('notifications/mark-all-as-read', {}).then(() => {
				hasInitialVisibleAck = true;
				hasUnacknowledgedStreamNotification = false;
				lastAcknowledgedStateKey = stateKey;
			}).catch(() => {
				hasUnacknowledgedStreamNotification = true;
			}).finally(() => {
				markReadInFlight = false;
			});
		}
	} else {
		hasInitialVisibleAck = true;
		hasUnacknowledgedStreamNotification = false;
	}

	clearUnreadNotifications();
}

watch([paginator.fetching, paginator.refreshing, paginator.fetchingNewer, hasAuthoritativeSync], ([fetching, refreshing, fetchingNewer, authoritative]) => {
	if (fetching || refreshing || fetchingNewer || paginator.error.value) return;
	if (paginator.hasPendingCatchUpGap() && paginator.syncError.value == null) {
		if (isDeactivated || pageScrollRestoring?.value) {
			pendingCatchUpOnActivate = true;
			return;
		}
		if (window.document.visibilityState !== 'visible') {
			pendingRecoveryWhileHidden = true;
			return;
		}
		if (authoritative) {
			catchUpNotifications();
			return;
		}
	}
	acknowledgeVisibleNotifications({ syncServer: true });
}, { flush: 'post' });

watch(() => Boolean($i?.hasUnreadNotification || ($i?.unreadNotificationsCount ?? 0) > 0), (hasUnread) => {
	if (hasUnread) {
		acknowledgeVisibleNotifications({ syncServer: true });
	}
}, { flush: 'post' });

type NotificationHeadSnapshot = {
	newestId: string | null;
	total: number;
	legacyHeadKey: string | null;
};

function currentNotificationStateKey(): string {
	return `${paginator.getNewestCursorId() ?? ''}:${paginator.items.value.length + paginator.queuedAheadItemsCount.value}`;
}

function buildGroupedHeadIdentityKey(requireMissingNewestId: boolean): string | null {
	if (paginator.queuedAheadItemsCount.value > 0) return null;
	const head = paginator.items.value[0];
	if (!head || (head.type !== 'reaction:grouped' && head.type !== 'renote:grouped')) return null;
	if (requireMissingNewestId && 'newestId' in head && typeof head.newestId === 'string' && head.newestId.length > 0) {
		return null;
	}
	if (head.type === 'reaction:grouped') {
		const sig = head.reactions.map((r) => `${r.user.id}:${r.reaction}`).join(',');
		return `reaction:grouped:${head.id}:${head.createdAt}:${sig}`;
	}
	const sig = head.users.map((u) => u.id).join(',');
	return `renote:grouped:${head.id}:${sig}`;
}

function snapshotNotificationCountAndHead(): NotificationHeadSnapshot {
	return {
		newestId: paginator.getNewestCursorId(),
		total: paginator.items.value.length + paginator.queuedAheadItemsCount.value,
		legacyHeadKey: buildGroupedHeadIdentityKey(true),
	};
}

function recordFetchedNewNotificationsIfChanged(before: NotificationHeadSnapshot): void {
	const afterNewest = paginator.getNewestCursorId();
	const afterTotal = paginator.items.value.length + paginator.queuedAheadItemsCount.value;
	if (
		before.legacyHeadKey != null
		&& afterTotal === before.total
		&& buildGroupedHeadIdentityKey(false) === before.legacyHeadKey
	) {
		lastAcknowledgedStateKey = currentNotificationStateKey();
		return;
	}
	if ((afterNewest !== before.newestId || afterTotal > before.total) && currentNotificationStateKey() !== lastAcknowledgedStateKey) {
		hasUnacknowledgedStreamNotification = true;
	}
}

if (!store.s.realtimeMode) {
	useInterval(async () => {
		if (!isTimelineActivelyVisible()) return;
		if (!hasAuthoritativeSync.value) {
			if (!bootWaitPending && !waitingVisibleOnResize && !paginator.fetching.value && !paginator.refreshing.value) {
				await performDeferredInitialSync();
			}
			return;
		}
		const before = snapshotNotificationCountAndHead();
		await paginator.fetchNewer({
			silent: paginator.syncError.value != null,
			toQueue: () => !isActivelyAtTop(),
		});
		if (!paginator.error.value && paginator.syncError.value == null) {
			recordFetchedNewNotificationsIfChanged(before);
			acknowledgeVisibleNotifications({ syncServer: true });
			persistWidgetSnapshot();
		}
	}, POLLING_INTERVAL, {
		immediate: false,
		afterMounted: true,
	});
}

function isTop() {
	if (scrollContainer == null) return true;
	if (rootEl.value == null) return true;
	const scrollTop = scrollContainer.scrollTop;
	if (scrollTop <= 0) return true;
	const tlTop = rootEl.value.offsetTop - scrollContainer.offsetTop;
	return scrollTop <= tlTop;
}

function isActivelyAtTop(): boolean {
	if (isDeactivated || pageScrollRestoring?.value) return false;
	const el = rootEl.value ?? emptyEl.value;
	if (el != null && !el.isConnected) return false;
	return isTop();
}

function catchUpNotifications() {
	if (isDeactivated || pageScrollRestoring?.value) {
		pendingCatchUpOnActivate = true;
		return;
	}
	if (paginator.fetching.value || paginator.refreshing.value) return;
	if (!hasAuthoritativeSync.value) {
		if (!bootWaitPending && !waitingVisibleOnResize) {
			void performDeferredInitialSync();
		}
		return;
	}
	if (paginator.error.value && paginator.items.value.length === 0) {
		void reload();
		return;
	}
	if (paginator.hasEmptyCatchUpGap() || paginator.items.value.length === 0) {
		if (!paginator.hasEmptyCatchUpGap() && paginator.queuedAheadItemsCount.value === 0) return;
		const before = snapshotNotificationCountAndHead();
		void paginator.softReload({ preserveLiveItems: true }).then((ok) => {
			if (ok && !isUnmounted && !paginator.error.value && paginator.syncError.value == null) {
				recordFetchedNewNotificationsIfChanged(before);
				persistWidgetSnapshot();
				acknowledgeVisibleNotifications({ syncServer: true });
			}
		});
		return;
	}
	const before = snapshotNotificationCountAndHead();
	void paginator.fetchNewer({
		catchUp: true,
		toQueue: () => !isActivelyAtTop(),
		trim: isActivelyAtTop(),
	}).then(() => {
		if (!isUnmounted && !paginator.error.value && paginator.syncError.value == null) {
			recordFetchedNewNotificationsIfChanged(before);
			persistWidgetSnapshot();
			acknowledgeVisibleNotifications({ syncServer: true });
		}
	});
}

function releaseQueue() {
	paginator.releaseQueue();
	if (hasNotificationOverflowGap && !isPausingUpdate) {
		hasNotificationOverflowGap = false;
		catchUpNotifications();
	}
	if (rootEl.value) {
		scrollToTop(rootEl.value);
	}
}

let scrollContainer: HTMLElement | null = null;

function onScrollContainerScroll() {
	if (paginator.queuedAheadItemsCount.value === 0 && !hasNotificationOverflowGap) return;
	if (isActivelyAtTop()) {
		paginator.releaseQueue();
		if (hasNotificationOverflowGap && !isPausingUpdate) {
			hasNotificationOverflowGap = false;
			catchUpNotifications();
		}
	}
}

watch(rootEl, (el) => {
	if (el && scrollContainer == null) {
		scrollContainer = getScrollContainer(el);
		if (scrollContainer == null) return;
		scrollContainer.addEventListener('scroll', onScrollContainerScroll, { passive: true });
	}
}, { immediate: true });

const visibility = useDocumentVisibility();
let isPausingUpdate = false;
let hasNotificationOverflowGap = false;
let pendingRecoveryWhileHidden = false;
let deferredSyncPromise: Promise<void> | null = null;

const pendingNotifications = createBoundedIncomingBuffer<Misskey.entities.Notification>({ maxItems: 100 });
let notificationFrame: number | null = null;
let notificationHiddenTimer: number | null = null;

function cancelNotificationSchedule() {
	if (notificationFrame != null) {
		window.cancelAnimationFrame(notificationFrame);
		notificationFrame = null;
	}
	if (notificationHiddenTimer != null) {
		window.clearTimeout(notificationHiddenTimer);
		notificationHiddenTimer = null;
	}
}

watch(visibility, () => {
	if (visibility.value === 'hidden') {
		isPausingUpdate = true;
	} else {
		flushNotifications();
		isPausingUpdate = false;
		const allowHiddenRecovery = pendingRecoveryWhileHidden;
		pendingRecoveryWhileHidden = false;
		if (isDeactivated || pageScrollRestoring?.value) {
			if (allowHiddenRecovery) {
				pendingCatchUpOnActivate = true;
			}
			return;
		}
		if (isActivelyAtTop()) {
			const hadOverflowGap = hasNotificationOverflowGap;
			releaseQueue();
			if ((allowHiddenRecovery || (paginator.hasPendingCatchUpGap() && paginator.syncError.value == null)) && !hadOverflowGap) {
				catchUpNotifications();
			}
		} else if (((hasNotificationOverflowGap || paginator.hasPendingCatchUpGap()) && paginator.syncError.value == null) || allowHiddenRecovery) {
			hasNotificationOverflowGap = false;
			catchUpNotifications();
		}
		acknowledgeVisibleNotifications({ syncServer: true });
	}
}, { flush: 'post' });

function flushNotifications() {
	cancelNotificationSchedule();
	if (pendingNotifications.size === 0) return;
	const preFlushCursor = paginator.getNewestCursorId();
	const { items: batch, overflowed } = pendingNotifications.flush();
	if (overflowed) {
		paginator.markCatchUpGap(preFlushCursor);
		hasNotificationOverflowGap = true;
	}
	if (isActivelyAtTop() && !isPausingUpdate) {
		paginator.unshiftItems(batch.length === 1 ? batch : [...batch].reverse());
		persistWidgetSnapshot();
		if (hasNotificationOverflowGap) {
			hasNotificationOverflowGap = false;
			catchUpNotifications();
		}
	} else {
		if (paginator.queuedAheadItemsCount.value + batch.length > 100) {
			paginator.markCatchUpGap(preFlushCursor);
			hasNotificationOverflowGap = true;
		}
		for (let i = 0; i < batch.length; i++) {
			paginator.enqueue(batch[i]);
		}
	}
}

function scheduleNotificationFlush() {
	if (notificationFrame != null || notificationHiddenTimer != null) return;
	if (window.document.visibilityState === 'hidden') {
		notificationHiddenTimer = window.setTimeout(flushNotifications, 120);
	} else {
		notificationFrame = window.requestAnimationFrame(flushNotifications);
	}
}

function onNotification(notification: Misskey.entities.Notification) {
	if ('note' in notification && isDirectMessageNote(notification.note)) return;
	const hasTypeFilter = (props.excludeTypes?.length ?? 0) > 0;
	const isMuted = hasTypeFilter ? props.excludeTypes!.includes(notification.type as typeof notificationTypes[number]) : false;
	if (!hasTypeFilter && !isMuted) {
		hasUnacknowledgedStreamNotification = true;
		acknowledgeVisibleNotifications({ syncServer: true });
	}

	if (!isMuted) {
		pendingNotifications.push(notification);
		scheduleNotificationFlush();
	}
}

function onWindowResize() {
	if (hasUnacknowledgedStreamNotification || $i?.hasUnreadNotification || ($i?.unreadNotificationsCount ?? 0) > 0) {
		acknowledgeVisibleNotifications({ syncServer: true });
	}
}

function clearResizeVisibilityWait() {
	if (waitingVisibleOnResize) {
		waitingVisibleOnResize = false;
		window.removeEventListener('resize', onResizeCheckDeferredBoot);
	}
}

function refreshNotifications() {
	if (!hasAuthoritativeSync.value) {
		return performDeferredInitialSync({ silent: false });
	}
	if (paginator.items.value.length > 0 && !paginator.error.value) {
		const syncScope = $i != null ? captureTimelineSnapshotScope(host, $i.id) : null;
		activeSnapshotScope = syncScope;
		const before = snapshotNotificationCountAndHead();
		return paginator.softReload({
			preserveLiveItems: true,
			onAuthError: () => {
				if (syncScope) {
					void purgeAccountTimelineSnapshots(host, syncScope.accountId);
				}
			},
		}).then((ok) => {
			if (ok && !isUnmounted && !paginator.error.value) {
				recordFetchedNewNotificationsIfChanged(before);
				persistWidgetSnapshot();
				acknowledgeVisibleNotifications({ syncServer: true });
			}
		});
	}
	return reload();
}

function retryNotificationsSync() {
	void refreshNotifications();
}

function reload() {
	detachBootSettled?.();
	detachBootSettled = null;
	bootWaitPending = false;
	clearResizeVisibilityWait();
	const reqScope = props.deferBoot && $i != null
		? captureTimelineSnapshotScope(host, $i.id)
		: null;
	activeSnapshotScope = reqScope;
	const before = snapshotNotificationCountAndHead();
	return paginator.reload().then(() => {
		if (isUnmounted || paginator.error.value) return;
		if (props.deferBoot && (!reqScope || reqScope !== activeSnapshotScope || !isTimelineSnapshotScopeCurrent(reqScope, isSigningOut))) return;
		recordFetchedNewNotificationsIfChanged(before);
		hasAuthoritativeSync.value = true;
		persistWidgetSnapshot();
		acknowledgeVisibleNotifications({ syncServer: true });
	});
}

function performDeferredInitialSync(options?: { silent?: boolean }): Promise<void> {
	if (isUnmounted || isDeactivated) return Promise.resolve();
	if (deferredSyncPromise != null) return deferredSyncPromise;
	const silent = options?.silent ?? true;
	const run = (async () => {
		const syncScope = $i != null ? captureTimelineSnapshotScope(host, $i.id) : null;
		activeSnapshotScope = syncScope;
		const before = snapshotNotificationCountAndHead();
		if (paginator.items.value.length > 0) {
			const ok = await paginator.softReload({
				silent,
				preserveLiveItems: true,
				onAuthError: () => {
					if (syncScope) {
						void purgeAccountTimelineSnapshots(host, syncScope.accountId);
					}
				},
			});
			if (ok && !isUnmounted && !isDeactivated && syncScope != null && syncScope === activeSnapshotScope && isTimelineSnapshotScopeCurrent(syncScope, isSigningOut)) {
				recordFetchedNewNotificationsIfChanged(before);
				hasAuthoritativeSync.value = true;
				persistWidgetSnapshot();
				acknowledgeVisibleNotifications({ syncServer: true });
			}
			return;
		}
		await paginator.init({ silent, preserveLiveItems: true });
		if (!isUnmounted && !isDeactivated && !paginator.error.value && syncScope != null && syncScope === activeSnapshotScope && isTimelineSnapshotScopeCurrent(syncScope, isSigningOut)) {
			recordFetchedNewNotificationsIfChanged(before);
			hasAuthoritativeSync.value = true;
			persistWidgetSnapshot();
			acknowledgeVisibleNotifications({ syncServer: true });
		}
	})().finally(() => {
		if (deferredSyncPromise === run) {
			deferredSyncPromise = null;
		}
	});
	deferredSyncPromise = run;
	return run;
}

function onResizeCheckDeferredBoot() {
	if (!waitingVisibleOnResize || isUnmounted || isDeactivated) return;
	if (!isElementChainVisible(resolveOuterElement())) return;
	clearResizeVisibilityWait();
	void performDeferredInitialSync();
}

function runDeferredInitialSync() {
	bootWaitPending = false;
	detachBootSettled = null;
	if (isUnmounted || isDeactivated) return;
	if (isElementChainVisible(resolveOuterElement())) {
		void performDeferredInitialSync();
		return;
	}
	if (!waitingVisibleOnResize) {
		waitingVisibleOnResize = true;
		window.addEventListener('resize', onResizeCheckDeferredBoot, { passive: true });
	}
}

let connection: Misskey.IChannelConnection<Misskey.Channels['main']> | null = null;
let detachStreamRecovery: (() => void) | null = null;

onMounted(() => {
	isDeactivated = false;
	isUnmounted = false;
	window.addEventListener('resize', onWindowResize, { passive: true });
	if (props.deferBoot) {
		detachSnapshotPurge = registerTimelineSnapshotPurgeListener((accountScope) => {
			if (isUnmounted) return;
			const currentScope = activeSnapshotScope;
			if (accountScope != null && currentScope != null && accountScope !== currentScope.accountScope) return;
			cancelNotificationSchedule();
			pendingNotifications.clear();
			hasNotificationOverflowGap = false;
			lastAcknowledgedStateKey = null;
			hasAuthoritativeSync.value = false;
			paginator.clear?.();
			activeSnapshotScope = $i != null ? captureTimelineSnapshotScope(host, $i.id) : null;
			if (!bootWaitPending && !waitingVisibleOnResize && !isDeactivated) {
				void reload();
			}
		});
		bootWaitPending = true;
		detachBootSettled = onFrontendBootSettled(runDeferredInitialSync);
	} else {
		paginator.init();
	}

	if (paginator.computedParams) {
		let lastParams = cloneJsonLike(paginator.computedParams.value as JsonLike);
		watch(paginator.computedParams, (next) => {
			const nextJson = next as JsonLike;
			if (deepEqual(nextJson, lastParams)) return;
			lastParams = cloneJsonLike(nextJson);
			reload();
		}, { immediate: false, deep: true });
	}

	if (store.s.realtimeMode) {
		const stream = useStream();
		connection = stream.useChannel('main');
		connection.on('notification', onNotification);
		connection.on('notificationFlushed', reload);

		let wasDisconnected = false;
		let disconnectCursor: string | null = null;
		let hiddenAt = 0;
		let hiddenCursor: string | null = null;
		const onDisconnected = () => {
			if (!wasDisconnected) {
				disconnectCursor = paginator.getNewestCursorId();
			}
			wasDisconnected = true;
		};
		const onConnected = () => {
			if (!wasDisconnected) return;
			wasDisconnected = false;
			const gapCursor = disconnectCursor;
			disconnectCursor = null;
			paginator.markCatchUpGap(gapCursor);
			if (isDeactivated) {
				pendingCatchUpOnActivate = true;
				return;
			}
			if (window.document.visibilityState !== 'visible') {
				pendingRecoveryWhileHidden = true;
				return;
			}
			pendingRecoveryWhileHidden = false;
			catchUpNotifications();
		};
		const onVisibilityChange = () => {
			if (window.document.visibilityState === 'hidden') {
				hiddenAt = Date.now();
				hiddenCursor = paginator.getNewestCursorId();
			} else if (!pendingRecoveryWhileHidden && hiddenAt > 0 && Date.now() - hiddenAt >= 30_000 && paginator.syncError.value == null) {
				hiddenAt = 0;
				const gapCursor = hiddenCursor;
				hiddenCursor = null;
				paginator.markCatchUpGap(gapCursor);
				if (isDeactivated) {
					pendingCatchUpOnActivate = true;
					return;
				}
				hasNotificationOverflowGap = false;
				catchUpNotifications();
			} else {
				hiddenAt = 0;
				hiddenCursor = null;
			}
		};
		const onOnline = () => {
			if (paginator.syncError.value == null) return;
			if (isDeactivated) {
				pendingOnlineRetryOnActivate = true;
				pendingCatchUpOnActivate = true;
				return;
			}
			if (window.document.visibilityState !== 'visible') {
				pendingRecoveryWhileHidden = true;
				return;
			}
			pendingRecoveryWhileHidden = false;
			catchUpNotifications();
		};
		if (typeof stream.on === 'function') {
			stream.on('_disconnected_', onDisconnected);
			stream.on('_connected_', onConnected);
		}
		window.document.addEventListener('visibilitychange', onVisibilityChange);
		window.addEventListener('online', onOnline);
		detachStreamRecovery = () => {
			if (typeof stream.off === 'function') {
				stream.off('_disconnected_', onDisconnected);
				stream.off('_connected_', onConnected);
			}
			window.document.removeEventListener('visibilitychange', onVisibilityChange);
			window.removeEventListener('online', onOnline);
		};
	} else {
		const onOnline = () => {
			if (paginator.syncError.value == null) return;
			if (isDeactivated) {
				pendingOnlineRetryOnActivate = true;
				pendingCatchUpOnActivate = true;
				return;
			}
			if (window.document.visibilityState !== 'visible') {
				pendingRecoveryWhileHidden = true;
				return;
			}
			pendingRecoveryWhileHidden = false;
			catchUpNotifications();
		};
		window.addEventListener('online', onOnline);
		detachStreamRecovery = () => {
			window.removeEventListener('online', onOnline);
		};
	}
});

function settleActivatedNotifications() {
	if (isDeactivated || isUnmounted || pageScrollRestoring?.value) return;
	if (isActivelyAtTop() && paginator.queuedAheadItemsCount.value > 0) {
		paginator.releaseQueue();
	}
	const needsSync = Boolean(
		pendingCatchUpOnActivate
		|| hasNotificationOverflowGap
		|| paginator.hasPendingCatchUpGap()
		|| hasUnacknowledgedStreamNotification
		|| $i?.hasUnreadNotification
		|| ($i?.unreadNotificationsCount ?? 0) > 0,
	);
	const allowSync = pendingOnlineRetryOnActivate || paginator.syncError.value == null;
	if (needsSync && !paginator.fetching.value && !paginator.refreshing.value && allowSync) {
		pendingOnlineRetryOnActivate = false;
		pendingCatchUpOnActivate = false;
		hasNotificationOverflowGap = false;
		if (!hasAuthoritativeSync.value) {
			if (!bootWaitPending && !waitingVisibleOnResize) {
				void performDeferredInitialSync();
			}
		} else if (!paginator.hasEmptyCatchUpGap() && paginator.items.value.length > 0) {
			const before = snapshotNotificationCountAndHead();
			void paginator.fetchNewer({
				catchUp: true,
				toQueue: () => !isActivelyAtTop(),
				trim: isActivelyAtTop(),
			}).then(() => {
				if (!isUnmounted && !paginator.error.value && paginator.syncError.value == null) {
					recordFetchedNewNotificationsIfChanged(before);
					persistWidgetSnapshot();
					acknowledgeVisibleNotifications({ syncServer: true });
				}
			});
		} else if (paginator.hasEmptyCatchUpGap()) {
			const before = snapshotNotificationCountAndHead();
			void paginator.softReload({ preserveLiveItems: true }).then((ok) => {
				if (ok && !isUnmounted && !paginator.error.value && paginator.syncError.value == null) {
					recordFetchedNewNotificationsIfChanged(before);
					persistWidgetSnapshot();
					acknowledgeVisibleNotifications({ syncServer: true });
				}
			});
		} else {
			void reload();
		}
	}
	void nextTick(() => {
		acknowledgeVisibleNotifications({ syncServer: true });
	});
}

if (pageScrollRestoring != null) {
	watch(pageScrollRestoring, (restoring) => {
		if (!restoring) {
			settleActivatedNotifications();
		}
	});
}

onActivated(() => {
	isDeactivated = false;
	settleActivatedNotifications();
});

onDeactivated(() => {
	isDeactivated = true;
});

onUnmounted(() => {
	isUnmounted = true;
	detachBootSettled?.();
	detachBootSettled = null;
	detachSnapshotPurge?.();
	detachSnapshotPurge = null;
	clearResizeVisibilityWait();
	window.removeEventListener('resize', onWindowResize);
	detachStreamRecovery?.();
	detachStreamRecovery = null;
	if (connection) connection.dispose();
	cancelNotificationSchedule();
	pendingNotifications.clear();
	if (scrollContainer != null) {
		scrollContainer.removeEventListener('scroll', onScrollContainerScroll);
	}
});

defineExpose({
	reload,
	refreshNotifications,
});
</script>

<style lang="scss" module>
.root {
	overflow-anchor: none;
}

.syncError {
	padding: 8px 12px;
	background: var(--MI_THEME-panel);
	border-bottom: solid 0.5px var(--MI_THEME-divider);
}

.notifications {
	container-type: inline-size;
	background: var(--MI_THEME-panel);
}

.item {
	border-bottom: solid 0.5px var(--MI_THEME-divider);
}

.date {
	display: flex;
	font-size: 85%;
	align-items: center;
	justify-content: center;
	gap: 1em;
	padding: 8px 8px;
	margin: 0 auto;
	border-bottom: solid 0.5px var(--MI_THEME-divider);
}

.tail {
	min-height: 54px;
	overflow-anchor: none;
}

.sentinel {
	height: 0;
	pointer-events: none;
}

.more {
	position: relative;
	display: block;
	width: 100%;
	box-sizing: border-box;
	padding: 16px;
	text-align: center;
	background: var(--MI_THEME-panel);
	border-top: solid 0.5px var(--MI_THEME-divider);
}

.moreLabelHidden {
	visibility: hidden;
}

.moreSpinner {
	position: absolute;
	inset: 0;
	display: flex;
	align-items: center;
	justify-content: center;
	pointer-events: none;
}
</style>
