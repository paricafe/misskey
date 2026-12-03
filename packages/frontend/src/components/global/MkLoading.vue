<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="[$style.root, { [$style.inline]: inline, [$style.colored]: colored, [$style.mini]: mini, [$style.em]: em }]" role="status" aria-live="polite">
	<div :class="$style.container">
		<svg :class="[$style.svg, { [$style.static]: static }]" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
			<circle :class="$style.track" cx="12" cy="12" r="9.25"/>
			<circle :class="$style.arc" cx="12" cy="12" r="9.25"/>
		</svg>
	</div>
</div>
</template>

<script lang="ts" setup>
const props = withDefaults(defineProps<{
	static?: boolean;
	inline?: boolean;
	colored?: boolean;
	mini?: boolean;
	em?: boolean;
}>(), {
	static: false,
	inline: false,
	colored: true,
	mini: false,
	em: false,
});
</script>

<style lang="scss" module>
@keyframes pakkiSpinnerRotate {
	0% {
		transform: rotate(0deg);
	}
	100% {
		transform: rotate(360deg);
	}
}

@keyframes pakkiSpinnerDash {
	0% {
		stroke-dasharray: 8 58;
		stroke-dashoffset: 0;
	}
	50% {
		stroke-dasharray: 38 58;
		stroke-dashoffset: -14;
	}
	100% {
		stroke-dasharray: 8 58;
		stroke-dashoffset: -58.12;
	}
}

.root {
	padding: 28px;
	text-align: center;
	cursor: wait;

	--size: 26px;
	--stroke: 1.35;

	&.colored {
		color: var(--MI_THEME-accent);
	}

	&.inline {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		--size: 22px;
		--stroke: 1.5;
	}

	&.mini {
		padding: 14px;
		--size: 22px;
		--stroke: 1.5;
	}

	&.em {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		vertical-align: middle;
		padding: 0;
		--size: 1em;
		--stroke: 1.65;
	}
}

:global(body[data-ui='pakki']) .root.colored {
	color: var(--pakki-fg-muted, var(--MI_THEME-accent));
}

.container {
	position: relative;
	width: var(--size);
	height: var(--size);
	margin: 0 auto;
}

.svg {
	display: block;
	width: var(--size);
	height: var(--size);
	transform-origin: 50% 50%;
	animation: pakkiSpinnerRotate 1.25s linear infinite;

	&.static {
		animation-play-state: paused;

		.arc {
			animation-play-state: paused;
			stroke-dasharray: 28 58;
			stroke-dashoffset: -6;
		}
	}
}

.track {
	stroke: currentColor;
	stroke-width: var(--stroke);
	opacity: 0.14;
}

.arc {
	stroke: currentColor;
	stroke-width: var(--stroke);
	stroke-linecap: round;
	stroke-dasharray: 24 58;
	stroke-dashoffset: 0;
	animation: pakkiSpinnerDash 1.5s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite;
}
</style>
