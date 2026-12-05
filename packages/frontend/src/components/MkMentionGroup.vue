<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<template v-if="normalizedMembers.length > 0">
	<button
		ref="anchorEl"
		type="button"
		:class="$style.root"
		data-mention-group="true"
		:data-mention-count="normalizedMembers.length"
		:aria-expanded="isOpen ? 'true' : 'false'"
		:aria-label="ariaLabel"
		@mousedown.prevent
		@pointerdown.stop
		@click.stop.prevent="open"
	>
		<span ref="triggerAtEl" :class="$style.at">@</span>
		<span :class="$style.avatars">
			<img
				v-for="(member, index) in visibleAvatars"
				:key="member.key"
				:ref="(el) => setTriggerAvatarEl(index, el)"
				:src="member.avatarUrl"
				:alt="member.canonical"
				:class="[$style.avatar, { [$style.avatarOverlap]: index > 0 }]"
			>
		</span>
		<span v-if="overflowCount > 0" ref="triggerMoreEl" :class="$style.moreCount">+{{ overflowCount }}</span>
	</button>

	<Teleport :to="portalTarget">
		<div
			v-if="isOpen"
			ref="popoverEl"
			:class="$style.popover"
			data-mention-group-popover="true"
			:data-morph-state="phase"
			role="dialog"
			tabindex="-1"
			:aria-label="popoverAriaLabel"
			:style="{ zIndex }"
			@click.stop
		>
			<div ref="surfaceEl" :class="$style.surfaceLayer" aria-hidden="true"></div>
			<div ref="clipEl" :class="$style.clipFrame">
				<span v-if="overflowCount > 0" ref="morphMoreEl" :class="$style.morphMoreGhost" aria-hidden="true">+{{ overflowCount }}</span>
				<div
					ref="innerEl"
					:class="[$style.popoverInner, { [$style.popoverInnerScroll]: phase === 'open' }]"
				>
					<MkA
						v-for="(member, index) in normalizedMembers"
						:key="member.key"
						v-user-preview="member.canonical"
						:to="member.url"
						:behavior="navigationBehavior"
						:class="$style.memberRow"
						data-mention-group-item="true"
						@click="closeImmediate"
					>
						<span :ref="(el) => setRowAtEl(index, el)" :class="$style.rowAt">@</span>
						<img :ref="(el) => setRowAvatarEl(index, el)" :src="member.avatarUrl" :alt="''" :class="$style.rowAvatar">
						<span :ref="(el) => setRowHandleEl(index, el)" :class="$style.rowHandle">{{ member.handleText }}</span>
					</MkA>
				</div>
			</div>
			<div ref="borderEl" :class="$style.surfaceBorder" aria-hidden="true"></div>
		</div>
	</Teleport>
</template>
</template>

<script lang="ts" setup>
import { toUnicode } from 'punycode.js';
import { computed, ref } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import { host as localHost } from '@@/js/config.js';
import type { MkABehavior } from '@/components/global/MkA.vue';
import {
	computeClockwiseAvatarFanTransform,
	computeSharedSlotTransform,
	toRelativeSlot,
	useMorphPopover,
} from '@/composables/use-morph-popover.js';
import type {
	MorphFramePayload,
	MorphRectBox,
	RelativeSlotRect,
} from '@/composables/use-morph-popover.js';
import { prefer } from '@/preferences.js';
import { getStaticImageUrl } from '@/utility/media-proxy.js';
import { getPakkiCopy } from '@/utility/pakki-copy.js';
import { lerp, remapProgress } from '@/utility/pakki-motion.js';

export type MentionGroupMember = {
	username: string;
	host: string;
};

type NormalizedMember = {
	key: string;
	username: string;
	host: string;
	canonical: string;
	url: string;
	handleText: string;
	avatarUrl: string;
};

type MentionMorphPlan = {
	triggerAt: RelativeSlotRect;
	triggerAvatars: RelativeSlotRect[];
	triggerMore: RelativeSlotRect | null;
	rowAts: RelativeSlotRect[];
	rowAvatars: RelativeSlotRect[];
};

const MAX_VISIBLE_AVATARS = 5;

const props = defineProps<{
	members: readonly MentionGroupMember[];
	navigationBehavior?: MkABehavior;
}>();

