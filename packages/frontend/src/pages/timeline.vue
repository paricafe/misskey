<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader
	v-model:tab="src"
	data-pakki-timeline-page
	:actions="headerActions"
	:tabs="$i ? headerTabs : headerTabsWhenNotLogin"
	:swipable="true"
	:allowOverswipeStart="true"
	:liveOverswipeStart="isPakkiUi"
	:displayMyAvatar="true"
	:canOmitTitle="true"
	@overswipeStart="onOverswipeStart"
	@overswipeMove="onOverswipeMove"
	@overswipeEnd="onOverswipeEnd"
>
	<div class="_spacer" data-pakki-timeline-spacer style="--MI_SPACER-w: 800px;">
		<MkTip v-if="isBasicTimeline(src)" :k="`tl.${src}`" style="margin-bottom: var(--MI-margin);">
			{{ i18n.ts._timelineDescription[src] }}
		</MkTip>
		<MkPostForm v-if="prefer.r.showFixedPostForm.value" data-pakki-timeline-fixed-form :class="$style.postForm" class="_panel" fixed style="margin-bottom: var(--MI-margin);"/>
		<MkStreamingNotesTimeline
			ref="tlComponent"
			:key="src + withRenotes + withReplies + onlyFiles + withSensitive"
			:class="$style.tl"
			:src="timelineSrcKind"
			:list="timelineListId"
			:antenna="timelineAntennaId"
			:withRenotes="withRenotes"
			:withReplies="withReplies"
			:withSensitive="withSensitive"
			:onlyFiles="onlyFiles"
			:sound="true"
		>
			<template v-if="$i && src === 'home'" #empty>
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
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, watch, provide, useTemplateRef, ref, onMounted, onActivated } from 'vue';
import { ui } from '@@/js/config.js';
import type { Tab } from '@/components/global/MkPageHeader.tabs.vue';
import type { MenuItem } from '@/types/menu.js';
import type { BasicTimelineType } from '@/timelines.js';
import type { PageHeaderItem } from '@/types/page-header.js';
import { isPakkiUiMode } from '@/ui/ui-modes.js';
import MkStreamingNotesTimeline from '@/components/MkStreamingNotesTimeline.vue';
import MkPostForm from '@/components/MkPostForm.vue';
import MkButton from '@/components/MkButton.vue';
import * as os from '@/os.js';
import { store } from '@/store.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';
import { definePage } from '@/page.js';
import { deviceKind } from '@/utility/device-kind.js';
import { deepMerge } from '@/utility/merge.js';
import { openAntennasMenu, openChannelsMenu, openListsMenu } from '@/ui/timeline-menus.js';
import { availableBasicTimelines, hasWithReplies, isAvailableBasicTimeline, isBasicTimeline, basicTimelineIconClass } from '@/timelines.js';
import { prefer } from '@/preferences.js';
import { globalEvents, useGlobalEvent } from '@/events.js';

const tlComponent = useTemplateRef('tlComponent');

useGlobalEvent('reloadTimeline', () => {
	tlComponent.value?.reloadTimeline();
});

function onOverswipeStart(): void {
	if (isPakkiUi) {
		window.dispatchEvent(new CustomEvent('pakki:open-drawer'));
	} else {
		globalEvents.emit('openDrawerMenu');
	}
}

function onOverswipeMove(payload: { deltaX: number }): void {
	if (!isPakkiUi) return;
	window.dispatchEvent(new CustomEvent('pakki:drawer-drag', {
		detail: {
			phase: 'move',
			deltaX: payload.deltaX,
		},
	}));
}

function onOverswipeEnd(payload: { deltaX: number; velocityX: number; canceled: boolean }): void {
	if (!isPakkiUi) return;
	window.dispatchEvent(new CustomEvent('pakki:drawer-drag', {
		detail: {
			phase: 'end',
			deltaX: payload.deltaX,
			velocityX: payload.velocityX,
			canceled: payload.canceled,
		},
	}));
}

type TimelinePageSrc = BasicTimelineType | `list:${string}` | `antenna:${string}`;

