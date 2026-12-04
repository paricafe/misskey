<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<button
	ref="anchorEl"
	type="button"
	:class="[$style.trigger, { [$style.mutedHost]: muted }]"
	:style="triggerStyle ?? undefined"
	:data-instance-host="host"
	:aria-expanded="isOpen ? 'true' : 'false'"
	@mousedown.prevent
	@pointerdown.stop
	@click.stop.prevent="handleTriggerClick"
><span ref="triggerAtEl" :class="$style.triggerAt">@</span><span ref="triggerHostEl" :class="$style.triggerHost">{{ summary.unicodeHost }}</span></button>

<Teleport to="body">
	<div
		v-if="isOpen"
		ref="popoverEl"
		:class="[$style.popover, { [$style.popoverDefaultTint]: rgbChannels == null }]"
		data-instance-morph-popover="true"
		:data-morph-state="phase"
		role="dialog"
		tabindex="-1"
		:aria-label="summary.name"
		:style="popoverInlineStyle"
		@click.stop
	>
		<div ref="surfaceEl" :class="$style.surfaceLayer" aria-hidden="true"></div>
		<span ref="morphAtEl" :class="$style.morphAtGlyph" aria-hidden="true">@</span>
		<span ref="morphHostEl" :class="$style.morphHostGhost" aria-hidden="true">{{ summary.unicodeHost }}</span>

		<div ref="innerEl" :class="$style.popoverInner">
			<MkA
				v-if="isLocal"
				ref="heroLinkRef"
				:to="summary.instanceHref"
				:class="[$style.heroLink, { [$style.heroDefaultTint]: rgbChannels == null }]"
				data-instance-morph-logo-link="true"
				@click="closeImmediate"
			>
				<span :class="$style.heroLogoWrap">
					<img v-if="summary.iconUrl" :src="summary.iconUrl" alt="" :class="$style.heroAmbient" aria-hidden="true">
					<img v-if="summary.iconUrl" :src="summary.iconUrl" :alt="summary.name" :class="$style.heroLogoImg">
					<span v-else :class="$style.heroFallbackIcon"><i class="ti ti-server"></i></span>
				</span>
			</MkA>
			<a
				v-else
				ref="heroLinkRef"
				:href="summary.instanceHref"
				target="_blank"
				rel="noopener noreferrer"
				:class="[$style.heroLink, { [$style.heroDefaultTint]: rgbChannels == null }]"
				data-instance-morph-logo-link="true"
				@click="closeImmediate"
			>
				<span :class="$style.heroLogoWrap">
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
					<span ref="nameTextEl" :class="$style.nameText">{{ summary.name }}</span>
					<span ref="externalIconEl" :class="$style.externalIconWrap">
						<i class="ti ti-arrow-up-right" :class="$style.externalIcon"></i>
					</span>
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
					<span ref="nameTextEl" :class="$style.nameText">{{ summary.name }}</span>
					<span ref="externalIconEl" :class="$style.externalIconWrap">
						<i class="ti ti-arrow-up-right" :class="$style.externalIcon"></i>
					</span>
				</a>

				<div ref="softwareRowEl" :class="$style.softwareRow" data-instance-morph-software="true">
					{{ softwareLineText }}
				</div>

				<MkA
					ref="infoLinkRef"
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
import {
	computeSharedLeftAlignedTransform,
	computeSharedSlotTransform,
	toRelativeSlot,
	useMorphPopover,
} from '@/composables/use-morph-popover.js';
import type {
	MorphFramePayload,
	MorphRectBox,
	RelativeSlotRect,
} from '@/composables/use-morph-popover.js';
import { i18n } from '@/i18n.js';
import { fetchRemoteInstanceCached, getCachedRemoteInstance, resolveInstanceSummary } from '@/utility/instance-info-cache.js';
import { parseCssColorRgb } from '@/utility/instance-theme-color.js';
import { lerp, remapProgress } from '@/utility/pakki-motion.js';

type InstanceMorphPlan = {
	triggerAt: RelativeSlotRect;
	triggerHost: RelativeSlotRect;
	heroLink: RelativeSlotRect;
	nameText: RelativeSlotRect;
};

function resolveHtmlEl(node: unknown): HTMLElement | null {
	if (node instanceof HTMLElement) return node;
	if (node && typeof node === 'object' && '$el' in node) {
		const inner = (node as { $el?: unknown }).$el;
		if (inner instanceof HTMLElement) return inner;
	}
	return null;
}

const props = defineProps<{
	host: string;
	initialInstance?: Misskey.entities.UserLite['instance'];
	isLocal?: boolean;
	triggerStyle?: CSSProperties | null;
	muted?: boolean;
}>();

