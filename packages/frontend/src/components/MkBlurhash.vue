<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<canvas
	v-show="show"
	ref="canvas"
	:width="canvasWidth"
	:height="canvasHeight"
	draggable="false"
	tabindex="-1"
	style="-webkit-user-drag: none;"
></canvas>
</template>

<script lang="ts" setup>
import { watch, ref, useTemplateRef, onMounted } from 'vue';
import { extractAvgColorFromBlurhash } from '@@/js/extract-avg-color-from-blurhash.js';
import { renderBlurhashToCanvas } from '@@/js/blurhash-pixels.js';

const isTest = Boolean(import.meta.env.MODE === 'test' || (window as Window & { isPlaywright?: boolean }).isPlaywright);

const props = withDefaults(defineProps<{
	blurhash: string | null;
	onlyAvgColor?: boolean;
	width?: number;
	height?: number;
	show?: boolean;
}>(), {
	onlyAvgColor: false,
	width: 64,
	height: 64,
	show: true,
});

const canvas = useTemplateRef('canvas');
const canvasWidth = ref(64);
const canvasHeight = ref(64);
let hasRenderedCurrent = false;

const MAX_BLURHASH_DIM = 128;

watch([() => props.width, () => props.height], () => {
	const ratio = props.width / props.height;
	if (!Number.isFinite(ratio) || ratio <= 0) {
		canvasWidth.value = 64;
		canvasHeight.value = 64;
	} else if (ratio > 1) {
		const w = Math.min(MAX_BLURHASH_DIM, Math.round(64 * ratio));
		canvasWidth.value = w;
		canvasHeight.value = Math.max(1, Math.round(w / ratio));
	} else {
		const h = Math.min(MAX_BLURHASH_DIM, Math.round(64 / ratio));
		canvasHeight.value = h;
		canvasWidth.value = Math.max(1, Math.round(h * ratio));
	}
}, {
	immediate: true,
});

watch([() => props.blurhash, () => props.onlyAvgColor, canvasWidth, canvasHeight], () => {
	hasRenderedCurrent = false;
	draw();
}, { flush: 'post' });

watch(() => props.show, (visible) => {
	if (visible && !hasRenderedCurrent) {
		draw();
	}
}, { flush: 'post' });

function drawAvg() {
	if (!canvas.value) return;

	const color = (props.blurhash != null && extractAvgColorFromBlurhash(props.blurhash)) || '#888';

	const ctx = canvas.value.getContext('2d');
	if (!ctx) return;

	ctx.beginPath();
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, canvasWidth.value, canvasHeight.value);
}

function draw() {
	if (!props.show || !canvas.value) return;
	if (isTest && props.blurhash == null) return;

	const hash = props.blurhash;
	hasRenderedCurrent = true;
	if (hash != null && !props.onlyAvgColor && renderBlurhashToCanvas(hash, canvas.value)) {
		return;
	}
	drawAvg();
}

onMounted(() => {
	draw();
});
</script>
