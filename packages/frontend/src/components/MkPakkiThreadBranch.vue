<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div ref="branchRootEl" :class="$style.branchRoot" :data-pakki-thread-node="node.note.id">
	<MkPakkiThreadFold
		v-if="hasSelfFoldAbove"
		:fetchNoteId="node.gapFetchNoteId"
		:upperBoundId="node.gapUpperBoundId"
		:lowerBoundId="node.note.id"
		:inlineNotes="node.inlineCollapsedAbove"
		:excludeIds="excludeForSelfFold"
		:mock="mock"
		@lineProgress="onSelfGapLine"
	/>

	<MkNote
		v-if="node.isPageReply"
		:note="node.note"
		:embeddedInThread="true"
		:threadContinue="showLineBelow || singleChildHasFold"
		:threadLineScale="lineScaleBelow"
		:withHardMute="true"
		:mock="mock"
	/>
	<MkNoteSub
		v-else
		ref="parentSubRef"
		:note="node.note"
		:class="[$style.subNode, { [$style.subNodeNested]: !isRoot || hasSelfFoldAbove }]"
		:threadContinue="showLineBelow"
		:threadLineScale="lineScaleBelow"
		:hasFoldBelow="singleChildHasFold"
		:hideReplyIcon="true"
		:data-pakki-thread-root="isRoot ? 'true' : undefined"
	/>

	<template v-if="singleChild">
		<MkPakkiThreadBranch
			:node="singleChild"
			:isRoot="false"
			:mock="mock"
			@leadingGapLine="onLeadingChildGapLine"
		/>
	</template>
	<div
		v-else-if="showParallelBlock"
		:class="$style.parallelBranches"
		data-pakki-thread-branches="true"
	>
		<div
			v-for="child in node.children"
			:key="child.note.id"
			:class="$style.parallelBranchItem"
			data-pakki-thread-branch-item="true"
			:data-pakki-has-fold="hasNodeFoldAbove(child) ? 'true' : undefined"
		>
			<MkPakkiThreadBranch
				:node="child"
				:isRoot="false"
				:mock="mock"
			/>
		</div>
		<template v-if="node.collapsedSiblings.length > 0">
			<div
				:class="$style.parallelBranchToggle"
				data-pakki-thread-siblings-toggle-row="true"
			>
				<button
					type="button"
					:class="[$style.branchActionBtn, $style.branchCountBtn, { [$style.branchCountBtnExpanded]: siblingsExpanded }]"
					data-pakki-thread-siblings-toggle="true"
					:aria-expanded="siblingsExpanded ? 'true' : 'false'"
					:aria-label="siblingsToggleLabel"
					:title="siblingsToggleLabel"
					@click.stop="toggleCollapsedSiblings()"
				>
					<i class="ti ti-git-branch" :class="$style.branchActionIcon" aria-hidden="true"></i>
					<span :class="$style.branchActionCount">{{ node.collapsedSiblings.length }}</span>
				</button>
			</div>
			<div
				v-if="siblingsMounted"
				ref="collapsedWrapEl"
				:class="[$style.parallelCollapsedWrap, { [$style.parallelCollapsedAnimating]: siblingsAnimating }]"
				data-pakki-thread-collapsed-siblings="true"
				:data-expanded="siblingsExpanded ? 'true' : 'false'"
				:inert="!siblingsExpanded && !siblingsAnimating ? true : undefined"
			>
				<div ref="collapsedInnerEl" :class="$style.parallelCollapsedInner">
					<div
						v-for="sibling in node.collapsedSiblings"
						:key="sibling.note.id"
						:class="$style.parallelBranchItem"
						data-pakki-thread-branch-item="true"
						data-pakki-thread-collapsed-sibling-item="true"
						:data-pakki-has-fold="hasNodeFoldAbove(sibling) ? 'true' : undefined"
					>
						<MkPakkiThreadBranch
							:node="sibling"
							:isRoot="false"
							:mock="mock"
						/>
					</div>
				</div>
			</div>
		</template>
	</div>
	<div
		v-else-if="node.truncatedDescendantCount > 0"
		:class="$style.fullDiscussionRow"
		data-pakki-thread-depth-cap="true"
	>
		<div :class="$style.fullDiscussionDots" aria-hidden="true">
			<span></span>
			<span></span>
			<span></span>
		</div>
		<MkA
			:to="notePage(node.note)"
			:class="$style.branchActionBtn"
			data-pakki-thread-full-discussion="true"
		>
			<span>{{ fullDiscussionLabel }}</span>
			<i class="ti ti-chevron-right" aria-hidden="true"></i>
		</MkA>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { notePage } from '@@/js/note.js';
