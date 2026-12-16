<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="['chromatic-ignore', $style.root, { [$style.cover]: cover }]" :title="title ?? ''">
	<TransitionGroup
		:duration="prefer.s.animation && props.transition?.duration || undefined"
		:enterActiveClass="prefer.s.animation && props.transition?.enterActiveClass || undefined"
		:leaveActiveClass="prefer.s.animation && (props.transition?.leaveActiveClass ?? $style.transition_leaveActive) || undefined"
		:enterFromClass="prefer.s.animation && props.transition?.enterFromClass || undefined"
		:leaveToClass="prefer.s.animation && props.transition?.leaveToClass || undefined"
		:enterToClass="prefer.s.animation && props.transition?.enterToClass || undefined"
		:leaveFromClass="prefer.s.animation && props.transition?.leaveFromClass || undefined"
	>
		<div
			v-if="props.onlyAvgColor"
			v-show="hide"
			key="avg"
			:class="$style.canvas"
			:style="avgColorStyle"
		></div>
		<MkBlurhash
			v-else
			key="canvas"
			:class="$style.canvas"
			:blurhash="hash ?? null"
			:height="props.height"
			:width="props.width"
			:onlyAvgColor="false"
			:show="hide"
		/>
		<img
			v-show="!hide"
			key="img"
			ref="img"
			:height="props.height || undefined"
			:width="props.width || undefined"
			:class="$style.img"
			:src="effectiveSrc ?? undefined"
			:title="title ?? undefined"
			:alt="alt ?? undefined"
			:data-marker="marker ?? undefined"
			loading="eager"
			decoding="async"
			draggable="false"
			tabindex="-1"
			style="-webkit-user-drag: none;"
			@load="onImgLoad"
		/>
	</TransitionGroup>
</div>
</template>

<script lang="ts" setup>
import { computed, inject, useTemplateRef, watch, ref } from 'vue';
import { extractAvgColorFromBlurhash } from '@@/js/extract-avg-color-from-blurhash.js';
import { prefer } from '@/preferences.js';
import { DI } from '@/di.js';
import { hasDecodedImage, markImageDecoded } from '@/utility/decoded-image-cache.js';
import MkBlurhash from '@/components/MkBlurhash.vue';

const props = withDefaults(defineProps<{
	transition?: {
		duration?: number | { enter: number; leave: number; };
		enterActiveClass?: string;
		leaveActiveClass?: string;
		enterFromClass?: string;
		leaveToClass?: string;
		enterToClass?: string;
		leaveFromClass?: string;
	} | null;
	src?: string | null;
	hash?: string | null;
	alt?: string | null;
	title?: string | null;
	height?: number;
	width?: number;
	cover?: boolean;
	forceBlurhash?: boolean;
	onlyAvgColor?: boolean;
	marker?: string;
}>(), {
	transition: null,
	src: null,
	alt: '',
	title: null,
	height: 64,
	width: 64,
	cover: true,
	forceBlurhash: false,
	onlyAvgColor: false,
});

const panelVisible = inject(DI.timelinePanelVisible, null);
const effectiveSrc = computed(() => (
	panelVisible != null && !panelVisible.value && !(props.src && hasDecodedImage(props.src))
		? null
		: props.src
));

const img = useTemplateRef('img');
const loaded = ref(Boolean(effectiveSrc.value && hasDecodedImage(effectiveSrc.value)));
const hide = computed(() => !loaded.value || props.forceBlurhash);
const avgColorStyle = computed(() => {
	if (!props.onlyAvgColor || !props.hash) return undefined;
	const color = extractAvgColorFromBlurhash(props.hash);
	return color ? { backgroundColor: color } : undefined;
});

function markLoaded(src: string) {
	if (effectiveSrc.value !== src) return;
	markImageDecoded(src);
	loaded.value = true;
}

function onImgLoad() {
	const src = effectiveSrc.value;
	if (src != null && src !== '' && img.value?.complete && img.value.naturalWidth > 0) {
		markLoaded(src);
	}
}

function waitForDecode() {
	const src = effectiveSrc.value;
	if (src != null && src !== '') {
		if (hasDecodedImage(src) || (img.value?.complete && img.value.naturalWidth > 0)) {
			markLoaded(src);
			return;
		}
		loaded.value = false;
		const el = img.value;
		if (!el || !el.getAttribute('src')) return;
		el.decode().then(() => {
			if (effectiveSrc.value === src && img.value?.complete && img.value.naturalWidth > 0) {
				markLoaded(src);
			}
		}, error => {
			if (effectiveSrc.value === src) {
				if (img.value?.complete && img.value.naturalWidth > 0) {
					markLoaded(src);
				} else {
					console.log('Error occurred during decoding image', img.value, error);
				}
			}
		});
	} else {
		loaded.value = false;
	}
}

watch(effectiveSrc, () => {
	waitForDecode();
}, {
	immediate: true,
	flush: 'post',
});
</script>

<style lang="scss" module>
.transition_leaveActive {
	position: absolute;
	top: 0;
	left: 0;
}
.root {
	position: relative;
	width: 100%;
	height: 100%;

	&.cover {
		> .canvas,
		> .img {
			object-fit: cover;
		}
	}
}

.canvas,
.img {
	display: block;
	width: 100%;
	height: 100%;
}

.canvas {
	object-fit: contain;
}

.img {
	object-fit: contain;
}
</style>
