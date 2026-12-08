<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div
	ref="viewportEl"
	:class="$style.viewport"
	@touchstart.passive="onTouchStart"
	@touchmove.passive="onTouchMove"
	@touchend.passive="onTouchEnd"
	@touchcancel.passive="onTouchCancel"
>
	<div
		ref="trackEl"
		:class="[$style.track, { [$style.animate]: shouldAnimateTrack }]"
		:style="{ transform: trackTransform }"
		@transitionend="onTrackTransitionEnd"
	>
		<div
			v-for="(t, index) in tabs"
			:key="t.key"
			:ref="(el) => setSlideRef(t.key, el)"
			:data-timeline-slide="t.key"
			:class="$style.slide"
			@scroll.passive="onSlideScroll(t.key, $event)"
		>
			<slot
				v-if="shouldMountSlide(index, t.key)"
				name="slide"
				:tabKey="t.key"
				:isActive="t.key === tab"
				:scrollEl="slideEls[t.key] ?? null"
			></slot>
		</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, nextTick, onDeactivated, onUnmounted, ref, shallowReactive, useTemplateRef, useCssModule, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import { isHorizontalSwipeSwiping } from '@/utility/touch.js';
import { prefer } from '@/preferences.js';

export type SwipeableTimelineTab = {
	key: string;
};

const props = withDefaults(defineProps<{
	tabs: SwipeableTimelineTab[];
	enabled?: boolean;
	getSavedScrollTop?: (key: string) => number;
}>(), {
	enabled: true,
});

const emit = defineEmits<{
	(ev: 'scrollChange', key: string, scrollTop: number): void;
}>();

const tab = defineModel<string>('tab', { required: true });

defineSlots<{
	slide?: (props: { tabKey: string; isActive: boolean; scrollEl: HTMLElement | null }) => void;
}>();

const style = useCssModule();
const viewportEl = useTemplateRef('viewportEl');
const trackEl = useTemplateRef('trackEl');
const slideEls = shallowReactive<Record<string, HTMLElement | null>>({});

const DIRECTION_LOCK_PX = 10;
const HORIZONTAL_RATIO = 1.15;
const SWITCH_RATIO = 0.32;
const FLICK_VELOCITY_PX_PER_MS = 0.35;
const FLICK_MIN_DISTANCE_PX = 24;
const EDGE_RESISTANCE = 0.28;
const MAX_EDGE_OFFSET_RATIO = 0.25;
const TRANSITION_FALLBACK_MS = 320;

const activeIndex = computed(() => {
	const idx = props.tabs.findIndex(t => t.key === tab.value);
	return idx >= 0 ? idx : 0;
});

const isDragging = ref(false);
const dragOffsetPx = ref(0);
const suppressTrackTransition = ref(false);
const transitionKeepKey = ref<string | null>(null);
const restoringKeys = new Set<string>();
const mountedKeys = new Set<string>();

let transitionFallbackTimer: number | null = null;
let startX: number | null = null;
let startY: number | null = null;
let containerWidth = 0;
let directionLock: 'horizontal' | 'vertical' | null = null;
let blockedByChild = false;
let lastSampleX = 0;
let lastSampleTime = 0;
let prevSampleX = 0;
let prevSampleTime = 0;

const shouldAnimateTrack = computed(() => !isDragging.value && !suppressTrackTransition.value && prefer.r.animation.value);

const trackTransform = computed(() => `translate3d(calc(${-activeIndex.value * 100}% + ${dragOffsetPx.value}px), 0, 0)`);

function shouldMountSlide(index: number, key: string): boolean {
	if (Math.abs(index - activeIndex.value) <= 1) return true;
	if (transitionKeepKey.value === key) return true;
	return false;
}

function clearTransitionTimer(): void {
	if (transitionFallbackTimer != null) {
		window.clearTimeout(transitionFallbackTimer);
		transitionFallbackTimer = null;
	}
}

function finishTransitionKeep(): void {
	clearTransitionTimer();
	transitionKeepKey.value = null;
}

function onTrackTransitionEnd(ev: TransitionEvent): void {
	if (ev.target !== trackEl.value || ev.propertyName !== 'transform') return;
	finishTransitionKeep();
}

function restoreSlideScroll(key: string): void {
	const target = props.getSavedScrollTop?.(key) ?? 0;
	if (target <= 0) return;

	restoringKeys.add(key);
	const apply = () => {
		const el = slideEls[key];
		if (el && el.scrollHeight >= target && Math.abs(el.scrollTop - target) > 1) {
			el.scrollTop = target;
		}
	};
	void nextTick(() => {
		apply();
		window.requestAnimationFrame(() => {
			apply();
			restoringKeys.delete(key);
		});
	});
}

