<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<button
	ref="anchorEl"
	type="button"
	:class="[$style.trigger, { [$style.mutedHost]: muted, [$style.hiddenPlaceholder]: isOpen }]"
	:style="triggerStyle ?? undefined"
	:data-instance-host="host"
	:aria-expanded="isOpen ? 'true' : 'false'"
	@mousedown.prevent
	@pointerdown.stop
	@click.stop.prevent="handleTriggerClick"
><span :class="$style.triggerAt">@</span><span>{{ summary.unicodeHost }}</span></button>

<Teleport to="body">
	<div
		v-if="isOpen"
		ref="popoverEl"
		:class="[$style.popover, { [$style.popoverDefaultTint]: rgbChannels == null }]"
		data-instance-morph-popover="true"
		:data-morph-state="phase"
		role="dialog"
		:aria-label="summary.name"
		:style="popoverInlineStyle"
		@click.stop
	>
		<div ref="innerEl" :class="$style.popoverInner">
			<MkA
				v-if="isLocal"
				:to="summary.instanceHref"
				:class="[$style.heroLink, { [$style.heroDefaultTint]: rgbChannels == null }]"
				data-instance-morph-logo-link="true"
				@click="closeImmediate"
			>
				<span ref="heroAtEl" :class="$style.heroAt" aria-hidden="true">@</span>
				<span ref="heroLogoWrapEl" :class="$style.heroLogoWrap">
					<img v-if="summary.iconUrl" :src="summary.iconUrl" alt="" :class="$style.heroAmbient" aria-hidden="true">
					<img v-if="summary.iconUrl" :src="summary.iconUrl" :alt="summary.name" :class="$style.heroLogoImg">
					<span v-else :class="$style.heroFallbackIcon"><i class="ti ti-server"></i></span>
				</span>
			</MkA>
			<a
				v-else
				:href="summary.instanceHref"
				target="_blank"
				rel="noopener noreferrer"
				:class="[$style.heroLink, { [$style.heroDefaultTint]: rgbChannels == null }]"
				data-instance-morph-logo-link="true"
				@click="closeImmediate"
			>
				<span ref="heroAtEl" :class="$style.heroAt" aria-hidden="true">@</span>
				<span ref="heroLogoWrapEl" :class="$style.heroLogoWrap">
					<img v-if="summary.iconUrl" :src="summary.iconUrl" alt="" :class="$style.heroAmbient" aria-hidden="true">
					<img v-if="summary.iconUrl" :src="summary.iconUrl" :alt="summary.name" :class="$style.heroLogoImg">
					<span v-else :class="$style.heroFallbackIcon"><i class="ti ti-server"></i></span>
				</span>
			</a>

			<div ref="bodyRowsEl" :class="$style.bodyRows" data-instance-morph-rows="true">
				<MkA
					v-if="isLocal"
					:to="summary.instanceHref"
					:class="$style.nameLink"
					data-instance-morph-name="true"
					@click="closeImmediate"
				>
					<span :class="$style.nameText">{{ summary.name }}</span>
					<i class="ti ti-arrow-up-right" :class="$style.externalIcon"></i>
				</MkA>
				<a
					v-else
					:href="summary.instanceHref"
					target="_blank"
					rel="noopener noreferrer"
					:class="$style.nameLink"
					data-instance-morph-name="true"
					@click="closeImmediate"
				>
					<span :class="$style.nameText">{{ summary.name }}</span>
					<i class="ti ti-arrow-up-right" :class="$style.externalIcon"></i>
				</a>

				<div :class="$style.softwareRow" data-instance-morph-software="true">
					{{ softwareLineText }}
				</div>

				<MkA
					:to="summary.serverInfoRoute"
					:class="$style.infoLink"
					data-instance-morph-info-link="true"
					@click="closeImmediate"
				>
					<span :class="$style.infoLinkLeft">
						<i class="ti ti-info-circle"></i>
						<span>{{ i18n.ts.instanceInfo }}</span>
					</span>
					<i class="ti ti-chevron-right" :class="$style.infoChevron"></i>
				</MkA>
			</div>
		</div>
	</div>