import MkNote from '@/components/MkNote.vue';
import MkNoteSub from '@/components/MkNoteSub.vue';
import MkPakkiThreadFold from '@/components/MkPakkiThreadFold.vue';
import { mainRouter } from '@/router.js';
import { formatPakkiCopy } from '@/utility/pakki-copy.js';
import { easeOutQuart, lerp, runPakkiTween, shouldAnimatePakki } from '@/utility/pakki-motion.js';
import type { PakkiMotionHandle } from '@/utility/pakki-motion.js';
import type { PakkiThreadDisplayNode } from '@/utility/pakki-thread-budget.js';

defineOptions({
	name: 'MkPakkiThreadBranch',
});

const SIBLINGS_EXPAND_MS = 340;
const SIBLINGS_COLLAPSE_MS = 280;

const props = withDefaults(defineProps<{
	node: PakkiThreadDisplayNode;
	isRoot?: boolean;
	mock?: boolean;
}>(), {
	isRoot: false,
	mock: false,
});

const emit = defineEmits<{
	(ev: 'leadingGapLine', payload: { connected: boolean; scale: number }): void;
}>();

const branchRootEl = ref<HTMLDivElement | null>(null);
const parentSubRef = ref<{ threadLineEl?: HTMLDivElement | null } | null>(null);
const leadingChildLine = ref<{ connected: boolean; scale: number }>({
	connected: false,
	scale: 0,
});

const collapsedWrapEl = ref<HTMLDivElement | null>(null);
const collapsedInnerEl = ref<HTMLDivElement | null>(null);
const siblingsExpanded = ref(false);
const siblingsMounted = ref(false);
const siblingsAnimating = ref(false);

let siblingsMotion: PakkiMotionHandle | null = null;
let siblingsToken = 0;
let currentSiblingsHeight = 0;
let lastMeasuredSiblingsHeight = 0;

function hasNodeFoldAbove(target: PakkiThreadDisplayNode): boolean {
	return target.inlineCollapsedAbove.length > 0 || (target.hasCollapsedGapAbove && Boolean(target.gapFetchNoteId));
}

const hasSelfFoldAbove = computed(() => hasNodeFoldAbove(props.node));
const excludeForSelfFold = computed(() => {
	const ids = [props.node.note.id];
	if (props.node.gapUpperBoundId) ids.push(props.node.gapUpperBoundId);
	return ids;
});

const showParallelBlock = computed(() => props.node.children.length > 1 || props.node.collapsedSiblings.length > 0);
const singleChild = computed(() => (!showParallelBlock.value && props.node.children.length === 1 ? props.node.children[0] : null));

const collapsedSiblingsKey = computed(() => props.node.collapsedSiblings.map((s) => s.note.id).join(','));
const siblingsToggleLabel = computed(() => formatPakkiCopy(
	siblingsExpanded.value ? 'collapseMoreBranches' : 'expandMoreBranches',
	props.node.collapsedSiblings.length,
));
const fullDiscussionLabel = computed(() => formatPakkiCopy('viewFullDiscussion', props.node.fullThreadNoteCount));

const singleChildHasFold = computed(() => Boolean(singleChild.value && hasNodeFoldAbove(singleChild.value)));

const showLineBelow = computed(() => {
	if (showParallelBlock.value) return true;
	if (!singleChild.value) return false;
	if (singleChildHasFold.value) {
		return leadingChildLine.value.connected;
	}
	return true;
});

