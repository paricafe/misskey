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
				<span :class="$style.heroAt" aria-hidden="true">@</span>
				<span :class="$style.heroLogoWrap">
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
				<span :class="$style.heroAt" aria-hidden="true">@</span>
				<span :class="$style.heroLogoWrap">
					<img v-if="summary.iconUrl" :src="summary.iconUrl" alt="" :class="$style.heroAmbient" aria-hidden="true">
					<img v-if="summary.iconUrl" :src="summary.iconUrl" :alt="summary.name" :class="$style.heroLogoImg">
					<span v-else :class="$style.heroFallbackIcon"><i class="ti ti-server"></i></span>
				</span>
			</a>

			<div :class="$style.bodyRows">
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
	minWidth: 236,
	maxWidth: 320,
	maxHeight: 280,
	viewportPadding: 8,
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
	box-shadow: none;
	will-change: transform, opacity;
	transition: box-shadow 180ms ease;

	&[data-morph-state='open'] {
		box-shadow: 0 14px 36px rgba(15, 23, 42, 0.18);
	}
}

.popoverDefaultTint {
	--inst-bg: color-mix(in srgb, var(--MI_THEME-panel) 60%, var(--MI_THEME-accent) 18%);
	--inst-border: color-mix(in srgb, var(--MI_THEME-accent) 28%, transparent);
	--inst-hero-bg: color-mix(in srgb, var(--MI_THEME-accent) 14%, transparent);
	--inst-hover-bg: color-mix(in srgb, var(--MI_THEME-accent) 12%, transparent);
}

.popoverInner {
	width: max-content;
	min-width: 236px;
	max-width: min(320px, calc(100vw - 24px));
	padding: 8px;
	box-sizing: border-box;
	display: flex;
	flex-direction: column;
	gap: 8px;
}

.heroLink {
	position: relative;
	display: block;
	width: 100%;
	height: 70px;
	border-radius: calc(var(--pakki-radius-lg, 18px) - 8px);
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
	top: 10px;
	left: 12px;
	z-index: 2;
	font-size: 16px;
	font-weight: 700;
	line-height: 1;
	color: inherit;
	pointer-events: none;
	transform-origin: left center;
	opacity: clamp(0, calc(1 - var(--morph-progress, 1) * 2.4), 1);
	transform: translate3d(calc(var(--morph-progress, 1) * -6px), 0, 0) scale(calc(1 - 0.35 * var(--morph-progress, 1)));
}

.heroLogoWrap {
	position: relative;
	z-index: 1;
	display: flex;
	align-items: center;
	justify-content: center;
	width: 100%;
	height: 100%;
	transform-origin: left center;
	opacity: clamp(0, calc(var(--morph-progress, 1) * 1.15), 1);
	transform: scaleX(calc(0.22 + 0.78 * var(--morph-progress, 1)));
}

.heroAmbient {
	position: absolute;
	inset: -12px;
	width: calc(100% + 24px);
	height: calc(100% + 24px);
	object-fit: cover;
	filter: blur(18px) saturate(140%);
	opacity: 0.24;
	pointer-events: none;
}

.heroLogoImg {
	position: relative;
	z-index: 1;
	width: 100%;
	height: 100%;
	padding: 8px 14px;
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
	display: flex;
	flex-direction: column;
	gap: 4px;
	padding: 0 4px 2px;
	opacity: clamp(0, calc((var(--morph-progress, 1) - 0.12) / 0.88), 1);
}

.nameLink {
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	padding: 4px 6px;
	margin: 0 -6px;
	border-radius: var(--pakki-radius-sm, 10px);
	corner-shape: var(--pakki-corner, round);
	color: var(--MI_THEME-fgHighlighted, var(--MI_THEME-fg));
	font-size: 14.5px;
	font-weight: 700;
	line-height: 1.3;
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
	padding: 0 2px;
	font-size: 12.5px;
	line-height: 1.35;
	color: var(--pakki-fg-muted, var(--MI_THEME-fg));
	opacity: 0.86;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}

.infoLink {
	margin: 4px -6px 0;
	padding: 7px 8px;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 8px;
	border-radius: calc(var(--pakki-radius-lg, 18px) - 8px);
	corner-shape: var(--pakki-corner, round);
	background: var(--inst-hover-bg);
	color: var(--MI_THEME-fg);
	font-size: 13px;
	font-weight: 600;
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

		&[data-morph-state='open'] {
			box-shadow: 0 16px 40px rgba(0, 0, 0, 0.44);
		}
	}

	.popoverDefaultTint {
		--inst-bg: color-mix(in srgb, var(--MI_THEME-panel) 56%, var(--MI_THEME-accent) 20%);
		--inst-border: color-mix(in srgb, var(--MI_THEME-accent) 32%, transparent);
		--inst-hero-bg: color-mix(in srgb, var(--MI_THEME-accent) 18%, transparent);
		--inst-hover-bg: color-mix(in srgb, var(--MI_THEME-accent) 16%, transparent);
	}
}
</style>
