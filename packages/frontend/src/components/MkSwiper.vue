<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div
	ref="rootEl"
	:class="[$style.transitionRoot, { [$style.enableAnimation]: shouldAnimate }]"
	@touchstart.passive="touchStart"
	@touchmove.passive="touchMove"
	@touchend.passive="touchEnd"
	@touchcancel.passive="touchCancel"
>
	<Transition
		:class="[$style.transitionChildren, { [$style.swiping]: isSwipingForClass }]"
		:enterActiveClass="$style.swipeAnimation_enterActive"
		:leaveActiveClass="$style.swipeAnimation_leaveActive"
		:enterFromClass="transitionName === 'swipeAnimationLeft' ? $style.swipeAnimationLeft_enterFrom : $style.swipeAnimationRight_enterFrom"
		:leaveToClass="transitionName === 'swipeAnimationLeft' ? $style.swipeAnimationLeft_leaveTo : $style.swipeAnimationRight_leaveTo"
		:style="`--swipe: ${pullDistance}px;`"
	>
		<div :key="tabModel">
			<slot></slot>
		</div>
	</Transition>
</div>
</template>
<script lang="ts" setup>
import { ref, useTemplateRef, computed, nextTick, onUnmounted, watch } from 'vue';
import { ui } from '@@/js/config.js';
import type { Tab } from '@/components/global/MkPageHeader.tabs.vue';
import { isHorizontalSwipeSwiping as isSwiping } from '@/utility/touch.js';
import { prefer } from '@/preferences.js';
import { getCurrentUiMode, isPakkiUiMode } from '@/ui/ui-modes.js';

const PAKKI_LEFT_EDGE_SWIPE_PX = 28;
const isPakkiUi = isPakkiUiMode(ui) || getCurrentUiMode(ui) === 'pakki';

const rootEl = useTemplateRef('rootEl');

const tabModel = defineModel<string>('tab');

const props = defineProps<{
	tabs: Tab[];
	allowOverswipeStart?: boolean;
	liveOverswipeStart?: boolean;
}>();

const emit = defineEmits<{
	(ev: 'swiped', newKey: string, direction: 'left' | 'right'): void;
	(ev: 'overswipeStart'): void;
	(ev: 'overswipeMove', payload: { deltaX: number }): void;
	(ev: 'overswipeEnd', payload: { deltaX: number; velocityX: number; canceled: boolean }): void;
}>();

const shouldAnimate = computed(() => prefer.r.enableHorizontalSwipe.value || Boolean(props.allowOverswipeStart) || prefer.r.animation.value);

const MIN_SWIPE_DISTANCE = 20;

const SWIPE_DISTANCE_THRESHOLD = 70;

const MAX_SWIPE_DISTANCE = 120;

const OVERSWIPE_MAX_PULL = 72;

const SWIPE_DIRECTION_ANGLE_THRESHOLD = 50;

let startScreenX: number | null = null;
let startScreenY: number | null = null;
let lastScreenX: number | null = null;
let lastMoveTime = 0;
let lastVelocityX = 0;

const currentTabIndex = computed(() => props.tabs.findIndex(tab => tab.key === tabModel.value));
const canSwipeTabs = () => prefer.r.enableHorizontalSwipe.value && props.tabs.length > 1;
const canTrackSwipe = () => canSwipeTabs() || Boolean(props.allowOverswipeStart);
const isAtStartEdge = () => currentTabIndex.value <= 0 || Boolean(props.tabs[currentTabIndex.value - 1]?.onClick);
const isAtEndEdge = () => currentTabIndex.value === -1 || currentTabIndex.value >= props.tabs.length - 1 || Boolean(props.tabs[currentTabIndex.value + 1]?.onClick);

const pullDistance = ref(0);
const isSwipingForClass = ref(false);
let swipeAborted = false;
let blockedByInnerScroll = false;
let overswipeEngaged = false;
let swipeDirectionLocked: 'horizontal' | 'vertical' | null = null;

function touchStart(event: TouchEvent) {
	if (!canTrackSwipe()) return;

	if (event.touches.length !== 1) return;

	if (isPakkiUi && event.touches[0].clientX <= PAKKI_LEFT_EDGE_SWIPE_PX) return;

	blockedByInnerScroll = hasSomethingToDoWithXSwipe(event.target as HTMLElement);
	if (blockedByInnerScroll) return;

	startScreenX = event.touches[0].screenX;
	startScreenY = event.touches[0].screenY;
	lastScreenX = startScreenX;
	lastMoveTime = Date.now();
	lastVelocityX = 0;
	overswipeEngaged = false;
	swipeDirectionLocked = null;
}

