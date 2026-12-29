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
import { onUnmounted, onMounted, onActivated, onDeactivated, nextTick, computed, inject, provide, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { notificationTypes } from 'misskey-js';
import { getScrollContainer, scrollToTop } from '@@/js/scroll.js';
import XNotification from '@/components/MkNotification.vue';
import MkNote from '@/components/MkNote.vue';
import MkSyncErrorBanner from '@/components/MkSyncErrorBanner.vue';
import MkVirtualList from '@/components/MkVirtualList.vue';
import { DI } from '@/di.js';
import { $i } from '@/i.js';
import { clearUnreadNotifications } from '@/accounts.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { useNoteViewStateCache } from '@/composables/use-note-view-cache.js';
import { useStream } from '@/stream.js';
import { i18n } from '@/i18n.js';
import MkPullToRefresh from '@/components/MkPullToRefresh.vue';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { isSeparatorNeeded, getSeparatorInfo } from '@/utility/timeline-date-separate.js';
import {
	acquireSharedNotificationsEntry,
	normalizeNotificationExcludeTypesKey,
} from '@/utility/notifications-timeline-cache.js';
import type {
	NotificationsConsumerHooks,
	SharedNotificationsEntry,
	SharedNotificationsHandle,
} from '@/utility/notifications-timeline-cache.js';
import { onFrontendBootSettled } from '@/utility/route-warmup.js';

const props = defineProps<{
	excludeTypes?: typeof notificationTypes[number][] | null;
	deferBoot?: boolean;
	autoTrim?: boolean;
}>();

const outerEl = useTemplateRef<HTMLElement | { $el?: HTMLElement }>('outerEl');
const rootEl = useTemplateRef('rootEl');
const emptyEl = useTemplateRef('emptyEl');
const pageScrollRestoring = inject(DI.pageScrollRestoring, null);
let isDeactivated = false;
let isUnmounted = false;
let hasInitialVisibleAck = Boolean(props.deferBoot);
let detachBootSettled: (() => void) | null = null;
let bootWaitPending = false;
let waitingVisibleOnResize = false;
let lastKnownAtTop = true;
let scrollContainer: HTMLElement | null = null;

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
	const atTop = isTop();
	lastKnownAtTop = atTop;
	return atTop;
}

function isParkedOffTop(): boolean {
	if (pageScrollRestoring?.value) return true;
	if (isDeactivated) return !lastKnownAtTop;
	if (!isElementChainVisible(rootEl.value ?? emptyEl.value)) return false;
	return !isTop();
}

let stopEntryWatchers: (() => void) | null = null;
let sharedHandle: SharedNotificationsHandle | null = null;

const consumerHooks: NotificationsConsumerHooks = {
	autoTrim: Boolean(props.autoTrim),
	deferBoot: Boolean(props.deferBoot),
	isDeactivated: () => isDeactivated,
	isPageScrollRestoring: () => Boolean(pageScrollRestoring?.value),
	isActivelyVisible: isTimelineActivelyVisible,
	isActivelyAtTop,
	isParkedOffTop,
	isWaitingInitialBoot: () => bootWaitPending || waitingVisibleOnResize,
	onStateUpdated: () => {
		acknowledgeVisibleNotifications({ syncServer: true });
	},
	onPurged: () => {
		if (isUnmounted) return;
		if (!props.deferBoot) return;
		hasInitialVisibleAck = Boolean(props.deferBoot);
	},
};

function bindEntry(nextHandle: SharedNotificationsHandle): void {
	sharedHandle = nextHandle;
	entryRef.value = nextHandle.entry;
	stopEntryWatchers?.();
	const entry = nextHandle.entry;
	const stopSyncWatch = watch(
		[entry.paginator.fetching, entry.paginator.refreshing, entry.paginator.fetchingNewer, entry.hasAuthoritativeSync],
		([fetching, refreshing, fetchingNewer, authoritative]) => {
			if (fetching || refreshing || fetchingNewer || entry.paginator.error.value) return;
			if (entry.paginator.hasPendingCatchUpGap() && entry.paginator.syncError.value == null) {
				if (isDeactivated || pageScrollRestoring?.value) {
					entry.settleActivatedConsumer(consumerHooks);
					return;
				}
				if (window.document.visibilityState !== 'visible') {
					return;
				}
				if (authoritative) {
					entry.catchUp();
					return;
				}
			}
			acknowledgeVisibleNotifications({ syncServer: true });
		},
		{ flush: 'post' },
	);
	stopEntryWatchers = stopSyncWatch;
}

