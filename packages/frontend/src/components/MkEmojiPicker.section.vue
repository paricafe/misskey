<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<section v-if="!hasChildSection" v-panel style="border-radius: 6px; border-bottom: 0.5px solid var(--MI_THEME-divider);">
	<header class="_acrylic" @click="shown = !shown">
		<i class="toggle ti-fw" :class="shown ? 'ti ti-chevron-down' : 'ti ti-chevron-up'"></i>
		<span v-if="emojiExample" class="emoji-example">
			<MkCustomEmoji v-if="emojiExample?.[0] === ':'" class="emoji" :name="emojiExample" :normal="true" :fallbackToImage="true"/>
			<MkEmoji v-else class="emoji" :emoji="emojiExample" :normal="true"/>
		</span>
		<slot></slot>
		(<i class="ti ti-mood-smile"></i>:{{ emojis.length }})
	</header>
	<div v-if="shown" class="body">
		<button
			v-for="emoji in visibleEmojis"
			:key="emoji"
			:data-emoji="emoji"
			:aria-label="getEmojiName(emoji)"
			class="_button item"
			:disabled="canReact != null && !canReact(emoji)"
			@pointerenter="onItemPointerEnter(emoji, $event)"
			@pointerleave="onItemPointerLeave(emoji)"
			@focus="onItemFocus(emoji)"
			@blur="onItemBlur(emoji)"
			@click="emit('chosen', emoji, $event)"
		>
			<span v-if="getSpriteTile(emoji)" class="emoji emoji-sprite-wrap">
				<span
					class="emoji-sprite-tile"
					:style="getSpriteTileStyle(emoji)"
				></span>
				<img
					v-if="shouldRenderLiveAnimated(emoji)"
					class="emoji-sprite-live"
					:src="getLiveAnimatedUrl(emoji)"
					:alt="emoji"
					:style="{ opacity: loadedAnimatedKeys.has(emoji) ? 1 : 0 }"
					decoding="async"
					draggable="false"
					@load="onAnimatedLoaded(emoji)"
					@error="onAnimatedError(emoji)"
				/>
			</span>
			<MkCustomEmoji v-else-if="emoji[0] === ':'" class="emoji" :name="emoji" :normal="true" :fallbackToImage="true"/>
			<MkEmoji v-else class="emoji" :emoji="emoji" :normal="true"/>
		</button>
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
			@chosen="nestedChosen"
		>
			{{ child.value || i18n.ts.other }}
		</MkEmojiPickerSection>
	</div>
	<div v-if="shown" class="body">
		<button
			v-for="emoji in visibleEmojis"
			:key="emoji"
			:data-emoji="emoji"
			:aria-label="getEmojiName(emoji)"
			class="_button item"
			:disabled="canReact != null && !canReact(emoji)"
			@pointerenter="onItemPointerEnter(emoji, $event)"
			@pointerleave="onItemPointerLeave(emoji)"
			@focus="onItemFocus(emoji)"
			@blur="onItemBlur(emoji)"
			@click="emit('chosen', emoji, $event)"
		>
			<span v-if="getSpriteTile(emoji)" class="emoji emoji-sprite-wrap">
				<span
					class="emoji-sprite-tile"
					:style="getSpriteTileStyle(emoji)"
				></span>
				<img
					v-if="shouldRenderLiveAnimated(emoji)"
					class="emoji-sprite-live"
					:src="getLiveAnimatedUrl(emoji)"
					:alt="emoji"
					:style="{ opacity: loadedAnimatedKeys.has(emoji) ? 1 : 0 }"
					decoding="async"
					draggable="false"
					@load="onAnimatedLoaded(emoji)"
					@error="onAnimatedError(emoji)"
				/>
			</span>
			<MkCustomEmoji v-else-if="emoji[0] === ':'" class="emoji" :name="emoji" :normal="true"/>
			<MkEmoji v-else class="emoji" :emoji="emoji" :normal="true"/>
		</button>
	</div>
