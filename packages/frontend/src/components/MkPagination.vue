<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<component :is="prefer.s.enablePullToRefresh && pullToRefresh ? MkPullToRefresh : 'div'" :refresher="() => paginator.timelineTelemetry?.retry(refreshPagination) ?? refreshPagination()" @contextmenu.prevent.stop="onContextmenu">
	<div>
		<MkPaginationControl v-if="props.withControl" :paginator="paginator" style="margin-bottom: 10px"/>

		<Transition
			:enterActiveClass="prefer.s.animation ? $style.transition_fade_enterActive : ''"
			:leaveActiveClass="prefer.s.animation ? $style.transition_fade_leaveActive : ''"
			:enterFromClass="prefer.s.animation ? $style.transition_fade_enterFrom : ''"
			:leaveToClass="prefer.s.animation ? $style.transition_fade_leaveTo : ''"
			:mode="prefer.s.animation ? 'out-in' : undefined"
		>
			<MkLoading v-if="paginator.fetching.value"/>

			<MkError v-else-if="paginator.error.value" @retry="retrySync"/>

			<div v-else-if="paginator.items.value.length === 0" key="_empty_">
				<slot name="empty"><MkResult type="empty"/></slot>
			</div>

			<div v-else key="_root_" class="_gaps">
				<MkSyncErrorBanner
					v-if="paginator.syncError?.value"
					:kind="paginator.syncError.value"
					:retrying="paginator.refreshing.value || paginator.fetchingNewer.value"
					@retry="retrySync"
				/>
				<div v-if="direction === 'up' || direction === 'both' || upButtonVisible" v-show="upButtonVisible" :class="$style.moreWrap">
					<MkSyncErrorBanner
						v-if="upButtonFetchError"
						:kind="upButtonFetchError"
						:showRetry="false"
						style="margin-bottom: 8px;"
					/>
					<div
						v-if="!upButtonLoading"
						v-appear="shouldEnableInfiniteScroll && !upButtonFetchFailed ? onUpButtonAppear : null"
						aria-hidden="true"
						:class="$style.sentinel"
					></div>
					<MkButton :wait="upButtonLoading" :class="$style.more" primary rounded @click="upButtonClick">
						<span :class="{ [$style.moreLabelHidden]: upButtonLoading }">{{ i18n.ts.loadMore }}</span>
						<span v-if="upButtonLoading" :class="$style.moreSpinner"><MkLoading :em="true" :colored="false"/></span>
					</MkButton>
				</div>
				<slot :items="getValue(paginator.items)" :fetching="paginator.fetching.value || paginator.fetchingOlder.value"></slot>
				<div v-if="direction === 'down' || direction === 'both'" v-show="downButtonVisible" ref="downWrapEl" :class="$style.moreWrap">
					<MkSyncErrorBanner
						v-if="downButtonFetchError"
						:kind="downButtonFetchError"
						:showRetry="false"
						style="margin-bottom: 8px;"
					/>
					<div
						v-if="!downButtonLoading"
						v-appear="shouldEnableInfiniteScroll && !downButtonFetchFailed ? onDownButtonAppear : null"
						aria-hidden="true"
						:class="$style.sentinel"
					></div>
					<MkButton :wait="downButtonLoading" :class="$style.more" primary rounded @click="downButtonClick">
						<span :class="{ [$style.moreLabelHidden]: downButtonLoading }">{{ i18n.ts.loadMore }}</span>
						<span v-if="downButtonLoading" :class="$style.moreSpinner"><MkLoading :em="true" :colored="false"/></span>
					</MkButton>
				</div>
			</div>
		</Transition>
	</div>
</component>
</template>

<script lang="ts">
export type MkPaginationOptions = {
	autoLoad?: boolean;
	direction?: 'up' | 'down' | 'both';
	pullToRefresh?: boolean;
	withControl?: boolean;
	forceDisableInfiniteScroll?: boolean;
};
</script>

<script lang="ts" setup generic="T extends IPaginator">
import { isLink } from '@@/js/is-link.js';
import { getScrollContainer } from '@@/js/scroll.js';
import { runTimelineRetry } from '@@/js/telemetry/flows.js';
import { onMounted, onActivated, onDeactivated, onBeforeUnmount, inject, computed, watch, unref, useTemplateRef } from 'vue';
import type { UnwrapRef } from 'vue';
import type { IPaginator } from '@/utility/paginator.js';
import MkButton from '@/components/MkButton.vue';
import MkSyncErrorBanner from '@/components/MkSyncErrorBanner.vue';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';
import MkPullToRefresh from '@/components/MkPullToRefresh.vue';
import MkPaginationControl from '@/components/MkPaginationControl.vue';
import { cloneJsonLike, deepEqual } from '@/utility/deep-equal.js';
import type { JsonLike } from '@/utility/deep-equal.js';
import { DI } from '@/di.js';
import {
	buildClassicHistoryScrollKey,
	clearClassicHistoryPaginatorWindowSlot,
	consumeClassicHistoryPaginatorWindow,
	getClassicSessionHistoryEntryId,
	isClassicMainHistoryRouter,
	onBeforeClassicHistoryStep,
	setClassicHistoryPaginatorWindow,
} from '@/utility/history-scroll-store.js';
import * as os from '@/os.js';

