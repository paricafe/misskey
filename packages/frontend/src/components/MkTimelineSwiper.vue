<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div
	ref="viewportEl"
	:class="$style.viewport"
	@touchstart.passive="onTouchStart"
	@touchend.passive="onTouchEnd"
	@touchcancel.passive="onTouchCancel"
>
	<div
		ref="trackEl"
		:class="[$style.track, { [$style.trackAnimating]: isTrackAnimating }]"
		:style="fallbackTrackStyle"
	>
		<div
			v-for="(t, index) in tabs"
			:key="t.key"
			:ref="(el) => setSlideRef(t.key, el)"
			:data-timeline-slide="t.key"
			:inert="!isSlideVisible(index, t.key) || undefined"
			:class="[$style.slide, { [$style.slideOffscreen]: !isSlideVisible(index, t.key) }]"
			@scroll.passive="onSlideScroll(t.key, $event)"
		>
			<div
				:class="$style.slideInner"
				:data-sticky-container-header-height="stickyHeaderHeightAttr"
				:data-sticky-container-footer-height="stickyFooterHeightAttr"
			>
				<slot
					v-if="shouldMountSlide(index, t.key)"
					name="slide"
					:tabKey="t.key"
					:isActive="t.key === tab"
					:isRevealed="t.key === tab || t.key === revealedKey"
					:scrollEl="slideEls[t.key] ?? null"
					:restoringScroll="Boolean(restoringKeys[t.key])"
				></slot>
			</div>
		</div>
	</div>
</div>
</template>

<script lang="ts" setup>
import { computed, inject, nextTick, onActivated, onDeactivated, onMounted, onUnmounted, ref, shallowReactive, useTemplateRef, watch } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import { DI } from '@/di.js';
import { isHorizontalSwipeSwiping } from '@/utility/touch.js';
import { prefer } from '@/preferences.js';

const injectedStickyTop = inject(DI.currentStickyTop, null);
const injectedStickyBottom = inject(DI.currentStickyBottom, null);
const stickyHeaderHeightAttr = computed(() => {
	const val = injectedStickyTop?.value ?? 0;
	return val > 0 ? String(val) : undefined;
});
const stickyFooterHeightAttr = computed(() => {
	const val = injectedStickyBottom?.value ?? 0;
	return val > 0 ? String(val) : undefined;
});

export type SwipeableTimelineTab = {
	key: string;
};

export type TimelineSwipeHint = {
	fromKey: string;
	toKey: string;
	progress: number;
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
	(ev: 'swipeHint', hint: TimelineSwipeHint | null): void;
}>();

const tab = defineModel<string>('tab', { required: true });

defineSlots<{
	slide?: (props: { tabKey: string; isActive: boolean; isRevealed: boolean; scrollEl: HTMLElement | null; restoringScroll: boolean }) => void;
}>();

const viewportEl = useTemplateRef('viewportEl');
const trackEl = useTemplateRef('trackEl');
const slideEls = shallowReactive<Record<string, HTMLElement | null>>({});

const DIRECTION_LOCK_PX = 8;
const HORIZONTAL_RATIO = 1.1;
const SWITCH_RATIO = 0.28;
const FLICK_VELOCITY_PX_PER_SEC = 320;
const FLICK_CANCEL_VELOCITY_PX_PER_SEC = 250;
const FLICK_MIN_DISTANCE_PX = 18;
const VELOCITY_WINDOW_MS = 90;
const MAX_FLICK_VELOCITY = 3200;
const RUBBER_BAND_COEFF = 0.55;
const SPRING_OMEGA = 24;
const MULTI_TAB_GLIDE_MAX_PX = 54;
const MULTI_TAB_GLIDE_RATIO = 0.14;

const activeIndex = computed(() => {
	const idx = props.tabs.findIndex(t => t.key === tab.value);
	return idx >= 0 ? idx : 0;
});