</section>
</template>

<script lang="ts" setup>
import { ref, computed, watch, onUnmounted } from 'vue';
import { getEmojiName } from '@@/js/emojilist.js';
import { resolveCustomEmojiRenderUrl } from '@@/js/emoji-render-url.js';
import { getEmojiSpriteCssPosition } from '@@/js/emoji-sprite-layout.js';
import type { EmojiSpriteCellEntry } from '@@/js/emoji-sprite-layout.js';
import {
	getEmojiSpriteSheetStatus,
	preloadEmojiSpriteSheet,
	subscribeEmojiSpriteFailures,
	subscribeEmojiSpriteLoaded,
} from '@@/js/emoji-sprite-loader.js';
import type { Ref } from 'vue';
import type { CustomEmojiFolderTree } from '@@/js/emojilist.js';
import { i18n } from '@/i18n.js';
import { customEmojiNamesByCategory, customEmojiSpriteLayout, customEmojisMap } from '@/custom-emojis.js';
import { prefer } from '@/preferences.js';
import { getProxiedImageUrl, getStaticImageUrl } from '@/utility/media-proxy.js';
import MkEmojiPickerSection from '@/components/MkEmojiPicker.section.vue';

const EMPTY_EMOJI_LIST: string[] = [];
const EMOJI_CHUNK_SIZE = 120;

const props = defineProps<{
	emojis: string[] | Ref<string[]>;
	canReact?: (emoji: string) => boolean;
	initialShown?: boolean;
	hasChildSection?: boolean;
	customEmojiTree?: CustomEmojiFolderTree[];
}>();

const emit = defineEmits<{
	(ev: 'chosen', v: string, event: PointerEvent): void;
}>();

const emojis = computed(() => Array.isArray(props.emojis) ? props.emojis : props.emojis.value);
const emojiExample = computed(() => emojis.value.at(0));

const shown = ref(!!props.initialShown);
const renderedCount = ref(EMOJI_CHUNK_SIZE);
const spriteFailureEpoch = ref(0);
const hoveredAnimatedKey = ref<string | null>(null);
const focusedAnimatedKey = ref<string | null>(null);
const loadedAnimatedKeys = ref<Set<string>>(new Set());
let chunkRaf: number | null = null;
let unsubscribeSpriteFailures: (() => void) | null = null;
const loadedUnsubscribersByEmoji = new Map<string, () => void>();

function detachSpriteFailureListener() {
	unsubscribeSpriteFailures?.();
	unsubscribeSpriteFailures = null;
}

function clearPendingLoadedUnsubscriber(emoji: string) {
	const unsub = loadedUnsubscribersByEmoji.get(emoji);
	if (unsub) {
		loadedUnsubscribersByEmoji.delete(emoji);
		unsub();
	}
}

function clearAllPendingLoadedUnsubscribers() {
	for (const unsub of loadedUnsubscribersByEmoji.values()) {
		unsub();
	}
	loadedUnsubscribersByEmoji.clear();
}

const mutedSet = computed(() => new Set(prefer.r.mutingEmojis.value));

function isAnimatedActive(emoji: string): boolean {
	return hoveredAnimatedKey.value === emoji || focusedAnimatedKey.value === emoji;
}

function shouldKeepLiveMounted(emoji: string): boolean {
	if (isAnimatedActive(emoji)) return true;
	if (!loadedAnimatedKeys.value.has(emoji)) return false;
	const entry = getSpriteTile(emoji);
	return entry != null && getEmojiSpriteSheetStatus(entry.sheetUrl) !== 'loaded';
}

function setLoadedAnimated(emoji: string, loaded: boolean): void {
	const current = loadedAnimatedKeys.value;
	if (loaded) {
		if (current.has(emoji)) return;
		const next = new Set(current);
		next.add(emoji);
		loadedAnimatedKeys.value = next;
	} else {
		if (!current.has(emoji)) return;
		const next = new Set(current);
		next.delete(emoji);
		loadedAnimatedKeys.value = next;
	}
}

