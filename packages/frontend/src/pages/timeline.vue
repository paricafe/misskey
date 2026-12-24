<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader
	v-model:tab="src"
	:actions="headerActions"
	:tabs="activeHeaderTabs"
	:swipable="false"
	:independentScroll="true"
	:displayMyAvatar="true"
	:canOmitTitle="true"
	@scrollToTop="onScrollToTop"
>
	<MkTimelineSwiper
		ref="swiperRef"
		v-model:tab="src"
		:tabs="swipeableTabs"
		:enabled="prefer.r.enableHorizontalSwipe.value"
		:getSavedScrollTop="(k) => k === TIMELINE_EVENT_TAB_KEY ? 0 : timelineCachePool.getSavedScrollTop(k as TimelineFeedSrc)"
		@scrollChange="(k, top) => { if (k !== TIMELINE_EVENT_TAB_KEY) timelineCachePool.saveScrollTop(k as TimelineFeedSrc, top); }"
		@swipeHint="(h) => { swipeHint = h; }"
	>
		<template #slide="{ tabKey, isActive, isRevealed, scrollEl, restoringScroll }">
			<MkTimelineEventPane
				v-if="tabKey === TIMELINE_EVENT_TAB_KEY && activeEventTab"
				:eventTab="activeEventTab"
				:active="isActive"
			/>
			<div v-else class="_spacer" style="--MI_SPACER-w: 800px;">
				<MkTip v-if="isBasicTimeline(tabKey)" :k="`tl.${tabKey}`" style="margin-bottom: var(--MI-margin);">
					{{ i18n.ts._timelineDescription[tabKey] }}
				</MkTip>
				<MkPostForm v-if="prefer.r.showFixedPostForm.value && isActive" :class="$style.postForm" class="_panel" fixed style="margin-bottom: var(--MI-margin);"/>
				<MkStreamingNotesTimeline
					:ref="(el) => setTimelineRef(tabKey, el)"
					:key="tabKey"
					:class="$style.tl"
					:cacheEntry="getSlideCacheEntry(tabKey as TimelineFeedSrc)"
					:active="isActive"
					:revealed="isRevealed"
					:scrollContainerEl="scrollEl"
					:restoringScroll="restoringScroll"
					:src="(tabKey.split(':')[0] as (BasicTimelineType | 'list'))"
					:list="tabKey.split(':')[1]"
					:withRenotes="getFilterForTab(tabKey as TimelineFeedSrc).withRenotes"
					:withReplies="getFilterForTab(tabKey as TimelineFeedSrc).withReplies"
					:withSensitive="withSensitive"
					:onlyFiles="getFilterForTab(tabKey as TimelineFeedSrc).onlyFiles"
					:sound="true"
				>
					<template v-if="$i && tabKey === 'home'" #empty>
						<div :class="$style.emptyHome">
							<MkResult type="empty" :text="i18n.ts._signup.homeTimelineEmptyHint"/>
							<div class="_buttonsCenter">
								<MkButton v-if="isAvailableBasicTimeline('local')" rounded primary gradate @click="src = 'local'">{{ i18n.ts._signup.viewLocalTimeline }}</MkButton>
								<MkButton rounded link to="/explore">{{ i18n.ts.explore }}</MkButton>
							</div>
						</div>
					</template>
				</MkStreamingNotesTimeline>
			</div>
		</template>
	</MkTimelineSwiper>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, defineAsyncComponent, provide, shallowRef, watch, useTemplateRef, ref, onMounted, onActivated, onDeactivated, onUnmounted } from 'vue';
