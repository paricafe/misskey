<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<Transition
	:name="transitionName"
	:enterActiveClass="normalizeClass({
		[$style.transition_modalDrawer_enterActive]: transitionName === 'modal-drawer',
		[$style.transition_modalPopup_enterActive]: transitionName === 'modal-popup',
		[$style.transition_modal_enterActive]: transitionName === 'modal',
		[$style.transition_send_enterActive]: transitionName === 'send',
	})"
	:leaveActiveClass="normalizeClass({
		[$style.transition_modalDrawer_leaveActive]: transitionName === 'modal-drawer',
		[$style.transition_modalPopup_leaveActive]: transitionName === 'modal-popup',
		[$style.transition_modal_leaveActive]: transitionName === 'modal',
		[$style.transition_send_leaveActive]: transitionName === 'send',
	})"
	:enterFromClass="normalizeClass({
		[$style.transition_modalDrawer_enterFrom]: transitionName === 'modal-drawer',
		[$style.transition_modalPopup_enterFrom]: transitionName === 'modal-popup',
		[$style.transition_modal_enterFrom]: transitionName === 'modal',
		[$style.transition_send_enterFrom]: transitionName === 'send',
	})"
	:leaveToClass="normalizeClass({
		[$style.transition_modalDrawer_leaveTo]: transitionName === 'modal-drawer',
		[$style.transition_modalPopup_leaveTo]: transitionName === 'modal-popup',
		[$style.transition_modal_leaveTo]: transitionName === 'modal',
		[$style.transition_send_leaveTo]: transitionName === 'send',
	})"
	:duration="transitionDuration" appear @afterLeave="emit('closed')" @enter="emit('opening')" @afterEnter="emit('opened')"
>
	<div v-show="visible" ref="modalRootEl" :class="[$style.root, { [$style.drawer]: type === 'drawer', [$style.dialog]: type === 'dialog', [$style.popup]: type === 'popup' }]" :style="{ zIndex, pointerEvents: visible ? 'auto' : 'none', '--transformOrigin': transformOrigin }">
		<div data-testid="bg" :data-test-is-transparent="isEnableBgTransparent" class="_modalBg" :class="[$style.bg, { [$style.bgTransparent]: isEnableBgTransparent }]" :style="{ zIndex }" @click="onBgClick" @mousedown="onBgClick" @contextmenu.prevent.stop="() => {}"></div>
		<div ref="content" :class="[$style.content, { [$style.fixed]: fixed }]" :style="{ zIndex }" @click.self="onBgClick" @mousedown.passive="onContentMousedown">
			<slot :max-height="maxHeight" :type="type"></slot>
		</div>
	</div>
</Transition>
</template>

<script lang="ts" setup>
import { nextTick, normalizeClass, onMounted, onUnmounted, provide, watch, ref, useTemplateRef, computed } from 'vue';
import { makeHotkey } from '@/utility/hotkey.js';
import * as os from '@/os.js';
import { isTouchUsing } from '@/utility/touch.js';
import { deviceKind } from '@/utility/device-kind.js';
import { focusTrap } from '@/utility/focus-trap.js';
import { focusParent } from '@/utility/focus.js';
import { prefer } from '@/preferences.js';
import { DI } from '@/di.js';

function getFixedContainer(el: Element | null): Element | null {
	if (el == null || el.tagName === 'BODY') return null;
	const position = window.getComputedStyle(el).getPropertyValue('position');
	if (position === 'fixed') {
		return el;
	} else {
		return getFixedContainer(el.parentElement);
	}
}

type ModalTypes = 'popup' | 'dialog' | 'drawer';

const props = withDefaults(defineProps<{
	manualShowing?: boolean | null;
	anchor?: { x: string; y: string; };
	anchorElement?: HTMLElement | null;
	preferType?: ModalTypes | 'auto';
	zPriority?: 'low' | 'middle' | 'high';
	noOverlap?: boolean;
	transparentBg?: boolean;
	hasInteractionWithOtherFocusTrappedEls?: boolean;
	returnFocusTo?: HTMLElement | null;
}>(), {
	manualShowing: null,
	anchorElement: null,
	anchor: () => ({ x: 'center', y: 'bottom' }),
	preferType: 'auto',
	zPriority: 'low',
	noOverlap: true,
	transparentBg: false,
	hasInteractionWithOtherFocusTrappedEls: false,
	returnFocusTo: null,
});

