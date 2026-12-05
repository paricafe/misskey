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
			@click.stop="toggle()"
		>
			<span>{{ toggleLabel }}</span>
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
import MkNoteSub from '@/components/MkNoteSub.vue';
import MkLoading from '@/components/global/MkLoading.vue';
import { prefer } from '@/preferences.js';
import { mainRouter } from '@/router.js';
import { getStaticImageUrl } from '@/utility/media-proxy.js';
import { formatPakkiCopy, getPakkiCopy } from '@/utility/pakki-copy.js';
import { clamp, easeOutCubic, lerp, remapProgress, runPakkiTween, shouldAnimatePakki } from '@/utility/pakki-motion.js';
import type { PakkiMotionHandle } from '@/utility/pakki-motion.js';
import { fetchThreadConversation, getCachedThreadConversation } from '@/utility/thread-conversation-cache.js';

type MorphAvatarItem = {
	kind: 'avatar';
	index: number;
	centerX: number;
	currentCenterY: number;
	targetSize: number;
	scale: number;
	borderRadius: string;
	dotOpacity: number;
	imgOpacity: number;
	avatarUrl: string | null;
};

type MorphLineItem = {
	kind: 'line';
	index: number;
	centerX: number;
	top: number;
	width: number;
	height: number;
	opacity: number;
};

type MorphItem = MorphAvatarItem | MorphLineItem;

type MeasuredDotsPlan = {
	foldRowHeight: number;
	totalHeight: number;
	dotCenters: Array<{ x: number; y: number }>;
	targets: Array<{
		x: number;
		centerY: number;
		size: number;
		avatarUrl: string | null;
	}>;
	lineTargets: Array<{ top: number; height: number }>;
};

const EXPAND_DURATION_MS = 440;
const COLLAPSE_DURATION_MS = 340;
const MAX_MORPH_AVATARS = 3;
const MORPH_SLOTS = [0, 1, 2] as const;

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

const toggleLabel = computed(() => {
	if (hasInlineNotes.value) {
		const count = displayNotes.value.length || (props.inlineNotes?.length ?? 0);
		return expanded.value
			? formatPakkiCopy('collapseCollapsedNotes', count)
			: formatPakkiCopy('expandCollapsedNotes', count);
	}
	return expanded.value ? getPakkiCopy('collapseThread') : getPakkiCopy('expandThread');
});

const showIdleDots = computed(() => !expanded.value && !animating.value);
const morphAvatarUrls = computed<Array<string | null>>(() => (
	MORPH_SLOTS.map((idx) => {
		const note = displayNotes.value[idx];
		return note ? resolveMorphAvatarUrl(note) : null;
	})
));

let activeMotion: PakkiMotionHandle | null = null;
let runToken = 0;
let currentProgress = 0;
let currentHeightPx = 0;
let lastPlan: MeasuredDotsPlan | null = null;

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
	currentHeightPx = nextExpanded && middleInnerEl.value ? middleInnerEl.value.scrollHeight : 0;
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

function resolveMorphAvatarUrl(note: Misskey.entities.Note): string | null {
	const raw = note.user.avatarUrl ?? null;
	if (!raw) return null;
	return (prefer.s.disableShowingAnimatedImages || prefer.s.dataSaver.avatar)
		? getStaticImageUrl(raw)
		: raw;
}