const props = withDefaults(defineProps<MkPaginationOptions & {
	paginator: T;
}>(), {
	autoLoad: true,
	direction: 'down',
	pullToRefresh: true,
	withControl: false,
	forceDisableInfiniteScroll: false,
});

const shouldEnableInfiniteScroll = computed(() => {
	return prefer.r.enableInfiniteScroll.value
		&& !props.forceDisableInfiniteScroll
		&& props.paginator.syncError?.value == null;
});

function refreshPagination() {
	const paginator = props.paginator;
	if (paginator.items.value.length > 0 && !paginator.error.value) {
		return paginator.softReload().then(() => {});
	}
	return paginator.reload();
}

function retrySync() {
	const paginator = props.paginator;
	runTimelineRetry(paginator.timelineTelemetry, () => {
		if (paginator.error.value) return paginator.init();
		return paginator.softReload();
	});
}

function onContextmenu(ev: PointerEvent) {
	if (ev.target && isLink(ev.target as HTMLElement)) return;
	if (window.getSelection()?.toString() !== '') return;

	os.contextMenu([{
		icon: 'ti ti-refresh',
		text: i18n.ts.reload,
		action: () => {
			runTimelineRetry(props.paginator.timelineTelemetry, () => props.paginator.reload());
		},
	}], ev);
}

function getValue(v: IPaginator['items']) {
	return unref(v) as UnwrapRef<T['items']>;
}

const injectedRouter = inject(DI.router, null);
const boundToMainHistory = isClassicMainHistoryRouter(injectedRouter);
let instanceHistoryKey: string | null = boundToMainHistory
	? buildClassicHistoryScrollKey(getClassicSessionHistoryEntryId(), injectedRouter.getCurrentFullPath())
	: null;
let isHistoryActive = true;

function persistPaginatorHistoryWindow(): void {
	if (instanceHistoryKey == null) return;
	const slotKey = props.paginator.getHistorySlotKey?.();
	const snap = props.paginator.exportHistorySnapshot?.();
	if (slotKey && snap) {
		setClassicHistoryPaginatorWindow(instanceHistoryKey, slotKey, snap);
	}
}

function tryRestorePaginatorHistoryWindow(): boolean {
	if (instanceHistoryKey == null) return false;
	const slotKey = props.paginator.getHistorySlotKey?.();
	if (!slotKey || !props.paginator.restoreHistorySnapshot) return false;
	const saved = consumeClassicHistoryPaginatorWindow(instanceHistoryKey, slotKey);
	if (!saved) return false;
	return props.paginator.restoreHistorySnapshot(saved);
}

const stopBeforeHistoryStep = boundToMainHistory
	? onBeforeClassicHistoryStep(() => {
		if (!isHistoryActive) return;
		persistPaginatorHistoryWindow();
	})
	: null;

if (props.autoLoad) {
	onMounted(() => {
		if (!tryRestorePaginatorHistoryWindow()) {
			props.paginator.init();
		}
	});
}

onActivated(() => {
	isHistoryActive = true;
	if (boundToMainHistory) {
		const nextKey = buildClassicHistoryScrollKey(getClassicSessionHistoryEntryId(), injectedRouter.getCurrentFullPath());
		const slotKey = props.paginator.getHistorySlotKey?.();
		if (nextKey !== instanceHistoryKey) {
			instanceHistoryKey = nextKey;
			if (!tryRestorePaginatorHistoryWindow() && props.autoLoad) {
				if (props.paginator.resetForFreshHistoryEntry) {
					void props.paginator.resetForFreshHistoryEntry();
				} else {
					void props.paginator.init();
				}
			}
		} else if (slotKey) {
			clearClassicHistoryPaginatorWindowSlot(instanceHistoryKey, slotKey);
		}
	}
	syncLookaheadObserver();
});

onDeactivated(() => {
	persistPaginatorHistoryWindow();
	isHistoryActive = false;
	disconnectLookaheadObserver();
	props.paginator.cancelPrefetchedOlder?.();
});

onBeforeUnmount(() => {
	stopBeforeHistoryStep?.();
	disconnectLookaheadObserver();
	props.paginator.cancelPrefetchedOlder?.();
});

if (props.paginator.computedParams) {
	let lastParams = cloneJsonLike(props.paginator.computedParams.value as JsonLike);
	watch(props.paginator.computedParams, (next) => {
		const nextJson = next as JsonLike;
		if (deepEqual(nextJson, lastParams)) return;
		lastParams = cloneJsonLike(nextJson);
		props.paginator.reload();
	}, { immediate: false, deep: true });
}