function setSlideRef(key: string, el: Element | ComponentPublicInstance | null): void {
	const htmlEl = el instanceof HTMLElement ? el : null;
	if (slideEls[key] === htmlEl) return;
	slideEls[key] = htmlEl;
	if (htmlEl != null && mountedKeys.has(key)) {
		restoreSlideScroll(key);
	}
}

watch(
	() => props.tabs.map((t, index) => (shouldMountSlide(index, t.key) ? t.key : null)).filter((k): k is string => k != null),
	(nextMounted) => {
		const nextSet = new Set(nextMounted);
		for (const key of mountedKeys) {
			if (!nextSet.has(key)) {
				mountedKeys.delete(key);
			}
		}
		for (const key of nextMounted) {
			if (!mountedKeys.has(key)) {
				mountedKeys.add(key);
				if (slideEls[key]) {
					restoreSlideScroll(key);
				}
			}
		}
	},
	{ immediate: true },
);

watch(tab, (_newTab, oldTab) => {
	if (oldTab && oldTab !== _newTab) {
		const oldIndex = props.tabs.findIndex(t => t.key === oldTab);
		if (oldIndex >= 0 && Math.abs(oldIndex - activeIndex.value) > 1) {
			clearTransitionTimer();
			transitionKeepKey.value = oldTab;
			transitionFallbackTimer = window.setTimeout(finishTransitionKeep, TRANSITION_FALLBACK_MS);
		}
	}
});

function onSlideScroll(key: string, ev: Event): void {
	if (restoringKeys.has(key) || !mountedKeys.has(key)) return;
	const el = ev.currentTarget as HTMLElement | null;
	if (!el) return;
	const saved = props.getSavedScrollTop?.(key) ?? 0;
	if (el.scrollTop === 0 && saved > 0 && el.scrollHeight <= el.clientHeight) {
		return;
	}
	emit('scrollChange', key, el.scrollTop);
}

function hasHorizontalConflict(target: HTMLElement | null): boolean {
	let el: HTMLElement | null = target;
	while (el && el !== viewportEl.value) {
		if (el.classList.contains(style.slide)) return false;
		if (el.hasAttribute('data-no-swipe')) return true;
		if (['INPUT', 'TEXTAREA'].includes(el.tagName) || el.isContentEditable) return true;

		const computedStyle = window.getComputedStyle(el);
		if (computedStyle.touchAction === 'pan-x') return true;
		if (
			(computedStyle.overflowX === 'auto' || computedStyle.overflowX === 'scroll')
			&& el.scrollWidth > el.clientWidth + 1
		) {
			return true;
		}
		el = el.parentElement;
	}
	return false;
}

function resetTouchTracking(): void {
	startX = null;
	startY = null;
	directionLock = null;
	blockedByChild = false;
}

function computeEffectiveOffset(dx: number): number {
	const width = containerWidth || window.innerWidth || 1;
	const isAtFirstEdge = activeIndex.value <= 0 && dx > 0;
	const isAtLastEdge = activeIndex.value >= props.tabs.length - 1 && dx < 0;
	if (isAtFirstEdge || isAtLastEdge) {
		const maxEdge = width * MAX_EDGE_OFFSET_RATIO;
		return Math.sign(dx) * Math.min(Math.abs(dx) * EDGE_RESISTANCE, maxEdge);
	}
	return Math.max(-width, Math.min(width, dx));
}

function onTouchStart(ev: TouchEvent): void {
	if (!props.enabled || props.tabs.length <= 1 || ev.touches.length !== 1) {
		resetTouchTracking();
		return;
	}
	const target = ev.target instanceof HTMLElement ? ev.target : null;
	blockedByChild = hasHorizontalConflict(target);
	if (blockedByChild) {
		resetTouchTracking();
		return;
	}

	const touch = ev.touches[0];
	startX = touch.clientX;
	startY = touch.clientY;
	containerWidth = viewportEl.value?.clientWidth || window.innerWidth || 1;
	directionLock = null;
	suppressTrackTransition.value = false;

	const now = performance.now();
	lastSampleX = touch.clientX;
	lastSampleTime = now;
	prevSampleX = touch.clientX;
	prevSampleTime = now;
}

