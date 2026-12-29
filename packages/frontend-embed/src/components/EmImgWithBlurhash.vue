<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div ref="root" :class="['chromatic-ignore', $style.root, { [$style.cover]: cover }]" :title="title ?? ''">
	<canvas v-show="hide" key="canvas" ref="canvas" :class="$style.canvas" :width="canvasWidth" :height="canvasHeight" :title="title ?? undefined" tabindex="-1"></canvas>
	<img key="img" ref="img" :height="imgHeight ?? undefined" :width="imgWidth ?? undefined" :class="$style.img" :src="src ?? undefined" :title="title ?? undefined" :alt="alt ?? undefined" loading="lazy" decoding="async" tabindex="-1" :style="imgStyle" @load="onImgLoad"/>
</div>
</template>

<script lang="ts" setup>
import { computed, onMounted, shallowRef, watch, ref } from 'vue';
import { extractAvgColorFromBlurhash } from '@@/js/extract-avg-color-from-blurhash.js';
import { renderBlurhashToCanvas } from '@@/js/blurhash-pixels.js';

const props = withDefaults(defineProps<{
	src?: string | null;
	hash?: string | null;
	alt?: string | null;
	title?: string | null;
	height?: number;
	width?: number;
	cover?: boolean;
	forceBlurhash?: boolean;
	onlyAvgColor?: boolean;
}>(), {
	src: null,
	alt: '',
	title: null,
	height: 64,
	width: 64,
	cover: true,
	forceBlurhash: false,
	onlyAvgColor: false,
});

const canvas = shallowRef<HTMLCanvasElement>();
const root = shallowRef<HTMLDivElement>();
const img = shallowRef<HTMLImageElement>();
const loaded = ref(false);
const canvasWidth = ref(64);
const canvasHeight = ref(64);
const imgWidth = ref(props.width);
const imgHeight = ref(props.height);
const hide = computed(() => !loaded.value || props.forceBlurhash);
const imgStyle = computed(() => {
	if (hide.value && !props.forceBlurhash) {
		return {
			position: 'absolute',
			inset: '0',
			opacity: '0',
			pointerEvents: 'none',
		} as const;
	}
	return {
		display: hide.value ? 'none' : undefined,
	} as const;
});

function onImgLoad() {
	const el = img.value;
	if (!el || !props.src) return;
	if (typeof el.decode === 'function') {
		el.decode().then(() => {
			loaded.value = true;
		}, () => {
			if (el.complete && el.naturalWidth > 0) {
				loaded.value = true;
			}
		});
	} else {
		loaded.value = true;
	}
}

function waitForDecode() {
	if (props.src != null && props.src !== '') {
		if (img.value?.complete && img.value.naturalWidth > 0) {
			onImgLoad();
		} else {
			loaded.value = false;
		}
	} else {
		loaded.value = false;
	}
}

watch([() => props.width, () => props.height, root], () => {
	const ratio = props.width / props.height;
	if (ratio > 1) {
		canvasWidth.value = Math.round(64 * ratio);
		canvasHeight.value = 64;
	} else {
		canvasWidth.value = 64;
		canvasHeight.value = Math.round(64 / ratio);
	}

	const clientWidth = root.value?.clientWidth ?? 300;
	imgWidth.value = clientWidth;
	imgHeight.value = Math.round(clientWidth / ratio);
}, {
	immediate: true,
});

function drawAvg() {
	if (!canvas.value) return;

	const color = (props.hash != null && extractAvgColorFromBlurhash(props.hash)) || '#888';

	const ctx = canvas.value.getContext('2d');
	if (!ctx) return;

	ctx.beginPath();
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, canvasWidth.value, canvasHeight.value);
}

function draw() {
	if (!canvas.value) return;
	if (import.meta.env.MODE === 'test' && props.hash == null) return;

	if (props.hash != null && !props.onlyAvgColor) {
		try {
			if (renderBlurhashToCanvas(props.hash, canvas.value)) {
				return;
			}
		} catch (error) {
			console.error('Error occurred during drawing blurhash', error);
		}
	}
	drawAvg();
}

watch(() => props.src, () => {
	waitForDecode();
});

watch([() => props.hash, () => props.onlyAvgColor, canvasWidth, canvasHeight], () => {
	draw();
}, { flush: 'post' });

onMounted(() => {
	draw();
	waitForDecode();
});
</script>

<style lang="scss" module>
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