import type { Tab } from '@/components/global/MkPageHeader.tabs.vue';
import type { MenuItem } from '@/types/menu.js';
import type { BasicTimelineType } from '@/timelines.js';
import type { PageHeaderItem } from '@/types/page-header.js';
import type { TimelineFilter } from '@/utility/timeline-cache.js';
import type { TimelineSwipeHint } from '@/components/MkTimelineSwiper.vue';
import MkStreamingNotesTimeline from '@/components/MkStreamingNotesTimeline.vue';
import MkTimelineSwiper from '@/components/MkTimelineSwiper.vue';
import { isEventTabVisibleForUser, resolveEventTabSvgPath, TIMELINE_EVENT_TAB_KEY } from '@@/js/events/event-tab.js';
import { instance } from '@/instance.js';
const MkTimelineEventPane = defineAsyncComponent(() => import('@/components/events/MkTimelineEventPane.vue'));
const MkPostForm = defineAsyncComponent(() => import('@/components/MkPostForm.vue'));
import MkButton from '@/components/MkButton.vue';
import * as os from '@/os.js';
import { store } from '@/store.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { definePage } from '@/page.js';
import { antennasCache, userListsCache, followedChannelsCache } from '@/cache.js';
import { deviceKind } from '@/utility/device-kind.js';
import { deepMerge } from '@/utility/merge.js';
import { miLocalStorage } from '@/local-storage.js';
import { availableBasicTimelines, hasWithReplies, isAvailableBasicTimeline, isBasicTimeline, basicTimelineIconClass } from '@/timelines.js';
import { prefer } from '@/preferences.js';
import { timelineCachePool } from '@/utility/timeline-cache.js';
import { DI } from '@/di.js';

type StreamingTimelineHandle = {
	scrollToTopAndReleaseQueue: () => void;
};

const swiperRef = useTemplateRef('swiperRef');
const swipeHint = shallowRef<TimelineSwipeHint | null>(null);
const timelineRefs = new Map<string, StreamingTimelineHandle>();
provide(DI.timelineSwipeHint, swipeHint);

function setTimelineRef(tabKey: string, el: unknown): void {
	if (el != null && typeof el === 'object' && 'scrollToTopAndReleaseQueue' in el && typeof (el as StreamingTimelineHandle).scrollToTopAndReleaseQueue === 'function') {
		timelineRefs.set(tabKey, el as StreamingTimelineHandle);
	} else {
		timelineRefs.delete(tabKey);
	}
}

type TimelineFeedSrc = BasicTimelineType | `list:${string}`;
type TimelinePageSrc = TimelineFeedSrc | typeof TIMELINE_EVENT_TAB_KEY;

const activeEventTab = computed(() => {
	const tab = instance.activeEventTab;
	return isEventTabVisibleForUser(tab, { signedIn: Boolean($i), isLocalUser: $i?.host == null }) ? tab : null;
});
const viewingEventTab = ref(false);

const srcWhenNotSignin = ref<'local' | 'global'>(isAvailableBasicTimeline('local') ? 'local' : 'global');
const src = computed<TimelinePageSrc>({
	get: () => {
		if (viewingEventTab.value && activeEventTab.value) return TIMELINE_EVENT_TAB_KEY;
		return ($i ? store.r.tl.value.src : srcWhenNotSignin.value) as TimelineFeedSrc;
	},
	set: (x) => saveSrc(x),
});
const withRenotes = computed<boolean>({
	get: () => store.r.tl.value.filter.withRenotes,
	set: (x) => saveTlFilter('withRenotes', x),
});

const localSocialTLFilterSwitchStore = ref<'withReplies' | 'onlyFiles' | false>(
	store.r.tl.value.filter.withReplies ? 'withReplies' :
	store.r.tl.value.filter.onlyFiles ? 'onlyFiles' :
	false,
);

const withReplies = computed<boolean>({
	get: () => {
		if (!$i) return false;
		if (['local', 'social'].includes(src.value) && localSocialTLFilterSwitchStore.value === 'onlyFiles') {
			return false;
		} else {
			return store.r.tl.value.filter.withReplies;
		}
	},
	set: (x) => saveTlFilter('withReplies', x),
});
const onlyFiles = computed<boolean>({
	get: () => {
		if (['local', 'social'].includes(src.value) && localSocialTLFilterSwitchStore.value === 'withReplies') {
			return false;
		} else {
			return store.r.tl.value.filter.onlyFiles;
		}
	},
	set: (x) => saveTlFilter('onlyFiles', x),
});

watch([withReplies, onlyFiles], ([withRepliesTo, onlyFilesTo]) => {
	if (withRepliesTo) {
		localSocialTLFilterSwitchStore.value = 'withReplies';
	} else if (onlyFilesTo) {
		localSocialTLFilterSwitchStore.value = 'onlyFiles';
	} else {
		localSocialTLFilterSwitchStore.value = false;
	}
});