</Teleport>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import type { CSSProperties } from 'vue';
import type * as Misskey from 'misskey-js';
import { useMorphPopover } from '@/composables/use-morph-popover.js';
import { i18n } from '@/i18n.js';
import { fetchRemoteInstanceCached, getCachedRemoteInstance, resolveInstanceSummary } from '@/utility/instance-info-cache.js';
import { parseCssColorRgb } from '@/utility/instance-theme-color.js';
import { lerp, remapProgress } from '@/utility/pakki-motion.js';

const props = defineProps<{
	host: string;
	initialInstance?: Misskey.entities.UserLite['instance'];
	isLocal?: boolean;
	triggerStyle?: CSSProperties | null;
	muted?: boolean;
}>();

const anchorEl = ref<HTMLButtonElement | null>(null);
const popoverEl = ref<HTMLDivElement | null>(null);
const innerEl = ref<HTMLDivElement | null>(null);
const heroAtEl = ref<HTMLSpanElement | null>(null);
const heroLogoWrapEl = ref<HTMLSpanElement | null>(null);
const bodyRowsEl = ref<HTMLDivElement | null>(null);
const loadedInstance = ref<Misskey.entities.FederationInstance | null>(
	props.isLocal ? null : getCachedRemoteInstance(props.host),
);
const loading = ref(false);

watch(() => [props.host, props.isLocal] as const, () => {
	loadedInstance.value = props.isLocal ? null : getCachedRemoteInstance(props.host);
	loading.value = false;
});

const summary = computed(() => resolveInstanceSummary({
	host: props.host,
	isLocal: props.isLocal,
	initialInstance: props.initialInstance,
	fetched: loadedInstance.value,
}));

const softwareLineText = computed(() => {
	if (summary.value.softwareText) return summary.value.softwareText;
	if (loading.value) return `@${summary.value.unicodeHost} …`;
	return `@${summary.value.unicodeHost}`;
});

const rgbChannels = computed(() => parseCssColorRgb(summary.value.themeColor));

function syncLogoSize(): void {
	const inner = innerEl.value;
	const rows = bodyRowsEl.value;
	if (!inner || !rows) return;
	const rowsHeight = Math.round(rows.offsetHeight);
	if (rowsHeight > 0) {
		inner.style.setProperty('--inst-logo-size', `${rowsHeight}px`);
	}
}

function applyMorphFrame(progress: number): void {
	if (heroAtEl.value) {
		const atOut = 1 - remapProgress(progress, 0, 0.42);
		const atScale = lerp(0.7, 1, atOut);
		heroAtEl.value.style.opacity = atOut.toFixed(3);
		heroAtEl.value.style.transform = `scale(${atScale.toFixed(4)})`;
	}
	if (heroLogoWrapEl.value) {
		const logoIn = remapProgress(progress, 0.08, 0.92);
		const logoScale = lerp(0.32, 1, logoIn);
		heroLogoWrapEl.value.style.opacity = remapProgress(progress, 0.1, 0.72).toFixed(3);
		heroLogoWrapEl.value.style.transform = `scale(${logoScale.toFixed(4)})`;
	}
	if (bodyRowsEl.value) {
		const rowsIn = remapProgress(progress, 0.14, 0.92);
		const shiftX = lerp(-6, 0, rowsIn);
		bodyRowsEl.value.style.opacity = rowsIn.toFixed(3);
		bodyRowsEl.value.style.transform = `translate3d(${shiftX.toFixed(2)}px, 0, 0)`;
	}
}

const {
	isOpen,
	phase,
	zIndex,
	boxStyle,
	open,
	closeImmediate,
	recomputeSize,
} = useMorphPopover({
	anchorEl,
	popoverEl,
	innerEl,
	minWidth: 264,
	maxWidth: 356,
	maxHeight: 220,
	viewportPadding: 8,
	onBeforeMeasure: syncLogoSize,
	onFrame: ({ progress }) => applyMorphFrame(progress),
});