const settledIndex = ref(activeIndex.value);
const visibleWindowLow = ref(activeIndex.value);
const visibleWindowHigh = ref(activeIndex.value);
const revealedKey = ref<string | null>(null);
const transitionKeepKey = ref<string | null>(null);
const restoringKeys = shallowReactive<Record<string, boolean>>({});
const restoreTokens = new Map<string, number>();
const restoreFrames = new Map<string, number>();
const restoreCleanups = new Map<string, () => void>();
const mountedKeys = new Set<string>();

let containerWidth = 0;
let trackX = 0;
const hasPixelTrack = ref(false);
const isTrackAnimating = ref(false);
let isDragging = false;
let caughtMidSpring = false;
let springFrame: number | null = null;
let springToken = 0;
let internalTabChange = false;
let isDeactivated = false;
let lastTrackedIndex = activeIndex.value;
let emitHintForSpring = true;

let startX: number | null = null;
let startY: number | null = null;
let lockOriginX = 0;
let dragStartTrackX = 0;
let dragAnchorIndex = 0;
let directionLock: 'horizontal' | 'vertical' | null = null;
let blockedByChild = false;
const samples: { x: number; t: number }[] = [];
let resizeObserver: ResizeObserver | null = null;

const fallbackTrackStyle = computed(() => {
	if (hasPixelTrack.value || activeIndex.value === 0) return undefined;
	return { transform: `translateX(${-activeIndex.value * 100}%)` };
});

function setTrackDom(x: number, animating = isTrackAnimating.value): void {
	trackX = x;
	if (!trackEl.value) return;
	if (!animating && Math.abs(x) < 0.5) {
		trackEl.value.style.transform = '';
	} else if (animating) {
		trackEl.value.style.transform = `translate3d(${x}px, 0, 0)`;
	} else {
		trackEl.value.style.transform = `translateX(${x}px)`;
	}
}

watch(hasPixelTrack, (enabled) => {
	if (enabled) {
		setTrackDom(trackX, isTrackAnimating.value);
	}
}, { flush: 'post' });

function updateVisibleTrackWindow(x: number, width: number): void {
	if (width <= 0 || props.tabs.length === 0) return;
	const floatIndex = Math.max(0, Math.min(props.tabs.length - 1, -x / width));
	const low = Math.max(0, Math.min(props.tabs.length - 1, Math.floor(floatIndex)));
	const high = Math.max(0, Math.min(props.tabs.length - 1, Math.ceil(floatIndex)));
	if (visibleWindowLow.value !== low) visibleWindowLow.value = low;
	if (visibleWindowHigh.value !== high) visibleWindowHigh.value = high;
}

function isSlideVisible(index: number, key: string): boolean {
	if (key === tab.value || revealedKey.value === key || transitionKeepKey.value === key) return true;
	if (isTrackAnimating.value && index >= visibleWindowLow.value && index <= visibleWindowHigh.value) return true;
	return false;
}

function shouldMountSlide(index: number, key: string): boolean {
	if (isSlideVisible(index, key)) return true;
	if (props.enabled && Math.abs(index - settledIndex.value) <= 1) return true;
	return false;
}

function emitHintFromTrackX(x: number, width: number): void {
	if (width <= 0 || props.tabs.length <= 1) {
		emit('swipeHint', null);
		return;
	}
	const floatIndex = Math.max(0, Math.min(props.tabs.length - 1, -x / width));
	const low = Math.min(props.tabs.length - 2, Math.floor(floatIndex));
	const high = low + 1;
	const frac = Math.max(0, Math.min(1, floatIndex - low));
	const fromKey = props.tabs[low]?.key;
	const toKey = props.tabs[high]?.key;
	if (fromKey && toKey) {
		emit('swipeHint', { fromKey, toKey, progress: frac });
	}
}

function stopSpring(): void {
	springToken++;
	if (springFrame != null) {
		window.cancelAnimationFrame(springFrame);
		springFrame = null;
	}
}