const anchorEl = ref<HTMLButtonElement | null>(null);
const triggerAtEl = ref<HTMLSpanElement | null>(null);
const triggerMoreEl = ref<HTMLSpanElement | null>(null);
const popoverEl = ref<HTMLDivElement | null>(null);
const surfaceEl = ref<HTMLDivElement | null>(null);
const clipEl = ref<HTMLDivElement | null>(null);
const borderEl = ref<HTMLDivElement | null>(null);
const innerEl = ref<HTMLDivElement | null>(null);
const morphMoreEl = ref<HTMLSpanElement | null>(null);

const triggerAvatarEls: Array<HTMLImageElement | null> = [];
const rowAtEls: Array<HTMLSpanElement | null> = [];
const rowAvatarEls: Array<HTMLImageElement | null> = [];
const rowHandleEls: Array<HTMLSpanElement | null> = [];
let morphPlan: MentionMorphPlan | null = null;

function setTriggerAvatarEl(idx: number, el: Element | ComponentPublicInstance | null): void {
	triggerAvatarEls[idx] = el instanceof HTMLImageElement ? el : null;
}

function setRowAtEl(idx: number, el: Element | ComponentPublicInstance | null): void {
	rowAtEls[idx] = el instanceof HTMLSpanElement ? el : null;
}

function setRowAvatarEl(idx: number, el: Element | ComponentPublicInstance | null): void {
	rowAvatarEls[idx] = el instanceof HTMLImageElement ? el : null;
}

function setRowHandleEl(idx: number, el: Element | ComponentPublicInstance | null): void {
	rowHandleEls[idx] = el instanceof HTMLSpanElement ? el : null;
}

const normalizedMembers = computed<NormalizedMember[]>(() => {
	const seen = new Set<string>();
	const result: NormalizedMember[] = [];
	const useStaticAvatar = prefer.s.disableShowingAnimatedImages || prefer.s.dataSaver.avatar;

	for (const raw of props.members) {
		const username = raw.username.trim();
		const host = (raw.host || localHost).trim();
		if (!username) continue;
		const key = `${username}@${host}`.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);

		const unicodeHost = toUnicode(host);
		const isLocal = host === localHost;
		const canonical = isLocal ? `@${username}` : `@${username}@${unicodeHost}`;
		const rawAvatar = `/avatar/@${username}@${host}`;
		result.push({
			key,
			username,
			host,
			canonical,
			url: `/${canonical}`,
			handleText: isLocal ? username : `${username}@${unicodeHost}`,
			avatarUrl: useStaticAvatar ? getStaticImageUrl(rawAvatar) : rawAvatar,
		});
	}
	return result;
});

const visibleAvatars = computed(() => normalizedMembers.value.slice(0, MAX_VISIBLE_AVATARS));
const overflowCount = computed(() => Math.max(0, normalizedMembers.value.length - MAX_VISIBLE_AVATARS));
const ariaLabel = computed(() => normalizedMembers.value.map((m) => m.canonical).join(' '));
const popoverAriaLabel = computed(() => getPakkiCopy('mentionListLabel'));

function capturePlan({ anchorBox, targetBox }: { anchorBox: MorphRectBox; targetBox: MorphRectBox }): void {
	const atNode = triggerAtEl.value;
	if (!atNode) return;
	const triggerAt = toRelativeSlot(atNode.getBoundingClientRect(), anchorBox);
	const triggerAvatars: RelativeSlotRect[] = [];
	for (let i = 0; i < visibleAvatars.value.length; i++) {
		const av = triggerAvatarEls[i];
		if (av) triggerAvatars.push(toRelativeSlot(av.getBoundingClientRect(), anchorBox));
	}
	const triggerMore = triggerMoreEl.value
		? toRelativeSlot(triggerMoreEl.value.getBoundingClientRect(), anchorBox)
		: null;

	const rowAts: RelativeSlotRect[] = [];
	const rowAvatars: RelativeSlotRect[] = [];
	for (let i = 0; i < normalizedMembers.value.length; i++) {
		const rAt = rowAtEls[i];
		const rAv = rowAvatarEls[i];
		if (rAt) {
			rAt.style.transform = '';
			rowAts.push(toRelativeSlot(rAt.getBoundingClientRect(), targetBox));
		}
		if (rAv) {
			rAv.style.transform = '';
			rowAvatars.push(toRelativeSlot(rAv.getBoundingClientRect(), targetBox));
		}
	}
	if (triggerAvatars.length === 0 || rowAts.length === 0 || rowAvatars.length === 0) return;

	morphPlan = { triggerAt, triggerAvatars, triggerMore, rowAts, rowAvatars };
	if (morphMoreEl.value && triggerMore) {
		morphMoreEl.value.style.width = `${triggerMore.width}px`;
		morphMoreEl.value.style.height = `${triggerMore.height}px`;
	}
}

