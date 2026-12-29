<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkPagination :paginator="paginator" :direction="direction" :autoLoad="autoLoad" :pullToRefresh="pullToRefresh" :withControl="withControl" :forceDisableInfiniteScroll="forceDisableInfiniteScroll" :class="$style.pagination">
	<template #empty><MkResult type="empty" :text="i18n.ts.noNotes"/></template>

	<template #default>
		<MkVirtualList ref="virtualListRef" v-slot="{ item: note, index: i }" :items="virtualItems" :gap="noGap ? 0 : 16" :class="[$style.root, { [$style.noGap]: noGap }]">
			<div
				v-if="rowSeparators[i]"
				:class="{ '_gaps': !noGap }"
			>
				<div :class="[$style.date, { [$style.noGap]: noGap }]">
					<span><i class="ti ti-chevron-up"></i> {{ rowSeparators[i]!.prevText }}</span>
					<span style="height: 1em; width: 1px; background: var(--MI_THEME-divider);"></span>
					<span>{{ rowSeparators[i]!.nextText }} <i class="ti ti-chevron-down"></i></span>
				</div>
				<MkNote :class="$style.note" :note="note" :withHardMute="true"/>
				<div v-if="note._shouldInsertAd_" :class="$style.ad">
					<MkAd :preferForms="['horizontal', 'horizontal-big']"/>
				</div>
			</div>
			<div v-else-if="note._shouldInsertAd_" :class="{ '_gaps': !noGap }">
				<MkNote :class="$style.note" :note="note" :withHardMute="true"/>
				<div :class="$style.ad">
					<MkAd :preferForms="['horizontal', 'horizontal-big']"/>
				</div>
			</div>
			<MkNote v-else :class="$style.note" :note="note" :withHardMute="true"/>
		</MkVirtualList>
	</template>
</MkPagination>
</template>

<script lang="ts" setup generic="T extends IPaginator<Misskey.entities.Note>">
import * as Misskey from 'misskey-js';
import { computed, inject, onDeactivated, provide, useTemplateRef } from 'vue';
import type { MkPaginationOptions } from '@/components/MkPagination.vue';
import type { IPaginator } from '@/utility/paginator.js';
import { BACKGROUND_TOP_SCROLL_TOLERANCE_PX, trimTimelinePaginatorForBackground } from '@/utility/timeline-cache.js';
import MkNote from '@/components/MkNote.vue';
import MkVirtualList from '@/components/MkVirtualList.vue';
import { DI } from '@/di.js';
import { $i } from '@/i.js';
import { useNoteViewStateCache } from '@/composables/use-note-view-cache.js';
import { checkNoteWordMute } from '@/utility/check-word-mute.js';
import MkPagination from '@/components/MkPagination.vue';
import { i18n } from '@/i18n.js';
import { useGlobalEvent } from '@/events.js';
import { isSeparatorNeeded, getSeparatorInfo } from '@/utility/timeline-date-separate.js';

const props = withDefaults(defineProps<MkPaginationOptions & {
	paginator: T;
	noGap?: boolean;
}>(), {
	autoLoad: true,
	direction: 'down',
	pullToRefresh: true,
	withControl: true,
	forceDisableInfiniteScroll: false,
});

const virtualItems = computed(() => {
	const raw = props.paginator.items.value;
	const account = $i;
	if (!account || (account.hardMutedWords?.length ?? 0) === 0) {
		return [...raw];
	}
	return raw.filter((note) => {
		const target = Misskey.note.isPureRenote(note) && note.renote != null ? note.renote : note;
		return !checkNoteWordMute(target, account, account.hardMutedWords);
	});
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
provide(DI.noteViewStateCache, useNoteViewStateCache(props.paginator.items));
const virtualListRef = useTemplateRef('virtualListRef');
const pageScrollRestoring = inject(DI.pageScrollRestoring, null);

onDeactivated(() => {
	if (props.direction !== 'down' || pageScrollRestoring?.value) return;
	const list = virtualListRef.value;
	if (!list) return;
	const atTopStationary = list.getViewportTop() <= BACKGROUND_TOP_SCROLL_TOLERANCE_PX;
	const vEnd = list.getViewportEndIndex();
	const vItems = virtualItems.value;
	let anchorEndIndex = 0;
	if (vEnd >= vItems.length && vItems.length > 0) {
		anchorEndIndex = props.paginator.items.value.length;
	} else if (vEnd > 0 && vItems.length > 0) {
		const anchorItem = vItems[Math.min(vItems.length - 1, vEnd - 1)];
		const rawIdx = anchorItem ? props.paginator.items.value.findIndex(n => n.id === anchorItem.id) : -1;
		anchorEndIndex = rawIdx >= 0 ? rawIdx + 1 : vEnd;
	}
	trimTimelinePaginatorForBackground(props.paginator, { atTopStationary, anchorEndIndex });
});

useGlobalEvent('noteDeleted', (noteId) => {
	props.paginator.removeItem(noteId);
});

function reload() {
	return props.paginator.reload();
}

defineExpose({
	reload,
});
</script>

<style lang="scss" module>
.pagination {
	overflow-anchor: none;
}

.root {
	container-type: inline-size;

	&.noGap {
		background: var(--MI_THEME-panel);

		.note {
			border-bottom: solid 0.5px var(--MI_THEME-divider);
		}

		.ad {
			padding: 8px;
			background-size: auto auto;
			background-image: repeating-linear-gradient(45deg, transparent, transparent 8px, var(--MI_THEME-bg) 8px, var(--MI_THEME-bg) 14px);
			border-bottom: solid 0.5px var(--MI_THEME-divider);
		}
	}

	&:not(.noGap) {
		background: var(--MI_THEME-bg);

		.note {
			box-shadow: 0 4px 25px #0000000a;
			background: var(--MI_THEME-panel);
			border-radius: var(--MI-radius);
		}
	}
}

.date {
	display: flex;
	font-size: 85%;
	align-items: center;
	justify-content: center;
	gap: 1em;
	opacity: 0.75;
	padding: 8px 8px;
	margin: 0 auto;

	&.noGap {
		border-bottom: solid 0.5px var(--MI_THEME-divider);
	}
}

.ad:empty {
	display: none;
}
</style>