function settleNow(): void {
	stopSpring();
	isTrackAnimating.value = false;
	if (hasPixelTrack.value) {
		setTrackDom(trackX, false);
	}
	settledIndex.value = activeIndex.value;
	visibleWindowLow.value = activeIndex.value;
	visibleWindowHigh.value = activeIndex.value;
	revealedKey.value = null;
	transitionKeepKey.value = null;
	lastTrackedIndex = activeIndex.value;
	emit('swipeHint', null);
}

function runSpring(targetIndex: number, initialVelocityPxPerSec: number, syncHeaderHint: boolean): void {
	stopSpring();
	const clampedTargetIndex = props.tabs.length > 0
		? Math.max(0, Math.min(props.tabs.length - 1, targetIndex))
		: 0;
	const width = containerWidth || viewportEl.value?.clientWidth || window.innerWidth || 0;
	if (width <= 0 || !prefer.r.animation.value) {
		if (width > 0) {
			hasPixelTrack.value = true;
			trackX = -clampedTargetIndex * width;
		}
		settleNow();
		return;
	}

	hasPixelTrack.value = true;
	const targetX = -clampedTargetIndex * width;
	emitHintForSpring = syncHeaderHint;

	if (Math.abs(targetX - trackX) < 0.5 && Math.abs(initialVelocityPxPerSec) < 12) {
		trackX = targetX;
		settleNow();
		return;
	}

	isTrackAnimating.value = true;
	updateVisibleTrackWindow(trackX, width);
	const myToken = ++springToken;
	const x0 = trackX - targetX;
	const v0 = initialVelocityPxPerSec;
	const b = v0 + SPRING_OMEGA * x0;
	const startTime = performance.now();

	if (emitHintForSpring) {
		emitHintFromTrackX(trackX, width);
	}

	const step = (now: number) => {
		if (springToken !== myToken) return;
		const t = Math.max(0, (now - startTime) / 1000);
		const exp = Math.exp(-SPRING_OMEGA * t);
		const disp = (x0 + b * t) * exp;
		const v = (v0 - SPRING_OMEGA * b * t) * exp;
		trackX = targetX + disp;

		setTrackDom(trackX, true);
		updateVisibleTrackWindow(trackX, width);
		if (emitHintForSpring) {
			emitHintFromTrackX(trackX, width);
		}

		if (Math.abs(disp) < 0.5 && Math.abs(v) < 12) {
			trackX = targetX;
			settleNow();
			return;
		}
		springFrame = window.requestAnimationFrame(step);
	};

	springFrame = window.requestAnimationFrame(step);
}

function cancelRestore(key: string): void {
	const cleanup = restoreCleanups.get(key);
	if (cleanup != null) {
		restoreCleanups.delete(key);
		cleanup();
	}
	const frameId = restoreFrames.get(key);
	if (frameId != null) {
		window.cancelAnimationFrame(frameId);
		restoreFrames.delete(key);
	}
	restoreTokens.set(key, (restoreTokens.get(key) ?? 0) + 1);
	restoringKeys[key] = false;
}

function cancelAllRestores(): void {
	for (const key of new Set([...restoreTokens.keys(), ...restoreFrames.keys(), ...restoreCleanups.keys(), ...Object.keys(restoringKeys)])) {
		cancelRestore(key);
	}
}