function cancelChunkRender() {
	if (chunkRaf != null) {
		window.cancelAnimationFrame(chunkRaf);
		chunkRaf = null;
	}
}

function scheduleChunkRender() {
	cancelChunkRender();
	if (!shown.value || renderedCount.value >= emojis.value.length) return;
	if (typeof window.requestAnimationFrame !== 'function') {
		renderedCount.value = emojis.value.length;
		return;
	}
	const step = () => {
		chunkRaf = null;
		if (!shown.value) return;
		renderedCount.value = Math.min(renderedCount.value + EMOJI_CHUNK_SIZE, emojis.value.length);
		if (renderedCount.value < emojis.value.length) {
			chunkRaf = window.requestAnimationFrame(step);
		}
	};
	chunkRaf = window.requestAnimationFrame(step);
}

watch([shown, emojis], ([isShown, list]) => {
	if (!isShown) {
		cancelChunkRender();
		renderedCount.value = EMOJI_CHUNK_SIZE;
		hoveredAnimatedKey.value = null;
		focusedAnimatedKey.value = null;
		loadedAnimatedKeys.value = new Set();
		clearAllPendingLoadedUnsubscribers();
		return;
	}
	if (list.length <= EMOJI_CHUNK_SIZE) {
		cancelChunkRender();
		renderedCount.value = list.length;
		return;
	}
	renderedCount.value = EMOJI_CHUNK_SIZE;
	scheduleChunkRender();
}, { immediate: true });

onUnmounted(() => {
	cancelChunkRender();
	detachSpriteFailureListener();
	clearAllPendingLoadedUnsubscribers();
});

const visibleEmojis = computed(() => {
	const list = emojis.value;
	return renderedCount.value >= list.length ? list : list.slice(0, renderedCount.value);
});

watch([shown, visibleEmojis, customEmojiSpriteLayout, mutedSet], ([isShown, list, layout, muted]) => {
	detachSpriteFailureListener();
	if (!isShown || typeof Image !== 'function') return;
	const seen = new Set<string>();
	for (let i = 0; i < list.length; i++) {
		const key = list[i]!;
		if (key[0] !== ':' || key.length < 3) continue;
		const name = key.slice(1, -1);
		if (muted.has(key) || muted.has(name)) continue;
		const entry = layout.entriesByName.get(name);
		if (!entry || seen.has(entry.sheetUrl)) continue;
		seen.add(entry.sheetUrl);
		preloadEmojiSpriteSheet(entry.sheetUrl);
	}
	if (seen.size > 0) {
		unsubscribeSpriteFailures = subscribeEmojiSpriteFailures(seen, () => {
			spriteFailureEpoch.value += 1;
		});
	}
}, { immediate: true });

function getSpriteTile(emoji: string): EmojiSpriteCellEntry | null {
	void spriteFailureEpoch.value;
	if (emoji[0] !== ':' || emoji.length < 3) return null;
	if (typeof Image !== 'function') return null;
	const name = emoji.slice(1, -1);
	if (mutedSet.value.has(emoji) || mutedSet.value.has(name)) return null;
	const entry = customEmojiSpriteLayout.value.entriesByName.get(name);
	if (!entry) return null;
	return getEmojiSpriteSheetStatus(entry.sheetUrl) === 'failed' ? null : entry;
}

function getSpriteTileStyle(emoji: string): Record<string, string | number> {
	const entry = getSpriteTile(emoji);
	if (!entry) return {};
	const pos = getEmojiSpriteCssPosition(entry);
	return {
		backgroundImage: `url("${entry.sheetUrl}")`,
		backgroundSize: pos.backgroundSize,
		backgroundPosition: pos.backgroundPosition,
		opacity: shouldKeepLiveMounted(emoji) && loadedAnimatedKeys.value.has(emoji) ? 0 : 1,
	};
}