const lineScaleBelow = computed(() => {
	if (singleChildHasFold.value) {
		return leadingChildLine.value.scale;
	}
	return 1;
});

function applyThreadLineDomStyle(el: HTMLElement, scale: number): void {
	const s = Math.max(0, Math.min(1, scale));
	if (s >= 0.999) {
		el.style.transform = '';
		el.style.opacity = '';
	} else {
		el.style.transform = `scaleY(${s.toFixed(4)})`;
		el.style.opacity = s <= 0.005 ? '0' : Math.min(1, s / 0.35).toFixed(3);
	}
}

function resolveOwnThreadLineEl(): HTMLElement | null {
	if (parentSubRef.value?.threadLineEl) return parentSubRef.value.threadLineEl;
	return branchRootEl.value?.querySelector<HTMLElement>(':scope > div > article > div > [data-pakki-thread-line="true"]') ?? null;
}

function onLeadingChildGapLine(payload: { connected: boolean; scale: number }): void {
	const lineEl = resolveOwnThreadLineEl();
	if (lineEl) {
		applyThreadLineDomStyle(lineEl, payload.scale);
		if (payload.scale <= 0.001 || payload.scale >= 0.999) {
			leadingChildLine.value = payload;
		}
		return;
	}
	leadingChildLine.value = payload;
}

function onSelfGapLine(payload: { connected: boolean; scale: number }): void {
	emit('leadingGapLine', payload);
}

function cancelSiblingsMotion(): void {
	if (siblingsMotion) {
		siblingsMotion.cancel();
		siblingsMotion = null;
	}
}

function clearSiblingsInlineStyle(): void {
	const el = collapsedWrapEl.value;
	if (!el) return;
	el.style.height = '';
	el.style.opacity = '';
}

function settleSiblingsImmediate(nextExpanded: boolean): void {
	siblingsToken++;
	cancelSiblingsMotion();
	siblingsAnimating.value = false;
	siblingsExpanded.value = nextExpanded;
	siblingsMounted.value = nextExpanded;
	currentSiblingsHeight = nextExpanded && collapsedInnerEl.value ? collapsedInnerEl.value.scrollHeight : 0;
	clearSiblingsInlineStyle();
}

function runSiblingsTransition(expanding: boolean): void {
	const wrapEl = collapsedWrapEl.value;
	const innerEl = collapsedInnerEl.value;
	if (!wrapEl || !innerEl || !shouldAnimatePakki()) {
		settleSiblingsImmediate(expanding);
		return;
	}

	const measuredHeight = Math.max(lastMeasuredSiblingsHeight, innerEl.scrollHeight);
	if (measuredHeight <= 0) {
		settleSiblingsImmediate(expanding);
		return;
	}
	lastMeasuredSiblingsHeight = measuredHeight;

	const token = ++siblingsToken;
	cancelSiblingsMotion();

	const fromH = siblingsAnimating.value
		? currentSiblingsHeight
		: (expanding ? 0 : (wrapEl.getBoundingClientRect().height || measuredHeight));
	const toH = expanding ? measuredHeight : 0;
	const fromOpacity = Number.parseFloat(wrapEl.style.opacity || (expanding ? '0' : '1'));
	const startOpacity = Number.isFinite(fromOpacity) ? fromOpacity : (expanding ? 0 : 1);
	const targetOpacity = expanding ? 1 : 0;

	siblingsAnimating.value = true;
	siblingsExpanded.value = expanding;
	siblingsMounted.value = true;
	wrapEl.style.height = `${fromH.toFixed(1)}px`;
	wrapEl.style.opacity = startOpacity.toFixed(3);

	siblingsMotion = runPakkiTween({
		durationMs: expanding ? SIBLINGS_EXPAND_MS : SIBLINGS_COLLAPSE_MS,
		from: 0,
		to: 1,
		easing: easeOutQuart,
		onUpdate: (eased) => {
			if (token !== siblingsToken || !collapsedWrapEl.value?.isConnected) {
				cancelSiblingsMotion();
				return;
			}
			const nextH = lerp(fromH, toH, eased);
			const nextOpacity = lerp(startOpacity, targetOpacity, eased);
			currentSiblingsHeight = nextH;
			collapsedWrapEl.value.style.height = `${nextH.toFixed(1)}px`;
			collapsedWrapEl.value.style.opacity = nextOpacity.toFixed(3);
		},
		onComplete: () => {
			if (token === siblingsToken) {
				settleSiblingsImmediate(expanding);
			}
		},
	});
}