const upButtonVisible = computed(() => {
	return props.paginator.order.value === 'oldest' ? props.paginator.canFetchOlder.value : props.paginator.canFetchNewer.value;
});
const upButtonLoading = computed(() => {
	return props.paginator.order.value === 'oldest' ? props.paginator.fetchingOlder.value : props.paginator.fetchingNewer.value;
});
const upButtonFetchFailed = computed(() => {
	return props.paginator.order.value === 'oldest'
		? props.paginator.fetchOlderFailed.value
		: Boolean(props.paginator.fetchNewerFailed?.value);
});
const upButtonFetchError = computed(() => {
	return props.paginator.order.value === 'oldest'
		? (props.paginator.fetchOlderError?.value ?? null)
		: (props.paginator.fetchNewerError?.value ?? null);
});

function onUpButtonAppear() {
	if (upButtonFetchFailed.value) return;
	upButtonClick();
}

function upButtonClick() {
	const paginator = props.paginator;
	const load = () => paginator.order.value === 'oldest' ? paginator.fetchOlder() : paginator.fetchNewer({ directional: true });
	if (upButtonFetchFailed.value) runTimelineRetry(paginator.timelineTelemetry, load);
	else void load();
}

const downButtonVisible = computed(() => {
	return props.paginator.order.value === 'oldest' ? props.paginator.canFetchNewer.value : props.paginator.canFetchOlder.value;
});
const downButtonLoading = computed(() => {
	return props.paginator.order.value === 'oldest' ? props.paginator.fetchingNewer.value : props.paginator.fetchingOlder.value;
});
const downButtonFetchFailed = computed(() => {
	return props.paginator.order.value === 'oldest'
		? Boolean(props.paginator.fetchNewerFailed?.value)
		: props.paginator.fetchOlderFailed.value;
});
const downButtonFetchError = computed(() => {
	return props.paginator.order.value === 'oldest'
		? (props.paginator.fetchNewerError?.value ?? null)
		: (props.paginator.fetchOlderError?.value ?? null);
});

function onDownButtonAppear() {
	if (downButtonFetchFailed.value) return;
	downButtonClick();
}

function downButtonClick() {
	const paginator = props.paginator;
	const load = () => paginator.order.value === 'oldest' ? paginator.fetchNewer({ directional: true }) : paginator.fetchOlder();
	if (downButtonFetchFailed.value) runTimelineRetry(paginator.timelineTelemetry, load);
	else void load();
}

const downWrapEl = useTemplateRef<HTMLElement>('downWrapEl');
let lookaheadObserver: IntersectionObserver | null = null;

function disconnectLookaheadObserver(): void {
	if (lookaheadObserver) {
		lookaheadObserver.disconnect();
		lookaheadObserver = null;
	}
}

function syncLookaheadObserver(): void {
	disconnectLookaheadObserver();
	if (typeof window === 'undefined' || typeof window.IntersectionObserver !== 'function') return;
	const el = downWrapEl.value;
	if (
		!el
		|| !isHistoryActive
		|| !shouldEnableInfiniteScroll.value
		|| (props.direction !== 'down' && props.direction !== 'both')
		|| !downButtonVisible.value
		|| downButtonLoading.value
		|| downButtonFetchFailed.value
		|| props.paginator.order.value !== 'newest'
		|| !props.paginator.canSpeculativePrefetchOlder?.()
	) {
		return;
	}
	const root = getScrollContainer(el.parentElement);
	lookaheadObserver = new window.IntersectionObserver((entries) => {
		if (entries.some((entry) => entry.isIntersecting)) {
			props.paginator.prefetchOlder?.();
		}
	}, { root, rootMargin: '1400px 0px' });
	lookaheadObserver.observe(el);
}

watch(
	[
		downWrapEl,
		shouldEnableInfiniteScroll,
		() => props.direction,
		downButtonVisible,
		downButtonLoading,
		downButtonFetchFailed,
		() => props.paginator.order.value,
		() => props.paginator.items.value.length,
		() => props.paginator.fetching.value,
		() => props.paginator.refreshing.value,
	],
	syncLookaheadObserver,
	{ flush: 'post' },
);

defineSlots<{
	empty: () => void;
	default: (props: { items: UnwrapRef<T['items']>, fetching: boolean }) => void;
}>();
</script>

<style lang="scss" module>
.transition_fade_enterActive,
.transition_fade_leaveActive {
	transition: opacity 0.125s ease;
}
.transition_fade_enterFrom,
.transition_fade_leaveTo {
	opacity: 0;
}

.moreWrap {
	position: relative;
	overflow-anchor: none;
}

.sentinel {
	height: 0;
	pointer-events: none;
}

.more {
	position: relative;
	margin-left: auto;
	margin-right: auto;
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
