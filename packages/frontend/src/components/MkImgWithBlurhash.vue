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
			key="img"
			ref="img"
			:height="props.height || undefined"
			:width="props.width || undefined"
			:class="$style.img"
			:src="resolvedImgSrc ?? undefined"
			:title="title ?? undefined"
			:alt="alt ?? undefined"
			:data-marker="marker ?? undefined"
			:loading="props.loading"
			decoding="async"
			draggable="false"
			tabindex="-1"
			:style="imgStyle"
			@load="onImgLoad"
			@error="onImgError"
		/>
	</TransitionGroup>
</div>
</template>

<script lang="ts" setup>
import { computed, inject, onUnmounted, useTemplateRef, watch, ref } from 'vue';
import { extractAvgColorFromBlurhash } from '@@/js/extract-avg-color-from-blurhash.js';
import { isNavigatorOnline } from '@@/js/network.js';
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
	loading: 'lazy',
});

const panelVisible = inject(DI.timelinePanelVisible, null);
const effectiveSrc = computed(() => (
	panelVisible != null && !panelVisible.value && !(props.src && hasDecodedImage(props.src))
		? null
		: props.src
));

const img = useTemplateRef('img');
const loaded = ref(Boolean(effectiveSrc.value && hasDecodedImage(effectiveSrc.value)));
const retrySuppressSrc = ref(false);
let retriedSrc: string | null = null;
let retryTimer: number | null = null;

const resolvedImgSrc = computed(() => (retrySuppressSrc.value ? null : effectiveSrc.value));
const hide = computed(() => !loaded.value || props.forceBlurhash);
const imgStyle = computed(() => {
	// Keep non-zero layout box with opacity:0 while lazy-loading so browser intersection observer triggers.
	if (hide.value && !props.forceBlurhash && props.loading === 'lazy') {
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

function clearRetryTimer() {
	if (retryTimer != null) {
		window.clearTimeout(retryTimer);
		retryTimer = null;
	}
}

function markLoaded(src: string) {
	if (effectiveSrc.value !== src) return;
	markImageDecoded(src);
	loaded.value = true;
}

function decodeAndReveal(src: string, fromLoadEvent: boolean) {
	const el = img.value;
	if (!el || typeof el.decode !== 'function') {
		if (fromLoadEvent) markLoaded(src);
		return;
	}
	el.decode().then(() => {
		if (effectiveSrc.value === src && img.value?.complete && img.value.naturalWidth > 0) {
			markLoaded(src);
		}
	}, () => {
		if (effectiveSrc.value === src && fromLoadEvent && img.value?.complete && img.value.naturalWidth > 0) {
			markLoaded(src);
		}
	});
}

function onImgLoad() {
	const src = effectiveSrc.value;
	if (src != null && src !== '' && img.value?.complete && img.value.naturalWidth > 0) {
		decodeAndReveal(src, true);
	}
}

function onImgError() {
	const src = effectiveSrc.value;
	if (!src || retriedSrc === src || !isNavigatorOnline()) return;
	retriedSrc = src;
	clearRetryTimer();
	retrySuppressSrc.value = true;
	retryTimer = window.setTimeout(() => {
		retryTimer = null;
		retrySuppressSrc.value = false;
	}, 800);
}

function waitForDecode() {
	clearRetryTimer();
	retrySuppressSrc.value = false;
	const src = effectiveSrc.value;
	if (src !== retriedSrc) {
		retriedSrc = null;
	}
	if (src != null && src !== '') {
		if (hasDecodedImage(src) || (img.value?.complete && img.value.naturalWidth > 0)) {
			markLoaded(src);
			return;
		}
		loaded.value = false;
		if (props.loading === 'eager') {
			const el = img.value;
			if (!el || !el.getAttribute('src')) return;
			decodeAndReveal(src, false);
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

onUnmounted(() => {
	clearRetryTimer();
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
