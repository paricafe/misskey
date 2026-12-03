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
import { prefersReducedMotion } from '@@/js/config.js';
import { getScrollContainer } from '@@/js/scroll.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';
import { mainRouter } from '@/router.js';
import { isHorizontalSwipeSwiping } from '@/utility/touch.js';
import { haptic } from '@/utility/haptic.js';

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

let startScreenY: number | null = null;
let animRafId: number | null = null;
let animGeneration = 0;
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

function lockDownScroll() {
	if (scrollEl == null) return;
	scrollEl.style.touchAction = 'pan-x pan-down pinch-zoom';
	scrollEl.style.overscrollBehavior = 'auto none';
}

function unlockDownScroll() {
	if (scrollEl == null) return;
	scrollEl.style.touchAction = 'auto';
	scrollEl.style.overscrollBehavior = 'auto contain';
}

function cancelAnimation() {
	animGeneration++;
	if (animRafId != null) {
		window.cancelAnimationFrame(animRafId);
		animRafId = null;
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
	if (isRefreshing.value || !scrollEl) return;

	if (scrollEl.scrollTop !== 0) {
		unlockDownScroll();
		return;
	}

	cancelAnimation();
	clearActiveGesture();
	lockDownScroll();

	isPulling.value = true;
	isPulledEnough.value = false;
	startScreenY = getScreenY(event);
	pullDistance.value = 0;

	const finish = () => {
		clearActiveGesture();
		onPullRelease();
	};
	window.addEventListener('touchmove', moving, { passive: true });
	window.addEventListener('touchend', finish, { passive: true, once: true });
	window.addEventListener('touchcancel', finish, { passive: true, once: true });
	activeGestureCleanup = () => {
		window.removeEventListener('touchmove', moving);
		window.removeEventListener('touchend', finish);
		window.removeEventListener('touchcancel', finish);
	};
}

function moveBySystem(to: number): Promise<void> {
	cancelAnimation();
	const startHeight = pullDistance.value;
	const overHeight = startHeight - to;
	if (overHeight < 1 || !prefer.s.animation || prefersReducedMotion) {
		pullDistance.value = to;
		return Promise.resolve();
	}
	const token = ++animGeneration;
	return new Promise((resolve) => {
		const startTime = performance.now();
		const step = (now: number) => {
			if (token !== animGeneration) {
				resolve();
				return;
			}
			const elapsed = now - startTime;
			const t = Math.min(1, elapsed / RELEASE_TRANSITION_DURATION);
			const eased = 1 - (1 - t) ** 3;
			pullDistance.value = startHeight - overHeight * eased;
			if (t >= 1) {
				animRafId = null;
				pullDistance.value = to;
				resolve();
				return;
			}
			animRafId = window.requestAnimationFrame(step);
		};
		animRafId = window.requestAnimationFrame(step);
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
	startScreenY = null;
	isPulledEnough.value = false;
	isRefreshing.value = false;
	isPulling.value = false;
	pullDistance.value = 0;
	unlockDownScroll();
}

function onPullRelease() {
	clearActiveGesture();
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
	if (!scrollEl) return;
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
