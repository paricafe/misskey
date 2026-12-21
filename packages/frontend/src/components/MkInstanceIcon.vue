<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<span :class="$style.root">
	<img :src="src || '/favicon.ico'" :alt="alt" :draggable="draggable" :class="$style.img"/>
	<svg v-if="showHat" :class="$style.hat" :viewBox="SANTA_HAT_CHIBI_SVG.viewBox" aria-hidden="true">
		<defs>
			<linearGradient :id="redGradId" x1="15%" y1="10%" x2="85%" y2="90%">
				<stop offset="0%" stop-color="#ff748c"/>
				<stop offset="55%" stop-color="#ef3e5c"/>
				<stop offset="100%" stop-color="#c42240"/>
			</linearGradient>
			<linearGradient :id="furGradId" x1="0%" y1="0%" x2="0%" y2="100%">
				<stop offset="0%" stop-color="#ffffff"/>
				<stop offset="72%" stop-color="#f7f1f6"/>
				<stop offset="100%" stop-color="#e5dae5"/>
			</linearGradient>
			<radialGradient :id="pomGradId" cx="35%" cy="30%" r="70%">
				<stop offset="0%" stop-color="#ffffff"/>
				<stop offset="70%" stop-color="#f4ebf3"/>
				<stop offset="100%" stop-color="#dfd2e0"/>
			</radialGradient>
		</defs>
		<path :d="SANTA_HAT_CHIBI_SVG.crownPath" :fill="`url(#${redGradId})`" :stroke="SANTA_HAT_CHIBI_SVG.outlineColor" stroke-width="2" stroke-linejoin="round"/>
		<path :d="SANTA_HAT_CHIBI_SVG.highlightArcPath" fill="none" stroke="rgba(255,255,255,0.52)" stroke-width="3.2" stroke-linecap="round"/>
		<circle cx="51" cy="18" r="2" fill="rgba(255,255,255,0.55)"/>
		<path :d="SANTA_HAT_CHIBI_SVG.brimPath" :fill="`url(#${furGradId})`" :stroke="SANTA_HAT_CHIBI_SVG.outlineColor" stroke-width="2" stroke-linejoin="round"/>
		<circle cx="69" cy="40" r="8.8" :fill="`url(#${pomGradId})`" :stroke="SANTA_HAT_CHIBI_SVG.outlineColor" stroke-width="2"/>
	</svg>
</span>
</template>

<script lang="ts" setup>
import { computed, useId } from 'vue';
import { isChristmasHatSeason, SANTA_HAT_CHIBI_SVG } from '@@/js/seasonal-logo.js';

const props = withDefaults(defineProps<{
	src?: string | null;
	alt?: string;
	draggable?: boolean;
	seasonalHat?: boolean;
}>(), {
	src: null,
	alt: '',
	draggable: undefined,
	seasonalHat: true,
});

const uid = useId();
const redGradId = `${uid}-santa-red`;
const furGradId = `${uid}-santa-fur`;
const pomGradId = `${uid}-santa-pom`;

const showHat = computed(() => props.seasonalHat && isChristmasHatSeason());
</script>

<style lang="scss" module>
.root {
	position: relative;
	display: inline-block;
	aspect-ratio: 1;
	overflow: visible;
	box-sizing: border-box;
}

.img {
	display: block;
	width: 100%;
	height: 100%;
	object-fit: cover;
	border-radius: inherit;
}

.hat {
	position: absolute;
	left: calc(50% + 22%);
	top: calc(50% - 30%);
	width: 70%;
	height: auto;
	aspect-ratio: 88 / 72;
	transform-origin: 39% 73%;
	transform: translate(-39%, -73%) rotate(32deg);
	pointer-events: none;
	overflow: visible;
	filter: drop-shadow(0 1.5px 3px rgba(0, 0, 0, 0.28));
	transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}

@media (hover: hover) and (pointer: fine) {
	.root:hover .hat {
		transform: translate(-39%, -73%) rotate(38deg);
	}
}

@media (prefers-reduced-motion: reduce) {
	.hat {
		transition: none;
	}

	.root:hover .hat {
		transform: translate(-39%, -73%) rotate(32deg);
	}
}
</style>