const withSensitive = computed<boolean>({
	get: () => store.r.tl.value.filter.withSensitive,
	set: (x) => saveTlFilter('withSensitive', x),
});

function getFilterForTab(tabKey: TimelineFeedSrc): TimelineFilter {
	const baseWithRenotes = store.r.tl.value.filter.withRenotes;
	const baseWithSensitive = store.r.tl.value.filter.withSensitive;
	const baseOnlyFiles = store.r.tl.value.filter.onlyFiles;
	const baseWithReplies = $i ? store.r.tl.value.filter.withReplies : false;

	if (tabKey === 'local' || tabKey === 'social') {
		if (localSocialTLFilterSwitchStore.value === 'onlyFiles') {
			return {
				withRenotes: baseWithRenotes,
				withReplies: false,
				withSensitive: baseWithSensitive,
				onlyFiles: baseOnlyFiles,
			};
		}
		if (localSocialTLFilterSwitchStore.value === 'withReplies') {
			return {
				withRenotes: baseWithRenotes,
				withReplies: baseWithReplies,
				withSensitive: baseWithSensitive,
				onlyFiles: false,
			};
		}
	}

	return {
		withRenotes: baseWithRenotes,
		withReplies: isBasicTimeline(tabKey) && hasWithReplies(tabKey) ? baseWithReplies : false,
		withSensitive: baseWithSensitive,
		onlyFiles: baseOnlyFiles,
	};
}

function getSlideCacheEntry(tabKey: TimelineFeedSrc) {
	return timelineCachePool.getEntry(tabKey, getFilterForTab(tabKey));
}

const showFixedPostForm = prefer.model('showFixedPostForm');

async function chooseList(ev: PointerEvent): Promise<void> {
	const lists = await userListsCache.fetch();
	const items: (MenuItem | undefined)[] = [
		...lists.map(list => ({
			type: 'link' as const,
			text: list.name,
			to: `/timeline/list/${list.id}`,
		})),
		(lists.length === 0 ? undefined : { type: 'divider' }),
		{
			type: 'link' as const,
			icon: 'ti ti-plus',
			text: i18n.ts.createNew,
			to: '/my/lists',
		},
	];
	os.popupMenu(items.filter(i => i != null), ev.currentTarget ?? ev.target);
}

async function chooseAntenna(ev: PointerEvent): Promise<void> {
	const antennas = await antennasCache.fetch();
	const items: (MenuItem | undefined)[] = [
		...antennas.map(antenna => ({
			type: 'link' as const,
			text: antenna.name,
			indicate: antenna.hasUnreadNote,
			to: `/timeline/antenna/${antenna.id}`,
		})),
		(antennas.length === 0 ? undefined : { type: 'divider' }),
		{
			type: 'link' as const,
			icon: 'ti ti-plus',
			text: i18n.ts.createNew,
			to: '/my/antennas',
		},
	];
	os.popupMenu(items.filter(i => i != null), ev.currentTarget ?? ev.target);
}

async function chooseChannel(ev: PointerEvent): Promise<void> {
	const channels = await followedChannelsCache.fetch();
	const items: (MenuItem | undefined)[] = [
		...channels.map(channel => {
			const lastReadedAt = miLocalStorage.getItemAsJson(`channelLastReadedAt:${channel.id}`) ?? null;
			const hasUnreadNote = (lastReadedAt && channel.lastNotedAt) ? Date.parse(channel.lastNotedAt) > lastReadedAt : !!(!lastReadedAt && channel.lastNotedAt);

			return {
				type: 'link' as const,
				text: channel.name,
				indicate: hasUnreadNote,
				to: `/channels/${channel.id}`,
			};
		}),
		(channels.length === 0 ? undefined : { type: 'divider' }),
		{
			type: 'link',
			icon: 'ti ti-plus',
			text: i18n.ts.createNew,
			to: '/channels/new',
		},
	];
	os.popupMenu(items.filter(i => i != null), ev.currentTarget ?? ev.target);
}

