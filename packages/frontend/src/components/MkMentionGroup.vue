<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<template v-if="normalizedMembers.length > 0">
	<button
		ref="anchorEl"
		type="button"
		:class="[$style.root, { [$style.hiddenPlaceholder]: isOpen }]"
		data-mention-group="true"
		:data-mention-count="normalizedMembers.length"
		:aria-expanded="isOpen ? 'true' : 'false'"
		:aria-label="ariaLabel"
		@click.stop.prevent="open"
	>
		<span :class="$style.at">@</span>
		<span :class="$style.avatars">
			<img
				v-for="(member, index) in visibleAvatars"
				:key="member.key"
				:src="member.avatarUrl"
				:alt="member.canonical"
				:class="[$style.avatar, { [$style.avatarOverlap]: index > 0 }]"
			>
		</span>
		<span v-if="overflowCount > 0" :class="$style.moreCount">+{{ overflowCount }}</span>
	</button>

	<Teleport to="body">
		<div
			v-if="isOpen"
			ref="popoverEl"
			:class="[$style.popover, { [$style.popoverAnimated]: useAnimation && (phase === 'open' || phase === 'closing') }]"
			data-mention-group-popover="true"
			:data-morph-state="phase"
			role="dialog"
			:aria-label="popoverAriaLabel"
			:style="{ ...boxStyle, zIndex }"
			@click.stop
			@transitionend="onPopoverTransitionEnd"
		>
			<div
				ref="innerEl"
				:class="[$style.popoverInner, { [$style.popoverInnerVisible]: phase === 'open', [$style.popoverInnerScroll]: phase === 'open' }]"
			>
				<MkA
					v-for="member in normalizedMembers"
					:key="member.key"
					v-user-preview="member.canonical"
					:to="member.url"
					:behavior="navigationBehavior"
					:class="$style.memberRow"
					data-mention-group-item="true"
					@click="closeImmediate"
				>
					<span :class="$style.rowAt">@</span>
					<img :src="member.avatarUrl" :alt="''" :class="$style.rowAvatar">
					<span :class="$style.rowHandle">{{ member.handleText }}</span>
				</MkA>
			</div>
		</div>
	</Teleport>
</template>
</template>

<script lang="ts" setup>
import { toUnicode } from 'punycode.js';
import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import { host as localHost, prefersReducedMotion } from '@@/js/config.js';
import type { MkABehavior } from '@/components/global/MkA.vue';
import { claimZIndex } from '@/os.js';
import { prefer } from '@/preferences.js';
import { getStaticImageUrl } from '@/utility/media-proxy.js';
import { getPakkiCopy } from '@/utility/pakki-copy.js';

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

const MAX_VISIBLE_AVATARS = 5;
const VIEWPORT_PADDING = 8;
const POPOVER_MIN_WIDTH = 210;
const POPOVER_MAX_WIDTH = 360;
const POPOVER_MAX_HEIGHT = 320;
const CLOSE_FALLBACK_MS = 260;

const props = defineProps<{
	members: readonly MentionGroupMember[];
	navigationBehavior?: MkABehavior;
}>();

const anchorEl = ref<HTMLButtonElement | null>(null);
const popoverEl = ref<HTMLDivElement | null>(null);
const innerEl = ref<HTMLDivElement | null>(null);

const isOpen = ref(false);
const phase = ref<'closed' | 'measuring' | 'open' | 'closing'>('closed');
const zIndex = ref(2000000);
const boxStyle = ref<Record<string, string>>({
	left: '0px',
	top: '0px',
	width: '0px',
	height: '0px',
	transform: 'translate3d(0px, 0px, 0px) scale(1, 1)',
	opacity: '0',
});

let targetBounds: { left: number; top: number; width: number; height: number } | null = null;
let raf1: number | null = null;
let closeTimer: number | null = null;
let listenersAttached = false;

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
const useAnimation = computed(() => Boolean(prefer.s.animation) && !prefersReducedMotion);

function clearTimers(): void {
	if (raf1 != null) {
		cancelAnimationFrame(raf1);
		raf1 = null;
	}
	if (closeTimer != null) {
		window.clearTimeout(closeTimer);
		closeTimer = null;
	}
}

function attachListeners(): void {
	if (listenersAttached) return;
	listenersAttached = true;
	window.document.addEventListener('pointerdown', onOutsidePointerDown, true);
	window.document.addEventListener('keydown', onKeydown, true);
	window.addEventListener('scroll', onOutsideScroll, true);
	window.addEventListener('resize', closeImmediate);
}

