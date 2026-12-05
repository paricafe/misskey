<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div ref="stageWrapEl" :class="$style.stageWrap" data-pakki-thread-fold-stage="true">
	<div ref="foldRowEl" :class="$style.foldRow" data-pakki-thread-fold="true">
		<div
			ref="dotsEl"
			:class="[$style.threadDots, { [$style.threadDotsHidden]: !showIdleDots }]"
			data-pakki-thread-dots="true"
			aria-hidden="true"
		>
			<span></span>
			<span></span>
			<span></span>
		</div>
		<div
			ref="spineEl"
			:class="[$style.threadFoldSpine, { [$style.threadFoldSpineSettled]: expanded && !animating }]"
			data-pakki-thread-fold-spine="true"
			aria-hidden="true"
		></div>
		<div v-if="loading" :class="$style.threadLoadingWrap" data-pakki-thread-loading="true">
			<MkLoading :inline="true"/>
		</div>
		<button
			v-else
			type="button"
			:class="$style.threadExpandBtn"
			data-pakki-thread-toggle="true"
			:aria-expanded="expanded ? 'true' : 'false'"
			:aria-label="toggleLabel"
			:title="toggleLabel"
			@click.stop="toggle()"
		>
			<i
				class="ti"
				:class="[expanded ? 'ti-chevrons-up' : 'ti-chevrons-down', $style.threadExpandIcon]"
				aria-hidden="true"
			></i>
			<span v-if="replyCount > 0" :class="$style.threadExpandCount">{{ replyCount }}</span>
		</button>
	</div>

	<div
		ref="morphLayerEl"
		:class="$style.morphLayer"
		data-pakki-thread-morph="true"
		aria-hidden="true"
	>
		<div
			v-for="slotIdx in MORPH_SLOTS"
			:key="`av-${slotIdx}`"
			:ref="(el) => setMorphAvEl(slotIdx, el)"
			data-pakki-thread-morph-avatar="true"
			:class="$style.morphAvatarItem"
		>
			<span :ref="(el) => setMorphDotEl(slotIdx, el)" :class="$style.morphDotCore"></span>
			<img
				v-if="notesMounted && morphAvatarUrls[slotIdx]"
				:ref="(el) => setMorphImgEl(slotIdx, el)"
				:src="morphAvatarUrls[slotIdx]!"
				alt=""
				:class="$style.morphAvatarImg"
			>
		</div>
		<div
			v-for="slotIdx in MORPH_SLOTS"
			:key="`ln-${slotIdx}`"
			:ref="(el) => setMorphLnEl(slotIdx, el)"
			data-pakki-thread-morph-line="true"
			:class="$style.morphLineItem"
		></div>
	</div>

	<div
		ref="middleWrapEl"
		data-pakki-thread-middle="true"
		:data-expanded="expanded ? 'true' : 'false'"
		:inert="!expanded && !animating ? true : undefined"
		:class="[
			$style.threadMiddleWrap,
			{
				[$style.threadMiddleAnimating]: notesMounted && animating,
				[$style.threadMiddleExpanded]: notesMounted && expanded && !animating,
			},
		]"
	>
		<div v-if="notesMounted" ref="middleInnerEl" :class="$style.threadMiddleInner">
			<div
				v-for="(mid, idx) in displayNotes"
				:key="mid.id"
				:ref="(el) => setRowWrapEl(idx, el)"
				:data-pakki-morph-mask="idx < MAX_MORPH_AVATARS ? 'true' : undefined"
			>
				<MkNoteSub
					:note="mid"
					:class="[$style.replyTo, $style.replyToNested]"
					:threadContinue="true"
					:hideReplyIcon="true"
					data-pakki-thread-middle-note="true"
				/>
			</div>
		</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import type * as Misskey from 'misskey-js';
import {
	PAKKI_THREAD_COLLAPSE_MS,
	PAKKI_THREAD_EXPAND_MS,
	PAKKI_THREAD_MORPH_MAX_AVATARS,
	PAKKI_THREAD_MORPH_SLOTS,
	evaluatePakkiThreadFoldRowOffset,
	evaluatePakkiThreadFoldTimeline,
	measurePakkiFoldPlan,
	resolvePakkiMorphAvatarUrl,
	writePakkiMorphSlotsToDom,
} from '@pakki/note/pakki-thread-morph.js';
import type { PakkiMeasuredDotsPlan } from '@pakki/note/pakki-thread-morph.js';
import type { PakkiNoteContextValue } from '@pakki/note/note-context.js';
import MkNoteSub from '@/components/MkNoteSub.vue';
import MkLoading from '@/components/global/MkLoading.vue';
import { prefer } from '@/preferences.js';
import { mainRouter } from '@/router.js';
import { getStaticImageUrl } from '@/utility/media-proxy.js';
import { formatPakkiCopy, getPakkiCopy } from '@/utility/pakki-copy.js';
import { lerp, runPakkiTween, shouldAnimatePakki } from '@/utility/pakki-motion.js';
import type { PakkiMotionHandle } from '@/utility/pakki-motion.js';
import { fetchThreadConversation, getCachedThreadConversation } from '@/utility/thread-conversation-cache.js';

