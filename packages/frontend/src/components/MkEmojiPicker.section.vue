<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<section v-if="!hasChildSection" v-panel style="border-radius: 6px; border-bottom: 0.5px solid var(--MI_THEME-divider);">
	<header ref="headerEl" class="_acrylic" @click="shown = !shown">
		<i class="toggle ti-fw" :class="shown ? 'ti ti-chevron-down' : 'ti ti-chevron-up'"></i>
		<span v-if="emojiExample" class="emoji-example">
			<MkCustomEmoji v-if="emojiExample?.[0] === ':' && shouldRenderHeaderExample" class="emoji" :name="emojiExample" :normal="true" :fallbackToImage="true"/>
			<span v-else-if="emojiExample?.[0] === ':'" class="emoji-example-placeholder" aria-hidden="true"></span>
			<MkEmoji v-else class="emoji" :emoji="emojiExample" :normal="true"/>
		</span>
		<slot></slot>
		(<i class="ti ti-mood-smile"></i>:{{ emojis.length }})
	</header>
	<div v-if="shown" ref="bodyEl" class="body" :class="{ virtualized: isVirtualized }">
		<div v-if="isVirtualized && virtualWindow.topPadPx > 0" class="virtual-spacer" :style="{ gridColumn: '1 / -1', width: '100%', height: `${virtualWindow.topPadPx}px` }"></div>
		<button
			v-for="emoji in visibleEmojis"
			:key="emoji"
			:data-emoji="emoji"
			class="_button item"
			:disabled="canReact != null && !canReact(emoji)"
			@pointerenter="computeButtonTitle"
			@click="emit('chosen', emoji, $event)"
		>
			<MkCustomEmoji
				v-if="emoji[0] === ':'"
				class="emoji"
				:name="emoji"
				:normal="true"
				:fallbackToImage="true"
				:eager="isVirtualized"
				:deferLoad="isVirtualized && isFastScrolling"
				:cancelOnUnmount="isVirtualized"
			/>
			<MkEmoji v-else class="emoji" :emoji="emoji" :normal="true"/>
		</button>
		<div v-if="isVirtualized" class="virtual-spacer" :style="{ gridColumn: '1 / -1', width: '100%', height: `${virtualWindow.bottomPadPx}px` }"></div>
	</div>
</section>
<section v-else v-panel style="border-radius: 6px; border-bottom: 0.5px solid var(--MI_THEME-divider);">
	<header class="_acrylic" @click="shown = !shown">
		<i class="toggle ti-fw" :class="shown ? 'ti ti-chevron-down' : 'ti ti-chevron-up'"></i> <slot></slot> (<i class="ti ti-folder ti-fw"></i>:{{ customEmojiTree?.length }} <i class="ti ti-icons ti-fw"></i>:{{ emojis.length }})
	</header>
	<div v-if="shown" style="padding-left: 9px;">
		<MkEmojiPickerSection
			v-for="child in customEmojiTree"
			:key="`custom:${child.value}`"
			:initialShown="initialShown"
			:emojis="getCategoryEmojiNames(child.category)"
			:canReact="canReact"
			:hasChildSection="child.children.length !== 0"
			:customEmojiTree="child.children"
			:collapseSignal="props.collapseSignal"
			@chosen="nestedChosen"
		>
			{{ child.value || i18n.ts.other }}
		</MkEmojiPickerSection>
	</div>
	<div v-if="shown" ref="bodyEl" class="body" :class="{ virtualized: isVirtualized }">
		<div v-if="isVirtualized && virtualWindow.topPadPx > 0" class="virtual-spacer" :style="{ gridColumn: '1 / -1', width: '100%', height: `${virtualWindow.topPadPx}px` }"></div>
		<button
			v-for="emoji in visibleEmojis"
			:key="emoji"
			:data-emoji="emoji"
			class="_button item"
			:disabled="canReact != null && !canReact(emoji)"
			@pointerenter="computeButtonTitle"
			@click="emit('chosen', emoji, $event)"
		>
			<MkCustomEmoji
				v-if="emoji[0] === ':'"
				class="emoji"
				:name="emoji"
				:normal="true"
				:eager="isVirtualized"
				:deferLoad="isVirtualized && isFastScrolling"
				:cancelOnUnmount="isVirtualized"
			/>
			<MkEmoji v-else class="emoji" :emoji="emoji" :normal="true"/>
		</button>
		<div v-if="isVirtualized" class="virtual-spacer" :style="{ gridColumn: '1 / -1', width: '100%', height: `${virtualWindow.bottomPadPx}px` }"></div>
	</div>