const initialHandle = acquireSharedNotificationsEntry({
	excludeTypes: props.excludeTypes,
	deferBoot: Boolean(props.deferBoot),
	hooks: consumerHooks,
});
const entryRef = shallowRef<SharedNotificationsEntry>(initialHandle.entry);
bindEntry(initialHandle);

const paginator = computed(() => entryRef.value.paginator);
const hasAuthoritativeSync = computed(() => !props.deferBoot || entryRef.value.hasAuthoritativeSync.value);

const virtualItems = computed(() => [...paginator.value.items.value]);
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
	paginator.value.items.value.flatMap(notification => (['reply', 'quote', 'mention'].includes(notification.type) && 'note' in notification ? [notification.note] : [])),
);
provide(DI.noteViewStateCache, useNoteViewStateCache(notificationNotes));

function acknowledgeVisibleNotifications(options?: { syncServer?: boolean }) {
	const entry = entryRef.value;
	if (!hasAuthoritativeSync.value) return;
	if (entry.hasTypeFilter()) return;
	if (
		entry.paginator.fetching.value
		|| entry.paginator.fetchingNewer.value
		|| entry.paginator.refreshing.value
		|| entry.paginator.error.value
		|| entry.paginator.syncError.value != null
	) {
		return;
	}
	if (entry.hasNotificationOverflowGap.value || entry.paginator.hasPendingCatchUpGap()) {
		return;
	}
	if (!isTimelineActivelyVisible()) return;

	const hadUnread = Boolean(
		entry.hasUnacknowledgedStreamNotification.value
		|| $i?.hasUnreadNotification
		|| ($i?.unreadNotificationsCount ?? 0) > 0,
	);
	const needsInitialAck = !hasInitialVisibleAck;

	if (options?.syncServer && (hadUnread || needsInitialAck)) {
		const stateKey = entry.currentStateKey();
		if (store.s.realtimeMode) {
			hasInitialVisibleAck = true;
			entry.hasUnacknowledgedStreamNotification.value = false;
			entry.lastAcknowledgedStateKey = stateKey;
			useStream().send('readNotification');
		} else {
			if (entry.markReadInFlight) return;
			entry.markReadInFlight = true;
			void misskeyApi('notifications/mark-all-as-read', {}).then(() => {
				hasInitialVisibleAck = true;
				entry.hasUnacknowledgedStreamNotification.value = false;
				entry.lastAcknowledgedStateKey = stateKey;
			}).catch(() => {
				entry.hasUnacknowledgedStreamNotification.value = true;
			}).finally(() => {
				entry.markReadInFlight = false;
			});
		}
	} else {
		hasInitialVisibleAck = true;
		entry.hasUnacknowledgedStreamNotification.value = false;
	}

	clearUnreadNotifications();
}

watch(() => Boolean($i?.hasUnreadNotification || ($i?.unreadNotificationsCount ?? 0) > 0), (hasUnread) => {
	if (hasUnread) {
		acknowledgeVisibleNotifications({ syncServer: true });
	}
}, { flush: 'post' });

function releaseQueue() {
	entryRef.value.releaseQueue();
	if (rootEl.value) {
		scrollToTop(rootEl.value);
	}
}

function onScrollContainerScroll() {
	const atTop = isActivelyAtTop();
	if (atTop) {
		if (entryRef.value.paginator.queuedAheadItemsCount.value > 0 || entryRef.value.hasNotificationOverflowGap.value) {
			entryRef.value.releaseQueue();
		}
		entryRef.value.tryAutoTrim();
	}
}

watch(rootEl, (el) => {
	if (el && scrollContainer == null) {
		scrollContainer = getScrollContainer(el);
		if (scrollContainer == null) return;
		scrollContainer.addEventListener('scroll', onScrollContainerScroll, { passive: true });
	}
}, { immediate: true });

function clearResizeVisibilityWait() {
	if (waitingVisibleOnResize) {
		waitingVisibleOnResize = false;
		window.removeEventListener('resize', onResizeCheckDeferredBoot);
	}
}

function onWindowResize() {
	if (props.autoTrim && !isElementChainVisible(resolveOuterElement())) {
		entryRef.value.tryAutoTrim();
	}
	const entry = entryRef.value;
	if (entry.hasUnacknowledgedStreamNotification.value || $i?.hasUnreadNotification || ($i?.unreadNotificationsCount ?? 0) > 0) {
		acknowledgeVisibleNotifications({ syncServer: true });
	}
}