const MAX_MORPH_AVATARS = PAKKI_THREAD_MORPH_MAX_AVATARS;
const MORPH_SLOTS = PAKKI_THREAD_MORPH_SLOTS;
const LINEAR_EASING = (t: number): number => t;

const props = defineProps<{
	fetchNoteId?: string | null;
	upperBoundId?: string | null;
	lowerBoundId: string;
	inlineNotes?: readonly Misskey.entities.Note[];
	excludeIds?: readonly string[];
	mock?: boolean;
}>();

const emit = defineEmits<{
	(ev: 'lineProgress', payload: { connected: boolean; scale: number }): void;
}>();

const stageWrapEl = ref<HTMLDivElement | null>(null);
const foldRowEl = ref<HTMLDivElement | null>(null);
const spineEl = ref<HTMLDivElement | null>(null);
const dotsEl = ref<HTMLDivElement | null>(null);
const morphLayerEl = ref<HTMLDivElement | null>(null);
const middleWrapEl = ref<HTMLDivElement | null>(null);
const middleInnerEl = ref<HTMLDivElement | null>(null);

const morphAvEls: Array<HTMLDivElement | null> = [null, null, null];
const morphDotEls: Array<HTMLSpanElement | null> = [null, null, null];
const morphImgEls: Array<HTMLImageElement | null> = [null, null, null];
const morphLnEls: Array<HTMLDivElement | null> = [null, null, null];
const rowWrapEls: Array<HTMLDivElement | null> = [];

function setMorphAvEl(idx: number, el: Element | ComponentPublicInstance | null): void {
	morphAvEls[idx] = el instanceof HTMLDivElement ? el : null;
}

function setMorphDotEl(idx: number, el: Element | ComponentPublicInstance | null): void {
	morphDotEls[idx] = el instanceof HTMLSpanElement ? el : null;
}

function setMorphImgEl(idx: number, el: Element | ComponentPublicInstance | null): void {
	morphImgEls[idx] = el instanceof HTMLImageElement ? el : null;
}

function setMorphLnEl(idx: number, el: Element | ComponentPublicInstance | null): void {
	morphLnEls[idx] = el instanceof HTMLDivElement ? el : null;
}

function setRowWrapEl(idx: number, el: Element | ComponentPublicInstance | null): void {
	rowWrapEls[idx] = el instanceof HTMLDivElement ? el : null;
}

const hasInlineNotes = computed(() => (props.inlineNotes?.length ?? 0) > 0);
const foldIdentityKey = computed(() => [
	props.fetchNoteId ?? '',
	props.upperBoundId ?? '',
	props.lowerBoundId,
	(props.inlineNotes ?? []).map((n) => n.id).join(','),
].join('|'));

const loadedConversation = ref<Misskey.entities.Note[] | null>(
	props.fetchNoteId ? getCachedThreadConversation(props.fetchNoteId) : null,
);
const expanded = ref(false);
const loading = ref(false);
const animating = ref(false);
const notesMounted = ref(false);

const useAnimation = computed(() => shouldAnimatePakki());

const displayNotes = computed<Misskey.entities.Note[]>(() => {
	const exclude = new Set(props.excludeIds ?? []);
	exclude.add(props.lowerBoundId);

	if (hasInlineNotes.value) {
		return (props.inlineNotes ?? []).filter((n) => !exclude.has(n.id));
	}

	const raw = loadedConversation.value;
	if (!raw || raw.length === 0) return [];

	let startIdx = 0;
	if (props.upperBoundId) {
		const upperIdx = raw.findIndex((n) => n.id === props.upperBoundId);
		if (upperIdx >= 0) {
			startIdx = upperIdx + 1;
			exclude.add(props.upperBoundId);
		}
	}

	let endIdx = raw.length;
	const lowerIdx = raw.findIndex((n) => n.id === props.lowerBoundId);
	if (lowerIdx >= 0) {
		endIdx = lowerIdx;
	}

	return raw.slice(startIdx, endIdx).filter((n) => !exclude.has(n.id));
});