function getLiveAnimatedUrl(emoji: string): string | undefined {
	if (emoji[0] !== ':' || emoji.length < 3) return undefined;
	const name = emoji.slice(1, -1);
	const rawUrl = customEmojisMap.get(name)?.url ?? null;
	return resolveCustomEmojiRenderUrl({
		rawUrl,
		isLocal: true,
		disableShowingAnimatedImages: prefer.s.disableShowingAnimatedImages,
		getProxiedImageUrl,
		getStaticImageUrl,
	});
}

function shouldRenderLiveAnimated(emoji: string): boolean {
	return !prefer.r.disableShowingAnimatedImages.value
		&& shouldKeepLiveMounted(emoji)
		&& Boolean(getLiveAnimatedUrl(emoji));
}

function onAnimatedLoaded(emoji: string): void {
	setLoadedAnimated(emoji, true);
}

function onAnimatedError(emoji: string): void {
	setLoadedAnimated(emoji, false);
}

function getCategoryEmojiNames(category: string) {
	return computed(() => customEmojiNamesByCategory.value.get(category) ?? EMPTY_EMOJI_LIST);
}

function computeButtonTitle(ev: PointerEvent): void {
	const elm = ev.target as HTMLElement;
	const emoji = elm.dataset.emoji as string;
	elm.title = getEmojiName(emoji);
}

function releaseAnimatedIfInactive(emoji: string): void {
	if (isAnimatedActive(emoji)) return;
	const entry = getSpriteTile(emoji);
	if (!entry || getEmojiSpriteSheetStatus(entry.sheetUrl) === 'loaded') {
		clearPendingLoadedUnsubscriber(emoji);
		setLoadedAnimated(emoji, false);
		return;
	}
	if (!loadedAnimatedKeys.value.has(emoji) || loadedUnsubscribersByEmoji.has(emoji)) {
		return;
	}
	const unsub = subscribeEmojiSpriteLoaded(entry.sheetUrl, () => {
		loadedUnsubscribersByEmoji.delete(emoji);
		if (!isAnimatedActive(emoji)) {
			setLoadedAnimated(emoji, false);
		}
	});
	loadedUnsubscribersByEmoji.set(emoji, unsub);
}

function onItemPointerEnter(emoji: string, ev: PointerEvent): void {
	computeButtonTitle(ev);
	if (emoji[0] === ':' && !prefer.s.disableShowingAnimatedImages) {
		clearPendingLoadedUnsubscriber(emoji);
		hoveredAnimatedKey.value = emoji;
	}
}

function onItemPointerLeave(emoji: string): void {
	if (hoveredAnimatedKey.value === emoji) {
		hoveredAnimatedKey.value = null;
		releaseAnimatedIfInactive(emoji);
	}
}

function onItemFocus(emoji: string): void {
	if (emoji[0] === ':' && !prefer.s.disableShowingAnimatedImages) {
		clearPendingLoadedUnsubscriber(emoji);
		focusedAnimatedKey.value = emoji;
	}
}

function onItemBlur(emoji: string): void {
	if (focusedAnimatedKey.value === emoji) {
		focusedAnimatedKey.value = null;
		releaseAnimatedIfInactive(emoji);
	}
}

function nestedChosen(emoji: string, ev: PointerEvent) {
	emit('chosen', emoji, ev);
}
</script>

<style lang="scss" scoped>
.body {
	content-visibility: auto;
	contain-intrinsic-size: auto 240px;
}

.emoji-example {
	margin-left: 2px;
	margin-right: 2px;
	> img {
		height: 25px;
	}
}

.emoji-sprite-wrap {
	display: inline-block;
	position: relative;
	width: min(100%, 1.25em) !important;
	height: auto !important;
	aspect-ratio: 1 / 1;
	vertical-align: -0.25em;
	pointer-events: none;
}

.emoji-sprite-tile {
	display: block;
	width: 100%;
	height: 100%;
	background-repeat: no-repeat;
}

.emoji-sprite-live {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	object-fit: contain;
}
</style>