function touchMove(event: TouchEvent) {
	if (!canTrackSwipe()) return;

	if (event.touches.length !== 1) return;

	if (startScreenX == null || startScreenY == null) return;

	if (swipeAborted || blockedByInnerScroll) return;

	const currentScreenX = event.touches[0].screenX;
	let distanceX = currentScreenX - startScreenX;
	let distanceY = event.touches[0].screenY - startScreenY;

	if (!swipeDirectionLocked) {
		const angle = Math.abs(Math.atan2(distanceY, distanceX) * (180 / Math.PI));
		if (angle > 90 - SWIPE_DIRECTION_ANGLE_THRESHOLD && angle < 90 + SWIPE_DIRECTION_ANGLE_THRESHOLD) {
			swipeDirectionLocked = 'vertical';
		} else {
			swipeDirectionLocked = 'horizontal';
		}
	}

	if (swipeDirectionLocked === 'vertical') {
		swipeAborted = true;
		if (overswipeEngaged) {
			emit('overswipeEnd', { deltaX: 0, velocityX: 0, canceled: true });
			overswipeEngaged = false;
		}
		pullDistance.value = 0;
		isSwiping.value = false;
		window.setTimeout(() => {
			isSwipingForClass.value = false;
		}, 400);
		return;
	}

	const now = Date.now();
	const dt = now - lastMoveTime;
	if (dt > 0 && lastScreenX != null) {
		lastVelocityX = (currentScreenX - lastScreenX) / dt;
	}
	lastScreenX = currentScreenX;
	lastMoveTime = now;

	const tabsEnabled = canSwipeTabs();
	const atStart = isAtStartEdge();
	const isLiveOverswipe = Boolean(props.liveOverswipeStart && props.allowOverswipeStart)
		&& (overswipeEngaged || (distanceX > 0 && (!tabsEnabled || atStart)));

	if (isLiveOverswipe) {
		if (!overswipeEngaged && distanceX < 8) return;
		overswipeEngaged = true;
		isSwiping.value = true;
		pullDistance.value = 0;
		emit('overswipeMove', { deltaX: Math.max(0, distanceX) });
		return;
	}

	if (Math.abs(distanceX) < MIN_SWIPE_DISTANCE) return;

	const atEnd = isAtEndEdge();

	if (!tabsEnabled) {
		if (!props.allowOverswipeStart) return;
		distanceX = Math.max(distanceX, 0);
	} else {
		if (atStart && !props.allowOverswipeStart) {
			distanceX = Math.min(distanceX, 0);
		}
		if (atEnd) {
			distanceX = Math.max(distanceX, 0);
		}
	}
	if (distanceX === 0) return;

	const isStartOverswipe = distanceX > 0 && (!tabsEnabled || atStart) && Boolean(props.allowOverswipeStart);
	const visualPull = isStartOverswipe
		? Math.min(distanceX * 0.45, OVERSWIPE_MAX_PULL)
		: Math.sign(distanceX) * Math.min(Math.abs(distanceX), MAX_SWIPE_DISTANCE);

	isSwiping.value = true;
	isSwipingForClass.value = true;
	nextTick(() => {
		if (Math.abs(visualPull - pullDistance.value) < 1.5) return;
		pullDistance.value = visualPull;
	});
}

function resetTouchState() {
	startScreenX = null;
	startScreenY = null;
	lastScreenX = null;
	lastMoveTime = 0;
	lastVelocityX = 0;
	overswipeEngaged = false;
	blockedByInnerScroll = false;
	pullDistance.value = 0;
	isSwiping.value = false;
	window.setTimeout(() => {
		isSwipingForClass.value = false;
	}, 400);
	swipeDirectionLocked = null;
}

function touchCancel() {
	swipeAborted = false;
	if (overswipeEngaged) {
		emit('overswipeEnd', { deltaX: 0, velocityX: 0, canceled: true });
	}
	resetTouchState();
}