function restoreSlideScroll(key: string): void {
	cancelRestore(key);
	const target = props.getSavedScrollTop?.(key) ?? 0;
	if (target <= 0) return;

	const token = (restoreTokens.get(key) ?? 0) + 1;
	restoreTokens.set(key, token);
	restoringKeys[key] = true;
	let applied = false;
	let settleObserver: ResizeObserver | null = null;
	let settleTimer: number | null = null;
	let inputBoundEl: HTMLElement | null = null;

	const onUserInterrupt = () => {
		if (restoreTokens.get(key) !== token) return;
		cancelRestore(key);
	};

	const stopSettleWatchers = () => {
		if (restoreCleanups.get(key) === stopSettleWatchers) {
			restoreCleanups.delete(key);
		}
		if (inputBoundEl != null) {
			inputBoundEl.removeEventListener('wheel', onUserInterrupt);
			inputBoundEl.removeEventListener('touchstart', onUserInterrupt);
			inputBoundEl.removeEventListener('pointerdown', onUserInterrupt);
			inputBoundEl = null;
		}
		if (settleObserver != null) {
			settleObserver.disconnect();
			settleObserver = null;
		}
		if (settleTimer != null) {
			window.clearTimeout(settleTimer);
			settleTimer = null;
		}
	};

	const finishRestore = () => {
		stopSettleWatchers();
		if (restoreTokens.get(key) !== token) return;
		restoringKeys[key] = false;
		const el = slideEls[key];
		if (applied && el && el.scrollHeight > el.clientHeight && Math.abs(el.scrollTop - target) > 1) {
			emit('scrollChange', key, el.scrollTop);
		}
	};

	const apply = () => {
		if (restoreTokens.get(key) !== token) return;
		const el = slideEls[key];
		if (!el || el.scrollHeight <= el.clientHeight) return;
		const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
		if (!applied || (target > 1 && el.scrollTop <= 1)) {
			el.scrollTop = target;
			if (maxScroll >= target - 1 && Math.abs(el.scrollTop - target) <= 1) {
				applied = true;
			}
		}
	};

	apply();
	void nextTick(() => {
		if (restoreTokens.get(key) !== token) return;
		apply();
		const frameId = window.requestAnimationFrame(() => {
			restoreFrames.delete(key);
			if (restoreTokens.get(key) !== token) return;
			apply();
			if (applied) {
				finishRestore();
				return;
			}
			const el = slideEls[key];
			const inner = el?.firstElementChild;
			if (!el || !inner || typeof ResizeObserver === 'undefined') {
				finishRestore();
				return;
			}
			inputBoundEl = el;
			el.addEventListener('wheel', onUserInterrupt, { passive: true });
			el.addEventListener('touchstart', onUserInterrupt, { passive: true });
			el.addEventListener('pointerdown', onUserInterrupt, { passive: true });
			restoreCleanups.set(key, stopSettleWatchers);
			settleObserver = new ResizeObserver(() => {
				if (restoreTokens.get(key) !== token) {
					stopSettleWatchers();
					return;
				}
				apply();
				if (applied) {
					finishRestore();
				}
			});
			settleObserver.observe(inner);
			settleTimer = window.setTimeout(() => {
				settleTimer = null;
				if (restoreTokens.get(key) !== token) {
					stopSettleWatchers();
					return;
				}
				apply();
				finishRestore();
			}, 450);
		});
		restoreFrames.set(key, frameId);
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
				cancelRestore(key);
			}
		}
		for (const key of nextMounted) {
			if (!mountedKeys.has(key)) {
				mountedKeys.add(key);
				if ((props.getSavedScrollTop?.(key) ?? 0) > 0) {
					restoringKeys[key] = true;
				}
				if (slideEls[key]) {
					restoreSlideScroll(key);
				}
			}
		}
	},
	{ immediate: true },
);