function detachListeners(): void {
	if (!listenersAttached) return;
	listenersAttached = false;
	window.document.removeEventListener('pointerdown', onOutsidePointerDown, true);
	window.document.removeEventListener('keydown', onKeydown, true);
	window.removeEventListener('scroll', onOutsideScroll, true);
	window.removeEventListener('resize', closeImmediate);
}

function finishClose(): void {
	clearTimers();
	detachListeners();
	targetBounds = null;
	isOpen.value = false;
	phase.value = 'closed';
}

function closeImmediate(): void {
	finishClose();
}

function buildFlipTransform(fromRect: DOMRect, toRect: { left: number; top: number; width: number; height: number }): string {
	const dx = fromRect.left - toRect.left;
	const dy = fromRect.top - toRect.top;
	const sx = toRect.width > 0 ? fromRect.width / toRect.width : 1;
	const sy = toRect.height > 0 ? fromRect.height / toRect.height : 1;
	return `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
}

function collapse(): void {
	if (!isOpen.value || phase.value === 'closing') return;
	clearTimers();
	detachListeners();

	const anchor = anchorEl.value;
	if (!useAnimation.value || !anchor || !targetBounds) {
		finishClose();
		return;
	}

	const endRect = anchor.getBoundingClientRect();
	if (endRect.width <= 0 || endRect.height <= 0) {
		finishClose();
		return;
	}

	phase.value = 'closing';
	boxStyle.value = {
		left: `${targetBounds.left}px`,
		top: `${targetBounds.top}px`,
		width: `${targetBounds.width}px`,
		height: `${targetBounds.height}px`,
		transform: buildFlipTransform(endRect, targetBounds),
		opacity: '0',
	};
	closeTimer = window.setTimeout(finishClose, CLOSE_FALLBACK_MS);
}

function onOutsidePointerDown(ev: PointerEvent): void {
	if (!isOpen.value) return;
	const target = ev.target;
	if (target instanceof Node && popoverEl.value?.contains(target)) return;
	collapse();
}

function onOutsideScroll(ev: Event): void {
	if (!isOpen.value) return;
	const target = ev.target;
	if (target instanceof Node && popoverEl.value?.contains(target)) return;
	collapse();
}

function onKeydown(ev: KeyboardEvent): void {
	if (ev.key === 'Escape') {
		ev.stopPropagation();
		collapse();
	}
}

function onPopoverTransitionEnd(ev: TransitionEvent): void {
	if (ev.target !== popoverEl.value) return;
	if (phase.value === 'closing' && ev.propertyName === 'transform') {
		finishClose();
	}
}

async function open(): Promise<void> {
	if (isOpen.value && phase.value !== 'closing') {
		collapse();
		return;
	}
	const anchor = anchorEl.value;
	if (!anchor) return;

	clearTimers();
	const startRect = anchor.getBoundingClientRect();
	zIndex.value = claimZIndex('middle');
	boxStyle.value = {
		left: '0px',
		top: '0px',
		width: 'max-content',
		height: 'auto',
		transform: 'translate3d(0px, 0px, 0px) scale(1, 1)',
		opacity: '0',
	};
	phase.value = 'measuring';
	isOpen.value = true;
	attachListeners();

	await nextTick();
	if (!isOpen.value || phase.value !== 'measuring') return;

	const inner = innerEl.value;
	const vw = window.innerWidth;
	const vh = window.innerHeight;
	const maxWidth = Math.max(180, Math.min(POPOVER_MAX_WIDTH, vw - VIEWPORT_PADDING * 2));
	const maxHeight = Math.max(44, Math.min(POPOVER_MAX_HEIGHT, vh - VIEWPORT_PADDING * 2));
	const naturalWidth = inner ? Math.ceil(Math.max(inner.offsetWidth, inner.scrollWidth)) + 4 : POPOVER_MIN_WIDTH;
	const naturalHeight = inner ? Math.ceil(inner.scrollHeight) + 2 : startRect.height;

	const targetWidth = Math.min(maxWidth, Math.max(startRect.width, naturalWidth, Math.min(POPOVER_MIN_WIDTH, maxWidth)));
	const targetHeight = Math.min(maxHeight, Math.max(startRect.height, naturalHeight));

	const rawLeft = startRect.left;
	const clampedLeft = Math.max(VIEWPORT_PADDING, Math.min(rawLeft, vw - targetWidth - VIEWPORT_PADDING));
	const rawTop = startRect.top + targetHeight <= vh - VIEWPORT_PADDING
		? startRect.top
		: startRect.bottom - targetHeight;
	const clampedTop = Math.max(VIEWPORT_PADDING, Math.min(rawTop, vh - targetHeight - VIEWPORT_PADDING));

	targetBounds = {
		left: clampedLeft,
		top: clampedTop,
		width: targetWidth,
		height: targetHeight,
	};

	const applyOpenFrame = () => {
		if (!isOpen.value || !targetBounds) return;
		phase.value = 'open';
		boxStyle.value = {
			left: `${targetBounds.left}px`,
			top: `${targetBounds.top}px`,
			width: `${targetBounds.width}px`,
			height: `${targetBounds.height}px`,
			transform: 'translate3d(0px, 0px, 0px) scale(1, 1)',
			opacity: '1',
		};
	};

	if (!useAnimation.value) {
		applyOpenFrame();
		return;
	}

	boxStyle.value = {
		left: `${clampedLeft}px`,
		top: `${clampedTop}px`,
		width: `${targetWidth}px`,
		height: `${targetHeight}px`,
		transform: buildFlipTransform(startRect, targetBounds),
		opacity: '0.92',
	};
	await nextTick();
	if (!isOpen.value || phase.value !== 'measuring') return;
	void popoverEl.value?.getBoundingClientRect();

	raf1 = requestAnimationFrame(() => {
		raf1 = null;
		applyOpenFrame();
	});
}

onBeforeUnmount(() => {
	clearTimers();
	detachListeners();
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

	&:hover {
		background: var(--mention-pill-bg-hover);
	}
}

.hiddenPlaceholder {
	visibility: hidden;
	pointer-events: none;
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
	--mention-popover-open-bg: color-mix(in srgb, var(--MI_THEME-panel) 94%, rgb(59 130 246) 6%);
	--mention-popover-border: rgba(59, 130, 246, 0.24);
	--mention-popover-at: #2b6cb0;

	position: fixed;
	box-sizing: border-box;
	overflow: hidden;
	transform-origin: 0 0;
	border-radius: var(--pakki-radius-lg, 16px);
	corner-shape: var(--pakki-corner, round);
	background: var(--mention-popover-open-bg);
	border: 1px solid var(--mention-popover-border);
	box-shadow: none;
	will-change: transform, opacity;

	&[data-morph-state='open'] {
		box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
	}
}

.popoverAnimated {
	transition:
		transform 200ms var(--pakki-ease-spring, cubic-bezier(0.2, 0.9, 0.25, 1)),
		opacity 160ms var(--pakki-ease-out, ease);
}

.popoverInner {
	width: max-content;
	min-width: 210px;
	max-width: min(360px, calc(100vw - 24px));
	max-height: min(320px, calc(100vh - 24px));
	padding: 6px;
	box-sizing: border-box;
	display: flex;
	flex-direction: column;
	gap: 2px;
	opacity: 0;
	overflow: hidden;
	transition: opacity 150ms ease 40ms;
}

.popoverInnerVisible {
	opacity: 1;
}

.popoverInnerScroll {
	overflow-y: auto;
	width: 100%;
	min-width: 0;
	max-width: none;
}

.memberRow {
	display: flex;
	align-items: center;
	gap: 8px;
	padding: 6px 10px;
	border-radius: calc(var(--pakki-radius-lg, 16px) - 6px);
	corner-shape: var(--pakki-corner, round);
	color: var(--MI_THEME-fg);
	text-decoration: none;
	font-size: 13.5px;
	line-height: 1.3;
	transition: background-color 120ms ease;

	&:hover {
		background: rgba(59, 130, 246, 0.10);
	}
}

.rowAt {
	color: var(--mention-popover-at);
	font-weight: 600;
	flex-shrink: 0;
}

.rowAvatar {
	width: 22px;
	height: 22px;
	border-radius: var(--pakki-radius-avatar, 26%);
	corner-shape: var(--pakki-corner, round);
	object-fit: cover;
	flex-shrink: 0;
}

.rowHandle {
	min-width: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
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
		--mention-popover-open-bg: color-mix(in srgb, var(--MI_THEME-panel) 92%, rgb(96 165 250) 8%);
		--mention-popover-border: rgba(96, 165, 250, 0.28);
		--mention-popover-at: #93c5fd;

		&[data-morph-state='open'] {
			box-shadow: 0 14px 36px rgba(0, 0, 0, 0.42);
		}
	}

	.memberRow:hover {
		background: rgba(96, 165, 250, 0.14);
	}
}
</style>
