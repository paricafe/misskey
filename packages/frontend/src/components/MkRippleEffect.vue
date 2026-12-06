<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root" :style="{ zIndex, top: `${y - 64}px`, left: `${x - 64}px` }">
	<template v-if="animate">
		<div :class="$style.ring"></div>
		<span
			v-for="(p, i) in particles"
			:key="i"
			:class="$style.particle"
			:style="{
				'--dx': `${p.dx}px`,
				'--dy': `${p.dy}px`,
				width: `${p.size}px`,
				height: `${p.size}px`,
				marginLeft: `${-p.size / 2}px`,
				marginTop: `${-p.size / 2}px`,
				background: p.color,
			}"
		></span>
	</template>
</div>
</template>

<script lang="ts" setup>
import { onBeforeUnmount, onMounted } from 'vue';
import * as os from '@/os.js';
import { prefer } from '@/preferences.js';

const props = withDefaults(defineProps<{
	x: number;
	y: number;
	particle?: boolean;
}>(), {
	particle: true,
});

const emit = defineEmits<{
	(ev: 'end'): void;
}>();

const animate = prefer.s.animation !== false;
const particles: {
	size: number;
	dx: number;
	dy: number;
	color: string;
}[] = [];
const colors = ['#FF1493', '#00FFFF', '#FFE202'];
const zIndex = os.claimZIndex('high');

if (animate && props.particle) {
	for (let i = 0; i < 12; i++) {
		const angle = Math.random() * (Math.PI * 2);
		const velocity = 20 + (Math.random() * 44);
		particles.push({
			size: 4 + (Math.random() * 6),
			dx: Math.sin(angle) * velocity,
			dy: Math.cos(angle) * velocity,
			color: colors[Math.floor(Math.random() * colors.length)],
		});
	}
}

let timer: number | null = null;

onMounted(() => {
	timer = window.setTimeout(() => {
		timer = null;
		emit('end');
	}, animate ? 850 : 0);
});

onBeforeUnmount(() => {
	if (timer != null) {
		window.clearTimeout(timer);
		timer = null;
	}
});
</script>

<style lang="scss" module>
@keyframes rippleRing {
	0% {
		transform: translate3d(-50%, -50%, 0) scale(0.15);
		opacity: 0.9;
	}
	100% {
		transform: translate3d(-50%, -50%, 0) scale(1);
		opacity: 0;
	}
}

@keyframes rippleParticle {
	0% {
		transform: translate3d(0, 0, 0) scale(1);
		opacity: 1;
	}
	100% {
		transform: translate3d(var(--dx), var(--dy), 0) scale(0);
		opacity: 0;
	}
}

.root {
	pointer-events: none;
	position: fixed;
	width: 128px;
	height: 128px;
	contain: layout style;
}

.ring {
	position: absolute;
	top: 50%;
	left: 50%;
	width: 64px;
	height: 64px;
	box-sizing: border-box;
	border: 6px solid var(--MI_THEME-accent);
	border-radius: 999px;
	animation: rippleRing 480ms var(--MI-ease-out) forwards;
	will-change: transform, opacity;
}

.particle {
	position: absolute;
	top: 50%;
	left: 50%;
	border-radius: 999px;
	animation: rippleParticle 760ms var(--MI-ease-out) forwards;
	will-change: transform, opacity;
}
</style>