watch(
	() => activeIndex.value,
	(newIdx, oldIdx) => {
		if (internalTabChange) {
			internalTabChange = false;
			lastTrackedIndex = newIdx;
			return;
		}
		const prevIdx = oldIdx ?? lastTrackedIndex;
		lastTrackedIndex = newIdx;
		if (newIdx === prevIdx) return;

		if (isDragging || caughtMidSpring || startX != null) {
			isDragging = false;
			caughtMidSpring = false;
			isHorizontalSwipeSwiping.value = false;
			resetTouchTracking();
		}

		const width = containerWidth || viewportEl.value?.clientWidth || 0;
		const dist = Math.abs(newIdx - prevIdx);
		const oldKey = props.tabs[prevIdx]?.key ?? null;
		const newKey = props.tabs[newIdx]?.key ?? null;

		if (width <= 0 || !prefer.r.animation.value) {
			if (width > 0) {
				hasPixelTrack.value = true;
				trackX = -newIdx * width;
			}
			settleNow();
			return;
		}

		const wasPixelTrack = hasPixelTrack.value;
		hasPixelTrack.value = true;
		if (!wasPixelTrack) {
			trackX = -prevIdx * width;
			setTrackDom(trackX, true);
		}
		if (dist === 1) {
			transitionKeepKey.value = oldKey;
			revealedKey.value = newKey;
			runSpring(newIdx, 0, true);
		} else {
			// Short directional nudge for multi-tab jumps so intermediate blank slots never flash by.
			settledIndex.value = newIdx;
			transitionKeepKey.value = null;
			revealedKey.value = newKey;
			const dir = Math.sign(newIdx - prevIdx);
			const offset = dir * Math.min(width * MULTI_TAB_GLIDE_RATIO, MULTI_TAB_GLIDE_MAX_PX);
			isTrackAnimating.value = true;
			setTrackDom(-newIdx * width + offset, true);
			updateVisibleTrackWindow(-newIdx * width + offset, width);
			runSpring(newIdx, 0, false);
		}
	},
);

function onSlideScroll(key: string, ev: Event): void {
	if (isDeactivated || Boolean(restoringKeys[key]) || !mountedKeys.has(key)) return;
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
		if (el.hasAttribute('data-timeline-slide')) return false;
		if (el.hasAttribute('data-no-swipe')) return true;
		const tag = el.tagName;
		if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
		if (el.style.touchAction === 'pan-x') return true;

		const hasHorizontalOverflow = el.scrollWidth > el.clientWidth + 1;
		const computedStyle = window.getComputedStyle(el);
		const touchAction = computedStyle.touchAction;
		if (touchAction === 'pan-x' || (touchAction.includes('pan-x') && !touchAction.includes('pan-y'))) return true;
		if (
			hasHorizontalOverflow
			&& (computedStyle.overflowX === 'auto' || computedStyle.overflowX === 'scroll')
		) {
			return true;
		}
		el = el.parentElement;
	}
	return false;
}

function rubberBand(overshoot: number, dimension: number): number {
	const d = Math.abs(overshoot);
	const res = (d * RUBBER_BAND_COEFF * dimension) / (dimension + RUBBER_BAND_COEFF * d);
	return Math.sign(overshoot) * res;
}

function clampDragTrackX(rawTrackX: number, anchorIdx: number, width: number): number {
	const maxEdge = 0;
	const minEdge = -(props.tabs.length - 1) * width;
	const minForSwipe = Math.max(minEdge, -(anchorIdx + 1) * width);
	const maxForSwipe = Math.min(maxEdge, -(anchorIdx - 1) * width);

	if (rawTrackX > maxEdge) {
		return maxEdge + rubberBand(rawTrackX - maxEdge, width);
	}
	if (rawTrackX < minEdge) {
		return minEdge + rubberBand(rawTrackX - minEdge, width);
	}
	return Math.max(minForSwipe, Math.min(maxForSwipe, rawTrackX));
}

function pushVelocitySample(x: number, now: number): void {
	samples.push({ x, t: now });
	const cutoff = now - VELOCITY_WINDOW_MS;
	while (samples.length > 2 && samples[0].t < cutoff) {
		samples.shift();
	}
}

function computeReleaseVelocity(endX: number, now: number): number {
	pushVelocitySample(endX, now);
	if (samples.length < 2) return 0;
	const first = samples[0];
	const last = samples[samples.length - 1];
	const dtSec = (last.t - first.t) / 1000;
	if (dtSec < 0.008) return 0;
	const raw = (last.x - first.x) / dtSec;
	return Math.max(-MAX_FLICK_VELOCITY, Math.min(MAX_FLICK_VELOCITY, raw));
}

function resetTouchTracking(): void {
	startX = null;
	startY = null;
	directionLock = null;
	blockedByChild = false;
	samples.length = 0;
}

