<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div ref="rootEl" :class="isPulling ? $style.isPulling : null">
	<div
		v-if="isPulling"
		:class="$style.frame"
		role="status"
		:aria-label="frameAriaLabel"
		:style="`--frame-min-height: ${frameHeightPx}px;`"
	>
		<div :class="$style.frameContent">
			<MkLoading v-if="isRefreshing" :class="$style.loader" :em="true"/>
			<i
				v-else
				class="ti ti-arrow-bar-to-down"
				:class="[$style.icon, { [$style.refresh]: isPulledEnough }]"
				:style="iconStyle"
				aria-hidden="true"
			></i>
		</div>
	</div>

	<slot></slot>
</div>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from 'vue';
import { getScrollContainer } from '@@/js/scroll.js';
import { i18n } from '@/i18n.js';
import { mainRouter } from '@/router.js';
import { isHorizontalSwipeSwiping } from '@/utility/touch.js';
import { haptic } from '@/utility/haptic.js';
import {
	easeOutCubic,
	hasScrolledNestedContainer,
	isPtrBlockedByOverlay,
	readPtrTouchPoint,
	runPakkiTween,
	shouldAnimatePakki,
} from '@/utility/pakki-motion.js';
import type { PakkiMotionHandle } from '@/utility/pakki-motion.js';

const SCROLL_STOP = 10;
const MAX_PULL_DISTANCE = Infinity;
const FIRE_THRESHOLD = 200;
const RELEASE_TRANSITION_DURATION = 220;
const PULL_BRAKE_BASE = 1.5;
const PULL_BRAKE_FACTOR = 170;

const isPulling = ref(false);
const isPulledEnough = ref(false);
const isRefreshing = ref(false);
const pullDistance = ref(0);

type PtrTouchPhase = 'idle' | 'watching' | 'ready' | 'pulling';

let ptrPhase: PtrTouchPhase = 'idle';
let activeTouchId: number | null = null;
let startScreenY: number | null = null;
let touchStartX = 0;
let lastTouchY = 0;
let pullAnchorY = 0;
let activePullMotion: PakkiMotionHandle | null = null;
let pendingResolve: (() => void) | null = null;
let activeGestureCleanup: (() => void) | null = null;

const rootEl = useTemplateRef('rootEl');
let scrollEl: HTMLElement | null = null;

const props = withDefaults(defineProps<{
	refresher: () => Promise<void>;
}>(), {
	refresher: () => Promise.resolve(),
});

const emit = defineEmits<{
	(ev: 'refresh'): void;
}>();

const frameAriaLabel = computed(() => (
	isPulledEnough.value
		? i18n.ts.releaseToRefresh
		: isRefreshing.value
			? i18n.ts.refreshing
			: i18n.ts.pullDownToRefresh
));

const frameHeightPx = computed(() => Math.round(pullDistance.value / (PULL_BRAKE_BASE + (pullDistance.value / PULL_BRAKE_FACTOR))));
const pullProgress = computed(() => Math.max(0, Math.min(1, pullDistance.value / FIRE_THRESHOLD)));
const iconStyle = computed(() => {
	const p = pullProgress.value;
	const scale = (0.76 + 0.24 * p).toFixed(3);
	const rotate = isPulledEnough.value ? '180deg' : '0deg';
	return {
		opacity: (0.28 + 0.72 * p).toFixed(3),
		transform: `scale(${scale}) rotate(${rotate})`,
	};
});

function getScreenY(event: TouchEvent | MouseEvent | PointerEvent): number {
	if (('touches' in event) && event.touches[0] && event.touches[0].screenY != null) {
		return event.touches[0].screenY;
	} else if ('screenY' in event) {
		return event.screenY;
	} else {
		return 0;
	}
}

function isPakkiUiActive(): boolean {
	return typeof window !== 'undefined'
		&& (window.document.body?.dataset.ui === 'pakki' || window.document.documentElement.dataset.ui === 'pakki');
}

function lockDownScroll() {
	if (scrollEl == null || isPakkiUiActive()) return;
	scrollEl.style.touchAction = 'pan-x pan-down pinch-zoom';
	scrollEl.style.overscrollBehavior = 'auto none';
}

function unlockDownScroll() {
	if (scrollEl == null || isPakkiUiActive()) return;
	scrollEl.style.touchAction = 'auto';
	scrollEl.style.overscrollBehavior = 'auto contain';
}

function cancelAnimation() {
	if (activePullMotion) {
		activePullMotion.cancel();
		activePullMotion = null;
	}
	if (pendingResolve) {
		const done = pendingResolve;
		pendingResolve = null;
		done();
	}
}

function clearActiveGesture() {
	activeGestureCleanup?.();
	activeGestureCleanup = null;
}

