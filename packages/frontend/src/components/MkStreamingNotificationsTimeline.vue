<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<component :is="prefer.s.enablePullToRefresh ? MkPullToRefresh : 'div'" :refresher="prefer.s.enablePullToRefresh ? onPullRefresh : undefined">
	<MkLoading v-if="paginator.fetching.value && !pullRefreshing"/>

	<div v-else-if="paginator.fetching.value"></div>

	<MkError v-else-if="paginator.error.value" @retry="paginator.init()"/>

	<div v-else-if="paginator.items.value.length === 0" key="_empty_">
		<slot name="empty"><MkResult type="empty" :text="i18n.ts.noNotifications"/></slot>
	</div>

	<div v-else ref="rootEl" :class="$style.root">
		<MkVirtualList v-slot="{ item: notification, index: i }" :items="virtualItems" :estimatedHeight="120" :animate="prefer.s.animation" :class="$style.notifications">
			<div :data-scroll-anchor="notification.id" :class="i > 0 && isSeparatorNeeded(paginator.items.value[i - 1].createdAt, notification.createdAt) ? $style.sepGroup : undefined">
				<div v-if="i > 0 && isSeparatorNeeded(paginator.items.value[i - 1].createdAt, notification.createdAt)" :class="$style.date">
					<span><i class="ti ti-chevron-up"></i> {{ getSeparatorInfo(paginator.items.value[i - 1].createdAt, notification.createdAt)?.prevText }}</span>
					<span style="height: 1em; width: 1px; background: var(--MI_THEME-divider);"></span>
					<span>{{ getSeparatorInfo(paginator.items.value[i - 1].createdAt, notification.createdAt)?.nextText }} <i class="ti ti-chevron-down"></i></span>
				</div>
				<div :class="$style.item">
					<MkNote v-if="['reply', 'quote', 'mention'].includes(notification.type) && 'note' in notification" :class="$style.content" :note="notification.note" :withHardMute="true"/>
					<XNotification v-else :class="$style.content" :notification="notification" :withTime="true" :full="true"/>
				</div>
			</div>
		</MkVirtualList>
		<div
			v-if="prefer.s.enableInfiniteScroll && paginator.canFetchOlder.value"
			:key="paginator.items.value.at(-1)?.id"
			v-appear="paginator.fetchOlder"
			aria-hidden="true"
			style="height: 1px"
		></div>
		<div v-if="paginator.fetchingOlder.value" key="_more_loading_" :class="$style.moreLoading">
			<MkLoading :mini="true"/>
		</div>
		<button v-else-if="paginator.canFetchOlder.value" key="_more_" class="_button" :class="$style.more" @click="paginator.fetchOlder">
			{{ i18n.ts.loadMore }}
		</button>
	</div>
</component>
</template>

<script lang="ts" setup>
import { onUnmounted, onMounted, computed, provide, ref, useTemplateRef, markRaw, watch } from 'vue';
import * as Misskey from 'misskey-js';
import { notificationTypes } from 'misskey-js';
import { useInterval } from '@@/js/use-interval.js';
import { useDocumentVisibility } from '@@/js/use-document-visibility.js';
import { getScrollContainer, scrollToTop } from '@@/js/scroll.js';
import XNotification from '@/components/MkNotification.vue';
import MkNote from '@/components/MkNote.vue';
import MkVirtualList from '@/components/MkVirtualList.vue';
import { DI } from '@/di.js';
import { useNoteViewStateCache } from '@/composables/use-note-view-cache.js';
import { useStream } from '@/stream.js';
import { i18n } from '@/i18n.js';
import MkPullToRefresh from '@/components/MkPullToRefresh.vue';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import { isSeparatorNeeded, getSeparatorInfo } from '@/utility/timeline-date-separate.js';
import { Paginator } from '@/utility/paginator.js';

const props = defineProps<{
	excludeTypes?: typeof notificationTypes[number][] | null;
}>();

const rootEl = useTemplateRef('rootEl');