const anchorEl = ref<HTMLButtonElement | null>(null);
const triggerAtEl = ref<HTMLSpanElement | null>(null);
const triggerHostEl = ref<HTMLSpanElement | null>(null);
const popoverEl = ref<HTMLDivElement | null>(null);
const surfaceEl = ref<HTMLDivElement | null>(null);
const innerEl = ref<HTMLDivElement | null>(null);
const morphAtEl = ref<HTMLSpanElement | null>(null);
const morphHostEl = ref<HTMLSpanElement | null>(null);
const heroLinkRef = ref<unknown>(null);
const bodyRowsEl = ref<HTMLDivElement | null>(null);
const nameTextEl = ref<HTMLSpanElement | null>(null);
const externalIconEl = ref<HTMLSpanElement | null>(null);
const softwareRowEl = ref<HTMLDivElement | null>(null);
const infoLinkRef = ref<unknown>(null);

const loadedInstance = ref<Misskey.entities.FederationInstance | null>(
	props.isLocal ? null : getCachedRemoteInstance(props.host),
);
const loading = ref(false);
let morphPlan: InstanceMorphPlan | null = null;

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

function capturePlan({ anchorBox, targetBox }: { anchorBox: MorphRectBox; targetBox: MorphRectBox }): void {
	const atNode = triggerAtEl.value;
	const hostNode = triggerHostEl.value;
	const heroNode = resolveHtmlEl(heroLinkRef.value);
	const nameNode = nameTextEl.value;
	if (!atNode || !hostNode || !heroNode || !nameNode) return;

	heroNode.style.transform = '';
	nameNode.style.transform = '';
	const triggerAt = toRelativeSlot(atNode.getBoundingClientRect(), anchorBox);
	const triggerHost = toRelativeSlot(hostNode.getBoundingClientRect(), anchorBox);
	const heroLink = toRelativeSlot(heroNode.getBoundingClientRect(), targetBox);
	const nameText = toRelativeSlot(nameNode.getBoundingClientRect(), targetBox);
	morphPlan = { triggerAt, triggerHost, heroLink, nameText };

	const anchorNode = anchorEl.value;
	if (anchorNode) {
		const cs = window.getComputedStyle(anchorNode);
		for (const ghost of [morphAtEl.value, morphHostEl.value]) {
			if (!ghost) continue;
			ghost.style.fontSize = cs.fontSize;
			ghost.style.fontWeight = cs.fontWeight;
			ghost.style.lineHeight = cs.lineHeight;
			ghost.style.letterSpacing = cs.letterSpacing;
			ghost.style.color = cs.color;
		}
	}
	if (morphAtEl.value) {
		morphAtEl.value.style.width = `${triggerAt.width}px`;
		morphAtEl.value.style.height = `${triggerAt.height}px`;
	}
	if (morphHostEl.value) {
		morphHostEl.value.style.height = `${triggerHost.height}px`;
	}
}