async function toggleCollapsedSiblings(): Promise<void> {
	if (props.node.collapsedSiblings.length === 0) return;
	if (siblingsExpanded.value) {
		if (!siblingsAnimating.value && collapsedInnerEl.value) {
			lastMeasuredSiblingsHeight = Math.max(0, collapsedInnerEl.value.scrollHeight);
		}
		runSiblingsTransition(false);
		return;
	}

	if (siblingsAnimating.value && siblingsMounted.value) {
		runSiblingsTransition(true);
		return;
	}

	const key = collapsedSiblingsKey.value;
	siblingsMounted.value = true;
	await nextTick();
	if (collapsedSiblingsKey.value !== key) return;

	if (!shouldAnimatePakki()) {
		settleSiblingsImmediate(true);
		return;
	}

	if (collapsedInnerEl.value) {
		lastMeasuredSiblingsHeight = Math.max(0, collapsedInnerEl.value.scrollHeight);
	}
	runSiblingsTransition(true);
}

watch(collapsedSiblingsKey, () => {
	settleSiblingsImmediate(false);
	lastMeasuredSiblingsHeight = 0;
});

const handleRouteChange = () => {
	if (siblingsAnimating.value) {
		settleSiblingsImmediate(siblingsExpanded.value);
	}
};

mainRouter.on('change', handleRouteChange);

onBeforeUnmount(() => {
	mainRouter.off('change', handleRouteChange);
	cancelSiblingsMotion();
});
</script>

<style lang="scss" module>
.branchRoot {
	display: flex;
	flex-direction: column;
}

.subNode {
	opacity: 1 !important;
	margin-bottom: 0 !important;
	border-radius: 0 !important;
	background: transparent !important;
	padding: 18px var(--pakki-thread-edge-px, 22px) 0 var(--pakki-thread-px, 22px) !important;
}

.subNodeNested {
	padding-top: 4px !important;
}

.parallelBranches {
	display: flex;
	flex-direction: column;
	gap: 8px;
	margin-left: calc(var(--pakki-thread-px, 22px) + var(--pakki-thread-avatar-col, 40px) / 2 - 1px);
	padding: 4px 0 8px 0;
}

.parallelBranchItem {
	position: relative;
	min-width: 0;
	padding-left: 16px;
	--pakki-thread-px: 0px;

	&:not(:last-child)::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0;
		bottom: -8px;
		width: 2px;
		background: var(--pakki-thread-line);
		pointer-events: none;
	}

	&:last-child::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0;
		height: calc(4px + var(--pakki-thread-avatar-col, 40px) / 2);
		width: 2px;
		border-radius: 0 0 999px 999px;
		background: var(--pakki-thread-line);
		pointer-events: none;
	}

	&[data-pakki-has-fold='true']:last-child::before {
		height: calc(32px + var(--pakki-thread-avatar-col, 40px) / 2);
	}
}

.parallelBranches > .parallelBranchItem {
	&:first-child:not(:last-child)::before {
		top: -4px;
	}

	&:first-child:last-child::before {
		top: -4px;
		height: calc(8px + var(--pakki-thread-avatar-col, 40px) / 2);
	}
}

.parallelBranchToggle {
	position: relative;
	display: flex;
	align-items: center;
	min-height: 28px;
	padding: 2px var(--pakki-thread-edge-px, 22px) 2px 16px;

	&:not(:last-child)::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0;
		bottom: -8px;
		width: 2px;
		background: var(--pakki-thread-line);
		pointer-events: none;
	}

	&:last-child::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0;
		height: 15px;
		width: 2px;
		border-radius: 0 0 999px 999px;
		background: var(--pakki-thread-line);
		pointer-events: none;
	}
}