function measureExpansionPlan(): MeasuredDotsPlan | null {
	const stageEl = stageWrapEl.value;
	const innerEl = middleInnerEl.value;
	if (!stageEl || !innerEl) return null;

	const stageRect = stageEl.getBoundingClientRect();
	const foldRowRect = foldRowEl.value?.getBoundingClientRect();
	const innerRect = innerEl.getBoundingClientRect();
	const foldRowHeight = foldRowRect ? Math.max(20, foldRowRect.height) : 24;
	const foldRowCenterY = foldRowRect
		? (foldRowRect.top - stageRect.top + foldRowRect.height / 2)
		: foldRowHeight / 2;

	const totalHeight = Math.max(0, innerEl.scrollHeight);
	const rowEls = Array.from(innerEl.querySelectorAll<HTMLElement>('[data-pakki-morph-mask="true"]'));
	const targets: MeasuredDotsPlan['targets'] = [];

	const maxRows = Math.min(MAX_MORPH_AVATARS, displayNotes.value.length, rowEls.length);
	for (let i = 0; i < maxRows; i++) {
		const avatarEl = rowEls[i].querySelector<HTMLElement>('[data-pakki-thread-avatar="true"]');
		if (!avatarEl) continue;
		const rect = avatarEl.getBoundingClientRect();
		const note = displayNotes.value[i];
		const size = rect.width > 0 ? rect.width : 40;
		const relTop = rect.top - innerRect.top;
		targets.push({
			x: rect.left - stageRect.left + size / 2,
			centerY: foldRowHeight + relTop + size / 2,
			size,
			avatarUrl: resolveMorphAvatarUrl(note),
		});
	}

	const spineRect = spineEl.value?.getBoundingClientRect();
	const fallbackCenterX = targets[0]?.x
		?? (spineRect && spineRect.width > 0 ? (spineRect.left - stageRect.left + spineRect.width / 2) : 42);

	const dotSpans = Array.from(dotsEl.value?.querySelectorAll('span') ?? []);
	const dotCenters = [0, 1, 2].map((idx) => {
		const span = dotSpans[idx];
		if (span) {
			const r = span.getBoundingClientRect();
			if (r.width > 0 || r.height > 0) {
				return {
					x: r.left - stageRect.left + r.width / 2,
					y: r.top - stageRect.top + r.height / 2,
				};
			}
		}
		return {
			x: fallbackCenterX,
			y: foldRowCenterY + (idx - 1) * 6.5,
		};
	});

	const extraDotCount = Math.max(0, 3 - targets.length);
	const lineTargets: MeasuredDotsPlan['lineTargets'] = [];
	if (extraDotCount > 0) {
		const lastAvatar = targets[targets.length - 1];
		const baseStartTop = lastAvatar ? lastAvatar.centerY + lastAvatar.size / 2 + 4 : foldRowHeight;
		const fullEnd = Math.max(baseStartTop + 14, foldRowHeight + totalHeight);
		const segSpan = (fullEnd - baseStartTop) / extraDotCount;
		for (let j = 0; j < extraDotCount; j++) {
			lineTargets.push({
				top: baseStartTop + segSpan * j,
				height: Math.max(12, segSpan + 2),
			});
		}
	}

	return {
		foldRowHeight,
		totalHeight,
		dotCenters,
		targets,
		lineTargets,
	};
}

function buildMorphFrame(plan: MeasuredDotsPlan, eased: number, curH: number): MorphItem[] {
	const items: MorphItem[] = [];
	const avatarCount = plan.targets.length;
	const maxBottom = Math.max(plan.foldRowHeight, plan.foldRowHeight + curH);
	const lineCenterX = plan.targets[plan.targets.length - 1]?.x ?? plan.dotCenters[0]?.x ?? 42;

	for (let i = 0; i < 3; i++) {
		const dot = plan.dotCenters[i] ?? { x: lineCenterX, y: 12 };
		if (i < avatarCount) {
			const tgt = plan.targets[i];
			const localP = clamp((eased - i * 0.06) / (1 - i * 0.06), 0, 1);
			const dotScale = 3.5 / Math.max(1, tgt.size);
			const curScale = lerp(dotScale, 1, localP);
			const curY = lerp(dot.y, tgt.centerY, localP);
			const dotOpacity = clamp(1 - localP / 0.45, 0, 1);
			const imgOpacity = clamp((localP - 0.18) / 0.65, 0, 1);
			items.push({
				kind: 'avatar',
				index: i,
				centerX: lerp(dot.x, tgt.x, localP),
				currentCenterY: curY,
				targetSize: tgt.size,
				scale: curScale,
				borderRadius: localP < 0.2 ? '999px' : 'var(--pakki-radius-avatar, 26%)',
				dotOpacity,
				imgOpacity,
				avatarUrl: tgt.avatarUrl,
			});
		} else {
			const lineIdx = i - avatarCount;
			const lineTgt = plan.lineTargets[lineIdx] ?? { top: dot.y, height: 18 };
			const localP = clamp(eased / 0.85, 0, 1);
			const rawTop = lerp(dot.y - 1.75, lineTgt.top, localP);
			const clampedTop = Math.min(rawTop, Math.max(0, maxBottom - 3.5));
			const rawHeight = lerp(3.5, lineTgt.height, localP);
			const clampedHeight = clamp(rawHeight, 2, Math.max(2, maxBottom - clampedTop));
			items.push({
				kind: 'line',
				index: i,
				centerX: lerp(dot.x, lineCenterX, localP),
				top: clampedTop,
				width: lerp(3.5, 2, localP),
				height: clampedHeight,
				opacity: lerp(0.75, 1, localP),
			});
		}
	}

	return items;
}