function updateRevealedDuringDrag(x: number, anchorIdx: number, width: number): void {
	const resting = -anchorIdx * width;
	const offset = x - resting;
	if (offset < -2 && anchorIdx < props.tabs.length - 1) {
		revealedKey.value = props.tabs[anchorIdx + 1]?.key ?? null;
	} else if (offset > 2 && anchorIdx > 0) {
		revealedKey.value = props.tabs[anchorIdx - 1]?.key ?? null;
	} else {
		revealedKey.value = null;
	}
}

function onTouchStart(ev: TouchEvent): void {
	if (!props.enabled || props.tabs.length <= 1 || ev.touches.length !== 1) {
		caughtMidSpring = false;
		resetTouchTracking();
		return;
	}
	const target = ev.target instanceof HTMLElement ? ev.target : null;
	blockedByChild = hasHorizontalConflict(target);
	if (blockedByChild) {
		caughtMidSpring = false;
		resetTouchTracking();
		return;
	}

	const width = viewportEl.value?.clientWidth || window.innerWidth || 1;
	containerWidth = width;
	const wasAnimating = springFrame != null;
	caughtMidSpring = wasAnimating;
	stopSpring();
	isTrackAnimating.value = wasAnimating;

	const touch = ev.touches[0];
	startX = touch.clientX;
	startY = touch.clientY;
	lockOriginX = touch.clientX;
	dragAnchorIndex = activeIndex.value;
	hasPixelTrack.value = true;
	dragStartTrackX = wasAnimating ? trackX : -dragAnchorIndex * width;
	if (!wasAnimating) {
		setTrackDom(dragStartTrackX, false);
	}
	directionLock = null;
	samples.length = 0;
	pushVelocitySample(touch.clientX, performance.now());
}

function onTouchMove(ev: TouchEvent): void {
	if (!props.enabled || blockedByChild || startX == null || startY == null || ev.touches.length !== 1) {
		return;
	}

	const touch = ev.touches[0];
	const dxTotal = touch.clientX - startX;
	const dyTotal = touch.clientY - startY;

	if (directionLock == null) {
		if (Math.hypot(dxTotal, dyTotal) < DIRECTION_LOCK_PX) return;
		if (Math.abs(dxTotal) > Math.abs(dyTotal) * HORIZONTAL_RATIO) {
			directionLock = 'horizontal';
			caughtMidSpring = false;
			lockOriginX = touch.clientX;
			isDragging = true;
			isTrackAnimating.value = true;
			isHorizontalSwipeSwiping.value = true;
			samples.length = 0;
			pushVelocitySample(touch.clientX, performance.now());
		} else {
			directionLock = 'vertical';
			if (caughtMidSpring) {
				caughtMidSpring = false;
				runSpring(activeIndex.value, 0, true);
			}
			return;
		}
	}

	if (directionLock !== 'horizontal') return;
	if (ev.cancelable) {
		ev.preventDefault();
	}

	const width = containerWidth || viewportEl.value?.clientWidth || window.innerWidth || 1;
	const dxFromLock = touch.clientX - lockOriginX;
	const nextX = clampDragTrackX(dragStartTrackX + dxFromLock, dragAnchorIndex, width);

	setTrackDom(nextX, true);
	updateVisibleTrackWindow(nextX, width);
	updateRevealedDuringDrag(nextX, dragAnchorIndex, width);
	emitHintFromTrackX(nextX, width);
	pushVelocitySample(touch.clientX, performance.now());
}

function finishCancelledDrag(): void {
	const wasDragging = isDragging;
	const needsSnap = wasDragging || caughtMidSpring;
	isDragging = false;
	caughtMidSpring = false;
	isHorizontalSwipeSwiping.value = false;
	resetTouchTracking();
	if (needsSnap) {
		runSpring(activeIndex.value, 0, true);
	} else if (springFrame == null) {
		isTrackAnimating.value = false;
		if (hasPixelTrack.value) {
			setTrackDom(trackX, false);
		}
	}
}

