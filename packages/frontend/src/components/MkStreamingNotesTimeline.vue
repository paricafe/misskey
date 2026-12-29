<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<component :is="prefer.s.enablePullToRefresh ? MkPullToRefresh : 'div'" :refresher="() => paginator.timelineTelemetry?.retry(reloadTimeline) ?? reloadTimeline()">
	<MkSkeletonNote v-if="paginator.fetching.value" :count="5"/>

	<MkError v-else-if="paginator.error.value" @retry="retryTimelineSync()"/>

	<div v-else-if="virtualItems.length === 0 && (backingItemCount === 0 || !paginator.canFetchOlder.value)" key="_empty_" ref="emptyEl">
		<slot name="empty"><MkResult type="empty" :text="i18n.ts.noNotes"/></slot>
	</div>

	<div v-else ref="rootEl" :class="$style.root">
		<div v-if="paginator.syncError?.value" :class="$style.syncError">
			<MkSyncErrorBanner
				:kind="paginator.syncError.value"
				:retrying="isSyncingNow"
				@retry="retryTimelineSync()"
			/>
		</div>
		<div v-if="showNewButton" :class="$style.new">
			<button class="_button" :class="$style.newButton" @click="releaseQueue()"><i class="ti ti-circle-arrow-up"></i> {{ i18n.ts.newNote }}</button>
		</div>
		<div :class="[$style.syncAnchor, { [$style.withNewButton]: showNewButton }]">
			<Transition
				:enterActiveClass="$style.syncPillEnterActive"
				:leaveActiveClass="$style.syncPillLeaveActive"
				:enterFromClass="$style.syncPillHidden"
				:leaveToClass="$style.syncPillHidden"
			>
				<div v-if="showSyncOverlay" :class="$style.syncPill" role="status" :aria-label="i18n.ts.loading">
					<MkLoading :em="true"/>
				</div>
			</Transition>
		</div>
		<MkVirtualList ref="virtualListRef" v-slot="{ item: note, index: i }" :items="virtualItems" :animate="prefer.s.animation && props.active" :suppressAnchoring="isScrollingToTop" :class="$style.notes">
			<div v-if="rowSeparators[i]">
				<div :class="$style.date">
					<span><i class="ti ti-chevron-up"></i> {{ rowSeparators[i]!.prevText }}</span>
					<span style="height: 1em; width: 1px; background: var(--MI_THEME-divider);"></span>
					<span>{{ rowSeparators[i]!.nextText }} <i class="ti ti-chevron-down"></i></span>
				</div>
				<MkNote :class="$style.note" :note="note" :withHardMute="true"/>
			</div>
			<div v-else-if="note._shouldInsertAd_">
				<MkNote :class="$style.note" :note="note" :withHardMute="true"/>
				<div :class="$style.ad">
					<MkAd :preferForms="['horizontal', 'horizontal-big']"/>
				</div>
			</div>
			<MkNote v-else :class="$style.note" :note="note" :withHardMute="true"/>
		</MkVirtualList>
		<div ref="tailEl" :class="$style.tail">
			<div v-if="paginator.fetchOlderError?.value" :class="$style.syncError">
				<MkSyncErrorBanner
					:kind="paginator.fetchOlderError.value"
					:showRetry="false"
				/>
			</div>
			<div
				v-if="prefer.s.enableInfiniteScroll && paginator.syncError?.value == null && paginator.fetchOlderError?.value == null && paginator.canFetchOlder.value && !paginator.fetchingOlder.value && !paginator.fetchOlderFailed.value"
				v-appear="onReachBottom"
				aria-hidden="true"
				:class="$style.sentinel"
			></div>
			<button v-show="paginator.canFetchOlder.value" key="_more_" :disabled="paginator.fetchingOlder.value" class="_button" :class="$style.more" @click="loadOlder">
				<span :class="{ [$style.moreLabelHidden]: paginator.fetchingOlder.value }">{{ i18n.ts.loadMore }}</span>
				<span v-if="paginator.fetchingOlder.value" :class="$style.moreSpinner"><MkLoading :em="true"/></span>
			</button>
		</div>
	</div>
</component>
</template>

<script lang="ts" setup>
import { computed, inject, watch, watchEffect, onActivated, onDeactivated, onBeforeUnmount, onUnmounted, provide, useTemplateRef, onMounted, shallowRef, ref, markRaw } from 'vue';
import * as Misskey from 'misskey-js';
import { useInterval } from '@@/js/use-interval.js';
import { useDocumentVisibility } from '@@/js/use-document-visibility.js';
import { createBoundedIncomingBuffer } from '@@/js/bounded-incoming-buffer.js';
import { getScrollContainer } from '@@/js/scroll.js';
import { runTimelineRetry } from '@@/js/telemetry/flows.js';
import type { BasicTimelineType } from '@/timelines.js';
import type { SoundStore } from '@/preferences/def.js';
import type { JsonLike } from '@/utility/deep-equal.js';
import type { IPaginator, MisskeyEntity } from '@/utility/paginator.js';
import MkPullToRefresh from '@/components/MkPullToRefresh.vue';
import { cloneJsonLike, deepEqual } from '@/utility/deep-equal.js';
import { useStream } from '@/stream.js';
import { isDirectMessageNote } from '@/utility/unified-chat.js';
import * as sound from '@/utility/sound.js';
import { $i } from '@/i.js';
import { instance } from '@/instance.js';
import { prefer } from '@/preferences.js';
import { store } from '@/store.js';
import MkNote from '@/components/MkNote.vue';
import MkSkeletonNote from '@/components/MkSkeletonNote.vue';
import MkVirtualList from '@/components/MkVirtualList.vue';
import MkButton from '@/components/MkButton.vue';
import MkSyncErrorBanner from '@/components/MkSyncErrorBanner.vue';
import { i18n } from '@/i18n.js';
import { DI } from '@/di.js';
import { useNoteViewStateCache } from '@/composables/use-note-view-cache.js';
import { applyNoteStreamEditPatch, revalidateUnsubscribedNotes } from '@/composables/use-note-capture.js';
import { checkNoteWordMute } from '@/utility/check-word-mute.js';
import { globalEvents, useGlobalEvent } from '@/events.js';
import { isSeparatorNeeded, getSeparatorInfo } from '@/utility/timeline-date-separate.js';
import { Paginator } from '@/utility/paginator.js';
import { trimTimelinePaginatorForBackground } from '@/utility/timeline-cache.js';
import type { TimelineCacheEntry } from '@/utility/timeline-cache.js';