function applyMorphFrame({ progress, phase, anchorBox, curBox, targetBox }: MorphFramePayload): void {
	const baseTriggerOpacity = props.muted ? 0.5 : 1;

	if (phase === 'closed') {
		morphPlan = null;
		return;
	}

	const pop = popoverEl.value;
	const surface = surfaceEl.value;
	const hero = resolveHtmlEl(heroLinkRef.value);
	const nameNode = nameTextEl.value;
	const extNode = externalIconEl.value;
	const softNode = softwareRowEl.value;
	const infoNode = resolveHtmlEl(infoLinkRef.value);
	const atGhost = morphAtEl.value;
	const hostGhost = morphHostEl.value;

	if (phase === 'open') {
		if (pop) {
			pop.style.opacity = '1';
			pop.style.setProperty('--morph-surface', '1');
		}
		if (surface) surface.style.opacity = '1';
		if (atGhost) {
			atGhost.style.opacity = '0';
			atGhost.style.transform = '';
		}
		if (hostGhost) {
			hostGhost.style.opacity = '0';
			hostGhost.style.transform = '';
		}
		if (hero) {
			hero.style.opacity = '1';
			hero.style.transform = '';
		}
		if (nameNode) {
			nameNode.style.opacity = '1';
			nameNode.style.transform = '';
		}
		for (const sec of [extNode, softNode, infoNode]) {
			if (sec) {
				sec.style.opacity = '1';
				sec.style.transform = '';
			}
		}
		return;
	}

	const p = Math.max(0, Math.min(1, progress));
	const surfaceOp = remapProgress(p, 0.03, 0.42);
	const handoffIn = remapProgress(p, 0, 0.08);
	if (pop) {
		pop.style.opacity = '1';
		pop.style.setProperty('--morph-surface', surfaceOp.toFixed(3));
	}
	if (surface) {
		surface.style.opacity = surfaceOp.toFixed(3);
	}

	const plan = morphPlan;
	if (plan) {
		const atStartCx = anchorBox.left + plan.triggerAt.x + plan.triggerAt.width / 2;
		const atStartCy = anchorBox.top + plan.triggerAt.y + plan.triggerAt.height / 2;
		const heroEndCx = targetBox.left + plan.heroLink.x + plan.heroLink.width / 2;
		const heroEndCy = targetBox.top + plan.heroLink.y + plan.heroLink.height / 2;
		const atCx = lerp(atStartCx, heroEndCx, p) - curBox.left;
		const atCy = lerp(atStartCy, heroEndCy, p) - curBox.top;

		if (atGhost) {
			const atFadeOut = 1 - remapProgress(p, 0.14, 0.54);
			const atGrow = lerp(1, Math.min(2.3, (plan.heroLink.height * 0.44) / Math.max(1, plan.triggerAt.height)), p);
			atGhost.style.opacity = (baseTriggerOpacity * handoffIn * atFadeOut).toFixed(3);
			atGhost.style.transform = `translate3d(${(atCx - plan.triggerAt.width / 2).toFixed(2)}px, ${(atCy - plan.triggerAt.height / 2).toFixed(2)}px, 0) scale(${atGrow.toFixed(4)})`;
		}

		if (hero) {
			const heroTf = computeSharedSlotTransform({
				startSlot: plan.triggerAt,
				endSlot: plan.heroLink,
				anchorBox,
				curBox,
				targetBox,
				progress: p,
			});
			const heroScale = Math.max(0.2, heroTf.scale);
			hero.style.opacity = remapProgress(p, 0.12, 0.68).toFixed(3);
			hero.style.transform = `translate3d(${heroTf.tx.toFixed(2)}px, ${heroTf.ty.toFixed(2)}px, 0) scale(${heroScale.toFixed(4)})`;
		}

		const hostStartLeft = anchorBox.left + plan.triggerHost.x;
		const hostStartCy = anchorBox.top + plan.triggerHost.y + plan.triggerHost.height / 2;
		const nameEndLeft = targetBox.left + plan.nameText.x;
		const nameEndCy = targetBox.top + plan.nameText.y + plan.nameText.height / 2;

		if (hostGhost) {
			const hostFadeOut = 1 - remapProgress(p, 0.14, 0.56);
			const hostScale = lerp(1, plan.nameText.height / Math.max(1, plan.triggerHost.height), p);
			const hx = lerp(hostStartLeft, nameEndLeft, p) - curBox.left;
			const hy = lerp(hostStartCy, nameEndCy, p) - curBox.top - plan.triggerHost.height / 2;
			hostGhost.style.opacity = (baseTriggerOpacity * handoffIn * hostFadeOut).toFixed(3);
			hostGhost.style.transform = `translate3d(${hx.toFixed(2)}px, ${hy.toFixed(2)}px, 0) scale(${hostScale.toFixed(4)})`;
		}

		if (nameNode) {
			const nameTf = computeSharedLeftAlignedTransform({
				startSlot: plan.triggerHost,
				endSlot: plan.nameText,
				anchorBox,
				curBox,
				targetBox,
				progress: p,
			});
			nameNode.style.opacity = remapProgress(p, 0.18, 0.72).toFixed(3);
			nameNode.style.transform = `translate3d(${nameTf.tx.toFixed(2)}px, ${nameTf.ty.toFixed(2)}px, 0) scale(${nameTf.scale.toFixed(4)})`;
		}
	}

	const secondaryIn = remapProgress(p, 0.28, 0.9);
	const secShiftY = lerp(6, 0, secondaryIn);
	if (extNode) {
		extNode.style.opacity = secondaryIn.toFixed(3);
		extNode.style.transform = `translate3d(${lerp(-4, 0, secondaryIn).toFixed(2)}px, 0, 0)`;
	}
	if (softNode) {
		softNode.style.opacity = secondaryIn.toFixed(3);
		softNode.style.transform = `translate3d(0, ${secShiftY.toFixed(2)}px, 0)`;
	}
	if (infoNode) {
		const infoIn = remapProgress(p, 0.36, 0.94);
		infoNode.style.opacity = infoIn.toFixed(3);
		infoNode.style.transform = `translate3d(0, ${lerp(8, 0, infoIn).toFixed(2)}px, 0)`;
	}
}

