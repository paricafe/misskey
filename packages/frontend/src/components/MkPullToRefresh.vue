<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div ref="rootEl">
	<div v-if="isPulling" :class="$style.frame" :style="`--frame-min-height: ${frameMinHeightPx}px;`">
		<div :class="$style.frameContent">
			<MkLoading v-if="isRefreshing" :class="$style.loader" :em="true"/>
			<i v-else class="ti ti-arrow-bar-to-down" :class="[$style.icon, { [$style.refresh]: isPulledEnough }]"></i>
			<div :class="$style.text">
				<template v-if="isPulledEnough">{{ i18n.ts.releaseToRefresh }}</template>
				<template v-else-if="isRefreshing">{{ i18n.ts.refreshing }}</template>
				<template v-else>{{ i18n.ts.pullDownToRefresh }}</template>
			</div>
		</div>
	</div>

	<slot></slot>
</div>
</template>

<script lang="ts" setup>
import { onMounted, onUnmounted, ref, useTemplateRef } from 'vue';
import { getScrollContainer } from '@@/js/scroll.js';
import { markActionInteraction } from '@@/js/telemetry/index.js';
import { i18n } from '@/i18n.js';
import { isHorizontalSwipeSwiping } from '@/utility/touch.js';
import { haptic } from '@/utility/haptic.js';

const SCROLL_STOP = 10;
const MAX_PULL_DISTANCE = Infinity;
const FIRE_THRESHOLD = 200;
const RELEASE_TRANSITION_DURATION = 200;
const PULL_BRAKE_BASE = 1.5;
const PULL_BRAKE_FACTOR = 170;

const isPulling = ref(false);
const isPulledEnough = ref(false);
const isRefreshing = ref(false);
const frameMinHeightPx = ref(0);
let pullDistance = 0;

function setPullDistance(next: number): void {
	pullDistance = next;
	const nextFrameHeight = next <= 0
		? 0
		: Math.round(next / (PULL_BRAKE_BASE + (next / PULL_BRAKE_FACTOR)));
	if (frameMinHeightPx.value !== nextFrameHeight) {
		frameMinHeightPx.value = nextFrameHeight;
	}
}

let startScreenY: number | null = null;
let releaseRafId: number | null = null;
let resolveReleaseRaf: ((completed: boolean) => void) | null = null;
let isUnmounted = false;
let mouseDragActive = false;
let touchDragActive = false;
let dragEngaged = false;

const rootEl = useTemplateRef('rootEl');
let attachedRootEl: HTMLElement | null = null;
let scrollEl: HTMLElement | null = null;

const props = withDefaults(defineProps<{
	refresher: () => Promise<void>;
}>(), {
	refresher: () => Promise.resolve(),
});

const emit = defineEmits<{
	(ev: 'refresh'): void;
}>();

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
	scrollEl.style.overscrollBehavior = 'contain none';
}

function unlockDownScroll() {
	if (scrollEl == null) return;
	scrollEl.style.touchAction = '';
	scrollEl.style.overscrollBehavior = 'contain none';
}

function clearScrollLockStyles() {
	if (scrollEl == null) return;
	scrollEl.style.touchAction = '';
	scrollEl.style.overscrollBehavior = '';
	scrollEl = null;
}

function cancelReleaseRaf(): void {
	if (releaseRafId != null) {
		window.cancelAnimationFrame(releaseRafId);
		releaseRafId = null;
	}
	if (resolveReleaseRaf != null) {
		const resolve = resolveReleaseRaf;
		resolveReleaseRaf = null;
		resolve(false);
	}
}

function handleMouseEnd(): void {
	stopMouseDrag();
	dragEngaged = false;
	onPullRelease();
}

function stopMouseDrag(): void {
	if (!mouseDragActive) return;
	mouseDragActive = false;
	window.removeEventListener('mousemove', moving);
	window.removeEventListener('mouseup', handleMouseEnd);
}