const replyCount = computed(() => (
	hasInlineNotes.value
		? (displayNotes.value.length || (props.inlineNotes?.length ?? 0))
		: displayNotes.value.length
));

const toggleLabel = computed(() => {
	if (hasInlineNotes.value) {
		const count = replyCount.value;
		return expanded.value
			? formatPakkiCopy('collapseCollapsedNotes', count)
			: formatPakkiCopy('expandCollapsedNotes', count);
	}
	return expanded.value ? getPakkiCopy('collapseThread') : getPakkiCopy('expandThread');
});

const showIdleDots = computed(() => !expanded.value && !animating.value);
const morphNoteCtx = computed(() => ({
	disableShowingAnimatedImages: prefer.s.disableShowingAnimatedImages,
	dataSaverAvatar: prefer.s.dataSaver.avatar,
	resolveStaticImageUrl: getStaticImageUrl,
}) as unknown as PakkiNoteContextValue);
const morphAvatarUrls = computed<Array<string | null>>(() => (
	MORPH_SLOTS.map((idx) => {
		const note = displayNotes.value[idx];
		return note ? resolvePakkiMorphAvatarUrl(note, morphNoteCtx.value) : null;
	})
));

let activeMotion: PakkiMotionHandle | null = null;
let runToken = 0;
let currentProgress = 0;
let lastPlan: PakkiMeasuredDotsPlan | null = null;

function cancelMotion(): void {
	if (activeMotion) {
		activeMotion.cancel();
		activeMotion = null;
	}
}

function hideAllMorphSlots(): void {
	if (morphLayerEl.value) {
		morphLayerEl.value.style.display = 'none';
	}
	for (const i of MORPH_SLOTS) {
		const av = morphAvEls[i];
		const ln = morphLnEls[i];
		if (av) av.style.display = 'none';
		if (ln) ln.style.display = 'none';
	}
}

function clearRowInlineStyles(): void {
	for (let i = 0; i < rowWrapEls.length; i++) {
		const row = rowWrapEls[i];
		if (!row) continue;
		row.style.opacity = '';
		row.style.transform = '';
	}
}

function clearInlineHeight(): void {
	if (middleWrapEl.value) {
		middleWrapEl.value.style.height = '';
		middleWrapEl.value.style.opacity = '';
	}
}

function settleImmediate(nextExpanded: boolean): void {
	runToken++;
	cancelMotion();
	if (stageWrapEl.value) {
		delete stageWrapEl.value.dataset.pakkiMorphActive;
	}
	hideAllMorphSlots();
	clearRowInlineStyles();
	if (spineEl.value) {
		spineEl.value.style.transform = nextExpanded ? 'scaleY(1)' : '';
		spineEl.value.style.opacity = nextExpanded ? '1' : '';
	}
	animating.value = false;
	expanded.value = nextExpanded;
	notesMounted.value = nextExpanded;
	currentProgress = nextExpanded ? 1 : 0;
	if (!nextExpanded) {
		rowWrapEls.length = 0;
	}
	clearInlineHeight();
	emit('lineProgress', {
		connected: nextExpanded,
		scale: nextExpanded ? 1 : 0,
	});
}

function resetAll(): void {
	loading.value = false;
	loadedConversation.value = props.fetchNoteId
		? getCachedThreadConversation(props.fetchNoteId)
		: null;
	lastPlan = null;
	settleImmediate(false);
}

function measureExpansionPlan(): PakkiMeasuredDotsPlan | null {
	return measurePakkiFoldPlan({
		stageEl: stageWrapEl.value,
		foldRowEl: foldRowEl.value,
		spineEl: spineEl.value,
		dotsEl: dotsEl.value,
		innerEl: middleInnerEl.value,
		displayNotes: displayNotes.value,
		noteCtx: morphNoteCtx.value,
	});
}