function onTouchEnd(ev: TouchEvent): void {
	const wasDragging = isDragging;
	const wasCaught = caughtMidSpring;
	isDragging = false;
	caughtMidSpring = false;
	isHorizontalSwipeSwiping.value = false;

	if (!props.enabled || !wasDragging || ev.touches.length !== 0) {
		resetTouchTracking();
		if ((wasDragging || wasCaught) && ev.touches.length === 0) {
			runSpring(activeIndex.value, 0, true);
		} else if (ev.touches.length === 0 && springFrame == null) {
			isTrackAnimating.value = false;
			if (hasPixelTrack.value) {
				setTrackDom(trackX, false);
			}
		}
		return;
	}

	if (props.tabs.length === 0) {
		resetTouchTracking();
		settleNow();
		return;
	}

	const width = containerWidth || viewportEl.value?.clientWidth || window.innerWidth || 1;
	const endTouch = ev.changedTouches[0];
	const endX = endTouch ? endTouch.clientX : (samples.at(-1)?.x ?? lockOriginX);
	const vx = computeReleaseVelocity(endX, performance.now());
	const anchorIdx = Math.max(0, Math.min(props.tabs.length - 1, dragAnchorIndex));
	const restingX = -anchorIdx * width;
	const draggedFromRest = trackX - restingX;

	let targetIdx = anchorIdx;
	if (
		anchorIdx < props.tabs.length - 1
		&& (
			(draggedFromRest < -width * SWITCH_RATIO && vx <= FLICK_CANCEL_VELOCITY_PX_PER_SEC)
			|| (vx < -FLICK_VELOCITY_PX_PER_SEC && draggedFromRest < -FLICK_MIN_DISTANCE_PX)
		)
	) {
		targetIdx = anchorIdx + 1;
	} else if (
		anchorIdx > 0
		&& (
			(draggedFromRest > width * SWITCH_RATIO && vx >= -FLICK_CANCEL_VELOCITY_PX_PER_SEC)
			|| (vx > FLICK_VELOCITY_PX_PER_SEC && draggedFromRest > FLICK_MIN_DISTANCE_PX)
		)
	) {
		targetIdx = anchorIdx - 1;
	}

	targetIdx = Math.max(0, Math.min(props.tabs.length - 1, targetIdx));
	resetTouchTracking();

	const targetKey = props.tabs[targetIdx]?.key;
	if (targetKey && targetKey !== tab.value) {
		transitionKeepKey.value = props.tabs[anchorIdx]?.key ?? null;
		revealedKey.value = targetKey;
		internalTabChange = true;
		tab.value = targetKey;
	}
	runSpring(targetKey ? targetIdx : activeIndex.value, vx, true);
}

function onTouchCancel(): void {
	finishCancelledDrag();
}

