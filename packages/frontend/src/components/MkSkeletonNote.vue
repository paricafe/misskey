<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="$style.root" aria-hidden="true">
	<div v-for="i in count" :key="i" :class="$style.item">
		<div :class="[$style.avatar, $style.shimmer]"></div>
		<div :class="$style.main">
			<div :class="$style.header">
				<div :class="[$style.line, $style.nameLine, $style.shimmer]"></div>
				<div :class="[$style.line, $style.metaLine, $style.shimmer]"></div>
			</div>
			<div :class="[$style.line, $style.bodyLineLong, $style.shimmer]"></div>
			<div :class="[$style.line, $style.bodyLineShort, $style.shimmer]"></div>
			<div :class="$style.footer">
				<div :class="[$style.pill, $style.shimmer]"></div>
				<div :class="[$style.pill, $style.shimmer]"></div>
				<div :class="[$style.pill, $style.shimmer]"></div>
			</div>
		</div>
	</div>
</div>
</template>

<script lang="ts" setup>
withDefaults(defineProps<{
	count?: number;
}>(), {
	count: 5,
});
</script>

<style lang="scss" module>
@keyframes shimmer {
	from {
		transform: translate3d(-100%, 0, 0);
	}
	to {
		transform: translate3d(100%, 0, 0);
	}
}

.root {
	contain: layout style;
}

.item {
	display: flex;
	gap: 14px;
	padding: 28px 32px;
	border-bottom: solid 0.5px var(--MI_THEME-divider);
}

.shimmer {
	position: relative;
	overflow: clip;
	background: color-mix(in srgb, var(--MI_THEME-fg) 8%, transparent);

	&::after {
		content: "";
		position: absolute;
		inset: 0;
		transform: translate3d(-100%, 0, 0);
		background: linear-gradient(
			90deg,
			transparent,
			color-mix(in srgb, var(--MI_THEME-fg) 10%, transparent),
			transparent
		);
		animation: shimmer 1.4s var(--MI-ease-in-out) infinite;
		will-change: transform;
	}
}

.avatar {
	flex-shrink: 0;
	width: 58px;
	height: 58px;
	border-radius: 999px;
}

.main {
	flex: 1;
	min-width: 0;
	display: flex;
	flex-direction: column;
	gap: 10px;
}

.header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 12px;
}

.line {
	height: 12px;
	border-radius: 6px;
}

.nameLine {
	width: 38%;
	height: 14px;
}

.metaLine {
	width: 18%;
	height: 12px;
}

.bodyLineLong {
	width: 92%;
}

.bodyLineShort {
	width: 68%;
}

.footer {
	display: flex;
	gap: 18px;
	margin-top: 4px;
}

.pill {
	width: 36px;
	height: 14px;
	border-radius: 999px;
}

@container (max-width: 500px) {
	.item {
		padding: 20px 22px;
	}
}

@container (max-width: 450px) {
	.item {
		gap: 10px;
		padding: 14px 16px;
	}

	.avatar {
		width: 46px;
		height: 46px;
	}
}
</style>
