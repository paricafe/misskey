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
			v-else-if="hide"
			key="canvas"
			:class="$style.canvas"
			:blurhash="hash ?? null"
			:height="props.height"
			:width="props.width"
			:onlyAvgColor="false"
			:show="true"
		/>
		<img
			key="img"
			ref="img"
			:height="props.height || undefined"
			:width="props.width || undefined"
			:class="$style.img"
			:loading="props.loading"
			decoding="async"
			:src="effectiveSrc ?? undefined"
			:title="title ?? undefined"
			:alt="alt ?? undefined"
			:data-marker="marker ?? undefined"
			draggable="false"
			tabindex="-1"
			:style="imgStyle"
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
	loading?: 'lazy' | 'eager';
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
	loading: 'eager',
});

const panelVisible = inject(DI.timelinePanelVisible, null);
const effectiveSrc = computed(() => (
	props.forceBlurhash || (panelVisible != null && !panelVisible.value && !(props.src && hasDecodedImage(props.src)))
		? null
		: props.src
));

const img = useTemplateRef('img');
const loaded = ref(Boolean(effectiveSrc.value && hasDecodedImage(effectiveSrc.value)));
const hide = computed(() => !loaded.value || props.forceBlurhash);
const imgStyle = computed(() => {
	if (hide.value && !props.forceBlurhash) {
		return {
			'-webkit-user-drag': 'none',
			position: 'absolute',
			inset: '0',
			opacity: '0',
			pointerEvents: 'none',
		} as const;
	}
	return {
		'-webkit-user-drag': 'none',
		display: hide.value ? 'none' : undefined,
	} as const;
});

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

function onImgLoad(ev: Event) {
	const src = effectiveSrc.value;
	const el = (ev.currentTarget as HTMLImageElement | null) ?? img.value;
	if (src != null && src !== '' && (!el || el.complete)) {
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
		if (props.loading === 'eager') {
			const el = img.value;
			if (!el || !el.getAttribute('src') || typeof el.decode !== 'function') return;
			el.decode().then(() => {
				if (effectiveSrc.value === src && img.value?.complete && img.value.naturalWidth > 0) {
					markLoaded(src);
				}
			}, () => {
				if (effectiveSrc.value === src && img.value?.complete && img.value.naturalWidth > 0) {
					markLoaded(src);
				}
			});
		}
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