const isPakkiUi = isPakkiUiMode(ui);
const srcWhenNotSignin = ref<'local' | 'global'>(isAvailableBasicTimeline('local') ? 'local' : 'global');
const src = computed<TimelinePageSrc>({
	get: () => {
		const raw = $i ? store.r.tl.value.src : srcWhenNotSignin.value;
		if (isPakkiUi && raw === 'social') {
			return (availableBasicTimelines().find((tl) => tl !== 'social') ?? 'home') as TimelinePageSrc;
		}
		return raw;
	},
	set: (x) => saveSrc(x),
});
const timelineSrcKind = computed(() => src.value.split(':')[0] as (BasicTimelineType | 'list' | 'antenna'));
const timelineListId = computed(() => src.value.startsWith('list:') ? src.value.slice('list:'.length) : undefined);
const timelineAntennaId = computed(() => src.value.startsWith('antenna:') ? src.value.slice('antenna:'.length) : undefined);
const currentAntenna = computed(() => timelineAntennaId.value ? (prefer.r.pinnedAntennas.value.find(a => a.id === timelineAntennaId.value) ?? null) : null);
provide('currentAntenna', currentAntenna);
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

const showFixedPostForm = prefer.model('showFixedPostForm');

async function chooseList(ev: PointerEvent): Promise<void> {
	await openListsMenu(ev.currentTarget ?? ev.target);
}

async function chooseAntenna(ev: PointerEvent): Promise<void> {
	await openAntennasMenu(ev.currentTarget ?? ev.target);
}

async function chooseChannel(ev: PointerEvent): Promise<void> {
	await openChannelsMenu(ev.currentTarget ?? ev.target);
}

function saveSrc(newSrc: TimelinePageSrc): void {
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
	if (isPakkiUi && store.r.tl.value.src === 'social') {
		saveSrc((availableBasicTimelines().find((tl) => tl !== 'social') ?? 'home') as TimelinePageSrc);
		return;
	}
	if (isBasicTimeline(src.value) && !isAvailableBasicTimeline(src.value)) {
		const fallback = isPakkiUi
			? (availableBasicTimelines().find((tl) => tl !== 'social') ?? 'home')
			: availableBasicTimelines()[0];
		src.value = fallback as TimelinePageSrc;
	}
}

onMounted(() => {
	switchTlIfNeeded();
});
onActivated(() => {
	switchTlIfNeeded();
});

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
				tlComponent.value?.reloadTimeline();
			},
		});
	}

	return items;
});

const headerTabs = computed(() => {
	if (isPakkiUi) {
		return [
			...availableBasicTimelines().filter(tl => tl !== 'social').map(tl => ({
				key: tl,
				title: i18n.ts._timelines[tl],
				icon: basicTimelineIconClass(tl),
				iconOnly: true,
			})),
			...prefer.r.pinnedUserLists.value.map(l => ({
				key: 'list:' + l.id,
				title: l.name,
				icon: 'ti ti-star',
				iconOnly: true,
			})),
			...prefer.r.pinnedAntennas.value.map(a => ({
				key: 'antenna:' + a.id,
				title: a.name,
				icon: 'ti ti-antenna',
				iconOnly: true,
			})),
		] as Tab[];
	}
	return [...(prefer.r.pinnedUserLists.value.map(l => ({
		key: 'list:' + l.id,
		title: l.name,
		icon: 'ti ti-star',
		iconOnly: true,
	}))), ...(prefer.r.pinnedAntennas.value.map(a => ({
		key: 'antenna:' + a.id,
		title: a.name,
		icon: 'ti ti-antenna',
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
	}] as Tab[];
});

const headerTabsWhenNotLogin = computed(() => [...availableBasicTimelines().filter(tl => !isPakkiUi || tl !== 'social').map(tl => ({
	key: tl,
	title: i18n.ts._timelines[tl],
	icon: basicTimelineIconClass(tl),
	iconOnly: true,
}))] as Tab[]);

definePage(() => ({
	title: i18n.ts.timeline,
	icon: isBasicTimeline(src.value) ? basicTimelineIconClass(src.value) : src.value.startsWith('antenna:') ? 'ti ti-antenna' : 'ti ti-list',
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