function handleTouchEnd(): void {
	stopTouchDrag();
	if (!dragEngaged && (releaseRafId != null || pullDistance === 0)) {
		startScreenY = null;
		return;
	}
	dragEngaged = false;
	onPullRelease();
}

function handleTouchCancel(): void {
	stopTouchDrag();
	startScreenY = null;
	if (!dragEngaged && (releaseRafId != null || pullDistance === 0)) {
		return;
	}
	dragEngaged = false;
	isPulledEnough.value = false;
	void closeContent().then((completed) => {
		if (completed) {
			isPulling.value = false;
		}
	});
}

function stopTouchDrag(): void {
	if (!touchDragActive) return;
	touchDragActive = false;
	window.removeEventListener('touchmove', moving);
	window.removeEventListener('touchend', handleTouchEnd);
	window.removeEventListener('touchcancel', handleTouchCancel);
}

function moveStartByMouse(event: MouseEvent) {
	if (event.button !== 1) return;
	if (isRefreshing.value || scrollEl == null) return;

	const scrollPos = scrollEl.scrollTop;
	if (scrollPos !== 0) {
		unlockDownScroll();
		return;
	}

	lockDownScroll();

	event.preventDefault();

	stopMouseDrag();
	cancelReleaseRaf();
	startScreenY = getScreenY(event) - pullDistance;
	dragEngaged = true;

	mouseDragActive = true;
	window.addEventListener('mousemove', moving, { passive: true });
	window.addEventListener('mouseup', handleMouseEnd, { passive: true });
}

function moveStartByTouch(event: TouchEvent) {
	if (isRefreshing.value || scrollEl == null) return;

	const scrollPos = scrollEl.scrollTop;
	if (scrollPos !== 0) {
		unlockDownScroll();
		return;
	}

	lockDownScroll();

	stopTouchDrag();
	startScreenY = getScreenY(event);
	dragEngaged = false;

	touchDragActive = true;
	window.addEventListener('touchmove', moving, { passive: true });
	window.addEventListener('touchend', handleTouchEnd, { passive: true });
	window.addEventListener('touchcancel', handleTouchCancel, { passive: true });
}

function moveBySystem(to: number): Promise<boolean> {
	cancelReleaseRaf();
	return new Promise(r => {
		const startHeight = pullDistance;
		const overHeight = pullDistance - to;
		if (overHeight < 1) {
			setPullDistance(to);
			r(true);
			return;
		}
		resolveReleaseRaf = r;
		const startTime = performance.now();
		const step = (now: number) => {
			const time = now - startTime;
			if (time >= RELEASE_TRANSITION_DURATION) {
				releaseRafId = null;
				resolveReleaseRaf = null;
				setPullDistance(to);
				r(true);
				return;
			}
			const nextHeight = startHeight - (overHeight / RELEASE_TRANSITION_DURATION) * time;
			if (pullDistance >= nextHeight) {
				setPullDistance(nextHeight);
			}
			releaseRafId = window.requestAnimationFrame(step);
		};
		releaseRafId = window.requestAnimationFrame(step);
	});
}

async function fixOverContent(): Promise<boolean> {
	if (pullDistance > FIRE_THRESHOLD) {
		return await moveBySystem(FIRE_THRESHOLD);
	}
	return true;
}

async function closeContent(): Promise<boolean> {
	if (pullDistance > 0) {
		return await moveBySystem(0);
	}
	return true;
}

function onPullRelease() {
	startScreenY = null;
	if (isPulledEnough.value) {
		isPulledEnough.value = false;
		isRefreshing.value = true;
		void fixOverContent().then((completed) => {
			if (!completed || isUnmounted) return;
			markActionInteraction('pull_refresh');
			emit('refresh');
			return Promise.resolve().then(() => props.refresher());
		}).catch((err) => {
			console.error(err);
		}).finally(() => {
			if (isUnmounted) {
				isPulling.value = false;
				isRefreshing.value = false;
				return;
			}
			refreshFinished();
		});
	} else {
		void closeContent().then((completed) => {
			if (completed) {
				isPulling.value = false;
			}
		});
	}
}