function applyMorphFrame({ progress, phase, anchorBox, curBox, contentBox, targetBox }: MorphFramePayload): void {
	if (phase === 'closed') {
		morphPlan = null;
		return;
	}

	const pop = popoverEl.value;
	const surface = surfaceEl.value;
	const border = borderEl.value;
	const moreGhost = morphMoreEl.value;
	const count = normalizedMembers.value.length;

	if (phase === 'open') {
		if (pop) {
			pop.style.opacity = '1';
			pop.style.setProperty('--morph-surface', '1');
		}
		if (surface) surface.style.opacity = '1';
		if (border) border.style.opacity = '1';
		if (moreGhost) {
			moreGhost.style.opacity = '0';
			moreGhost.style.transform = '';
		}
		for (let i = 0; i < count; i++) {
			const rAt = rowAtEls[i];
			const rAv = rowAvatarEls[i];
			const rHd = rowHandleEls[i];
			if (rAt) {
				rAt.style.opacity = '1';
				rAt.style.transform = '';
			}
			if (rAv) {
				rAv.style.opacity = '1';
				rAv.style.transform = '';
				rAv.style.zIndex = '';
			}
			if (rHd) {
				rHd.style.opacity = '1';
				rHd.style.transform = '';
			}
		}
		return;
	}

	const p = Math.max(0, Math.min(1, progress));
	const surfaceOp = remapProgress(p, 0.04, 0.36);
	if (pop) {
		pop.style.opacity = '1';
		pop.style.setProperty('--morph-surface', surfaceOp.toFixed(3));
	}
	if (surface) {
		surface.style.opacity = surfaceOp.toFixed(3);
	}
	if (border) {
		border.style.opacity = '1';
	}

	const plan = morphPlan;
	if (!plan) return;

	if (moreGhost && plan.triggerMore) {
		const mx = anchorBox.left + plan.triggerMore.x - contentBox.left;
		const my = anchorBox.top + plan.triggerMore.y - contentBox.top;
		const moreOut = 1 - remapProgress(p, 0, 0.28);
		moreGhost.style.opacity = moreOut.toFixed(3);
		moreGhost.style.transform = `translate3d(${mx.toFixed(2)}px, ${my.toFixed(2)}px, 0) scale(${lerp(0.8, 1, moreOut).toFixed(4)})`;
	}

	const visibleCount = plan.triggerAvatars.length;
	const pivotStartSlot = plan.triggerAvatars[0];
	const pivotEndSlot = plan.rowAvatars[0];

	for (let i = 0; i < count; i++) {
		const rAt = rowAtEls[i];
		const rAv = rowAvatarEls[i];
		const rHd = rowHandleEls[i];
		const endAt = plan.rowAts[i];
		const endAv = plan.rowAvatars[i];

		if (rAt && endAt) {
			const atTf = computeSharedSlotTransform({
				startSlot: plan.triggerAt,
				endSlot: endAt,
				anchorBox,
				curBox,
				contentBox,
				targetBox,
				progress: p,
			});
			const atOp = i === 0 ? 1 : remapProgress(p, 0.06, 0.56);
			rAt.style.opacity = atOp.toFixed(3);
			rAt.style.transform = `translate3d(${atTf.tx.toFixed(2)}px, ${atTf.ty.toFixed(2)}px, 0) scale(${atTf.scale.toFixed(4)})`;
		}

		let rowTy = 0;
		if (rAv && endAv) {
			const isOverflow = i >= visibleCount;
			const startAv = isOverflow
				? (plan.triggerMore ?? plan.triggerAvatars[visibleCount - 1])
				: plan.triggerAvatars[i];

			if (count === 1) {
				const avTf = computeSharedSlotTransform({
					startSlot: startAv,
					endSlot: endAv,
					anchorBox,
					curBox,
					contentBox,
					targetBox,
					progress: p,
				});
				rowTy = avTf.ty;
				rAv.style.opacity = '1';
				rAv.style.zIndex = '1';
				rAv.style.transform = `translate3d(${avTf.tx.toFixed(2)}px, ${avTf.ty.toFixed(2)}px, 0) scale(${avTf.scale.toFixed(4)})`;
			} else {
				const fan = computeClockwiseAvatarFanTransform({
					index: i,
					pivotStartSlot,
					pivotEndSlot,
					startSlot: startAv,
					endSlot: endAv,
					anchorBox,
					curBox,
					contentBox,
					targetBox,
					progress: p,
					isOverflow,
				});
				rowTy = fan.ty;
				const avOp = isOverflow ? remapProgress(p, 0.12, 0.62) : 1;
				rAv.style.opacity = avOp.toFixed(3);
				rAv.style.zIndex = `${i + 1}`;
				rAv.style.transform = `translate3d(${fan.tx.toFixed(2)}px, ${fan.ty.toFixed(2)}px, 0) rotate(${fan.rotateDeg.toFixed(2)}deg) scale(${fan.scale.toFixed(4)})`;
			}
		}

		if (rHd) {
			if (count === 1) {
				const hdIn = remapProgress(p, 0.18, 0.82);
				rHd.style.opacity = hdIn.toFixed(3);
				rHd.style.transform = `translate3d(${lerp(-10, 0, hdIn).toFixed(2)}px, ${rowTy.toFixed(2)}px, 0)`;
			} else {
				const stagger = Math.min(0.14, i * 0.025);
				const hdIn = remapProgress(p, 0.4 + stagger, Math.min(0.96, 0.86 + stagger));
				rHd.style.opacity = hdIn.toFixed(3);
				rHd.style.transform = `translate3d(${lerp(-8, 0, hdIn).toFixed(2)}px, ${(rowTy * (1 - hdIn) * 0.35).toFixed(2)}px, 0)`;
			}
		}
	}
}