const props = withDefaults(defineProps<{
	src: BasicTimelineType | 'mentions' | 'directs' | 'list' | 'antenna' | 'channel' | 'role';
	list?: string;
	antenna?: string;
	channel?: string;
	role?: string;
	sound?: boolean;
	customSound?: SoundStore | null;
	withRenotes?: boolean;
	withReplies?: boolean;
	withSensitive?: boolean;
	onlyFiles?: boolean;
	cacheEntry?: TimelineCacheEntry | null;
	active?: boolean;
	revealed?: boolean;
	scrollContainerEl?: HTMLElement | null;
	restoringScroll?: boolean;
}>(), {
	withRenotes: true,
	withReplies: false,
	withSensitive: true,
	onlyFiles: false,
	sound: false,
	customSound: null,
	cacheEntry: null,
	active: true,
	revealed: false,
	scrollContainerEl: null,
	restoringScroll: false,
});

provide('inTimeline', true);
provide('tl_withSensitive', computed(() => props.withSensitive));
provide(DI.inChannel, computed(() => props.src === 'channel' ? props.channel ?? null : null));

const isViewDeactivated = ref(false);
const isPanelVisible = computed(() => !isViewDeactivated.value && (props.active || props.revealed));
provide(DI.timelinePanelVisible, isPanelVisible);

const hasCacheEntry = props.cacheEntry != null;
let paginator: IPaginator<Misskey.entities.Note>;