.parallelCollapsedWrap {
	display: block;
	overflow: visible;
	will-change: height, opacity;
}

.parallelCollapsedAnimating {
	overflow: clip;
	pointer-events: none;
}

.parallelCollapsedInner {
	display: flex;
	flex-direction: column;
	gap: 8px;
	min-height: 0;
}

.fullDiscussionRow {
	position: relative;
	display: flex;
	align-items: center;
	min-height: 28px;
	padding: 4px var(--pakki-thread-edge-px, 22px) 6px calc(var(--pakki-thread-px, 22px) + var(--pakki-thread-avatar-col, 40px) + var(--pakki-thread-avatar-gap, 14px));
}

.fullDiscussionDots {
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

.branchActionBtn {
	appearance: none;
	-webkit-appearance: none;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 6px;
	margin: 0;
	padding: 4px 12px;
	border-radius: var(--pakki-radius-sm, 10px);
	corner-shape: var(--pakki-corner, round);
	border: 1px solid color-mix(in srgb, var(--pakki-fg-muted) 16%, transparent);
	background: var(--pakki-surface-control);
	color: var(--MI_THEME-accent);
	font: inherit;
	font-size: 0.82em;
	font-weight: 600;
	line-height: 1.3;
	text-decoration: none;
	cursor: pointer;
	-webkit-tap-highlight-color: transparent;
	transition: background-color 140ms var(--pakki-ease-out), transform 110ms var(--pakki-ease-press);

	@media (hover: hover) and (pointer: fine) {
		&:hover {
			background: var(--pakki-surface-hover);
			text-decoration: none;
		}
	}

	&:active:not(:disabled) {
		background: var(--pakki-surface-hover);
		transform: scale(0.97);
	}
}

.branchCountBtn {
	gap: 5px;
	min-height: 28px;
	padding: 4px 12px;
	border-radius: 999px;
	corner-shape: round;
	font-size: 0.86em;
	font-weight: 700;
	line-height: 1;
	user-select: none;
	-webkit-user-select: none;
	-webkit-touch-callout: none;
}

.branchCountBtnExpanded {
	background: color-mix(in srgb, var(--MI_THEME-accent) 12%, var(--pakki-surface-control));
}

.branchActionIcon {
	font-size: 17px;
	line-height: 1;
}

.branchActionCount {
	font-variant-numeric: tabular-nums;
	line-height: 1;
}

@container (max-width: 450px) {
	.subNode {
		padding: 14px var(--pakki-thread-edge-px, 16px) 0 var(--pakki-thread-px, 16px) !important;
	}

	.subNodeNested {
		padding-top: 4px !important;
	}

	.parallelBranches {
		margin-left: calc(var(--pakki-thread-px, 16px) + var(--pakki-thread-avatar-col, 36px) / 2 - 1px);
		padding: 4px 0 8px 0;
	}

	.parallelBranchItem {
		padding-left: 12px;
		--pakki-thread-px: 0px;

		&:last-child::before {
			height: calc(4px + var(--pakki-thread-avatar-col, 36px) / 2);
		}

		&[data-pakki-has-fold='true']:last-child::before {
			height: calc(32px + var(--pakki-thread-avatar-col, 36px) / 2);
		}
	}

	.parallelBranches > .parallelBranchItem {
		&:first-child:last-child::before {
			height: calc(8px + var(--pakki-thread-avatar-col, 36px) / 2);
		}
	}

	.parallelBranchToggle {
		padding: 2px var(--pakki-thread-edge-px, 16px) 2px 12px;
	}

	.fullDiscussionRow {
		padding: 4px var(--pakki-thread-edge-px, 16px) 6px calc(var(--pakki-thread-px, 16px) + var(--pakki-thread-avatar-col, 36px) + var(--pakki-thread-avatar-gap, 10px));
	}

	.fullDiscussionDots {
		left: var(--pakki-thread-px, 16px);
		width: var(--pakki-thread-avatar-col, 36px);
	}
}
</style>