const {
	isOpen,
	phase,
	zIndex,
	portalTarget,
	open,
	closeImmediate,
} = useMorphPopover({
	anchorEl,
	popoverEl,
	surfaceEl,
	clipEl,
	borderEl,
	innerEl,
	minWidth: 210,
	maxWidth: 360,
	maxHeight: 320,
	viewportPadding: 8,
	borderRadiusPx: 24,
	onAfterMeasure: capturePlan,
	onBeforeCollapse: capturePlan,
	onFrame: applyMorphFrame,
});
</script>

<style lang="scss" module>
.root {
	--mention-pill-bg: rgba(59, 130, 246, 0.08);
	--mention-pill-bg-hover: rgba(59, 130, 246, 0.14);
	--mention-pill-border: rgba(59, 130, 246, 0.22);
	--mention-pill-at: #2b6cb0;

	appearance: none;
	-webkit-appearance: none;
	display: inline-flex;
	align-items: center;
	gap: 3px;
	padding: 2px 6px 2px 5px;
	margin: 0 1px;
	border: 1px solid var(--mention-pill-border);
	border-radius: 999px;
	background: var(--mention-pill-bg);
	color: var(--mention-pill-at);
	font: inherit;
	font-size: 0.92em;
	line-height: 1.2;
	vertical-align: middle;
	cursor: pointer;
	user-select: none;
	transition: background-color 140ms ease, border-color 140ms ease;

	@media (hover: hover) and (pointer: fine) {
		&:hover {
			background: var(--mention-pill-bg-hover);
		}
	}
}

.at {
	font-weight: 600;
	line-height: 1;
}

.avatars {
	display: inline-flex;
	align-items: center;
}

.avatar {
	width: 20px;
	height: 20px;
	border-radius: var(--pakki-radius-avatar, 26%);
	corner-shape: var(--pakki-corner, round);
	object-fit: cover;
	flex-shrink: 0;
	box-sizing: border-box;
	border: 1.5px solid var(--MI_THEME-panel);
	background: var(--MI_THEME-panel);
}

.avatarOverlap {
	margin-left: -6px;
}

.moreCount {
	margin-left: 2px;
	font-size: 0.8em;
	font-weight: 600;
	line-height: 1;
}