function onTouchMove(ev: TouchEvent): void {
	if (!props.enabled || blockedByChild || startX == null || startY == null || ev.touches.length !== 1) {
		return;
	}

	const touch = ev.touches[0];
	const dx = touch.clientX - startX;
	const dy = touch.clientY - startY;

	if (directionLock == null) {
		if (Math.hypot(dx, dy) < DIRECTION_LOCK_PX) return;
		if (Math.abs(dx) > Math.abs(dy) * HORIZONTAL_RATIO) {
			directionLock = 'horizontal';
		} else {
			directionLock = 'vertical';
			return;
		}
	}

	if (directionLock !== 'horizontal') return;

	isDragging.value = true;
	isHorizontalSwipeSwiping.value = true;
	dragOffsetPx.value = computeEffectiveOffset(dx);

	const now = performance.now();
	if (now - lastSampleTime >= 16) {
		prevSampleX = lastSampleX;
		prevSampleTime = lastSampleTime;
		lastSampleX = touch.clientX;
		lastSampleTime = now;
	} else {
		lastSampleX = touch.clientX;
	}
}

function finishDrag(nextTabKey: string | null): void {
	const wasDragging = isDragging.value;
	resetTouchTracking();
	isHorizontalSwipeSwiping.value = false;

	if (!wasDragging) return;

	isDragging.value = false;
	void nextTick(() => {
		// Commit non-dragging `.animate` transition rule before changing target transform so CSS transitions smoothly from the finger offset.
		void trackEl.value?.offsetWidth;
		dragOffsetPx.value = 0;
		if (nextTabKey != null && nextTabKey !== tab.value) {
			tab.value = nextTabKey;
		}
	});
}

function onTouchEnd(ev: TouchEvent): void {
	if (!props.enabled || !isDragging.value || startX == null || ev.touches.length !== 0) {
		if (ev.touches.length === 0) {
			finishDrag(null);
		}
		return;
	}

	const endTouch = ev.changedTouches[0];
	const endX = endTouch ? endTouch.clientX : lastSampleX;
	const dx = endX - startX;
	const width = containerWidth || window.innerWidth || 1;
	const dt = Math.max(1, performance.now() - prevSampleTime);
	const vx = (endX - prevSampleX) / dt;

	let targetTabKey: string | null = null;
	if (dx > 0 && activeIndex.value > 0) {
		if (dx > width * SWITCH_RATIO || (vx > FLICK_VELOCITY_PX_PER_MS && dx > FLICK_MIN_DISTANCE_PX)) {
			targetTabKey = props.tabs[activeIndex.value - 1]?.key ?? null;
		}
	} else if (dx < 0 && activeIndex.value < props.tabs.length - 1) {
		if (-dx > width * SWITCH_RATIO || (vx < -FLICK_VELOCITY_PX_PER_MS && -dx > FLICK_MIN_DISTANCE_PX)) {
			targetTabKey = props.tabs[activeIndex.value + 1]?.key ?? null;
		}
	}

	finishDrag(targetTabKey);
}

function onTouchCancel(): void {
	finishDrag(null);
}

function getActiveScrollEl(): HTMLElement | null {
	return tab.value ? (slideEls[tab.value] ?? null) : null;
}

function scrollActiveToTop(behavior: ScrollBehavior = 'smooth'): void {
	const el = getActiveScrollEl();
	if (el) {
		el.scrollTo({ top: 0, behavior });
	}
}

onDeactivated(() => {
	finishDrag(null);
	finishTransitionKeep();
});

onUnmounted(() => {
	finishDrag(null);
	finishTransitionKeep();
});

defineExpose({
	scrollActiveToTop,
	getActiveScrollEl,
});
</script>

<style lang="scss" module>
.viewport {
	position: relative;
	width: 100%;
	height: 100%;
	overflow: hidden;
	touch-action: pan-y pinch-zoom;
}

.track {
	display: flex;
	width: 100%;
	height: 100%;
	will-change: transform;

	&.animate {
		transition: transform 280ms cubic-bezier(0.22, 1, 0.36, 1);
	}
}

.slide {
	flex: 0 0 100%;
	width: 100%;
	height: 100%;
	min-width: 0;
	position: relative;
	overflow-x: clip;
	overflow-y: scroll;
	overscroll-behavior: contain;
	box-sizing: border-box;
	padding-top: var(--MI-stickyTop, 0px);
	padding-bottom: var(--MI-stickyBottom, 0px);
	background: var(--MI_THEME-bg);
}
</style>