function touchEnd(event: TouchEvent) {
	if (swipeAborted) {
		swipeAborted = false;
		if (overswipeEngaged) {
			emit('overswipeEnd', { deltaX: 0, velocityX: 0, canceled: true });
		}
		resetTouchState();
		return;
	}

	if (!canTrackSwipe()) return;

	if (event.touches.length !== 0) return;

	if (startScreenX == null) return;

	if (overswipeEngaged) {
		const finalX = event.changedTouches[0]?.screenX ?? startScreenX;
		const deltaX = Math.max(0, finalX - startScreenX);
		const velocityX = Date.now() - lastMoveTime > 120 ? 0 : lastVelocityX;
		emit('overswipeEnd', { deltaX, velocityX, canceled: false });
		resetTouchState();
		return;
	}

	if (!isSwiping.value) {
		startScreenX = null;
		startScreenY = null;
		return;
	}

	if (blockedByInnerScroll) {
		resetTouchState();
		return;
	}

	const distance = event.changedTouches[0].screenX - startScreenX;
	const tabsEnabled = canSwipeTabs();
	const atStart = isAtStartEdge();

	if (Math.abs(distance) > SWIPE_DISTANCE_THRESHOLD) {
		if (distance > 0) {
			if (tabsEnabled && currentTabIndex.value > 0 && props.tabs[currentTabIndex.value - 1] && !props.tabs[currentTabIndex.value - 1].onClick) {
				tabModel.value = props.tabs[currentTabIndex.value - 1].key;
				emit('swiped', props.tabs[currentTabIndex.value - 1].key, 'right');
			} else if (props.allowOverswipeStart && (!tabsEnabled || atStart)) {
				emit('overswipeStart');
			}
		} else if (tabsEnabled) {
			if (props.tabs[currentTabIndex.value + 1] && !props.tabs[currentTabIndex.value + 1].onClick) {
				tabModel.value = props.tabs[currentTabIndex.value + 1].key;
				emit('swiped', props.tabs[currentTabIndex.value + 1].key, 'left');
			}
		}
	}

	resetTouchState();
}

function hasSomethingToDoWithXSwipe(el: HTMLElement) {
	if (['INPUT', 'TEXTAREA'].includes(el.tagName)) return true;
	if (el.isContentEditable) return true;
	if (el.scrollWidth > el.clientWidth) return true;

	const style = window.getComputedStyle(el);
	if (['absolute', 'fixed', 'sticky'].includes(style.position)) return true;
	if (['scroll', 'auto'].includes(style.overflowX)) return true;
	if (style.touchAction === 'pan-x') return true;

	if (el.parentElement && el.parentElement !== rootEl.value) {
		return hasSomethingToDoWithXSwipe(el.parentElement);
	} else {
		return false;
	}
}

const transitionName = ref<'swipeAnimationLeft' | 'swipeAnimationRight' | undefined>(undefined);
let transitionResetTimer: number | null = null;

watch(tabModel, (newTab, oldTab) => {
	const newIndex = props.tabs.findIndex(tab => tab.key === newTab);
	const oldIndex = props.tabs.findIndex(tab => tab.key === oldTab);

	if (oldIndex >= 0 && newIndex >= 0 && oldIndex < newIndex) {
		transitionName.value = 'swipeAnimationLeft';
	} else {
		transitionName.value = 'swipeAnimationRight';
	}

	if (transitionResetTimer != null) {
		window.clearTimeout(transitionResetTimer);
	}
	transitionResetTimer = window.setTimeout(() => {
		transitionResetTimer = null;
		transitionName.value = undefined;
	}, 400);
});

onUnmounted(() => {
	if (transitionResetTimer != null) {
		window.clearTimeout(transitionResetTimer);
		transitionResetTimer = null;
	}
});
</script>

<style lang="scss" module>
.transitionRoot {
	touch-action: pan-y pinch-zoom;
	display: grid;
	grid-template-columns: 100%;
	overflow: clip;
}

.transitionChildren {
	grid-area: 1 / 1 / 2 / 2;
	transform: translateX(var(--swipe));
}

.enableAnimation .transitionChildren {
	&.swipeAnimation_enterActive,
	&.swipeAnimation_leaveActive {
		transition: transform .26s var(--pakki-ease-spring, cubic-bezier(0.2, 0.9, 0.25, 1));
	}

	&.swipeAnimationRight_leaveTo,
	&.swipeAnimationLeft_enterFrom {
		transform: translateX(calc(100% + 24px));
	}

	&.swipeAnimationRight_enterFrom,
	&.swipeAnimationLeft_leaveTo {
		transform: translateX(calc(-100% - 24px));
	}
}

.swiping {
	transition: none;
}
</style>
