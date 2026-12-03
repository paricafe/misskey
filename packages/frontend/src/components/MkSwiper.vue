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
import { ref, useTemplateRef, computed, nextTick, watch } from 'vue';
import type { Tab } from '@/components/global/MkPageHeader.tabs.vue';
import { isHorizontalSwipeSwiping as isSwiping } from '@/utility/touch.js';
import { prefer } from '@/preferences.js';

const rootEl = useTemplateRef('rootEl');

const tabModel = defineModel<string>('tab');

const props = defineProps<{
	tabs: Tab[];
	allowOverswipeStart?: boolean;
}>();

const emit = defineEmits<{
	(ev: 'swiped', newKey: string, direction: 'left' | 'right'): void;
	(ev: 'overswipeStart'): void;
}>();

const shouldAnimate = computed(() => prefer.r.enableHorizontalSwipe.value || Boolean(props.allowOverswipeStart) || prefer.r.animation.value);

const MIN_SWIPE_DISTANCE = 20;

const SWIPE_DISTANCE_THRESHOLD = 70;

const MAX_SWIPE_DISTANCE = 120;

const OVERSWIPE_MAX_PULL = 72;

const SWIPE_DIRECTION_ANGLE_THRESHOLD = 50;

let startScreenX: number | null = null;
let startScreenY: number | null = null;

const currentTabIndex = computed(() => props.tabs.findIndex(tab => tab.key === tabModel.value));
const canSwipeTabs = () => prefer.r.enableHorizontalSwipe.value && props.tabs.length > 1;
const canTrackSwipe = () => canSwipeTabs() || Boolean(props.allowOverswipeStart);
const isAtStartEdge = () => currentTabIndex.value <= 0 || Boolean(props.tabs[currentTabIndex.value - 1]?.onClick);
const isAtEndEdge = () => currentTabIndex.value === -1 || currentTabIndex.value >= props.tabs.length - 1 || Boolean(props.tabs[currentTabIndex.value + 1]?.onClick);

const pullDistance = ref(0);
const isSwipingForClass = ref(false);
let swipeAborted = false;
let swipeDirectionLocked: 'horizontal' | 'vertical' | null = null;

function touchStart(event: TouchEvent) {
	if (!canTrackSwipe()) return;

	if (event.touches.length !== 1) return;

	if (hasSomethingToDoWithXSwipe(event.target as HTMLElement)) return;

	startScreenX = event.touches[0].screenX;
	startScreenY = event.touches[0].screenY;
	swipeDirectionLocked = null;
}

function touchMove(event: TouchEvent) {
	if (!canTrackSwipe()) return;

	if (event.touches.length !== 1) return;

	if (startScreenX == null || startScreenY == null) return;

	if (swipeAborted) return;

	if (hasSomethingToDoWithXSwipe(event.target as HTMLElement)) return;

	let distanceX = event.touches[0].screenX - startScreenX;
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
		pullDistance.value = 0;
		isSwiping.value = false;
		window.setTimeout(() => {
			isSwipingForClass.value = false;
		}, 400);
		return;
	}

	if (Math.abs(distanceX) < MIN_SWIPE_DISTANCE) return;

	const tabsEnabled = canSwipeTabs();
	const atStart = isAtStartEdge();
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

function touchEnd(event: TouchEvent) {
	if (swipeAborted) {
		swipeAborted = false;
		startScreenX = null;
		startScreenY = null;
		return;
	}

	if (!canTrackSwipe()) return;

	if (event.touches.length !== 0) return;

	if (startScreenX == null) return;

	if (!isSwiping.value) {
		startScreenX = null;
		startScreenY = null;
		return;
	}

	if (hasSomethingToDoWithXSwipe(event.target as HTMLElement)) return;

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

	startScreenX = null;
	startScreenY = null;
	pullDistance.value = 0;
	isSwiping.value = false;
	window.setTimeout(() => {
		isSwipingForClass.value = false;
	}, 400);

	swipeDirectionLocked = null;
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

watch(tabModel, (newTab, oldTab) => {
	const newIndex = props.tabs.findIndex(tab => tab.key === newTab);
	const oldIndex = props.tabs.findIndex(tab => tab.key === oldTab);

	if (oldIndex >= 0 && newIndex >= 0 && oldIndex < newIndex) {
		transitionName.value = 'swipeAnimationLeft';
	} else {
		transitionName.value = 'swipeAnimationRight';
	}

	window.setTimeout(() => {
		transitionName.value = undefined;
	}, 400);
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
		transition: transform .3s cubic-bezier(0.65, 0.05, 0.36, 1);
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
	transition: transform .2s ease-out;
}
</style>