const emit = defineEmits<{
	(ev: 'opening'): void;
	(ev: 'opened'): void;
	(ev: 'click'): void;
	(ev: 'esc'): void;
	(ev: 'close'): void;
	(ev: 'closed'): void;
}>();

provide(DI.inModal, true);

const maxHeight = ref<number>();
const fixed = ref(false);
const transformOrigin = ref('center');
const showing = ref(true);
const visible = computed(() => props.manualShowing ?? showing.value);
const modalRootEl = useTemplateRef('modalRootEl');
const content = useTemplateRef('content');
const zIndex = ref<number>();
const useSendAnime = ref(false);

watch([visible, () => props.anchorElement], ([isVisible]) => {
	if (isVisible) {
		zIndex.value = os.claimZIndex(props.zPriority);
		useSendAnime.value = false;
	}
}, { immediate: true });

const type = computed<ModalTypes>(() => {
	if (props.preferType === 'auto') {
		if ((prefer.s.menuStyle === 'drawer') || (prefer.s.menuStyle === 'auto' && isTouchUsing && deviceKind === 'smartphone')) {
			return 'drawer';
		} else {
			return props.anchorElement != null ? 'popup' : 'dialog';
		}
	} else {
		return props.preferType!;
	}
});
const isEnableBgTransparent = computed(() => props.transparentBg && (type.value === 'popup'));
const transitionName = computed((() =>
	prefer.s.animation
		? useSendAnime.value
			? 'send'
			: type.value === 'drawer'
				? 'modal-drawer'
				: type.value === 'popup'
					? 'modal-popup'
					: 'modal'
		: ''
));
const transitionDuration = computed((() =>
	transitionName.value === 'send'
		? 400
		: transitionName.value === 'modal-popup'
			? 100
			: transitionName.value === 'modal'
				? 200
				: transitionName.value === 'modal-drawer'
					? 200
					: 0
));

let contentClicking = false;
let contentClickTimer: number | undefined;

function close(opts: { useSendAnimation?: boolean } = {}) {
	if (opts.useSendAnimation) {
		useSendAnime.value = true;
	}

	showing.value = false;
	emit('close');
}

function onBgClick() {
	if (!visible.value || contentClicking) return;
	emit('click');
}

function onContentMousedown(ev: MouseEvent) {
	if (!visible.value || ev.target === ev.currentTarget) return;
	contentClicking = true;
	window.clearTimeout(contentClickTimer);
	window.addEventListener('mouseup', onContentMouseup, { passive: true, once: true });
}

function onContentMouseup() {
	// コンテンツ外でマウスを離した直後の click まで、背景クリックによる閉鎖を抑止する
	contentClickTimer = window.setTimeout(() => {
		contentClicking = false;
	}, 100);
}

const onKeydown = makeHotkey({
	'esc': {
		allowRepeat: true,
		callback: () => emit('esc'),
	},
});

const MARGIN = 16;
const SCROLLBAR_THICKNESS = 16;

let lastAlignSignature: string | null = null;