</section>
</template>

<script lang="ts" setup>
import { ref, computed, inject, nextTick, onUnmounted, useTemplateRef, watch } from 'vue';
import { getEmojiName } from '@@/js/emojilist.js';
import { normalizeCustomEmojiName } from '@@/js/emoji-name.js';
import { resolveCustomEmojiRenderUrl } from '@@/js/emoji-render-url.js';
import {
	VIRTUAL_EMOJI_THRESHOLD,
	computeVirtualEmojiGridWindow,
	isEmojiImageKnownLoaded,
	measureEmojiGridMetrics,
} from '@@/js/emoji-picker-viewport.js';
import type { EmojiGridMetrics, VirtualEmojiGridWindow } from '@@/js/emoji-picker-viewport.js';
import type { Ref } from 'vue';
import type { CustomEmojiFolderTree } from '@@/js/emojilist.js';
import { i18n } from '@/i18n.js';
import { DI } from '@/di.js';
import { prefer } from '@/preferences.js';
import { customEmojiNamesByCategory, customEmojisMap } from '@/custom-emojis.js';
import { getProxiedImageUrl, getStaticImageUrl } from '@/utility/media-proxy.js';
import MkEmojiPickerSection from '@/components/MkEmojiPicker.section.vue';

const EMPTY_EMOJI_LIST: string[] = [];

const props = defineProps<{
	emojis: string[] | Ref<string[]>;
	canReact?: (emoji: string) => boolean;
	initialShown?: boolean;
	hasChildSection?: boolean;
	customEmojiTree?: CustomEmojiFolderTree[];
	collapseSignal?: number;
}>();

const emit = defineEmits<{
	(ev: 'chosen', v: string, event: PointerEvent): void;
}>();

const scrollController = inject(DI.emojiPickerScrollController, null);
const headerEl = useTemplateRef<HTMLElement>('headerEl');
const bodyEl = useTemplateRef<HTMLElement>('bodyEl');

const emojis = computed(() => Array.isArray(props.emojis) ? props.emojis : props.emojis.value);
const emojiExample = computed(() => emojis.value.at(0));

const shown = ref(!!props.initialShown);
watch(() => props.collapseSignal, () => {
	shown.value = false;
});
const headerIconRevealed = ref(scrollController == null);
const isFastScrolling = ref(false);
const scrollTick = ref(0);
let lastMetrics: EmojiGridMetrics | null = null;

const headerExampleUrl = computed(() => {
	const example = emojiExample.value;
	if (!example || example[0] !== ':') return undefined;
	const name = normalizeCustomEmojiName(example);
	return resolveCustomEmojiRenderUrl({
		rawUrl: customEmojisMap.get(name)?.url ?? null,
		isLocal: true,
		disableShowingAnimatedImages: prefer.s.disableShowingAnimatedImages,
		getProxiedImageUrl,
		getStaticImageUrl,
	});
});

const shouldRenderHeaderExample = computed(() => {
	const example = emojiExample.value;
	if (!example) return false;
	if (example[0] !== ':') return true;
	if (headerIconRevealed.value) return true;
	return isEmojiImageKnownLoaded(headerExampleUrl.value);
});