function saveSrc(newSrc: TimelinePageSrc): void {
	if (newSrc === TIMELINE_EVENT_TAB_KEY) {
		viewingEventTab.value = true;
		return;
	}
	viewingEventTab.value = false;
	const out = deepMerge({ src: newSrc }, store.s.tl);

	if (newSrc.startsWith('userList:')) {
		const id = newSrc.substring('userList:'.length);
		out.userList = prefer.r.pinnedUserLists.value.find(l => l.id === id) ?? null;
	}

	store.set('tl', out);
	if (['local', 'global'].includes(newSrc)) {
		srcWhenNotSignin.value = newSrc as 'local' | 'global';
	}
}

function saveTlFilter(key: keyof typeof store.s.tl.filter, newValue: boolean) {
	if (key !== 'withReplies' || $i) {
		const out = deepMerge({ filter: { [key]: newValue } }, store.s.tl);
		store.set('tl', out);
	}
}

function switchTlIfNeeded() {
	if (isBasicTimeline(src.value) && !isAvailableBasicTimeline(src.value)) {
		const fallback = availableBasicTimelines()[0];
		if (fallback) {
			src.value = fallback;
		}
	}
}

const headerActions = computed<PageHeaderItem[]>(() => {
	const items: PageHeaderItem[] = [{
		icon: 'ti ti-dots',
		text: i18n.ts.options,
		handler: (ev) => {
			const menuItems: MenuItem[] = [];

			menuItems.push({
				type: 'switch',
				icon: 'ti ti-repeat',
				text: i18n.ts.showRenotes,
				ref: withRenotes,
			});

			if (isBasicTimeline(src.value) && hasWithReplies(src.value)) {
				menuItems.push({
					type: 'switch',
					icon: 'ti ti-messages',
					text: i18n.ts.showRepliesToOthersInTimeline,
					ref: withReplies,
					disabled: onlyFiles,
				});
			}

			menuItems.push({
				type: 'switch',
				icon: 'ti ti-eye-exclamation',
				text: i18n.ts.withSensitive,
				ref: withSensitive,
			}, {
				type: 'switch',
				icon: 'ti ti-photo',
				text: i18n.ts.fileAttachedOnly,
				ref: onlyFiles,
				disabled: isBasicTimeline(src.value) && hasWithReplies(src.value) ? withReplies : false,
			}, {
				type: 'divider',
			}, {
				type: 'switch',
				text: i18n.ts.showFixedPostForm,
				ref: showFixedPostForm,
			});

			os.popupMenu(menuItems, ev.currentTarget ?? ev.target);
		},
	}];

	if (deviceKind === 'desktop') {
		items.unshift({
			icon: 'ti ti-refresh',
			text: i18n.ts.reload,
			handler: () => {
				if (src.value !== TIMELINE_EVENT_TAB_KEY) {
					void timelineCachePool.refreshEntry(src.value);
				}
			},
		});
	}

	return items;
});

const eventTabItem = computed<Tab[]>(() => (activeEventTab.value ? [{
	key: TIMELINE_EVENT_TAB_KEY,
	title: i18n.ts._eventTab.defaultTabLabel,
	svgPath: resolveEventTabSvgPath(activeEventTab.value.icon),
	iconOnly: true,
}] : []));

const headerTabs = computed(() => [
	...eventTabItem.value,
	...(prefer.r.pinnedUserLists.value.map(l => ({
	key: 'list:' + l.id,
	title: l.name,
	icon: 'ti ti-star',
	iconOnly: true,
}))), ...availableBasicTimelines().map(tl => ({
	key: tl,
	title: i18n.ts._timelines[tl],
	icon: basicTimelineIconClass(tl),
	iconOnly: true,
})), {
	icon: 'ti ti-list',
	title: i18n.ts.lists,
	iconOnly: true,
	onClick: chooseList,
}, {
	icon: 'ti ti-antenna',
	title: i18n.ts.antennas,
	iconOnly: true,
	onClick: chooseAntenna,
}, {
	icon: 'ti ti-device-tv',
	title: i18n.ts.channel,
	iconOnly: true,
	onClick: chooseChannel,
}] as Tab[]);