const align = () => {
	if (!visible.value) return;
	if (props.anchorElement == null) return;
	if (type.value === 'drawer') return;
	if (type.value === 'dialog') return;

	if (content.value == null) return;

	const anchorRect = props.anchorElement.getBoundingClientRect();
	const anchorOffsetWidth = props.anchorElement.offsetWidth;
	const anchorOffsetHeight = props.anchorElement.offsetHeight;
	const width = content.value!.offsetWidth;
	const height = content.value!.offsetHeight;
	const scrollX = fixed.value ? 0 : window.scrollX;
	const scrollY = fixed.value ? 0 : window.scrollY;
	const innerWidth = window.innerWidth;
	const innerHeight = window.innerHeight;
	const alignSignature = `${fixed.value ? 1 : 0}|${props.noOverlap ? 1 : 0}|${props.anchor.x}|${props.anchor.y}|${anchorRect.left}|${anchorRect.top}|${anchorOffsetWidth}|${anchorOffsetHeight}|${width}|${height}|${innerWidth}|${innerHeight}|${scrollX}|${scrollY}`;
	if (alignSignature === lastAlignSignature && content.value.style.left !== '' && content.value.style.top !== '') {
		return;
	}

	let left = 0;
	let top = 0;

	const x = anchorRect.left + scrollX;
	const y = anchorRect.top + scrollY;

	if (props.anchor.x === 'center') {
		left = x + (anchorOffsetWidth / 2) - (width / 2);
	} else if (props.anchor.x === 'left') {
	} else if (props.anchor.x === 'right') {
		left = x + anchorOffsetWidth;
	}

	if (props.anchor.y === 'center') {
		top = (y - (height / 2));
	} else if (props.anchor.y === 'top') {
	} else if (props.anchor.y === 'bottom') {
		top = y + anchorOffsetHeight;
	}

	if (fixed.value) {
		if (left + width > (innerWidth - SCROLLBAR_THICKNESS)) {
			left = (innerWidth - SCROLLBAR_THICKNESS) - width;
		}

		const underSpace = ((innerHeight - SCROLLBAR_THICKNESS) - MARGIN) - top;
		const upperSpace = (anchorRect.top - MARGIN);

		if (top + height > ((innerHeight - SCROLLBAR_THICKNESS) - MARGIN)) {
			if (props.noOverlap && props.anchor.x === 'center') {
				if (underSpace >= (upperSpace / 3)) {
					maxHeight.value = underSpace;
				} else {
					maxHeight.value = upperSpace;
					top = (upperSpace + MARGIN) - height;
				}
			} else {
				top = ((innerHeight - SCROLLBAR_THICKNESS) - MARGIN) - height;
			}
		} else {
			maxHeight.value = underSpace;
		}
	} else {
		if (left + width - window.scrollX > (innerWidth - SCROLLBAR_THICKNESS)) {
			left = (innerWidth - SCROLLBAR_THICKNESS) - width + window.scrollX - 1;
		}

		const underSpace = ((innerHeight - SCROLLBAR_THICKNESS) - MARGIN) - (top - window.scrollY);
		const upperSpace = (anchorRect.top - MARGIN);

		if (top + height - window.scrollY > ((innerHeight - SCROLLBAR_THICKNESS) - MARGIN)) {
			if (props.noOverlap && props.anchor.x === 'center') {
				if (underSpace >= (upperSpace / 3)) {
					maxHeight.value = underSpace;
				} else {
					maxHeight.value = upperSpace;
					top = window.scrollY + ((upperSpace + MARGIN) - height);
				}
			} else {
				top = ((innerHeight - SCROLLBAR_THICKNESS) - MARGIN) - height + window.scrollY - 1;
			}
		} else {
			maxHeight.value = underSpace;
		}
	}

	if (top < 0) {
		top = MARGIN;
	}

	if (left < 0) {
		left = 0;
	}

	let transformOriginX = 'center';
	let transformOriginY = 'center';

	if (top >= anchorRect.top + anchorOffsetHeight + scrollY) {
		transformOriginY = 'top';
	} else if ((top + height) <= anchorRect.top + scrollY) {
		transformOriginY = 'bottom';
	}

	if (left >= anchorRect.left + anchorOffsetWidth + scrollX) {
		transformOriginX = 'left';
	} else if ((left + width) <= anchorRect.left + scrollX) {
		transformOriginX = 'right';
	}

	transformOrigin.value = `${transformOriginX} ${transformOriginY}`;

	content.value.style.left = left + 'px';
	content.value.style.top = top + 'px';
	lastAlignSignature = alignSignature;
};

const alignObserver = new ResizeObserver(align);

onMounted(() => {
	watch([visible, () => props.anchorElement, type], ([isVisible, anchorElement, modalType], _, onCleanup) => {
		if (!isVisible) {
			lastAlignSignature = null;
			return;
		}
		if (anchorElement) {
			anchorElement.style.pointerEvents = 'none';
			onCleanup(() => {
				anchorElement.style.pointerEvents = 'auto';
			});
		}

		fixed.value = modalType === 'drawer' || getFixedContainer(anchorElement) != null;
		maxHeight.value = modalType === 'drawer' ? window.innerHeight / 1.5 : undefined;
		transformOrigin.value = 'center';
		lastAlignSignature = null;
		if (content.value) {
			content.value.style.left = '';
			content.value.style.top = '';
		}
		window.addEventListener('resize', align, { passive: true });
		onCleanup(() => {
			window.removeEventListener('resize', align);
		});
		nextTick(align);
	}, { immediate: true });

	watch(visible, (isVisible, wasVisible, onCleanup) => {
		if (!isVisible) {
			if (wasVisible) focusParent(props.returnFocusTo ?? props.anchorElement, true, false);
			return;
		}
		if (modalRootEl.value == null || zIndex.value == null) return;

		const { release } = focusTrap(modalRootEl.value, {
			zIndex: zIndex.value,
			hasInteractionWithOtherFocusTrappedEls: props.hasInteractionWithOtherFocusTrappedEls,
		});
		const activeEl = window.document.activeElement;
		if (activeEl == null || !modalRootEl.value.contains(activeEl)) {
			modalRootEl.value.focus();
		}
		window.document.addEventListener('keydown', onKeydown, { passive: false });
		onCleanup(() => {
			window.document.removeEventListener('keydown', onKeydown);
			window.removeEventListener('mouseup', onContentMouseup);
			window.clearTimeout(contentClickTimer);
			contentClicking = false;
			release();
		});
	}, { immediate: true, flush: 'post' });

	if (content.value) alignObserver.observe(content.value);
});

