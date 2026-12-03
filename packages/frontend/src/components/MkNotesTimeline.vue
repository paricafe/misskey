<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkPagination :paginator="paginator" :direction="direction" :autoLoad="autoLoad" :pullToRefresh="pullToRefresh" :withControl="withControl" :forceDisableInfiniteScroll="forceDisableInfiniteScroll" :class="$style.pagination">
	<template #empty><MkResult type="empty" :text="i18n.ts.noNotes"/></template>

	<template #default>
		<MkVirtualList v-slot="{ item: entry, index: i }" :items="virtualItems" :gap="noGap ? 0 : 16" :class="[$style.root, { [$style.noGap]: noGap }]">
				<div
					v-if="i > 0 && isSeparatorNeeded(virtualItems[i - 1].note.createdAt, entry.note.createdAt)"
					:data-scroll-anchor="entry.id"
					:class="{ '_gaps': !noGap }"
				>
					<div :class="[$style.date, { [$style.noGap]: noGap }]">
						<span><i class="ti ti-chevron-up"></i> {{ getSeparatorInfo(virtualItems[i - 1].note.createdAt, entry.note.createdAt)?.prevText }}</span>
						<span style="height: 1em; width: 1px; background: var(--MI_THEME-divider);"></span>
						<span>{{ getSeparatorInfo(virtualItems[i - 1].note.createdAt, entry.note.createdAt)?.nextText }} <i class="ti ti-chevron-down"></i></span>
					</div>
					<MkPakkiThreadCard v-if="isPakkiUi && entry.threadTree" :tree="entry.threadTree"/>
					<MkNote v-else :class="$style.note" :note="entry.note" :withHardMute="true"/>
					<div v-if="!isPakkiUi && entry.note._shouldInsertAd_" :class="$style.ad">
						<MkAd :preferForms="['horizontal', 'horizontal-big']"/>
					</div>
				</div>
				<div v-else-if="!isPakkiUi && entry.note._shouldInsertAd_" :class="{ '_gaps': !noGap }" :data-scroll-anchor="entry.id">
					<MkNote :class="$style.note" :note="entry.note" :withHardMute="true"/>
					<div :class="$style.ad">
						<MkAd :preferForms="['horizontal', 'horizontal-big']"/>
					</div>
				</div>
				<MkPakkiThreadCard v-else-if="isPakkiUi && entry.threadTree" :tree="entry.threadTree" :data-scroll-anchor="entry.id"/>
				<MkNote v-else :class="$style.note" :note="entry.note" :withHardMute="true" :data-scroll-anchor="entry.id"/>
		</MkVirtualList>
	</template>
</MkPagination>
</template>

<script lang="ts" setup generic="T extends IPaginator<Misskey.entities.Note>">
import * as Misskey from 'misskey-js';
import { computed, provide } from 'vue';
import type { MkPaginationOptions } from '@/components/MkPagination.vue';
import type { IPaginator, MisskeyEntity } from '@/utility/paginator.js';
import MkNote from '@/components/MkNote.vue';
import MkPakkiThreadCard from '@/components/MkPakkiThreadCard.vue';
import MkVirtualList from '@/components/MkVirtualList.vue';
import { DI } from '@/di.js';
import { useNoteViewStateCache } from '@/composables/use-note-view-cache.js';
import MkPagination from '@/components/MkPagination.vue';
import { i18n } from '@/i18n.js';
import { useGlobalEvent } from '@/events.js';
import { ui } from '@@/js/config.js';
import { isPakkiUiMode } from '@/ui/ui-modes.js';
import { isSeparatorNeeded, getSeparatorInfo } from '@/utility/timeline-date-separate.js';
import { invalidateThreadConversationNote } from '@/utility/thread-conversation-cache.js';
import { buildTimelineThreadEntries } from '@/utility/timeline-thread.js';
import type { PakkiTimelineEntry } from '@/utility/timeline-thread.js';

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

const isPakkiUi = isPakkiUiMode(ui);
const virtualItems = computed<PakkiTimelineEntry<Misskey.entities.Note & MisskeyEntity>[]>(() => (
	isPakkiUi
		? buildTimelineThreadEntries(props.paginator.items.value)
		: props.paginator.items.value.map((note) => ({ id: note.id, note, threadTree: null }))
));
provide(DI.noteViewStateCache, useNoteViewStateCache(props.paginator.items));

useGlobalEvent('noteDeleted', (noteId) => {
	invalidateThreadConversationNote(noteId);
	props.paginator.removeItem(noteId);
});

useGlobalEvent('noteUnrenoted', ({ noteId, userId }) => {
	props.paginator.removeItemsBy((item) => item.userId === userId && item.renoteId === noteId && Misskey.note.isPureRenote(item));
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