function moveStartByMouse(event: MouseEvent) {
	if (event.button !== 1) return;
	if (isRefreshing.value || !scrollEl) return;

	if (scrollEl.scrollTop !== 0) {
		unlockDownScroll();
		return;
	}

	cancelAnimation();
	clearActiveGesture();
	lockDownScroll();
	event.preventDefault();

	isPulling.value = true;
	isPulledEnough.value = false;
	startScreenY = getScreenY(event);
	pullDistance.value = 0;

	const finish = () => {
		clearActiveGesture();
		onPullRelease();
	};
	window.addEventListener('mousemove', moving, { passive: true });
	window.addEventListener('mouseup', finish, { passive: true, once: true });
	activeGestureCleanup = () => {
		window.removeEventListener('mousemove', moving);
		window.removeEventListener('mouseup', finish);
	};
}

function moveStartByTouch(event: TouchEvent) {
	if (isRefreshing.value || !scrollEl || event.touches.length !== 1) return;
	if (isHorizontalSwipeSwiping.value || isPtrBlockedByOverlay(event.target)) return;
	scrollEl = (rootEl.value ? getScrollContainer(rootEl.value) : null) ?? scrollEl;
	if (!scrollEl || hasScrolledNestedContainer(event.target, scrollEl)) return;

	const touch = event.touches[0]!;
	const pt = readPtrTouchPoint(touch);
	cancelAnimation();
	clearActiveGesture();
	lockDownScroll();

	ptrPhase = scrollEl.scrollTop <= 1 ? 'ready' : 'watching';
	activeTouchId = touch.identifier ?? null;
	touchStartX = pt.x;
	startScreenY = pt.y;
	lastTouchY = pt.y;
	pullAnchorY = pt.y;

	const finish = () => {
		clearActiveGesture();
		const wasPulling = ptrPhase === 'pulling';
		ptrPhase = 'idle';
		activeTouchId = null;
		if (wasPulling) {
			onPullRelease();
		} else {
			startScreenY = null;
			toggleScrollLockOnTouchEnd();
		}
	};
	const cancel = () => {
		clearActiveGesture();
		const wasPulling = ptrPhase === 'pulling';
		ptrPhase = 'idle';
		activeTouchId = null;
		if (wasPulling) {
			pullDistance.value = 0;
			isPulledEnough.value = false;
			onPullRelease();
		} else {
			startScreenY = null;
		}
	};
	window.addEventListener('touchmove', onTouchMove, { passive: false });
	window.addEventListener('touchend', finish, { passive: true, once: true });
	window.addEventListener('touchcancel', cancel, { passive: true, once: true });
	activeGestureCleanup = () => {
		window.removeEventListener('touchmove', onTouchMove);
		window.removeEventListener('touchend', finish);
		window.removeEventListener('touchcancel', cancel);
	};
}

function moveBySystem(to: number): Promise<void> {
	cancelAnimation();
	const startHeight = pullDistance.value;
	if (startHeight - to < 1 || !shouldAnimatePakki()) {
		pullDistance.value = to;
		return Promise.resolve();
	}
	return new Promise((resolve) => {
		pendingResolve = resolve;
		activePullMotion = runPakkiTween({
			durationMs: RELEASE_TRANSITION_DURATION,
			from: startHeight,
			to,
			easing: easeOutCubic,
			onUpdate: (nextDist) => {
				pullDistance.value = nextDist;
			},
			onComplete: () => {
				activePullMotion = null;
				pullDistance.value = to;
				if (pendingResolve === resolve) {
					pendingResolve = null;
				}
				resolve();
			},
		});
	});
}

async function fixOverContent() {
	if (pullDistance.value > FIRE_THRESHOLD) {
		await moveBySystem(FIRE_THRESHOLD);
	}
}

async function closeContent() {
	if (pullDistance.value > 0) {
		await moveBySystem(0);
	}
}

function resetImmediately() {
	clearActiveGesture();
	cancelAnimation();
	ptrPhase = 'idle';
	activeTouchId = null;
	startScreenY = null;
	isPulledEnough.value = false;
	isRefreshing.value = false;
	isPulling.value = false;
	pullDistance.value = 0;
	unlockDownScroll();
}

function onPullRelease() {
	clearActiveGesture();
	ptrPhase = 'idle';
	activeTouchId = null;
	startScreenY = null;
	if (isPulledEnough.value) {
		isPulledEnough.value = false;
		isRefreshing.value = true;
		fixOverContent().then(() => {
			if (!isRefreshing.value) return;
			emit('refresh');
			props.refresher().finally(() => {
				refreshFinished();
			});
		});
	} else {
		closeContent().then(() => {
			if (!isRefreshing.value) {
				isPulling.value = false;
			}
		});
	}
}

function toggleScrollLockOnTouchEnd() {
	if (!scrollEl || isPakkiUiActive()) return;
	if (scrollEl.scrollTop === 0) {
		lockDownScroll();
	} else {
		unlockDownScroll();
	}
}

function moving(event: MouseEvent | TouchEvent) {
	if ((scrollEl?.scrollTop ?? 0) > SCROLL_STOP + pullDistance.value || isHorizontalSwipeSwiping.value) {
		pullDistance.value = 0;
		isPulledEnough.value = false;
		onPullRelease();
		return;
	}

	if (startScreenY === null) {
		startScreenY = getScreenY(event);
	}
	const moveScreenY = getScreenY(event);

	const moveHeight = moveScreenY - startScreenY;
	pullDistance.value = Math.min(Math.max(moveHeight, 0), MAX_PULL_DISTANCE);

	const wasEnough = isPulledEnough.value;
	isPulledEnough.value = pullDistance.value >= FIRE_THRESHOLD;

	if (!wasEnough && isPulledEnough.value) haptic();
}

