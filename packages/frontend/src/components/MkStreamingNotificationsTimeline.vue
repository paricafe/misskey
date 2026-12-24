<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<component :is="prefer.s.enablePullToRefresh ? MkPullToRefresh : 'div'" :refresher="() => reload()">
	<MkLoading v-if="paginator.fetching.value"/>

	<MkError v-else-if="paginator.error.value" @retry="paginator.init()"/>

	<div v-else-if="paginator.items.value.length === 0" key="_empty_" ref="emptyEl">
		<slot name="empty"><MkResult type="empty" :text="i18n.ts.noNotifications"/></slot>
	</div>

	<div v-else ref="rootEl" :class="$style.root">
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
			<div
				v-if="prefer.s.enableInfiniteScroll && paginator.canFetchOlder.value && !paginator.fetchingOlder.value && !paginator.fetchOlderFailed.value"
				v-appear="paginator.fetchOlder"
				aria-hidden="true"
				:class="$style.sentinel"
			></div>
			<button v-show="paginator.canFetchOlder.value" key="_more_" :disabled="paginator.fetchingOlder.value" class="_button" :class="$style.more" @click="paginator.fetchOlder">
				<span :class="{ [$style.moreLabelHidden]: paginator.fetchingOlder.value }">{{ i18n.ts.loadMore }}</span>
				<span v-if="paginator.fetchingOlder.value" :class="$style.moreSpinner"><MkLoading :em="true"/></span>
			</button>
		</div>
	</div>
</component>
</template>

<script lang="ts" setup>
import { getCurrentInstance, onUnmounted, onMounted, onActivated, onDeactivated, nextTick, computed, provide, useTemplateRef, markRaw, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { notificationTypes } from 'misskey-js';
import { useInterval } from '@@/js/use-interval.js';
import { useDocumentVisibility } from '@@/js/use-document-visibility.js';
import { getScrollContainer, scrollToTop } from '@@/js/scroll.js';
import XNotification from '@/components/MkNotification.vue';
import MkNote from '@/components/MkNote.vue';
import MkVirtualList from '@/components/MkVirtualList.vue';
import { DI } from '@/di.js';
import { $i } from '@/i.js';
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
import { cancelFrontendWarmup, enqueueFrontendWarmup } from '@/utility/route-warmup.js';

const props = defineProps<{
	excludeTypes?: typeof notificationTypes[number][] | null;
	deferBoot?: boolean;
}>();

const bootWarmupId = `widget:notifications:${getCurrentInstance()?.uid ?? 'default'}`;

const rootEl = useTemplateRef('rootEl');
const emptyEl = useTemplateRef('emptyEl');
let isDeactivated = false;
let hasUnacknowledgedStreamNotification = false;

function isTimelineActivelyVisible(): boolean {
	if (isDeactivated || window.document.visibilityState !== 'visible') return false;
	const el = rootEl.value ?? emptyEl.value;
	if (!el || !el.isConnected) return false;
	let cur: HTMLElement | null = el;
	while (cur) {
		const style = window.getComputedStyle(cur);
		if (style.display === 'none' || style.visibility === 'hidden') return false;
		cur = cur.parentElement;
	}
	return true;
}

const paginator = prefer.s.useGroupedNotifications ? markRaw(new Paginator('i/notifications-grouped', {
	limit: 20,
	computedParams: computed(() => ({
		excludeTypes: props.excludeTypes ?? undefined,
		excludeDirectMessages: true,
	})),
	useShallowRef: true,
})) : markRaw(new Paginator('i/notifications', {
	limit: 20,
	computedParams: computed(() => ({
		excludeTypes: props.excludeTypes ?? undefined,
		excludeDirectMessages: true,
	})),
	useShallowRef: true,
}));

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
	if ((props.excludeTypes?.length ?? 0) > 0) return;
	if (paginator.fetching.value || paginator.error.value) return;
	if (!isTimelineActivelyVisible()) return;

	const hadUnread = Boolean(
		hasUnacknowledgedStreamNotification
		|| $i?.hasUnreadNotification
		|| ($i?.unreadNotificationsCount ?? 0) > 0,
	);
	hasUnacknowledgedStreamNotification = false;

	if (options?.syncServer && hadUnread) {
		if (store.s.realtimeMode) {
			useStream().send('readNotification');
		} else {
			void misskeyApi('notifications/mark-all-as-read', {}).catch(() => {});
		}
	}

	clearUnreadNotifications();
}

watch([paginator.fetching, paginator.refreshing, paginator.fetchingNewer], ([fetching, refreshing, fetchingNewer]) => {
	if (!fetching && !refreshing && !fetchingNewer && !paginator.error.value) {
		acknowledgeVisibleNotifications({ syncServer: true });
	}
}, { flush: 'post' });

watch(() => Boolean($i?.hasUnreadNotification || ($i?.unreadNotificationsCount ?? 0) > 0), (hasUnread) => {
	if (hasUnread) {
		acknowledgeVisibleNotifications({ syncServer: true });
	}
}, { flush: 'post' });