function runTransition(expanding: boolean): void {
	const wrapEl = middleWrapEl.value;
	const innerEl = middleInnerEl.value;
	if (!wrapEl || !innerEl) {
		settleImmediate(expanding);
		return;
	}

	if (!useAnimation.value) {
		settleImmediate(expanding);
		return;
	}

	const plan = lastPlan ?? measureExpansionPlan();
	if (!plan || plan.totalHeight <= 0) {
		settleImmediate(expanding);
		return;
	}
	lastPlan = plan;

	const token = ++runToken;
	cancelMotion();

	const fromP = animating.value ? currentProgress : (expanding ? 0 : 1);
	const toP = expanding ? 1 : 0;
	const baseDuration = expanding ? PAKKI_THREAD_EXPAND_MS : PAKKI_THREAD_COLLAPSE_MS;
	const duration = Math.max(120, Math.round(baseDuration * Math.abs(toP - fromP)));
	const rowCount = displayNotes.value.length;

	const applyFrame = (timelineT: number) => {
		const state = evaluatePakkiThreadFoldTimeline(timelineT, plan);
		if (middleWrapEl.value) {
			middleWrapEl.value.style.height = `${state.curH.toFixed(1)}px`;
			middleWrapEl.value.style.opacity = state.breakT > 0 ? '1' : '0';
		}

		if (spineEl.value) {
			spineEl.value.style.transform = `scaleY(${state.foldSpineScale.toFixed(4)})`;
			spineEl.value.style.opacity = state.foldSpineOpacity.toFixed(3);
		}
		emit('lineProgress', {
			connected: state.rootLineScale > 0.001,
			scale: state.rootLineScale,
		});

		for (let idx = 0; idx < rowCount; idx++) {
			const row = rowWrapEls[idx];
			if (!row) continue;
			const rowState = evaluatePakkiThreadFoldRowOffset(state.breakT, idx);
			row.style.opacity = rowState.opacity.toFixed(3);
			row.style.transform = `translate3d(0, ${rowState.translateY.toFixed(2)}px, 0)`;
		}

		writePakkiMorphSlotsToDom({
			morphLayerEl: morphLayerEl.value,
			morphAvEls,
			morphDotEls,
			morphImgEls,
			morphLnEls,
			plan,
			curP: state.breakT,
			curH: state.curH,
			precomputedItems: state.items,
		});
	};

	currentProgress = fromP;
	applyFrame(fromP);
	if (stageWrapEl.value) {
		stageWrapEl.value.dataset.pakkiMorphActive = 'true';
	}
	animating.value = true;
	expanded.value = expanding;
	notesMounted.value = true;

	activeMotion = runPakkiTween({
		durationMs: duration,
		from: 0,
		to: 1,
		easing: LINEAR_EASING,
		onUpdate: (linearT) => {
			if (token !== runToken || !stageWrapEl.value?.isConnected) {
				cancelMotion();
				return;
			}
			const curP = lerp(fromP, toP, linearT);
			currentProgress = curP;
			applyFrame(curP);
		},
		onComplete: () => {
			if (token === runToken) {
				settleImmediate(expanding);
			}
		},
	});
}

async function toggle(): Promise<void> {
	if (loading.value) return;

	if (expanded.value) {
		if (!animating.value) {
			lastPlan = measureExpansionPlan() ?? lastPlan;
		}
		runTransition(false);
		return;
	}

	if (animating.value && notesMounted.value) {
		lastPlan = lastPlan ?? measureExpansionPlan();
		runTransition(true);
		return;
	}

	const startIdentity = foldIdentityKey.value;
	if (!hasInlineNotes.value) {
		const targetId = props.fetchNoteId;
		if (!targetId) return;
		if (loadedConversation.value == null && !props.mock) {
			loading.value = true;
			try {
				const res = await fetchThreadConversation(targetId);
				if (foldIdentityKey.value !== startIdentity) return;
				loadedConversation.value = res;
			} catch {
				loading.value = false;
				return;
			}
			loading.value = false;
		}
	}

	if (displayNotes.value.length === 0) {
		settleImmediate(true);
		return;
	}

	notesMounted.value = true;
	await nextTick();
	if (foldIdentityKey.value !== startIdentity) return;

	if (!useAnimation.value) {
		settleImmediate(true);
		return;
	}

	lastPlan = measureExpansionPlan();
	runTransition(true);
}

watch(foldIdentityKey, () => {
	resetAll();
});

const handleRouteChange = () => {
	if (animating.value) {
		settleImmediate(expanded.value);
	}
};

mainRouter.on('change', handleRouteChange);

onBeforeUnmount(() => {
	mainRouter.off('change', handleRouteChange);
	cancelMotion();
});
</script>

<style lang="scss" module>
.stageWrap {
	position: relative;

	&[data-pakki-morph-active='true'] {
		.threadDots {
			opacity: 0;
		}

		[data-pakki-morph-mask='true'] [data-pakki-thread-avatar='true'] {
			opacity: 0;
		}
	}
}

