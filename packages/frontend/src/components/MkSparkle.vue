<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<span :class="$style.root">
	<span ref="el" style="display: inline-block;">
		<slot></slot>
	</span>
	<svg v-for="particle in particles" :key="particle.id" :width="width" :height="height" :viewBox="`0 0 ${width} ${height}`" xmlns="http://www.w3.org/2000/svg" style="position: absolute; top: -32px; left: -32px; pointer-events: none;">
		<path
			:ref="(el) => animateParticle(el as SVGPathElement | null, particle)"
			:style="{ translate: `${particle.x}px ${particle.y}px` }"
			:class="$style.particle"
			:fill="particle.color"
			d="M29.427,2.011C29.721,0.83 30.782,0 32,0C33.218,0 34.279,0.83 34.573,2.011L39.455,21.646C39.629,22.347 39.991,22.987 40.502,23.498C41.013,24.009 41.653,24.371 42.354,24.545L61.989,29.427C63.17,29.721 64,30.782 64,32C64,33.218 63.17,34.279 61.989,34.573L42.354,39.455C41.653,39.629 41.013,39.991 40.502,40.502C39.991,41.013 39.629,41.653 39.455,42.354L34.573,61.989C34.279,63.17 33.218,64 32,64C30.782,64 29.721,63.17 29.427,61.989L24.545,42.354C24.371,41.653 24.009,41.013 23.498,40.502C22.987,39.991 22.347,39.629 21.646,39.455L2.011,34.573C0.83,34.279 0,33.218 0,32C0,30.782 0.83,29.721 2.011,29.427L21.646,24.545C22.347,24.371 22.987,24.009 23.498,23.498C24.009,22.987 24.371,22.347 24.545,21.646L29.427,2.011Z"
		></path>
	</svg>
</span>
</template>

<script lang="ts" setup>
import { onMounted, onBeforeUnmount, onActivated, onDeactivated, ref, useTemplateRef, watch } from 'vue';
import { genId } from '@/utility/id.js';
import { prefer } from '@/preferences.js';

type Particle = {
	id: string,
	x: number,
	y: number,
	size: number,
	dur: number,
	color: string
};

const particles = ref<Particle[]>([]);
const el = useTemplateRef('el');
const width = ref(0);
const height = ref(0);
const colors = ['#FF1493', '#00FFFF', '#FFE202', '#FFE202', '#FFE202'];
let active = false;
let visible = false;
let running = false;
let ro: ResizeObserver | null = null;
let intersection: IntersectionObserver | null = null;
let stopAnimationWatch: (() => void) | null = null;
const timers = new Set<number>();
const animatedEls = new WeakSet<SVGPathElement>();
const animations = new Set<Animation>();

function animateParticle(el: SVGPathElement | null, particle: Particle) {
	if (el == null || animatedEls.has(el)) return;
	animatedEls.add(el);

	const animation = el.animate({
		rotate: ['0deg', '360deg'],
		scale: ['0', particle.size.toString(), '0'],
	}, {
		duration: particle.dur,
		easing: 'linear',
	});
	animations.add(animation);

	const finish = () => {
		if (!animations.delete(animation)) return;
		particles.value = particles.value.filter(x => x.id !== particle.id);
	};
	void animation.finished.then(finish, finish);
}

function later(callback: () => void, delay: number) {
	const timer = window.setTimeout(() => {
		timers.delete(timer);
		callback();
	}, delay);
	timers.add(timer);
}

function add() {
	if (!running) return;
	const sizeFactor = Math.random();
	const particle = {
		id: genId(),
		x: Math.random() * (width.value - 64),
		y: Math.random() * (height.value - 64),
		size: 0.2 + ((sizeFactor / 10) * 3),
		dur: 1000 + (sizeFactor * 1000),
		color: colors[Math.floor(Math.random() * colors.length)],
	};
	particles.value.push(particle);
	later(add, 500 + Math.random() * 500);
}

function pause() {
	running = false;
	for (const timer of timers) window.clearTimeout(timer);
	timers.clear();
	for (const animation of animations) animation.cancel();
	animations.clear();
	particles.value = [];
}

function syncVisibility() {
	const shouldRun = prefer.s.animation !== false && active && visible && window.document.visibilityState === 'visible';
	if (shouldRun && !running) {
		running = true;
		add();
	} else if (!shouldRun && running) {
		pause();
	}
}

function start() {
	if (active || !el.value) return;
	active = true;
	ro = new ResizeObserver(() => {
		if (!el.value) return;
		width.value = el.value.offsetWidth + 64;
		height.value = el.value.offsetHeight + 64;
	});
	intersection = new IntersectionObserver(entries => {
		visible = entries.some(entry => entry.isIntersecting);
		syncVisibility();
	});
	ro.observe(el.value);
	intersection.observe(el.value);
	window.document.addEventListener('visibilitychange', syncVisibility);
	if (prefer.r?.animation != null) {
		stopAnimationWatch = watch(prefer.r.animation, syncVisibility);
	}
}

function stop() {
	active = false;
	visible = false;
	pause();
	ro?.disconnect();
	ro = null;
	intersection?.disconnect();
	intersection = null;
	stopAnimationWatch?.();
	stopAnimationWatch = null;
	window.document.removeEventListener('visibilitychange', syncVisibility);
}

onMounted(start);
onActivated(start);
onDeactivated(stop);
onBeforeUnmount(stop);
</script>

<style lang="scss" module>
.root {
	position: relative;
	display: inline-block;
}

.particle {
	transform-origin: center;
	transform-box: fill-box;
	scale: 0;
}
</style>