const {
	isOpen,
	phase,
	zIndex,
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
	startRadiusPx: 8,
	borderRadiusPx: 18,
	getTriggerBaseOpacity: () => (props.muted ? 0.5 : 1),
	onBeforeMeasure: syncLogoSize,
	onAfterMeasure: capturePlan,
	onBeforeCollapse: capturePlan,
	onFrame: applyMorphFrame,
});

const popoverInlineStyle = computed<Record<string, string | number>>(() => ({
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

	@media (hover: hover) and (pointer: fine) {
		&:hover {
			text-decoration: underline;
		}
	}
}

.triggerAt,
.triggerHost {
	display: inline;
}

.mutedHost {
	opacity: 0.5;
}

.popover {
	--inst-bg: color-mix(in srgb, var(--MI_THEME-panel) 54%, rgb(var(--inst-rgb)) 24%);
	--inst-border: rgb(var(--inst-rgb) / 0.34);
	--inst-hero-bg: linear-gradient(135deg, rgb(var(--inst-rgb) / 0.24), rgb(var(--inst-rgb) / 0.1));
	--inst-hover-bg: rgb(var(--inst-rgb) / 0.14);
	--morph-surface: 0;

	position: fixed;
	left: 0;
	top: 0;
	box-sizing: border-box;
	overflow: hidden;
	transform-origin: 0 0;
	border-radius: var(--pakki-radius-lg, 18px);
	corner-shape: var(--pakki-corner, round);
	background: transparent;
	box-shadow: 0 14px 36px rgb(15 23 42 / calc(0.18 * var(--morph-surface, 0)));
	will-change: transform, width, height;

	&[data-morph-state='measuring'] {
		width: max-content;
		height: auto;
		opacity: 0;
		pointer-events: none;
	}
}

.popoverDefaultTint {
	--inst-bg: color-mix(in srgb, var(--MI_THEME-panel) 60%, var(--MI_THEME-accent) 18%);
	--inst-border: color-mix(in srgb, var(--MI_THEME-accent) 28%, transparent);
	--inst-hero-bg: color-mix(in srgb, var(--MI_THEME-accent) 14%, transparent);
	--inst-hover-bg: color-mix(in srgb, var(--MI_THEME-accent) 12%, transparent);
}

.surfaceLayer {
	position: absolute;
	inset: 0;
	z-index: 0;
	border-radius: inherit;
	corner-shape: inherit;
	background: var(--inst-bg);
	-webkit-backdrop-filter: saturate(170%) blur(20px);
	backdrop-filter: saturate(170%) blur(20px);
	border: 1px solid var(--inst-border);
	box-sizing: border-box;
	pointer-events: none;
	will-change: opacity;
}

.morphAtGlyph,
.morphHostGhost {
	position: absolute;
	left: 0;
	top: 0;
	z-index: 3;
	pointer-events: none;
	white-space: nowrap;
	will-change: transform, opacity;
}

.morphAtGlyph {
	display: inline-flex;
	align-items: center;
	justify-content: center;
	transform-origin: center center;
}

.morphHostGhost {
	display: inline-flex;
	align-items: center;
	transform-origin: left center;
}

.popoverInner {
	position: relative;
	z-index: 1;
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
	transform-origin: center center;
	will-change: transform, opacity;
}

.heroDefaultTint {
	background: color-mix(in srgb, var(--MI_THEME-accent) 16%, transparent);
}

.heroLogoWrap {
	position: relative;
	z-index: 1;
	display: flex;
	align-items: center;
	justify-content: center;
	width: 100%;
	height: 100%;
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

	@media (hover: hover) and (pointer: fine) {
		&:hover {
			background: var(--inst-hover-bg);
		}
	}
}

.nameText {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	transform-origin: left center;
	will-change: transform, opacity;
}

.externalIconWrap {
	display: inline-flex;
	align-items: center;
	flex-shrink: 0;
	will-change: transform, opacity;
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
	will-change: transform, opacity;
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
	will-change: transform, opacity;

	@media (hover: hover) and (pointer: fine) {
		&:hover {
			background: rgb(var(--inst-rgb, 128 128 128) / 0.22);
		}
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
		box-shadow: 0 16px 40px rgb(0 0 0 / calc(0.44 * var(--morph-surface, 0)));
	}

	.popoverDefaultTint {
		--inst-bg: color-mix(in srgb, var(--MI_THEME-panel) 56%, var(--MI_THEME-accent) 20%);
		--inst-border: color-mix(in srgb, var(--MI_THEME-accent) 32%, transparent);
		--inst-hero-bg: color-mix(in srgb, var(--MI_THEME-accent) 18%, transparent);
		--inst-hover-bg: color-mix(in srgb, var(--MI_THEME-accent) 16%, transparent);
	}
}
</style>