function syncViewportSize(): void {
	const width = viewportEl.value?.clientWidth || 0;
	if (width <= 0) return;
	const prevWidth = containerWidth;
	const changed = width !== prevWidth;
	containerWidth = width;
	hasPixelTrack.value = true;
	if (!changed) return;
	if (isDragging) {
		const maxIdx = Math.max(0, props.tabs.length - 1);
		dragAnchorIndex = Math.max(0, Math.min(maxIdx, dragAnchorIndex));
		if (prevWidth > 0) {
			const scale = width / prevWidth;
			trackX = clampDragTrackX(trackX * scale, dragAnchorIndex, width);
		} else {
			trackX = -dragAnchorIndex * width;
		}
		dragStartTrackX = trackX;
		lockOriginX = samples.at(-1)?.x ?? lockOriginX;
		setTrackDom(trackX, true);
		updateVisibleTrackWindow(trackX, width);
		updateRevealedDuringDrag(trackX, dragAnchorIndex, width);
		emitHintFromTrackX(trackX, width);
	} else {
		caughtMidSpring = false;
		trackX = -activeIndex.value * width;
		dragStartTrackX = trackX;
		dragAnchorIndex = activeIndex.value;
		settleNow();
	}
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

let touchMoveBoundEl: HTMLElement | null = null;

function syncTouchMoveListener(): void {
	const shouldBind = props.enabled && props.tabs.length > 1 && viewportEl.value != null;
	const targetEl = shouldBind ? viewportEl.value : null;
	if (touchMoveBoundEl === targetEl) return;
	if (touchMoveBoundEl != null) {
		touchMoveBoundEl.removeEventListener('touchmove', onTouchMove);
		touchMoveBoundEl = null;
	}
	if (targetEl != null) {
		targetEl.addEventListener('touchmove', onTouchMove, { passive: false });
		touchMoveBoundEl = targetEl;
	}
}

watch(() => [props.enabled, props.tabs.map(t => t.key).join('\0')] as const, ([enabled, keys], [, prevKeys]) => {
	syncTouchMoveListener();
	let didClamp = false;
	if (keys !== prevKeys) {
		const width = containerWidth || viewportEl.value?.clientWidth || 0;
		if (width > 0 && hasPixelTrack.value) {
			const minTrackX = props.tabs.length > 0 ? -(props.tabs.length - 1) * width : 0;
			const clampedTrackX = Math.max(minTrackX, Math.min(0, trackX));
			if (clampedTrackX !== trackX) {
				trackX = clampedTrackX;
				setTrackDom(trackX, isTrackAnimating.value);
				didClamp = true;
			}
		}
	}
	if ((!enabled || keys !== prevKeys) && (isDragging || caughtMidSpring || startX != null)) {
		finishCancelledDrag();
		return;
	}
	if (didClamp && springFrame != null) {
		runSpring(activeIndex.value, 0, emitHintForSpring);
	}
});

onMounted(() => {
	isDeactivated = false;
	syncViewportSize();
	syncTouchMoveListener();
	if (viewportEl.value && typeof ResizeObserver !== 'undefined') {
		resizeObserver = new ResizeObserver(syncViewportSize);
		resizeObserver.observe(viewportEl.value);
	}
});

onActivated(() => {
	isDeactivated = false;
	syncViewportSize();
	for (const key of mountedKeys) {
		if (slideEls[key]) {
			restoreSlideScroll(key);
		}
	}
});

onDeactivated(() => {
	isDeactivated = true;
	isDragging = false;
	caughtMidSpring = false;
	isHorizontalSwipeSwiping.value = false;
	resetTouchTracking();
	cancelAllRestores();
	const width = containerWidth || viewportEl.value?.clientWidth || 0;
	if (width > 0) {
		hasPixelTrack.value = true;
		trackX = -activeIndex.value * width;
	}
	settleNow();
});

onUnmounted(() => {
	if (touchMoveBoundEl != null) {
		touchMoveBoundEl.removeEventListener('touchmove', onTouchMove);
		touchMoveBoundEl = null;
	}
	resizeObserver?.disconnect();
	resizeObserver = null;
	isDragging = false;
	caughtMidSpring = false;
	isHorizontalSwipeSwiping.value = false;
	resetTouchTracking();
	cancelAllRestores();
	isTrackAnimating.value = false;
	stopSpring();
	emit('swipeHint', null);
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
}

.trackAnimating {
	will-change: transform;
}

.slide {
	flex: 0 0 100%;
	width: 100%;
	height: 100%;
	min-width: 0;
	position: relative;
	overflow-x: clip;
	overflow-y: scroll;
	overscroll-behavior: contain none;
	background: var(--MI_THEME-bg);
}

.slideOffscreen {
	visibility: hidden;
	pointer-events: none;
}

.slideInner {
	box-sizing: border-box;
	min-height: 100%;
	padding-top: var(--MI-stickyTop, 0px);
	padding-bottom: var(--MI-stickyBottom, 0px);
}

.slide:has(:global(.pari-recap-cover-wrap)) {
	overflow-y: hidden;
	overscroll-behavior-y: none;
}

.slide:has(:global(.pari-recap-cover-wrap)) .slideInner {
	height: 100%;
	padding-top: 0;
	padding-bottom: 0;
}
</style>