const popoverInlineStyle = computed<Record<string, string | number>>(() => ({
	...boxStyle.value,
	zIndex: zIndex.value,
	...(rgbChannels.value
		? { '--inst-rgb': `${rgbChannels.value[0]} ${rgbChannels.value[1]} ${rgbChannels.value[2]}` }
		: {}),
}));

async function handleTriggerClick(): Promise<void> {
	const opening = !isOpen.value || phase.value === 'closing';
	await open();
	if (opening && !props.isLocal && !loadedInstance.value) {
		const hostSnapshot = props.host;
		loading.value = true;
		const res = await fetchRemoteInstanceCached(hostSnapshot);
		loading.value = false;
		if (hostSnapshot === props.host && res) {
			loadedInstance.value = res;
			await recomputeSize();
			syncLogoSize();
		}
	}
}
</script>

<style lang="scss" module>
.trigger {
	appearance: none;
	-webkit-appearance: none;
	background: transparent;
	border: none;
	padding: 0;
	margin: 0;
	font: inherit;
	line-height: inherit;
	letter-spacing: inherit;
	color: inherit;
	display: inline;
	cursor: pointer;
	vertical-align: baseline;

	&:hover {
		text-decoration: underline;
	}
}

.triggerAt {
	display: inline;
}

.mutedHost {
	opacity: 0.5;
}

.hiddenPlaceholder {
	visibility: hidden;
	pointer-events: none;
}

.popover {
	--inst-bg: color-mix(in srgb, var(--MI_THEME-panel) 54%, rgb(var(--inst-rgb)) 24%);
	--inst-border: rgb(var(--inst-rgb) / 0.34);
	--inst-hero-bg: linear-gradient(135deg, rgb(var(--inst-rgb) / 0.24), rgb(var(--inst-rgb) / 0.1));
	--inst-hover-bg: rgb(var(--inst-rgb) / 0.14);

	position: fixed;
	box-sizing: border-box;
	overflow: hidden;
	transform-origin: 0 0;
	border-radius: var(--pakki-radius-lg, 18px);
	corner-shape: var(--pakki-corner, round);
	background: var(--inst-bg);
	-webkit-backdrop-filter: saturate(170%) blur(20px);
	backdrop-filter: saturate(170%) blur(20px);
	border: 1px solid var(--inst-border);
	box-shadow: 0 14px 36px rgba(15, 23, 42, 0.18);
	will-change: transform, opacity;
}

.popoverDefaultTint {
	--inst-bg: color-mix(in srgb, var(--MI_THEME-panel) 60%, var(--MI_THEME-accent) 18%);
	--inst-border: color-mix(in srgb, var(--MI_THEME-accent) 28%, transparent);
	--inst-hero-bg: color-mix(in srgb, var(--MI_THEME-accent) 14%, transparent);
	--inst-hover-bg: color-mix(in srgb, var(--MI_THEME-accent) 12%, transparent);
}

.popoverInner {
	width: max-content;
	min-width: 264px;
	max-width: min(356px, calc(100vw - 24px));
	padding: 10px;
	box-sizing: border-box;
	display: flex;
	flex-direction: row;
	align-items: stretch;
	gap: 12px;
}

.heroLink {
	position: relative;
	display: block;
	flex: 0 0 auto;
	align-self: stretch;
	width: var(--inst-logo-size, 76px);
	border-radius: calc(var(--pakki-radius-lg, 18px) - 7px);
	corner-shape: var(--pakki-corner, round);
	background: var(--inst-hero-bg);
	overflow: hidden;
	text-decoration: none;
	color: var(--MI_THEME-fg);
}

.heroDefaultTint {
	background: color-mix(in srgb, var(--MI_THEME-accent) 16%, transparent);
}