const headerTabsWhenNotLogin = computed(() => [...eventTabItem.value, ...availableBasicTimelines().map(tl => ({
	key: tl,
	title: i18n.ts._timelines[tl],
	icon: basicTimelineIconClass(tl),
	iconOnly: true,
}))] as Tab[]);

const activeHeaderTabs = computed(() => ($i ? headerTabs.value : headerTabsWhenNotLogin.value));
const swipeableTabs = computed(() => activeHeaderTabs.value.filter(
	(t): t is Tab & { key: TimelinePageSrc } => Boolean(t.key) && !t.onClick,
));
const swipeableKeys = computed(() => swipeableTabs.value.map(t => t.key));

switchTlIfNeeded();

watch(
	() => [
		swipeableKeys.value,
		store.r.tl.value.filter.withRenotes,
		store.r.tl.value.filter.withReplies,
		store.r.tl.value.filter.onlyFiles,
		localSocialTLFilterSwitchStore.value,
	] as const,
	([keys]) => {
		const feedKeys = keys.filter((k): k is TimelineFeedSrc => k !== TIMELINE_EVENT_TAB_KEY);
		if (feedKeys.length === 0) return;
		const activeFeed = src.value === TIMELINE_EVENT_TAB_KEY ? (store.r.tl.value.src as TimelineFeedSrc) : src.value;
		if (isBasicTimeline(activeFeed) && !isAvailableBasicTimeline(activeFeed)) return;
		timelineCachePool.syncTabs(feedKeys, activeFeed, getFilterForTab);
	},
	{ immediate: true },
);

watch(src, (nextSrc) => {
	if (nextSrc !== TIMELINE_EVENT_TAB_KEY && (!isBasicTimeline(nextSrc) || isAvailableBasicTimeline(nextSrc))) {
		timelineCachePool.setActive(nextSrc);
	}
});

function onScrollToTop(): void {
	if (src.value === TIMELINE_EVENT_TAB_KEY) {
		swiperRef.value?.scrollActiveToTop('smooth');
		return;
	}
	const activeTimeline = timelineRefs.get(src.value);
	if (activeTimeline) {
		activeTimeline.scrollToTopAndReleaseQueue();
		return;
	}
	swiperRef.value?.scrollActiveToTop('smooth');
	const entry = timelineCachePool.getEntry(src.value, getFilterForTab(src.value));
	if (entry.paginator.queuedAheadItemsCount.value > 0) {
		entry.paginator.releaseQueue();
	}
}

onMounted(() => {
	switchTlIfNeeded();
	timelineCachePool.setViewActive(true);
	if (src.value !== TIMELINE_EVENT_TAB_KEY && (!isBasicTimeline(src.value) || isAvailableBasicTimeline(src.value))) {
		timelineCachePool.setActive(src.value);
	}
});

onActivated(() => {
	switchTlIfNeeded();
	timelineCachePool.setViewActive(true);
	if (src.value !== TIMELINE_EVENT_TAB_KEY && (!isBasicTimeline(src.value) || isAvailableBasicTimeline(src.value))) {
		timelineCachePool.setActive(src.value);
	}
});

onDeactivated(() => {
	swipeHint.value = null;
	timelineCachePool.setViewActive(false);
});

onUnmounted(() => {
	swipeHint.value = null;
	timelineRefs.clear();
	timelineCachePool.setViewActive(false);
});

definePage(() => ({
	title: i18n.ts.timeline,
	icon: isBasicTimeline(src.value) ? basicTimelineIconClass(src.value) : 'ti ti-home',
}));
</script>

<style lang="scss" module>
.new {
	position: sticky;
	top: calc(var(--MI-stickyTop, 0px) + 16px);
	z-index: 1000;
	width: 100%;
	margin: calc(-0.675em - 8px) 0;

	&:first-child {
		margin-top: calc(-0.675em - 8px - var(--MI-margin));
	}
}

.newButton {
	display: block;
	margin: var(--MI-margin) auto 0 auto;
	padding: 8px 16px;
	border-radius: 32px;
}

.postForm {
	border-radius: var(--MI-radius);
}

.tl {
	background: var(--MI_THEME-bg);
	border-radius: var(--MI-radius);
	overflow: clip;
}

.emptyHome {
	padding: 0 16px 24px 16px;
}
</style>