function refreshNotifications() {
	return entryRef.value.refresh();
}

function retryNotificationsSync() {
	void refreshNotifications();
}

function reload() {
	detachBootSettled?.();
	detachBootSettled = null;
	bootWaitPending = false;
	clearResizeVisibilityWait();
	return entryRef.value.reload();
}

function onResizeCheckDeferredBoot() {
	if (!waitingVisibleOnResize || isUnmounted || isDeactivated) return;
	if (!isElementChainVisible(resolveOuterElement())) return;
	clearResizeVisibilityWait();
	void entryRef.value.performDeferredInitialSync();
}

function runDeferredInitialSync() {
	bootWaitPending = false;
	detachBootSettled = null;
	if (isUnmounted || isDeactivated) return;
	if (isElementChainVisible(resolveOuterElement())) {
		void entryRef.value.performDeferredInitialSync();
		return;
	}
	if (!waitingVisibleOnResize) {
		waitingVisibleOnResize = true;
		window.addEventListener('resize', onResizeCheckDeferredBoot, { passive: true });
	}
}

let lastExcludeTypesKey = normalizeNotificationExcludeTypesKey(props.excludeTypes);

function reacquireIfFilterChanged(): void {
	const nextKey = normalizeNotificationExcludeTypesKey(props.excludeTypes);
	if (nextKey === lastExcludeTypesKey) return;
	lastExcludeTypesKey = nextKey;
	detachBootSettled?.();
	detachBootSettled = null;
	bootWaitPending = false;
	clearResizeVisibilityWait();
	const prevHandle = sharedHandle;
	const nextHandle = acquireSharedNotificationsEntry({
		excludeTypes: props.excludeTypes,
		deferBoot: Boolean(props.deferBoot),
		hooks: consumerHooks,
	});
	bindEntry(nextHandle);
	prevHandle?.release();
	hasInitialVisibleAck = Boolean(props.deferBoot);
	if (!nextHandle.entry.hasAuthoritativeSync.value) {
		if (props.deferBoot) {
			if (isElementChainVisible(resolveOuterElement())) {
				void nextHandle.entry.performDeferredInitialSync();
			} else if (!waitingVisibleOnResize) {
				waitingVisibleOnResize = true;
				window.addEventListener('resize', onResizeCheckDeferredBoot, { passive: true });
			}
		} else {
			void nextHandle.entry.performDeferredInitialSync({ silent: false, forceImmediate: true });
		}
	} else {
		void nextTick(() => {
			acknowledgeVisibleNotifications({ syncServer: true });
		});
	}
}

watch(() => normalizeNotificationExcludeTypesKey(props.excludeTypes), () => {
	reacquireIfFilterChanged();
});

onMounted(() => {
	isDeactivated = false;
	isUnmounted = false;
	window.addEventListener('resize', onWindowResize, { passive: true });
	if (props.deferBoot) {
		if (!entryRef.value.hasAuthoritativeSync.value) {
			bootWaitPending = true;
			detachBootSettled = onFrontendBootSettled(runDeferredInitialSync);
		} else {
			void nextTick(() => {
				acknowledgeVisibleNotifications({ syncServer: true });
			});
		}
	} else if (!entryRef.value.hasAuthoritativeSync.value) {
		void entryRef.value.performDeferredInitialSync({ silent: false, forceImmediate: true });
	} else {
		void nextTick(() => {
			acknowledgeVisibleNotifications({ syncServer: true });
		});
	}
});

function settleActivatedNotifications() {
	if (isDeactivated || isUnmounted || pageScrollRestoring?.value) return;
	entryRef.value.settleActivatedConsumer(consumerHooks);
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
	if (scrollContainer != null && rootEl.value != null) {
		lastKnownAtTop = isTop();
	}
	isDeactivated = true;
	if (props.autoTrim || lastKnownAtTop) {
		entryRef.value.tryAutoTrim();
	}
});

onUnmounted(() => {
	isUnmounted = true;
	detachBootSettled?.();
	detachBootSettled = null;
	clearResizeVisibilityWait();
	window.removeEventListener('resize', onWindowResize);
	stopEntryWatchers?.();
	stopEntryWatchers = null;
	if (scrollContainer != null) {
		scrollContainer.removeEventListener('scroll', onScrollContainerScroll);
	}
	sharedHandle?.release();
	sharedHandle = null;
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