function onTouchMove(ev: TouchEvent) {
	if (ptrPhase === 'idle' || !scrollEl) return;
	if (ev.touches.length !== 1 || isHorizontalSwipeSwiping.value || isPtrBlockedByOverlay(ev.target)) {
		pullDistance.value = 0;
		isPulledEnough.value = false;
		if (ptrPhase === 'pulling') {
			onPullRelease();
		} else {
			clearActiveGesture();
			ptrPhase = 'idle';
			activeTouchId = null;
		}
		return;
	}

	const touches = Array.from(ev.touches);
	const touch = activeTouchId != null
		? (touches.find((t) => t.identifier === activeTouchId) ?? touches[0])
		: touches[0];
	if (!touch) return;

	const pt = readPtrTouchPoint(touch);
	const stepDy = pt.y - lastTouchY;
	lastTouchY = pt.y;

	if (ptrPhase !== 'pulling') {
		const totalDx = Math.abs(pt.x - touchStartX);
		const totalDy = Math.abs(pt.y - (startScreenY ?? pt.y));
		if (totalDx > 10 && totalDx > totalDy * 1.15) {
			clearActiveGesture();
			ptrPhase = 'idle';
			activeTouchId = null;
			return;
		}
	}

	scrollEl = (rootEl.value ? getScrollContainer(rootEl.value) : null) ?? scrollEl;
	if (!scrollEl) return;
	const scrollTop = scrollEl.scrollTop;

	if (ptrPhase === 'watching') {
		if (hasScrolledNestedContainer(ev.target, scrollEl)) return;
		if (scrollTop <= 1 && stepDy > 0) {
			ptrPhase = 'ready';
			pullAnchorY = pt.y;
			if (ev.cancelable) ev.preventDefault();
		}
		return;
	}

	if (ptrPhase === 'ready') {
		if (scrollTop > 2) {
			ptrPhase = 'watching';
			return;
		}
		const rawPull = pt.y - pullAnchorY;
		if (rawPull < -4) {
			ptrPhase = 'watching';
			return;
		}
		if (rawPull <= 0) return;
		cancelAnimation();
		lockDownScroll();
		ptrPhase = 'pulling';
		isPulling.value = true;
	}

	if (ptrPhase === 'pulling') {
		if (scrollTop > SCROLL_STOP + pullDistance.value) {
			pullDistance.value = 0;
			isPulledEnough.value = false;
			ptrPhase = 'watching';
			onPullRelease();
			return;
		}
		const rawPull = pt.y - pullAnchorY;
		if (rawPull <= 0) {
			pullDistance.value = 0;
			isPulledEnough.value = false;
			isPulling.value = false;
			ptrPhase = scrollTop <= 1 ? 'ready' : 'watching';
			return;
		}
		if (ev.cancelable) ev.preventDefault();
		const moveHeight = Math.min(rawPull, MAX_PULL_DISTANCE);
		pullDistance.value = moveHeight;
		const wasEnough = isPulledEnough.value;
		isPulledEnough.value = moveHeight >= FIRE_THRESHOLD;
		if (!wasEnough && isPulledEnough.value) haptic();
	}
}

function refreshFinished() {
	closeContent().then(() => {
		isPulling.value = false;
		isRefreshing.value = false;
	});
}

onMounted(() => {
	if (rootEl.value == null) return;
	scrollEl = getScrollContainer(rootEl.value);
	lockDownScroll();
	rootEl.value.addEventListener('mousedown', moveStartByMouse, { passive: false });
	rootEl.value.addEventListener('touchstart', moveStartByTouch, { passive: true });
	rootEl.value.addEventListener('touchend', toggleScrollLockOnTouchEnd, { passive: true });
	mainRouter.on('change', resetImmediately);
});

onUnmounted(() => {
	mainRouter.off('change', resetImmediately);
	resetImmediately();
	if (rootEl.value) rootEl.value.removeEventListener('mousedown', moveStartByMouse);
	if (rootEl.value) rootEl.value.removeEventListener('touchstart', moveStartByTouch);
	if (rootEl.value) rootEl.value.removeEventListener('touchend', toggleScrollLockOnTouchEnd);
});
</script>

<style lang="scss" module>
.isPulling {
	will-change: contents;
}

.frame {
	position: relative;
	overflow: clip;

	width: 100%;
	min-height: var(--frame-min-height, 0px);

	pointer-events: none;
}

.frameContent {
	position: absolute;
	bottom: 0;
	width: 100%;
	margin: 4px 0;
	display: flex;
	align-items: center;
	justify-content: center;

	> .icon, > .loader {
		margin: 8px 0;
	}

	> .icon {
		font-size: 1.15em;
		transition: transform 200ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease;

		&.refresh {
			color: var(--MI_THEME-accent);
		}
	}
}
</style>