.popover {
	--mention-popover-bg: rgba(59, 130, 246, 0.08);
	--mention-popover-open-bg: color-mix(in srgb, var(--MI_THEME-panel) 72%, rgb(59 130 246) 10%);
	--mention-popover-border: rgba(59, 130, 246, 0.24);
	--mention-popover-at: #2b6cb0;
	--morph-surface: 0;

	position: fixed;
	left: 0;
	top: 0;
	box-sizing: border-box;
	transform-origin: 0 0;
	border-radius: 24px;
	corner-shape: round;
	background: transparent;
	will-change: transform;

	&[data-morph-state='measuring'] {
		width: max-content;
		height: auto;
		opacity: 0;
		pointer-events: none;

		.clipFrame {
			width: max-content;
			height: auto;
		}
	}
}

.surfaceLayer {
	position: absolute;
	inset: 0;
	z-index: 0;
	border-radius: inherit;
	corner-shape: inherit;
	background: var(--mention-popover-open-bg);
	-webkit-backdrop-filter: saturate(165%) blur(18px);
	backdrop-filter: saturate(165%) blur(18px);
	pointer-events: none;
	will-change: opacity, clip-path;
}

.clipFrame {
	position: relative;
	z-index: 1;
	width: 100%;
	height: 100%;
	border-radius: inherit;
	corner-shape: inherit;
	background: var(--mention-popover-bg);
	overflow: hidden;
	will-change: clip-path;
}

.surfaceBorder {
	position: absolute;
	left: 0;
	top: 0;
	z-index: 2;
	box-sizing: border-box;
	contain: layout style;
	border-radius: 24px;
	corner-shape: round;
	background: transparent;
	border: 1px solid var(--mention-popover-border);
	box-shadow: 0 12px 32px rgb(15 23 42 / calc(0.16 * var(--morph-surface, 0)));
	pointer-events: none;
	transform-origin: 0 0;
	will-change: transform, width, height;
}

.morphMoreGhost {
	position: absolute;
	left: 0;
	top: 0;
	z-index: 3;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	color: var(--mention-popover-at);
	font-size: 0.74em;
	font-weight: 600;
	line-height: 1;
	pointer-events: none;
	transform-origin: center center;
	will-change: transform, opacity;
}

.popoverInner {
	position: relative;
	z-index: 1;
	width: max-content;
	min-width: 210px;
	max-width: min(360px, calc(100vw - 24px));
	max-height: min(320px, calc(100vh - 24px));
	padding: 6px;
	box-sizing: border-box;
	display: flex;
	flex-direction: column;
	gap: 2px;
	overflow: hidden;
}

.popoverInnerScroll {
	overflow-y: auto;
	overflow-x: hidden;
}

.memberRow {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 6px 12px;
	border-radius: 18px;
	corner-shape: round;
	color: var(--MI_THEME-fg);
	text-decoration: none;
	font-size: 13.5px;
	line-height: 1.3;
	transition: background-color 120ms ease;

	@media (hover: hover) and (pointer: fine) {
		&:hover {
			background: rgba(59, 130, 246, 0.10);
		}
	}
}

.rowAt {
	color: var(--mention-popover-at);
	font-weight: 600;
	flex-shrink: 0;
	transform-origin: center center;
	will-change: transform, opacity;
}

.rowAvatar {
	position: relative;
	width: 22px;
	height: 22px;
	border-radius: var(--pakki-radius-avatar, 26%);
	corner-shape: var(--pakki-corner, round);
	object-fit: cover;
	flex-shrink: 0;
	transform-origin: center center;
	will-change: transform, opacity;
}

.rowHandle {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
	will-change: transform, opacity;
}

:global(html[data-color-scheme='dark']) {
	.root {
		--mention-pill-bg: rgba(96, 165, 250, 0.12);
		--mention-pill-bg-hover: rgba(96, 165, 250, 0.20);
		--mention-pill-border: rgba(96, 165, 250, 0.26);
		--mention-pill-at: #93c5fd;
	}

	.popover {
		--mention-popover-bg: rgba(96, 165, 250, 0.12);
		--mention-popover-open-bg: color-mix(in srgb, var(--MI_THEME-panel) 66%, rgb(96 165 250) 12%);
		--mention-popover-border: rgba(96, 165, 250, 0.28);
		--mention-popover-at: #93c5fd;
	}

	.surfaceBorder {
		box-shadow: 0 14px 36px rgb(0 0 0 / calc(0.42 * var(--morph-surface, 0)));
	}

	@media (hover: hover) and (pointer: fine) {
		.memberRow:hover {
			background: rgba(96, 165, 250, 0.14);
		}
	}
}
</style>