onUnmounted(() => {
	alignObserver.disconnect();
});

defineExpose({
	close,
});
</script>

<style lang="scss" module>
.transition_send_enterActive,
.transition_send_leaveActive {
	> .bg {
		transition: opacity var(--MI-dur-normal) var(--MI-ease-out) !important;
	}

	> .content {
		transform: translate3d(0, 0, 0);
		transition: opacity var(--MI-dur-normal) var(--MI-ease-out), transform var(--MI-dur-normal) var(--MI-ease-out) !important;
	}
}
.transition_send_enterFrom,
.transition_send_leaveTo {
	> .bg {
		opacity: 0;
	}

	> .content {
		pointer-events: none;
		opacity: 0;
		transform: translate3d(0, -300px, 0);
	}
}

.transition_modal_enterActive,
.transition_modal_leaveActive {
	> .bg {
		transition: opacity var(--MI-dur-fast) var(--MI-ease-out) !important;
	}

	> .content {
		transform-origin: var(--transformOrigin);
		transition: opacity var(--MI-dur-fast) var(--MI-ease-out), transform var(--MI-dur-normal) var(--MI-ease-spring) !important;
	}
}
.transition_modal_enterFrom,
.transition_modal_leaveTo {
	> .bg {
		opacity: 0;
	}

	> .content {
		pointer-events: none;
		opacity: 0;
		transform-origin: var(--transformOrigin);
		transform: scale(0.92);
	}
}

.transition_modalPopup_enterActive,
.transition_modalPopup_leaveActive {
	> .bg {
		transition: opacity var(--MI-dur-instant) var(--MI-ease-out) !important;
	}

	> .content {
		transform-origin: var(--transformOrigin);
		transition: opacity var(--MI-dur-instant) var(--MI-ease-out), transform var(--MI-dur-fast) var(--MI-ease-out) !important;
	}
}
.transition_modalPopup_enterFrom,
.transition_modalPopup_leaveTo {
	> .bg {
		opacity: 0;
	}

	> .content {
		pointer-events: none;
		opacity: 0;
		transform-origin: var(--transformOrigin);
		transform: scale(0.92);
	}
}

.transition_modalDrawer_enterActive {
	> .bg {
		transition: opacity var(--MI-dur-fast) var(--MI-ease-out) !important;
	}

	> .content {
		transition: transform var(--MI-dur-normal) var(--MI-ease-out) !important;
	}
}
.transition_modalDrawer_leaveActive {
	> .bg {
		transition: opacity var(--MI-dur-fast) var(--MI-ease-out) !important;
	}

	> .content {
		transition: transform var(--MI-dur-normal) var(--MI-ease-out) !important;
	}
}
.transition_modalDrawer_enterFrom,
.transition_modalDrawer_leaveTo {
	> .bg {
		opacity: 0;
	}

	> .content {
		pointer-events: none;
		transform: translate3d(0, 100%, 0);
	}
}

.root {
	&.dialog {
		> .content {
			position: fixed;
			top: 0;
			bottom: 0;
			left: 0;
			right: 0;
			margin: auto;
			padding: 32px;
			display: flex;
			overflow: auto;

			@media (max-width: 500px) {
				padding: 16px;
			}
		}
	}

	&.popup {
		> .content {
			position: absolute;

			&.fixed {
				position: fixed;
			}
		}
	}

	&.drawer {
		position: fixed;
		top: 0;
		left: 0;
		width: 100%;
		height: 100%;
		overflow: clip;

		> .content {
			position: fixed;
			bottom: 0;
			left: 0;
			right: 0;
			margin: auto;
		}
	}
}

.bg {
	&.bgTransparent {
		background: transparent;
		-webkit-backdrop-filter: none;
		backdrop-filter: none;
	}
}
</style>