function writeMorphSlotsToDom(plan: MeasuredDotsPlan, curP: number, curH: number): void {
	const frames = buildMorphFrame(plan, curP, curH);
	if (morphLayerEl.value) {
		morphLayerEl.value.style.display = 'block';
	}
	for (const i of MORPH_SLOTS) {
		const av = morphAvEls[i];
		const ln = morphLnEls[i];
		if (av) av.style.display = 'none';
		if (ln) ln.style.display = 'none';
	}
	for (const item of frames) {
		if (item.kind === 'avatar') {
			const av = morphAvEls[item.index];
			const dot = morphDotEls[item.index];
			const img = morphImgEls[item.index];
			if (!av) continue;
			av.style.display = 'block';
			av.style.width = `${item.targetSize}px`;
			av.style.height = `${item.targetSize}px`;
			av.style.left = `${item.centerX - item.targetSize / 2}px`;
			av.style.borderRadius = item.borderRadius;
			av.style.transform = `translate3d(0, ${(item.currentCenterY - item.targetSize / 2).toFixed(2)}px, 0) scale(${item.scale.toFixed(4)})`;
			if (dot) dot.style.opacity = item.dotOpacity.toFixed(3);
			if (img) {
				if (item.avatarUrl) {
					img.style.display = 'block';
					img.style.opacity = item.imgOpacity.toFixed(3);
					img.style.borderRadius = item.borderRadius;
				} else {
					img.style.display = 'none';
				}
			}
		} else {
			const ln = morphLnEls[item.index];
			if (!ln) continue;
			ln.style.display = 'block';
			ln.style.left = `${item.centerX - 1.75}px`;
			ln.style.width = `${item.width.toFixed(2)}px`;
			ln.style.height = `${item.height.toFixed(2)}px`;
			ln.style.transform = `translate3d(${((3.5 - item.width) / 2).toFixed(2)}px, ${item.top.toFixed(2)}px, 0)`;
			ln.style.opacity = item.opacity.toFixed(3);
		}
	}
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
	const fromH = animating.value ? currentHeightPx : (expanding ? 0 : wrapEl.getBoundingClientRect().height || plan.totalHeight);
	const toH = expanding ? plan.totalHeight : 0;
	const duration = expanding ? EXPAND_DURATION_MS : COLLAPSE_DURATION_MS;
	const rowCount = displayNotes.value.length;

	const applyFrame = (curP: number, curH: number) => {
		if (middleWrapEl.value) {
			middleWrapEl.value.style.height = `${curH.toFixed(1)}px`;
			middleWrapEl.value.style.opacity = '1';
		}

		const rootLineScale = remapProgress(curP, 0, 0.7);
		const curSpine = remapProgress(curP, 0.14, 0.72);
		if (spineEl.value) {
			spineEl.value.style.transform = `scaleY(${curSpine.toFixed(4)})`;
			spineEl.value.style.opacity = curSpine <= 0.005 ? '0' : Math.min(1, curSpine / 0.35).toFixed(3);
		}
		emit('lineProgress', {
			connected: curP > 0.001,
			scale: rootLineScale,
		});

		for (let idx = 0; idx < rowCount; idx++) {
			const row = rowWrapEls[idx];
			if (!row) continue;
			const p = clamp((curP - idx * 0.05) / 0.78, 0, 1);
			row.style.opacity = p.toFixed(3);
			row.style.transform = `translate3d(0, ${((1 - p) * -4).toFixed(2)}px, 0)`;
		}

		writeMorphSlotsToDom(plan, curP, curH);
	};

	currentProgress = fromP;
	currentHeightPx = fromH;
	applyFrame(fromP, fromH);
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
		easing: easeOutCubic,
		onUpdate: (easedT) => {
			if (token !== runToken || !stageWrapEl.value?.isConnected) {
				cancelMotion();
				return;
			}
			const curP = lerp(fromP, toP, easedT);
			const curH = lerp(fromH, toH, easedT);
			currentProgress = curP;
			currentHeightPx = curH;
			applyFrame(curP, curH);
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
	gap: 6px;
	margin: 0;
	padding: 3px 12px;
	border-radius: var(--pakki-radius-sm, 10px);
	corner-shape: var(--pakki-corner, round);
	border: 1px solid color-mix(in srgb, var(--pakki-fg-muted) 16%, transparent);
	background: var(--pakki-surface-control);
	color: var(--MI_THEME-accent);
	font: inherit;
	font-size: 0.82em;
	font-weight: 600;
	line-height: 1.3;
	cursor: pointer;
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