const paginator = prefer.s.useGroupedNotifications ? markRaw(new Paginator('i/notifications-grouped', {
	limit: 20,
	computedParams: computed(() => ({
		excludeTypes: props.excludeTypes ?? undefined,
	})),
	useShallowRef: true,
})) : markRaw(new Paginator('i/notifications', {
	limit: 20,
	computedParams: computed(() => ({
		excludeTypes: props.excludeTypes ?? undefined,
	})),
	useShallowRef: true,
}));

const virtualItems = computed(() => [...paginator.items.value]);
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

if (!store.s.realtimeMode) {
	useInterval(async () => {
		paginator.fetchNewer({
			toQueue: false,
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
	}
});

function onNotification(notification: Misskey.entities.Notification) {
	const isMuted = props.excludeTypes ? props.excludeTypes.includes(notification.type as typeof notificationTypes[number]) : false;
	if (isMuted || window.document.visibilityState === 'visible') {
		if (store.s.realtimeMode) {
			useStream().send('readNotification');
		}
	}

	if (!isMuted) {
		if (isTop() && !isPausingUpdate) {
			paginator.prepend(notification);
		} else {
			paginator.enqueue(notification);
		}
	}
}

const pullRefreshing = ref(false);

async function onPullRefresh(): Promise<void> {
	pullRefreshing.value = true;
	try {
		await reload();
	} finally {
		pullRefreshing.value = false;
	}
}

function reload() {
	return paginator.reload();
}

let connection: Misskey.IChannelConnection<Misskey.Channels['main']> | null = null;

onMounted(() => {
	paginator.init();

	if (paginator.computedParams) {
		watch(paginator.computedParams, () => {
			paginator.reload();
		}, { immediate: false, deep: true });
	}

	if (store.s.realtimeMode) {
		connection = useStream().useChannel('main');
		connection.on('notification', onNotification);
		connection.on('notificationFlushed', reload);
	}
});

onUnmounted(() => {
	if (connection) connection.dispose();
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

.sepGroup {
	display: flex;
	flex-direction: column;
}

.item {
	border-bottom: solid 0.5px var(--MI_THEME-divider);
}

.date {
	display: flex;
	width: 100%;
	box-sizing: border-box;
	font-size: 85%;
	align-items: center;
	justify-content: center;
	gap: 1em;
	padding: 8px 8px;
	margin: 0 auto;
	border-bottom: solid 0.5px var(--MI_THEME-divider);
}

.more {
	display: block;
	width: 100%;
	box-sizing: border-box;
	padding: 16px;
	background: var(--MI_THEME-panel);
	border-top: solid 0.5px var(--MI_THEME-divider);
}

.moreLoading {
	display: flex;
	align-items: center;
	justify-content: center;
	width: 100%;
	padding: 8px 0;
	background: transparent;
}

:global(body[data-ui='pakki']) {
	.notifications {
		background: transparent;
		padding: 4px 0;
	}

	.notifications :global([data-virtual-item]) {
		padding-bottom: 10px !important;
	}

	.sepGroup {
		gap: 10px;
	}

	.item {
		border-bottom: none;
		border-radius: var(--pakki-radius-lg);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface);
		overflow: clip;
	}

	.content {
		content-visibility: visible;
	}

	.date {
		border-bottom: none;
		border-radius: var(--pakki-radius-sm);
		corner-shape: var(--pakki-corner);
		background: var(--pakki-surface-control);
		width: fit-content;
		margin: 2px auto 0;
		padding: 5px 14px;
		color: var(--pakki-fg-muted);
	}

	.more {
		border: none;
		border-radius: var(--pakki-radius-md);
		corner-shape: var(--pakki-corner);
		background: transparent;
		color: var(--pakki-fg-muted);
		-webkit-tap-highlight-color: transparent;
		transition: background-color 140ms var(--pakki-ease-out), color 140ms var(--pakki-ease-out);

		@media (hover: hover) and (pointer: fine) {
			&:hover {
				background: var(--pakki-surface-control);
				color: var(--MI_THEME-fg);
			}
		}

		&:active {
			background: var(--pakki-surface-control);
			color: var(--MI_THEME-fg);
		}
	}
}
</style>