.foldRow {
	position: relative;
	display: flex;
	align-items: center;
	justify-content: center;
	min-height: 24px;
	padding: 2px var(--pakki-thread-edge-px, 22px) 2px var(--pakki-thread-px, 22px);
}

.threadDots {
	position: absolute;
	left: var(--pakki-thread-px, 22px);
	width: var(--pakki-thread-avatar-col, 40px);
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 3px;
	pointer-events: none;

	> span {
		width: 3.5px;
		height: 3.5px;
		border-radius: 999px;
		background: var(--pakki-fg-muted);
		opacity: 0.72;
	}
}

.threadDotsHidden {
	opacity: 0;
}

.threadFoldSpine {
	position: absolute;
	top: -2px;
	bottom: -6px;
	left: calc(var(--pakki-thread-px, 22px) + var(--pakki-thread-avatar-col, 40px) / 2 - 1px);
	width: 2px;
	border-radius: 999px;
	background: var(--pakki-thread-line);
	transform: scaleY(0);
	opacity: 0;
	transform-origin: top center;
	pointer-events: none;
	will-change: transform, opacity;
}

.threadFoldSpineSettled {
	transform: scaleY(1);
	opacity: 1;
}

.threadExpandBtn {
	position: relative;
	z-index: 2;
	appearance: none;
	-webkit-appearance: none;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 5px;
	min-height: 28px;
	margin: 0;
	padding: 4px 12px;
	border-radius: 999px;
	corner-shape: round;
	border: 1px solid color-mix(in srgb, var(--pakki-fg-muted) 16%, transparent);
	background: var(--pakki-surface-control);
	color: var(--MI_THEME-accent);
	font: inherit;
	font-size: 0.86em;
	font-weight: 700;
	line-height: 1;
	cursor: pointer;
	user-select: none;
	-webkit-user-select: none;
	-webkit-touch-callout: none;
	-webkit-tap-highlight-color: transparent;
	transition: background-color 140ms var(--pakki-ease-out), transform 110ms var(--pakki-ease-press);

	@media (hover: hover) and (pointer: fine) {
		&:hover {
			background: var(--pakki-surface-hover);
		}
	}

	&:active:not(:disabled) {
		background: var(--pakki-surface-hover);
		transform: scale(0.97);
	}
}

.threadExpandIcon {
	font-size: 17px;
	line-height: 1;
}

.threadExpandCount {
	font-variant-numeric: tabular-nums;
	line-height: 1;
}

.threadLoadingWrap {
	position: relative;
	z-index: 2;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-height: 24px;
	padding: 0;
	border: none;
	background: transparent;
}

.morphLayer {
	display: none;
	position: absolute;
	inset: 0;
	pointer-events: none;
	z-index: 3;
	overflow: visible;
}

.morphAvatarItem {
	display: none;
	position: absolute;
	top: 0;
	transform-origin: center center;
	overflow: hidden;
	will-change: transform, opacity;
}

.morphDotCore {
	position: absolute;
	inset: 0;
	border-radius: 999px;
	background: var(--pakki-fg-muted);
}

.morphAvatarImg {
	position: relative;
	display: none;
	width: 100%;
	height: 100%;
	object-fit: cover;
}

.morphLineItem {
	display: none;
	position: absolute;
	top: 0;
	border-radius: 999px;
	background: var(--pakki-thread-line);
	transform-origin: top center;
	will-change: transform, opacity;
}

.threadMiddleWrap {
	display: block;
	height: 0;
	overflow: clip;
	opacity: 0;
	pointer-events: none;
}

.threadMiddleAnimating {
	opacity: 1;
	pointer-events: none;
	overflow: clip;
}

.threadMiddleExpanded {
	height: auto;
	overflow: visible;
	opacity: 1;
	pointer-events: auto;
}

.threadMiddleInner {
	min-height: 0;
}

.replyTo {
	opacity: 1 !important;
	margin-bottom: 0 !important;
	border-radius: 0 !important;
	background: transparent !important;
	padding: 18px var(--pakki-thread-edge-px, 22px) 0 var(--pakki-thread-px, 22px) !important;
}

.replyToNested {
	padding-top: 4px !important;
}

@container (max-width: 450px) {
	.replyTo {
		padding: 14px var(--pakki-thread-edge-px, 16px) 0 var(--pakki-thread-px, 16px) !important;
	}

	.replyToNested {
		padding-top: 4px !important;
	}
}
</style>