.heroAt {
	position: absolute;
	inset: 0;
	z-index: 2;
	display: flex;
	align-items: center;
	justify-content: center;
	font-size: 26px;
	font-weight: 700;
	line-height: 1;
	color: inherit;
	pointer-events: none;
	transform-origin: center center;
	will-change: transform, opacity;
}

.heroLogoWrap {
	position: relative;
	z-index: 1;
	display: flex;
	align-items: center;
	justify-content: center;
	width: 100%;
	height: 100%;
	transform-origin: center center;
	will-change: transform, opacity;
}

.heroAmbient {
	position: absolute;
	inset: -10px;
	width: calc(100% + 20px);
	height: calc(100% + 20px);
	object-fit: cover;
	filter: blur(16px) saturate(140%);
	opacity: 0.24;
	pointer-events: none;
}

.heroLogoImg {
	position: relative;
	z-index: 1;
	width: 100%;
	height: 100%;
	padding: 6px;
	box-sizing: border-box;
	object-fit: contain;
}

.heroFallbackIcon {
	position: relative;
	z-index: 1;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	font-size: 28px;
	opacity: 0.86;
}

.bodyRows {
	flex: 1 1 auto;
	min-width: 0;
	display: flex;
	flex-direction: column;
	justify-content: space-between;
	gap: 4px;
	will-change: transform, opacity;
}

.nameLink {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 2px 6px;
	margin: 0 -6px;
	border-radius: var(--pakki-radius-sm, 10px);
	corner-shape: var(--pakki-corner, round);
	color: var(--MI_THEME-fgHighlighted, var(--MI_THEME-fg));
	font-size: 14px;
	font-weight: 700;
	line-height: 1.25;
	text-decoration: none;
	transition: background-color 120ms ease;

	&:hover {
		background: var(--inst-hover-bg);
	}
}

.nameText {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.externalIcon {
	font-size: 14px;
	opacity: 0.65;
	flex-shrink: 0;
}

.softwareRow {
	font-size: 12px;
	line-height: 1.3;
	color: var(--pakki-fg-muted, var(--MI_THEME-fg));
	opacity: 0.86;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.infoLink {
	margin: 2px -6px 0;
	padding: 5px 8px;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	border-radius: calc(var(--pakki-radius-lg, 18px) - 8px);
	corner-shape: var(--pakki-corner, round);
	background: var(--inst-hover-bg);
	color: var(--MI_THEME-fg);
	font-size: 12.5px;
	font-weight: 600;
	line-height: 1.25;
	text-decoration: none;
	transition: background-color 120ms ease;

	&:hover {
		background: rgb(var(--inst-rgb, 128 128 128) / 0.22);
	}
}

.infoLinkLeft {
	display: inline-flex;
	align-items: center;
	gap: 6px;
}

.infoChevron {
	font-size: 14px;
	opacity: 0.68;
}

:global(html[data-color-scheme='dark']) {
	.popover {
		--inst-bg: color-mix(in srgb, var(--MI_THEME-panel) 50%, rgb(var(--inst-rgb)) 26%);
		--inst-border: rgb(var(--inst-rgb) / 0.38);
		--inst-hero-bg: linear-gradient(135deg, rgb(var(--inst-rgb) / 0.28), rgb(var(--inst-rgb) / 0.12));
		--inst-hover-bg: rgb(var(--inst-rgb) / 0.18);
		box-shadow: 0 16px 40px rgba(0, 0, 0, 0.44);
	}

	.popoverDefaultTint {
		--inst-bg: color-mix(in srgb, var(--MI_THEME-panel) 56%, var(--MI_THEME-accent) 20%);
		--inst-border: color-mix(in srgb, var(--MI_THEME-accent) 32%, transparent);
		--inst-hero-bg: color-mix(in srgb, var(--MI_THEME-accent) 18%, transparent);
		--inst-hover-bg: color-mix(in srgb, var(--MI_THEME-accent) 16%, transparent);
	}
}
</style>
