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
			class="_button item"
			:disabled="isDisabled(emoji)"
			@pointerenter="computeButtonTitle"
			@click="emit('chosen', emoji, $event)"
		>
			<MkCustomEmoji v-if="emoji[0] === ':'" class="emoji" :name="emoji" :normal="true" :fallbackToImage="true"/>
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
			:disabledEmojis="disabledEmojis"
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
			class="_button item"
			:disabled="isDisabled(emoji)"
			@pointerenter="computeButtonTitle"
			@click="emit('chosen', emoji, $event)"
		>
			<MkCustomEmoji v-if="emoji[0] === ':'" class="emoji" :name="emoji" :normal="true"/>
			<MkEmoji v-else class="emoji" :emoji="emoji" :normal="true"/>
		</button>
	</div>
</section>
</template>

<script lang="ts" setup>
import { ref, computed, watch, onUnmounted } from 'vue';
import { getEmojiName } from '@@/js/emojilist.js';
import type { Ref } from 'vue';
import type { CustomEmojiFolderTree } from '@@/js/emojilist.js';
import { i18n } from '@/i18n.js';
import { customEmojiNamesByCategory } from '@/custom-emojis.js';
import MkEmojiPickerSection from '@/components/MkEmojiPicker.section.vue';

const EMPTY_EMOJI_LIST: string[] = [];
const EMOJI_CHUNK_SIZE = 120;

const props = defineProps<{
	emojis: string[] | Ref<string[]>;
	disabledEmojis?: Ref<ReadonlySet<string>>;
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
let chunkRaf: number | null = null;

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

onUnmounted(cancelChunkRender);

const visibleEmojis = computed(() => {
	const list = emojis.value;
	return renderedCount.value >= list.length ? list : list.slice(0, renderedCount.value);
});

function getCategoryEmojiNames(category: string) {
	return computed(() => customEmojiNamesByCategory.value.get(category) ?? EMPTY_EMOJI_LIST);
}

function isDisabled(emoji: string): boolean {
	return props.disabledEmojis?.value.has(emoji) ?? false;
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
</style>