function toggleScrollLockOnTouchEnd() {
	if (scrollEl == null) return;
	const scrollPos = scrollEl.scrollTop;
	if (scrollPos === 0) {
		lockDownScroll();
	} else {
		unlockDownScroll();
	}
}

function moving(event: MouseEvent | TouchEvent) {
	if ((scrollEl?.scrollTop ?? 0) > SCROLL_STOP + pullDistance || isHorizontalSwipeSwiping.value) {
		stopMouseDrag();
		stopTouchDrag();
		if (!dragEngaged && (releaseRafId != null || pullDistance === 0)) {
			startScreenY = null;
			return;
		}
		dragEngaged = false;
		setPullDistance(0);
		isPulledEnough.value = false;
		onPullRelease();
		return;
	}

	if (startScreenY === null) {
		startScreenY = getScreenY(event);
	}
	const moveScreenY = getScreenY(event);

	if (!dragEngaged) {
		const rawDelta = moveScreenY - startScreenY;
		if (rawDelta <= 0) return;
		cancelReleaseRaf();
		startScreenY -= pullDistance;
		dragEngaged = true;
	}

	const moveHeight = moveScreenY - startScreenY!;
	const clamped = Math.min(Math.max(moveHeight, 0), MAX_PULL_DISTANCE);
	if (clamped > 0 && !isPulling.value) {
		isPulling.value = true;
	}
	if (!isPulling.value) return;
	setPullDistance(clamped);

	isPulledEnough.value = pullDistance >= FIRE_THRESHOLD;

	if (isPulledEnough.value) haptic();
}

function refreshFinished() {
	void closeContent().finally(() => {
		isPulling.value = false;
		isRefreshing.value = false;
	});
}

onMounted(() => {
	isUnmounted = false;
	if (rootEl.value == null) return;
	attachedRootEl = rootEl.value;
	scrollEl = getScrollContainer(attachedRootEl);
	lockDownScroll();
	attachedRootEl.addEventListener('mousedown', moveStartByMouse, { passive: false });
	attachedRootEl.addEventListener('touchstart', moveStartByTouch, { passive: true });
	attachedRootEl.addEventListener('touchend', toggleScrollLockOnTouchEnd, { passive: true });
	attachedRootEl.addEventListener('touchcancel', toggleScrollLockOnTouchEnd, { passive: true });
});

onUnmounted(() => {
	isUnmounted = true;
	stopMouseDrag();
	stopTouchDrag();
	cancelReleaseRaf();
	clearScrollLockStyles();
	if (attachedRootEl) {
		attachedRootEl.removeEventListener('mousedown', moveStartByMouse);
		attachedRootEl.removeEventListener('touchstart', moveStartByTouch);
		attachedRootEl.removeEventListener('touchend', toggleScrollLockOnTouchEnd);
		attachedRootEl.removeEventListener('touchcancel', toggleScrollLockOnTouchEnd);
		attachedRootEl = null;
	}
});
</script>

<style lang="scss" module>
.frame {
	position: relative;
	overflow: clip;

	width: 100%;
	min-height: var(--frame-min-height, 0px);

	mask-image: linear-gradient(90deg, #000 0%, #000 80%, transparent);
	-webkit-mask-image: -webkit-linear-gradient(90deg, #000 0%, #000 80%, transparent);

	pointer-events: none;
}

.frameContent {
	position: absolute;
	bottom: 0;
	width: 100%;
	margin: 5px 0;
	display: flex;
	flex-direction: column;
	align-items: center;

	> .icon, > .loader {
		margin: 6px 0;
	}

	> .icon {
		transition: transform var(--MI-dur-normal) var(--MI-ease-out);

		&.refresh {
			transform: rotate(180deg);
		}
	}

	> .text {
		margin: 5px 0;
		font-size: 90%;
	}
}
</style>