if (!store.s.realtimeMode) {
	useInterval(async () => {
		if (!isTimelineActivelyVisible()) return;
		paginator.fetchNewer({
			toQueue: () => !isTop(),
		});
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

function releaseQueue() {
	paginator.releaseQueue();
	scrollToTop(rootEl.value!);
}

let scrollContainer: HTMLElement | null = null;

function onScrollContainerScroll() {
	if (paginator.queuedAheadItemsCount.value === 0) return;
	if (isTop()) {
		paginator.releaseQueue();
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

watch(visibility, () => {
	if (visibility.value === 'hidden') {
		isPausingUpdate = true;
	} else {
		isPausingUpdate = false;
		if (isTop()) {
			releaseQueue();
		}
		acknowledgeVisibleNotifications({ syncServer: true });
	}
}, { flush: 'post' });

let pendingNotifications: Misskey.entities.Notification[] = [];
let notificationFrame: number | null = null;

function flushNotifications() {
	notificationFrame = null;
	if (pendingNotifications.length === 0) return;
	const batch = pendingNotifications;
	pendingNotifications = [];
	if (isTop() && !isPausingUpdate) {
		paginator.unshiftItems(batch.length === 1 ? batch : batch.toReversed());
	} else {
		for (let i = 0; i < batch.length; i++) {
			paginator.enqueue(batch[i]);
		}
	}
}

function onNotification(notification: Misskey.entities.Notification) {
	if ('note' in notification && isDirectMessageNote(notification.note)) return;
	const hasTypeFilter = (props.excludeTypes?.length ?? 0) > 0;
	const isMuted = hasTypeFilter ? props.excludeTypes!.includes(notification.type as typeof notificationTypes[number]) : false;
	if (!hasTypeFilter && !isMuted) {
		if (isTimelineActivelyVisible()) {
			hasUnacknowledgedStreamNotification = false;
			if (store.s.realtimeMode) {
				useStream().send('readNotification');
			}
			clearUnreadNotifications();
		} else {
			hasUnacknowledgedStreamNotification = true;
		}
	}

	if (!isMuted) {
		pendingNotifications.push(notification);
		if (notificationFrame == null) {
			notificationFrame = window.requestAnimationFrame(flushNotifications);
		}
	}
}

function onWindowResize() {
	if (hasUnacknowledgedStreamNotification || $i?.hasUnreadNotification || ($i?.unreadNotificationsCount ?? 0) > 0) {
		acknowledgeVisibleNotifications({ syncServer: true });
	}
}

function reload() {
	cancelFrontendWarmup(bootWarmupId);
	return paginator.reload();
}

let connection: Misskey.IChannelConnection<Misskey.Channels['main']> | null = null;
let detachStreamRecovery: (() => void) | null = null;

onMounted(() => {
	isDeactivated = false;
	window.addEventListener('resize', onWindowResize, { passive: true });
	if (props.deferBoot) {
		enqueueFrontendWarmup({
			id: bootWarmupId,
			group: 'boot:widgets',
			lane: 'idle',
			priority: 2,
			mode: 'repeatable',
			resource: 'network',
			allowOnSaveData: true,
			run: async () => {
				if (isDeactivated) return;
				await paginator.init({ background: true });
			},
		});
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
		let hiddenAt = 0;
		const catchUpNotifications = () => {
			if (paginator.fetching.value) return;
			if (paginator.error.value && paginator.items.value.length === 0) {
				void paginator.init();
				return;
			}
			if (paginator.items.value.length === 0) return;
			void paginator.fetchNewer({
				catchUp: true,
				toQueue: () => !isTop(),
				trim: isTop(),
			});
		};
		const onDisconnected = () => {
			wasDisconnected = true;
		};
		const onConnected = () => {
			if (!wasDisconnected) return;
			wasDisconnected = false;
			catchUpNotifications();
		};
		const onVisibilityChange = () => {
			if (window.document.visibilityState === 'hidden') {
				hiddenAt = Date.now();
			} else if (hiddenAt > 0 && Date.now() - hiddenAt >= 30_000) {
				hiddenAt = 0;
				catchUpNotifications();
			} else {
				hiddenAt = 0;
			}
		};
		if (typeof stream.on === 'function') {
			stream.on('_disconnected_', onDisconnected);
			stream.on('_connected_', onConnected);
		}
		window.document.addEventListener('visibilitychange', onVisibilityChange);
		detachStreamRecovery = () => {
			if (typeof stream.off === 'function') {
				stream.off('_disconnected_', onDisconnected);
				stream.off('_connected_', onConnected);
			}
			window.document.removeEventListener('visibilitychange', onVisibilityChange);
		};
	}
});

onActivated(() => {
	isDeactivated = false;
	if (isTop() && paginator.queuedAheadItemsCount.value > 0) {
		paginator.releaseQueue();
	}
	const needsSync = Boolean(
		hasUnacknowledgedStreamNotification
		|| $i?.hasUnreadNotification
		|| ($i?.unreadNotificationsCount ?? 0) > 0,
	);
	if (needsSync && !paginator.fetching.value) {
		if (paginator.items.value.length > 0) {
			void paginator.fetchNewer({
				catchUp: true,
				toQueue: () => !isTop(),
				trim: isTop(),
			});
		} else {
			void paginator.init();
		}
	}
	void nextTick(() => {
		acknowledgeVisibleNotifications({ syncServer: true });
	});
});

onDeactivated(() => {
	isDeactivated = true;
});

onUnmounted(() => {
	cancelFrontendWarmup(bootWarmupId);
	window.removeEventListener('resize', onWindowResize);
	detachStreamRecovery?.();
	detachStreamRecovery = null;
	if (connection) connection.dispose();
	if (notificationFrame != null) {
		window.cancelAnimationFrame(notificationFrame);
		notificationFrame = null;
	}
	pendingNotifications = [];
	if (scrollContainer != null) {
		scrollContainer.removeEventListener('scroll', onScrollContainerScroll);
	}
});

defineExpose({
	reload,
});
</script>

<style lang="scss" module>
.root {
	overflow-anchor: none;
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