watch([headerEl, emojiExample, headerExampleUrl], ([el, example, url], _prev, onCleanup) => {
	if (!scrollController) {
		headerIconRevealed.value = true;
		return;
	}
	if (!el || !example || example[0] !== ':' || headerIconRevealed.value || isEmojiImageKnownLoaded(url)) {
		return;
	}
	const stop = scrollController.observeHeader(el, () => {
		headerIconRevealed.value = true;
	});
	onCleanup(stop);
}, { immediate: true, flush: 'post' });

const isVirtualized = computed(() => shown.value && emojis.value.length > VIRTUAL_EMOJI_THRESHOLD);

watch(isVirtualized, (active, _prev, onCleanup) => {
	if (!active || !scrollController) {
		isFastScrolling.value = false;
		return;
	}
	isFastScrolling.value = scrollController.isFastScrolling();
	const stop = scrollController.subscribe(() => {
		isFastScrolling.value = scrollController.isFastScrolling();
		scrollTick.value += 1;
	});
	onCleanup(stop);
}, { immediate: true });

watch([shown, () => emojis.value.length], () => {
	if (!scrollController) return;
	void nextTick(() => {
		scrollController.notifyLayoutChanged();
	});
});

const virtualWindow = computed<VirtualEmojiGridWindow>(() => {
	void scrollTick.value;
	const list = emojis.value;
	if (!isVirtualized.value) {
		return { startIndex: 0, endIndex: list.length, topPadPx: 0, bottomPadPx: 0, totalRows: 0 };
	}
	const el = bodyEl.value;
	const scroller = scrollController?.getScroller() ?? null;
	const measured = el ? measureEmojiGridMetrics(el, lastMetrics?.columns, lastMetrics?.rowHeight) : null;
	const firstBtn = el?.querySelector<HTMLElement>(':scope > button');
	const hasMeasuredLayout = Boolean(firstBtn && firstBtn.offsetHeight > 0);
	const metrics = (hasMeasuredLayout ? measured : null) ?? lastMetrics ?? measured ?? { columns: 7, rowHeight: 45, padTop: 8 };
	if (hasMeasuredLayout && measured) {
		lastMetrics = measured;
	}
	const bodyRect = el?.getBoundingClientRect();
	const scrollerRect = scroller?.getBoundingClientRect();
	return computeVirtualEmojiGridWindow({
		totalItems: list.length,
		columns: metrics.columns,
		rowHeight: metrics.rowHeight,
		padTop: metrics.padTop,
		bodyTop: bodyRect?.top ?? 0,
		scrollerTop: scrollerRect?.top ?? 0,
		scrollerHeight: scroller?.clientHeight ?? 0,
	});
});

const visibleEmojis = computed(() => {
	const list = emojis.value;
	if (!isVirtualized.value) return list;
	return list.slice(virtualWindow.value.startIndex, virtualWindow.value.endIndex);
});

onUnmounted(() => {
	lastMetrics = null;
});

function getCategoryEmojiNames(category: string) {
	return computed(() => customEmojiNamesByCategory.value.get(category) ?? EMPTY_EMOJI_LIST);
}

function computeButtonTitle(ev: PointerEvent): void {
	const elm = ev.target as HTMLElement;
	const emoji = elm.dataset.emoji as string;
	elm.title = getEmojiName(emoji);
}

function nestedChosen(emoji: string, ev: PointerEvent) {
	emit('chosen', emoji, ev);
}
</script>

<style lang="scss" scoped>
.body:not(.virtualized) {
	content-visibility: auto;
	contain-intrinsic-size: auto 240px;
}

.virtual-spacer {
	display: block;
	width: 100%;
	grid-column: 1 / -1;
	font-size: 0;
	line-height: 0;
	pointer-events: none;
}

.emoji-example {
	margin-left: 2px;
	margin-right: 2px;
	> img {
		height: 25px;
	}
}

.emoji-example-placeholder {
	display: inline-block;
	width: 25px;
	height: 25px;
	vertical-align: middle;
}
</style>