if (props.cacheEntry != null) {
	paginator = props.cacheEntry.paginator;
} else if (props.src === 'antenna') {
	paginator = markRaw(new Paginator('antennas/notes', {
		computedParams: computed(() => ({
			antennaId: props.antenna!,
			excludeDirectMessages: true,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'home') {
	paginator = markRaw(new Paginator('notes/timeline', {
		computedParams: computed(() => ({
			withRenotes: props.withRenotes,
			withFiles: props.onlyFiles ? true : undefined,
			excludeDirectMessages: true,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'local') {
	paginator = markRaw(new Paginator('notes/local-timeline', {
		computedParams: computed(() => ({
			withRenotes: props.withRenotes,
			withReplies: props.withReplies,
			withFiles: props.onlyFiles ? true : undefined,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'social') {
	paginator = markRaw(new Paginator('notes/hybrid-timeline', {
		computedParams: computed(() => ({
			withRenotes: props.withRenotes,
			withReplies: props.withReplies,
			withFiles: props.onlyFiles ? true : undefined,
			excludeDirectMessages: true,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'global') {
	paginator = markRaw(new Paginator('notes/global-timeline', {
		computedParams: computed(() => ({
			withRenotes: props.withRenotes,
			withFiles: props.onlyFiles ? true : undefined,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'mentions') {
	paginator = markRaw(new Paginator('notes/mentions', {
		params: {
			excludeDirectMessages: true,
		},
		useShallowRef: true,
	}));
} else if (props.src === 'directs') {
	paginator = markRaw(new Paginator('notes/direct-messages', {
		params: {
			receivedOnly: true,
		},
		useShallowRef: true,
	}));
} else if (props.src === 'list') {
	paginator = markRaw(new Paginator('notes/user-list-timeline', {
		computedParams: computed(() => ({
			withRenotes: props.withRenotes,
			withFiles: props.onlyFiles ? true : undefined,
			listId: props.list!,
			excludeDirectMessages: true,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'channel') {
	paginator = markRaw(new Paginator('channels/timeline', {
		computedParams: computed(() => ({
			channelId: props.channel!,
		})),
		useShallowRef: true,
	}));
} else if (props.src === 'role') {
	paginator = markRaw(new Paginator('roles/notes', {
		computedParams: computed(() => ({
			roleId: props.role!,
		})),
		useShallowRef: true,
	}));
} else {
	throw new Error('Unrecognized timeline type: ' + props.src);
}

const displayedItems = hasCacheEntry ? shallowRef<(Misskey.entities.Note & MisskeyEntity)[]>([...paginator.items.value]) : null;
if (displayedItems != null) {
	let hasInitialSnapshot = displayedItems.value.length > 0;
	watchEffect(() => {
		const visible = isPanelVisible.value;
		if (visible || !hasInitialSnapshot) {
			const items = paginator.items.value;
			if (visible || items.length > 0) {
				displayedItems.value = [...items];
				hasInitialSnapshot = items.length > 0;
			}
		} else if (paginator.items.value.length < displayedItems.value.length) {
			displayedItems.value = [...paginator.items.value];
		}
	});
}

function isHardMutedTimelineNote(note: Misskey.entities.Note): boolean {
	if (!$i || ($i.hardMutedWords?.length ?? 0) === 0) return false;
	const target = Misskey.note.isPureRenote(note) && note.renote != null ? note.renote : note;
	return Boolean(checkNoteWordMute(target, $i, $i.hardMutedWords));
}

const backingItemCount = computed(() => (displayedItems != null ? displayedItems.value.length : paginator.items.value.length));

const virtualItems = computed(() => {
	const raw = displayedItems != null ? displayedItems.value : paginator.items.value;
	if (!$i || ($i.hardMutedWords?.length ?? 0) === 0) {
		return displayedItems != null ? raw : [...raw];
	}
	return raw.filter((note) => !isHardMutedTimelineNote(note));
});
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
const noteViewStateCache = useNoteViewStateCache(displayedItems ?? paginator.items);
provide(DI.noteViewStateCache, noteViewStateCache);

let hadPanelDeactivationGap = false;
watch(isPanelVisible, (visible, wasVisible) => {
	if (!visible) {
		if (wasVisible && backingItemCount.value > 0) {
			hadPanelDeactivationGap = true;
		}
		if (wasVisible) {
			trimTimelineForBackground();
		}
		return;
	}
	if (!hadPanelDeactivationGap) return;
	hadPanelDeactivationGap = false;
	if (!$i || !store.s.realtimeMode) return;
	const ids: string[] = [];
	const seen = new Set<string>();
	const minUpdatedAtById = new Map<string, string | null>();
	const maxUpdatedAtById = new Map<string, string | null>();
	const recordKnownUpdatedAt = (target: Misskey.entities.Note | null | undefined) => {
		if (!target?.id || target.isHidden) return;
		const next = target.updatedAt ?? null;
		if (!minUpdatedAtById.has(target.id)) {
			minUpdatedAtById.set(target.id, next);
		} else {
			const prevMin = minUpdatedAtById.get(target.id) ?? null;
			if ((next == null && prevMin != null) || (next != null && prevMin != null && next < prevMin)) {
				minUpdatedAtById.set(target.id, next);
			}
		}
		if (!maxUpdatedAtById.has(target.id)) {
			maxUpdatedAtById.set(target.id, next);
		} else {
			const prevMax = maxUpdatedAtById.get(target.id) ?? null;
			if ((next != null && prevMax == null) || (next != null && prevMax != null && next > prevMax)) {
				maxUpdatedAtById.set(target.id, next);
			}
		}
	};
	const recordTreeUpdatedAt = (note: Misskey.entities.Note | null | undefined) => {
		if (!note?.id) return;
		recordKnownUpdatedAt(note);
		recordKnownUpdatedAt(note.renote);
		recordKnownUpdatedAt(note.reply);
		recordKnownUpdatedAt(note.threadRoot);
	};
	const pushNoteIds = (note: Misskey.entities.Note | null | undefined) => {
		if (!note?.id) return;
		recordTreeUpdatedAt(note);
		if (!seen.has(note.id) && ids.length < 100) {
			seen.add(note.id);
			ids.push(note.id);
		}
		if (!note.isHidden && Misskey.note.isPureRenote(note) && note.renote?.id && !seen.has(note.renote.id) && ids.length < 100) {
			seen.add(note.renote.id);
			ids.push(note.renote.id);
		}
	};
	for (const state of noteViewStateCache.prioritizedStates()) {
		if (ids.length < 100) {
			pushNoteIds(state.note);
		} else {
			recordTreeUpdatedAt(state.note);
		}
	}
	for (const item of virtualItems.value) {
		if (ids.length < 100) {
			pushNoteIds(item);
		} else {
			recordTreeUpdatedAt(item);
		}
	}
	if (ids.length > 0) {
		const versionSkewIds = new Set<string>();
		for (const id of ids) {
			if ((minUpdatedAtById.get(id) ?? null) !== (maxUpdatedAtById.get(id) ?? null)) {
				versionSkewIds.add(id);
			}
		}
		void revalidateUnsubscribedNotes(ids, minUpdatedAtById, versionSkewIds);
	}
});

const SYNC_SHOW_DELAY_MS = 150;
const SYNC_MIN_VISIBLE_MS = 250;
const isSyncingNow = computed(() => (
	props.cacheEntry ? props.cacheEntry.isSyncing.value : (paginator.fetchingNewer.value || paginator.refreshing.value)
));
const isSyncingOverlay = computed(() => (
	isSyncingNow.value
	&& paginator.syncError?.value == null
	&& virtualItems.value.length > 0
));
const showSyncOverlay = ref(false);
let syncDelayTimer: number | null = null;
let syncHideTimer: number | null = null;
let syncShownAt = 0;

function clearSyncTimers() {
	if (syncDelayTimer != null) {
		window.clearTimeout(syncDelayTimer);
		syncDelayTimer = null;
	}
	if (syncHideTimer != null) {
		window.clearTimeout(syncHideTimer);
		syncHideTimer = null;
	}
}

watch(isSyncingOverlay, (syncing) => {
	clearSyncTimers();
	if (syncing) {
		if (showSyncOverlay.value) return;
		syncDelayTimer = window.setTimeout(() => {
			syncDelayTimer = null;
			syncShownAt = Date.now();
			showSyncOverlay.value = true;
		}, SYNC_SHOW_DELAY_MS);
	} else if (showSyncOverlay.value) {
		const elapsed = Date.now() - syncShownAt;
		const remaining = Math.max(0, SYNC_MIN_VISIBLE_MS - elapsed);
		if (remaining === 0) {
			showSyncOverlay.value = false;
		} else {
			syncHideTimer = window.setTimeout(() => {
				syncHideTimer = null;
				showSyncOverlay.value = false;
			}, remaining);
		}
	}
}, { immediate: true });

const TOP_TOLERANCE_PX = 4;
const SCROLL_TO_TOP_ARRIVAL_PX = 1;
const SCROLL_TO_TOP_FALLBACK_MS = 1200;

const rootEl = useTemplateRef('rootEl');
const emptyEl = useTemplateRef('emptyEl');
const tailEl = useTemplateRef('tailEl');
const virtualListRef = useTemplateRef('virtualListRef');
const injectedStickyTop = inject(DI.currentStickyTop, null);
const pageScrollRestoring = inject(DI.pageScrollRestoring, null);
const isScrollingToTop = ref(false);
const showNewButton = computed(() => paginator.queuedAheadItemsCount.value > 0 && !isScrollingToTop.value);
let scrollContainer: HTMLElement | null = null;
let scrollStateFrame: number | null = null;
let cachedRootOffsetTop = 0;
let scrollToTopToken = 0;
let cleanupScrollToTop: (() => void) | null = null;

function onReachBottom() {
	if (!props.active) return;
	void paginator.fetchOlder();
}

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
	const el = tailEl.value;
	if (
		!el
		|| !props.active
		|| isViewDeactivated.value
		|| !prefer.s.enableInfiniteScroll
		|| paginator.syncError?.value != null
		|| !paginator.canFetchOlder.value
		|| paginator.fetchingOlder.value
		|| paginator.fetchOlderFailed.value
		|| !paginator.canSpeculativePrefetchOlder?.()
	) {
		return;
	}
	const root = getScrollContainer(el.parentElement);
	lookaheadObserver = new window.IntersectionObserver((entries) => {
		if (entries.some((entry) => entry.isIntersecting)) {
			paginator.prefetchOlder?.();
		}
	}, { root, rootMargin: '1400px 0px' });
	lookaheadObserver.observe(el);
}

watch(
	[
		tailEl,
		() => props.active,
		() => prefer.r?.enableInfiniteScroll?.value ?? prefer.s.enableInfiniteScroll,
		() => paginator.canFetchOlder.value,
		() => paginator.fetchingOlder.value,
		() => paginator.fetchOlderFailed.value,
		() => paginator.syncError?.value,
		() => paginator.fetching.value,
		() => paginator.items.value.length,
	],
	syncLookaheadObserver,
	{ flush: 'post' },
);

function getStickyTopOffset(): number {
	const injected = injectedStickyTop?.value ?? 0;
	if (Number.isFinite(injected) && injected > 0) return injected;
	if (rootEl.value == null) return 0;
	const raw = window.getComputedStyle(rootEl.value).getPropertyValue('--MI-stickyTop');
	const parsed = Number.parseFloat(raw);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function isTop(): boolean {
	if (scrollContainer == null) {
		if (window.scrollY <= TOP_TOLERANCE_PX) return true;
		if (rootEl.value == null) return false;
		const rootRect = rootEl.value.getBoundingClientRect();
		if (rootRect.width === 0 && rootRect.height === 0) return false;
		return rootRect.top >= getStickyTopOffset() - TOP_TOLERANCE_PX;
	}
	const scrollTop = scrollContainer.scrollTop;
	if (scrollTop <= TOP_TOLERANCE_PX) return true;
	if (rootEl.value == null) return false;
	if (scrollTop > Math.max(400, cachedRootOffsetTop + 64)) return false;
	const containerRect = scrollContainer.getBoundingClientRect();
	const rootRect = rootEl.value.getBoundingClientRect();
	if (
		(containerRect.width === 0 && containerRect.height === 0)
		|| (rootRect.width === 0 && rootRect.height === 0)
	) {
		return false;
	}
	const visibleTop = containerRect.top + scrollContainer.clientTop + getStickyTopOffset();
	cachedRootOffsetTop = Math.max(0, rootRect.top - visibleTop + scrollTop);
	return rootRect.top >= visibleTop - TOP_TOLERANCE_PX;
}

function isActivelyAtTop(): boolean {
	if (isViewDeactivated.value || !props.active || props.restoringScroll || pageScrollRestoring?.value) {
		return false;
	}
	const hostEl = rootEl.value ?? emptyEl.value;
	if (hostEl == null || !hostEl.isConnected) {
		return false;
	}
	if (rootEl.value == null) {
		return true;
	}
	return isTop();
}

function syncScrollTopState() {
	if (isViewDeactivated.value || props.restoringScroll || pageScrollRestoring?.value || isScrollingToTop.value) return;
	const topNow = isTop();
	if (props.cacheEntry) {
		props.cacheEntry.isAtTop.value = topNow;
	}
	if (props.active && topNow && paginator.queuedAheadItemsCount.value > 0) {
		paginator.releaseQueue();
		onStandaloneQueueReleased?.();
	}
}

function onScrollContainerScroll() {
	if (paginator.queuedAheadItemsCount.value === 0 && !props.cacheEntry) return;
	if (scrollStateFrame != null) return;
	scrollStateFrame = window.requestAnimationFrame(() => {
		scrollStateFrame = null;
		syncScrollTopState();
	});
}

function bindScrollContainer(next: HTMLElement | null) {
	if (scrollContainer === next) return;
	if (scrollStateFrame != null) {
		window.cancelAnimationFrame(scrollStateFrame);
		scrollStateFrame = null;
	}
	cachedRootOffsetTop = 0;
	if (scrollContainer != null) {
		scrollContainer.removeEventListener('scroll', onScrollContainerScroll);
	}
	scrollContainer = next;
	if (scrollContainer != null) {
		scrollContainer.addEventListener('scroll', onScrollContainerScroll, { passive: true });
		const shouldDeferInitialSync = props.restoringScroll
			|| (
				props.cacheEntry != null
				&& props.cacheEntry.scrollTop > TOP_TOLERANCE_PX
				&& !props.cacheEntry.isAtTop.value
				&& scrollContainer.scrollTop <= TOP_TOLERANCE_PX
			);
		if (!shouldDeferInitialSync) {
			syncScrollTopState();
		}
	}
}

watch(() => [props.scrollContainerEl, rootEl.value] as const, ([explicitContainer, el]) => {
	const target = explicitContainer ?? (el ? getScrollContainer(el) : null);
	if (target) {
		bindScrollContainer(target);
	}
}, { immediate: true });

watch(() => props.restoringScroll, (restoring) => {
	if (!restoring) {
		syncScrollTopState();
	}
});

if (pageScrollRestoring != null) {
	watch(pageScrollRestoring, (restoring) => {
		if (!restoring) {
			syncScrollTopState();
			onStandaloneActivated?.();
		}
	});
}

watch(() => props.active, (isActiveNow) => {
	if (!isActiveNow) {
		cancelScrollToTop(false);
	} else {
		syncScrollTopState();
	}
});

let adInsertionCounter = 0;

function playNoteSound(lastNote: Misskey.entities.Note) {
	if (!props.sound) return;
	if (props.customSound) {
		sound.playMisskeySfxFile(props.customSound);
	} else {
		sound.playMisskeySfx($i && (lastNote.userId === $i.id) ? 'noteMy' : 'note');
	}
}

const pendingPrependNotes = createBoundedIncomingBuffer<Misskey.entities.Note & MisskeyEntity>({ maxItems: 100 });
let prependFrame: number | null = null;
let prependHiddenTimer: number | null = null;
let hasStreamOverflowGap = false;
let flushPendingPrependsNow: (() => void) | null = null;
let onStandaloneQueueReleased: (() => void) | null = null;
let onStandaloneActivated: (() => void) | null = null;
let disconnectLegacyChannel: (() => void) | null = null;

function cancelPendingPrependSchedule() {
	if (prependFrame != null) {
		window.cancelAnimationFrame(prependFrame);
		prependFrame = null;
	}
	if (prependHiddenTimer != null) {
		window.clearTimeout(prependHiddenTimer);
		prependHiddenTimer = null;
	}
}

function resolvePaginatorAnchorEndIndex(): number {
	const vEnd = virtualListRef.value?.getViewportEndIndex() ?? 0;
	const vItems = virtualItems.value;
	if (vEnd <= 0 || vItems.length === 0) return 0;
	if (vEnd >= vItems.length) return paginator.items.value.length;
	const anchorItem = vItems[Math.min(vItems.length - 1, vEnd - 1)];
	const rawIdx = anchorItem ? paginator.items.value.findIndex(n => n.id === anchorItem.id) : -1;
	return rawIdx >= 0 ? rawIdx + 1 : vEnd;
}

function trimTimelineForBackground(): void {
	if (isScrollingToTop.value || props.restoringScroll || Boolean(pageScrollRestoring?.value)) {
		return;
	}
	const anchorEndIndex = resolvePaginatorAnchorEndIndex();
	if (props.cacheEntry != null) {
		props.cacheEntry.trimForBackground(anchorEndIndex);
	} else {
		const target = resolveScrollTarget();
		const atTopStationary = isTop() && getTargetScrollTop(target) <= TOP_TOLERANCE_PX;
		trimTimelinePaginatorForBackground(paginator, { atTopStationary, anchorEndIndex });
	}
	if (displayedItems != null && displayedItems.value.length !== paginator.items.value.length) {
		displayedItems.value = [...paginator.items.value];
	}
}

if (hasCacheEntry) {
	props.cacheEntry?.setViewportHooks({
		getAnchorEndIndex: resolvePaginatorAnchorEndIndex,
		isPanelVisible: () => isPanelVisible.value,
	});
	watch(() => [props.sound, props.active] as const, ([soundEnabled, activeNow]) => {
		props.cacheEntry?.setSoundHandler(soundEnabled && activeNow ? playNoteSound : null);
	}, { immediate: true });
} else {
	onMounted(() => {
		void paginator.init();

		if (paginator.computedParams) {
			let lastParams = cloneJsonLike(paginator.computedParams.value as JsonLike);
			watch(paginator.computedParams, (next) => {
				const nextJson = next as JsonLike;
				if (deepEqual(nextJson, lastParams)) return;
				lastParams = cloneJsonLike(nextJson);
				paginator.reload();
			}, { immediate: false, deep: true });
		}
	});

	const visibility = useDocumentVisibility();
	let isPausingUpdate = false;
	let hiddenSinceAt = 0;
	let hiddenSinceCursor: string | null = null;
	let pendingStandaloneRecoveryWhileHidden = false;
	let pendingStandaloneCatchUpOnActivate = false;
	let pendingStandaloneOnlineRetryOnActivate = false;

	const catchUpStandaloneTimeline = () => {
		if (isViewDeactivated.value || pageScrollRestoring?.value) {
			pendingStandaloneCatchUpOnActivate = true;
			return;
		}
		if (paginator.fetching.value || paginator.refreshing.value) return;
		if (paginator.error.value && paginator.items.value.length === 0) {
			void paginator.init();
			return;
		}
		if (paginator.hasEmptyCatchUpGap?.() || paginator.items.value.length === 0) {
			if (!paginator.hasEmptyCatchUpGap?.() && paginator.queuedAheadItemsCount.value === 0) return;
			void paginator.softReload({ preserveLiveItems: true });
			return;
		}
		void paginator.fetchNewer({
			catchUp: true,
			toQueue: () => !isActivelyAtTop() || isPausingUpdate,
			trim: isActivelyAtTop(),
		});
	};

	watch([paginator.fetching, paginator.refreshing, paginator.fetchingNewer], ([fetching, refreshing, fetchingNewer]) => {
		if (fetching || refreshing || fetchingNewer || paginator.error.value) return;
		if (!paginator.hasPendingCatchUpGap?.() || paginator.syncError?.value != null) return;
		if (isViewDeactivated.value || pageScrollRestoring?.value) {
			pendingStandaloneCatchUpOnActivate = true;
			return;
		}
		if (window.document.visibilityState !== 'visible') {
			pendingStandaloneRecoveryWhileHidden = true;
			return;
		}
		catchUpStandaloneTimeline();
	}, { flush: 'post' });

	onStandaloneActivated = () => {
		if (isViewDeactivated.value || pageScrollRestoring?.value) return;
		syncScrollTopState();
		if ((pendingStandaloneCatchUpOnActivate || Boolean(paginator.hasPendingCatchUpGap?.())) && (pendingStandaloneOnlineRetryOnActivate || paginator.syncError?.value == null)) {
			pendingStandaloneOnlineRetryOnActivate = false;
			pendingStandaloneCatchUpOnActivate = false;
			catchUpStandaloneTimeline();
		}
	};

	onStandaloneQueueReleased = () => {
		if (!hasStreamOverflowGap || isPausingUpdate) return;
		hasStreamOverflowGap = false;
		catchUpStandaloneTimeline();
	};

	watch(visibility, () => {
		if (visibility.value === 'hidden') {
			isPausingUpdate = true;
			hiddenSinceAt = Date.now();
			hiddenSinceCursor = paginator.getNewestCursorId?.() ?? null;
		} else {
			const wasStaleHidden = hiddenSinceAt > 0 && Date.now() - hiddenSinceAt >= 30_000;
			const staleHiddenCursor = hiddenSinceCursor;
			hiddenSinceAt = 0;
			hiddenSinceCursor = null;
			if (wasStaleHidden) {
				paginator.markCatchUpGap?.(staleHiddenCursor);
			}
			flushPendingPrependsNow?.();
			isPausingUpdate = false;
			const allowRecovery = pendingStandaloneRecoveryWhileHidden;
			pendingStandaloneRecoveryWhileHidden = false;
			if (isViewDeactivated.value || pageScrollRestoring?.value) {
				if (wasStaleHidden || hasStreamOverflowGap || allowRecovery) {
					hasStreamOverflowGap = false;
					pendingStandaloneCatchUpOnActivate = true;
				}
				return;
			}
			if (isActivelyAtTop() && paginator.queuedAheadItemsCount.value > 0) {
				paginator.releaseQueue();
			}
			if (((wasStaleHidden || hasStreamOverflowGap || Boolean(paginator.hasPendingCatchUpGap?.())) && paginator.syncError?.value == null) || allowRecovery) {
				hasStreamOverflowGap = false;
				catchUpStandaloneTimeline();
			}
		}
	});

	const MIN_POLLING_INTERVAL = 1000 * 10;
	const POLLING_INTERVAL =
		prefer.s.pollingInterval === 1 ? MIN_POLLING_INTERVAL * 1.5 * 1.5 :
		prefer.s.pollingInterval === 2 ? MIN_POLLING_INTERVAL * 1.5 :
		prefer.s.pollingInterval === 3 ? MIN_POLLING_INTERVAL :
		MIN_POLLING_INTERVAL;

	if (!store.s.realtimeMode) {
		useInterval(async () => {
			if (isViewDeactivated.value) return;
			paginator.fetchNewer({
				silent: paginator.syncError?.value != null,
				toQueue: () => !isActivelyAtTop() || isPausingUpdate,
				trim: isActivelyAtTop(),
			});
		}, POLLING_INTERVAL, {
			immediate: false,
			afterMounted: true,
		});

		useGlobalEvent('notePosted', () => {
			if (isViewDeactivated.value) {
				pendingStandaloneCatchUpOnActivate = true;
				return;
			}
			paginator.fetchNewer({
				toQueue: () => !isActivelyAtTop() || isPausingUpdate,
				trim: isActivelyAtTop(),
			});
		});
	}

	const isPublicOnlyTimeline = () => props.src === 'local' || props.src === 'global';

	useGlobalEvent('noteUpdated', (note) => {
		const hasFiles = (note.files?.length ?? 0) > 0 || (note.fileIds?.length ?? 0) > 0;
		if (isPublicOnlyTimeline() && note.visibility != null && note.visibility !== 'public') {
			paginator.removeItem(note.id);
		} else if (props.onlyFiles && !hasFiles) {
			if (paginator.removeTopLevelOrPureRenote) {
				paginator.removeTopLevelOrPureRenote(note.id);
			} else {
				paginator.removeItem(note.id);
			}
			paginator.updateItem(note.id, () => note);
		} else {
			paginator.updateItem(note.id, () => note);
		}
	});

	useGlobalEvent('noteStreamUpdated', (payload) => {
		const { id, hasFiles, visibility } = payload;
		if (isPublicOnlyTimeline() && visibility != null && visibility !== 'public') {
			paginator.removeItem(id);
		} else if (props.onlyFiles && !hasFiles) {
			if (paginator.removeTopLevelOrPureRenote) {
				paginator.removeTopLevelOrPureRenote(id);
			} else {
				paginator.removeItem(id);
			}
			if (payload.updatedAt != null) {
				paginator.updateItem(id, (prev) => applyNoteStreamEditPatch(prev, payload));
			}
		} else if (payload.updatedAt != null) {
			paginator.updateItem(id, (prev) => applyNoteStreamEditPatch(prev, payload));
		}
	});

	useGlobalEvent('noteDeleted', (noteId) => {
		paginator.removeItem(noteId);
	});

	useGlobalEvent('noteRemovedFromAntenna', (antennaId, noteId) => {
		if (props.src === 'antenna' && props.antenna === antennaId) {
			paginator.removeItem(noteId);
		}
	});

	const flushPendingPrepends = () => {
		cancelPendingPrependSchedule();
		if (pendingPrependNotes.size === 0) return;
		const preFlushCursor = paginator.getNewestCursorId?.() ?? null;
		const { items: batch, overflowed } = pendingPrependNotes.flush();
		if (overflowed) {
			paginator.markCatchUpGap?.(preFlushCursor);
			hasStreamOverflowGap = true;
		}

		if (isActivelyAtTop() && !isPausingUpdate) {
			paginator.unshiftItems(batch.length === 1 ? batch : [...batch].reverse());
			if (hasStreamOverflowGap) {
				hasStreamOverflowGap = false;
				catchUpStandaloneTimeline();
			}
		} else {
			if (paginator.queuedAheadItemsCount.value + batch.length > 100) {
				paginator.markCatchUpGap?.(preFlushCursor);
				hasStreamOverflowGap = true;
			}
			for (let i = 0; i < batch.length; i++) {
				paginator.enqueue(batch[i]);
			}
		}

		const lastNote = batch[batch.length - 1];
		if (lastNote && !isPausingUpdate && !isViewDeactivated.value && props.active) {
			playNoteSound(lastNote);
		}
	};
	flushPendingPrependsNow = flushPendingPrepends;

	const schedulePrependFlush = () => {
		if (prependFrame != null || prependHiddenTimer != null) return;
		if (window.document.visibilityState === 'hidden') {
			prependHiddenTimer = window.setTimeout(flushPendingPrepends, 120);
		} else {
			prependFrame = window.requestAnimationFrame(flushPendingPrepends);
		}
	};

	const prepend = (note: Misskey.entities.Note & MisskeyEntity) => {
		if (props.src !== 'directs' && isDirectMessageNote(note)) return;
		adInsertionCounter++;

		if (instance.notesPerOneAd > 0 && adInsertionCounter % instance.notesPerOneAd === 0) {
			note._shouldInsertAd_ = true;
		}

		pendingPrependNotes.push(note);
		schedulePrependFlush();
	};

	const stream = store.s.realtimeMode ? useStream() : null;

	const connections = {
		antenna: null as Misskey.IChannelConnection<Misskey.Channels['antenna']> | null,
		homeTimeline: null as Misskey.IChannelConnection<Misskey.Channels['homeTimeline']> | null,
		localTimeline: null as Misskey.IChannelConnection<Misskey.Channels['localTimeline']> | null,
		hybridTimeline: null as Misskey.IChannelConnection<Misskey.Channels['hybridTimeline']> | null,
		globalTimeline: null as Misskey.IChannelConnection<Misskey.Channels['globalTimeline']> | null,
		main: null as Misskey.IChannelConnection<Misskey.Channels['main']> | null,
		userList: null as Misskey.IChannelConnection<Misskey.Channels['userList']> | null,
		channel: null as Misskey.IChannelConnection<Misskey.Channels['channel']> | null,
		roleTimeline: null as Misskey.IChannelConnection<Misskey.Channels['roleTimeline']> | null,
	};

	const connectChannel = () => {
		if (stream == null) return;
		if (props.src === 'antenna') {
			if (props.antenna == null) return;
			connections.antenna = stream.useChannel('antenna', {
				antennaId: props.antenna,
			});
			connections.antenna.on('note', prepend);
		} else if (props.src === 'home') {
			connections.homeTimeline = stream.useChannel('homeTimeline', {
				withRenotes: props.withRenotes,
				withFiles: props.onlyFiles ? true : undefined,
			});
			connections.homeTimeline.on('note', prepend);
		} else if (props.src === 'local') {
			connections.localTimeline = stream.useChannel('localTimeline', {
				withRenotes: props.withRenotes,
				withReplies: props.withReplies,
				withFiles: props.onlyFiles ? true : undefined,
			});
			connections.localTimeline.on('note', prepend);
		} else if (props.src === 'social') {
			connections.hybridTimeline = stream.useChannel('hybridTimeline', {
				withRenotes: props.withRenotes,
				withReplies: props.withReplies,
				withFiles: props.onlyFiles ? true : undefined,
			});
			connections.hybridTimeline.on('note', prepend);
		} else if (props.src === 'global') {
			connections.globalTimeline = stream.useChannel('globalTimeline', {
				withRenotes: props.withRenotes,
				withFiles: props.onlyFiles ? true : undefined,
			});
			connections.globalTimeline.on('note', prepend);
		} else if (props.src === 'mentions' || props.src === 'directs') {
			connections.main = stream.useChannel('main');
			connections.main.on('mention', note => {
				const isDirect = isDirectMessageNote(note);
				if (props.src === 'mentions') {
					if (!isDirect) prepend(note);
				} else if (isDirect && $i && note.userId !== $i.id && note.visibleUserIds?.includes($i.id)) {
					prepend(note);
				}
			});
		} else if (props.src === 'list') {
			if (props.list == null) return;
			connections.userList = stream.useChannel('userList', {
				withRenotes: props.withRenotes,
				withFiles: props.onlyFiles ? true : undefined,
				listId: props.list,
			});
			connections.userList.on('note', prepend);
		} else if (props.src === 'channel') {
			if (props.channel == null) return;
			connections.channel = stream.useChannel('channel', {
				channelId: props.channel,
			});
			connections.channel.on('note', prepend);
		} else if (props.src === 'role') {
			if (props.role == null) return;
			connections.roleTimeline = stream.useChannel('roleTimeline', {
				roleId: props.role,
			});
			connections.roleTimeline.on('note', prepend);
		}
	};

	let streamWasDisconnected = false;
	let streamDisconnectCursor: string | null = null;
	const onStreamDisconnected = () => {
		if (!streamWasDisconnected) {
			streamDisconnectCursor = paginator.getNewestCursorId?.() ?? null;
		}
		streamWasDisconnected = true;
	};
	const onStreamConnected = () => {
		if (!streamWasDisconnected) return;
		streamWasDisconnected = false;
		const gapCursor = streamDisconnectCursor;
		streamDisconnectCursor = null;
		paginator.markCatchUpGap?.(gapCursor);
		if (window.document.visibilityState !== 'visible') {
			pendingStandaloneRecoveryWhileHidden = true;
			return;
		}
		pendingStandaloneRecoveryWhileHidden = false;
		catchUpStandaloneTimeline();
	};
	const onStandaloneOnline = () => {
		if (paginator.syncError?.value == null) return;
		if (isViewDeactivated.value || pageScrollRestoring?.value) {
			pendingStandaloneOnlineRetryOnActivate = true;
			pendingStandaloneCatchUpOnActivate = true;
			return;
		}
		if (window.document.visibilityState !== 'visible') {
			pendingStandaloneRecoveryWhileHidden = true;
			return;
		}
		pendingStandaloneRecoveryWhileHidden = false;
		catchUpStandaloneTimeline();
	};
	window.addEventListener('online', onStandaloneOnline);
	if (stream != null && typeof stream.on === 'function') {
		stream.on('_disconnected_', onStreamDisconnected);
		stream.on('_connected_', onStreamConnected);
	}

	const disconnectChannel = () => {
		for (const key in connections) {
			const conn = connections[key as keyof typeof connections];
			if (conn != null) {
				conn.dispose();
				connections[key as keyof typeof connections] = null;
			}
		}
	};
	disconnectLegacyChannel = () => {
		disconnectChannel();
		window.removeEventListener('online', onStandaloneOnline);
		if (stream != null && typeof stream.off === 'function') {
			stream.off('_disconnected_', onStreamDisconnected);
			stream.off('_connected_', onStreamConnected);
		}
	};

	if (store.s.realtimeMode) {
		connectChannel();
	}

	watch(() => [props.list, props.antenna, props.channel, props.role, props.withRenotes], () => {
		if (store.s.realtimeMode) {
			disconnectChannel();
			connectChannel();
		}
	});
	watch(() => props.withSensitive, reloadTimeline);
}

function clearScrollToTopListeners(): void {
	scrollToTopToken++;
	if (cleanupScrollToTop != null) {
		cleanupScrollToTop();
		cleanupScrollToTop = null;
	}
}

function cancelScrollToTop(unmounting = false): void {
	const hadSession = isScrollingToTop.value || cleanupScrollToTop != null;
	clearScrollToTopListeners();
	isScrollingToTop.value = false;
	virtualListRef.value?.setAnchoringSuppressed(false);
	if (!unmounting && hadSession) {
		syncScrollTopState();
	}
}

function shouldUseSmoothScroll(): boolean {
	if (prefer.s.animation === false) return false;
	if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
		return false;
	}
	return true;
}

function resolveScrollTarget(): HTMLElement | null {
	return props.scrollContainerEl ?? scrollContainer ?? (rootEl.value ? getScrollContainer(rootEl.value) : null);
}

function getTargetScrollTop(target: HTMLElement | null): number {
	return target ? target.scrollTop : window.scrollY;
}

function snapTargetToTop(target: HTMLElement | null): void {
	if (target != null) {
		if (typeof target.scrollTo === 'function') {
			target.scrollTo({ top: 0, behavior: 'instant' });
		}
		target.scrollTop = 0;
	} else {
		window.scrollTo({ top: 0, behavior: 'instant' });
	}
}

function scrollToTopAndReleaseQueue(): void {
	clearScrollToTopListeners();
	const target = resolveScrollTarget();
	const currentTop = getTargetScrollTop(target);

	if (currentTop <= SCROLL_TO_TOP_ARRIVAL_PX || !shouldUseSmoothScroll()) {
		isScrollingToTop.value = false;
		virtualListRef.value?.setAnchoringSuppressed(false);
		snapTargetToTop(target);
		if (paginator.queuedAheadItemsCount.value > 0) {
			paginator.releaseQueue();
			onStandaloneQueueReleased?.();
		}
		syncScrollTopState();
		return;
	}

	const myToken = ++scrollToTopToken;
	isScrollingToTop.value = true;
	virtualListRef.value?.setAnchoringSuppressed(true);

	const eventTarget: HTMLElement | Window = target ?? window;
	const finish = (complete: boolean) => {
		if (scrollToTopToken !== myToken) return;
		scrollToTopToken++;
		if (cleanupScrollToTop != null) {
			cleanupScrollToTop();
			cleanupScrollToTop = null;
		}
		if (complete) {
			snapTargetToTop(target);
		}
		isScrollingToTop.value = false;
		virtualListRef.value?.setAnchoringSuppressed(false);
		if (complete && paginator.queuedAheadItemsCount.value > 0) {
			paginator.releaseQueue();
			onStandaloneQueueReleased?.();
		}
		syncScrollTopState();
	};

	const onScroll = () => {
		if (getTargetScrollTop(target) <= SCROLL_TO_TOP_ARRIVAL_PX) {
			finish(true);
		}
	};
	const onScrollEnd = () => {
		finish(true);
	};
	const onUserInterrupt = () => {
		finish(false);
	};

	eventTarget.addEventListener('scroll', onScroll, { passive: true });
	eventTarget.addEventListener('scrollend', onScrollEnd, { passive: true });
	eventTarget.addEventListener('touchstart', onUserInterrupt, { passive: true });
	eventTarget.addEventListener('wheel', onUserInterrupt, { passive: true });
	eventTarget.addEventListener('pointerdown', onUserInterrupt, { passive: true });

	const fallbackTimer = window.setTimeout(() => {
		finish(true);
	}, SCROLL_TO_TOP_FALLBACK_MS);

	cleanupScrollToTop = () => {
		eventTarget.removeEventListener('scroll', onScroll);
		eventTarget.removeEventListener('scrollend', onScrollEnd);
		eventTarget.removeEventListener('touchstart', onUserInterrupt);
		eventTarget.removeEventListener('wheel', onUserInterrupt);
		eventTarget.removeEventListener('pointerdown', onUserInterrupt);
		window.clearTimeout(fallbackTimer);
	};

	if (target != null) {
		if (typeof target.scrollTo === 'function') {
			target.scrollTo({ top: 0, behavior: 'smooth' });
		} else {
			target.scrollTop = 0;
		}
	} else {
		window.scrollTo({ top: 0, behavior: 'smooth' });
	}

	if (getTargetScrollTop(target) <= SCROLL_TO_TOP_ARRIVAL_PX) {
		finish(true);
	}
}

function releaseQueue() {
	scrollToTopAndReleaseQueue();
}

onActivated(() => {
	isViewDeactivated.value = false;
	if (props.cacheEntry && virtualListRef.value && props.cacheEntry.measuredHeights.size > 0) {
		virtualListRef.value.restoreHeights(props.cacheEntry.measuredHeights);
	}
	onStandaloneActivated?.();
	syncLookaheadObserver();
});

watch(virtualListRef, (list) => {
	if (list && props.cacheEntry && props.cacheEntry.measuredHeights.size > 0) {
		list.restoreHeights(props.cacheEntry.measuredHeights);
	}
}, { immediate: true });

onDeactivated(() => {
	isViewDeactivated.value = true;
	if (props.cacheEntry && virtualListRef.value) {
		props.cacheEntry.measuredHeights = virtualListRef.value.snapshotHeights();
	}
	cancelScrollToTop(false);
	trimTimelineForBackground();
	disconnectLookaheadObserver();
	paginator.cancelPrefetchedOlder?.();
	if (scrollStateFrame != null) {
		window.cancelAnimationFrame(scrollStateFrame);
		scrollStateFrame = null;
	}
});

onBeforeUnmount(() => {
	if (props.cacheEntry && virtualListRef.value) {
		props.cacheEntry.measuredHeights = virtualListRef.value.snapshotHeights();
	}
	if (props.cacheEntry) {
		trimTimelineForBackground();
	}
});

onUnmounted(() => {
	cancelScrollToTop(true);
	disconnectLookaheadObserver();
	paginator.cancelPrefetchedOlder?.();
	clearSyncTimers();
	if (scrollStateFrame != null) {
		window.cancelAnimationFrame(scrollStateFrame);
		scrollStateFrame = null;
	}
	bindScrollContainer(null);
	if (hasCacheEntry) {
		props.cacheEntry?.setViewportHooks(null);
		props.cacheEntry?.setSoundHandler(null);
	} else {
		disconnectLegacyChannel?.();
		cancelPendingPrependSchedule();
		pendingPrependNotes.clear();
		flushPendingPrependsNow = null;
		onStandaloneQueueReleased = null;
		onStandaloneActivated = null;
	}
});

function loadOlder() {
	if (paginator.fetchOlderFailed.value) runTimelineRetry(paginator.timelineTelemetry, () => paginator.fetchOlder());
	else void paginator.fetchOlder();
}

function retryTimelineSync() {
	runTimelineRetry(paginator.timelineTelemetry, () => {
		if (paginator.error.value) return props.cacheEntry ? props.cacheEntry.ensureInitialized() : paginator.init();
		return reloadTimeline();
	});
}

function reloadTimeline() {
	if (props.cacheEntry) {
		return props.cacheEntry.softRefresh();
	}
	adInsertionCounter = 0;
	if (paginator.items.value.length > 0 && !paginator.error.value) {
		return paginator.softReload({ preserveLiveItems: true }).then(() => {});
	}
	return new Promise<void>((res) => {
		paginator.reload().then(() => {
			res();
		});
	});
}

defineExpose({
	reloadTimeline,
	scrollToTopAndReleaseQueue,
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

.notes {
	container-type: inline-size;
	background: var(--MI_THEME-panel);
}

.note:not(:empty) {
	border-bottom: solid 0.5px var(--MI_THEME-divider);
}

.new {
	position: sticky;
	top: calc(var(--MI-stickyTop, 0px) + 10px);
	z-index: 1000;
	height: 0;
	overflow: visible;
	pointer-events: none;
	display: flex;
	justify-content: center;
	align-items: flex-start;
}

.newButton {
	position: relative;
	pointer-events: auto;
	display: inline-flex;
	align-items: center;
	gap: 4px;
	padding: 6px 12px;
	border-radius: 999px;
	width: max-content;
	background: var(--MI_THEME-accent);
	color: var(--MI_THEME-fgOnAccent);
	font-size: 90%;
	box-shadow: 0 4px 14px var(--MI_THEME-shadow);

	&:hover {
		background: hsl(from var(--MI_THEME-accent) h s calc(l + 5));
	}

	&:active {
		background: hsl(from var(--MI_THEME-accent) h s calc(l - 5));
	}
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

.ad {
	padding: 8px;
	background-size: auto auto;
	background-image: repeating-linear-gradient(45deg, transparent, transparent 8px, var(--MI_THEME-bg) 8px, var(--MI_THEME-bg) 14px);
	border-bottom: solid 0.5px var(--MI_THEME-divider);

	&:empty {
		display: none;
	}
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

.syncAnchor {
	position: sticky;
	top: calc(var(--MI-stickyTop, 0px) + 10px);
	z-index: 1001;
	height: 0;
	overflow: visible;
	pointer-events: none;
	display: flex;
	justify-content: center;
	align-items: flex-start;

	&.withNewButton {
		top: calc(var(--MI-stickyTop, 0px) + 52px);
	}
}

.syncPill {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	height: 28px;
	min-width: 44px;
	padding: 0 12px;
	border-radius: 999px;
	background: color(from var(--MI_THEME-panel) srgb r g b / 0.88);
	-webkit-backdrop-filter: var(--MI-blur, blur(12px));
	backdrop-filter: var(--MI-blur, blur(12px));
	border: solid 0.5px var(--MI_THEME-divider);
	box-shadow: 0 4px 14px var(--MI_THEME-shadow);
	color: var(--MI_THEME-accent);
	font-size: 14px;
}

.syncPillEnterActive,
.syncPillLeaveActive {
	transition: opacity 180ms var(--MI-ease-out, ease-out), transform 180ms var(--MI-ease-out, ease-out);
}

.syncPillHidden {
	opacity: 0;
	transform: translate3d(0, -6px, 0);
}
</style>
