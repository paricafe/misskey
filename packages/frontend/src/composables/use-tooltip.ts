/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref, watch, onBeforeUnmount } from 'vue';
import type { Ref } from 'vue';

export function useTooltip(
	elRef: Ref<HTMLElement | { $el: HTMLElement } | null | undefined>,
	onShow: (showing: Ref<boolean>) => void,
	delay = 300,
): void {
	let isHovering = false;

	let shouldIgnoreMouseover = false;

	let timeoutId: number;

	let changeShowingState: (() => void) | null;

	let autoHidingTimer: number | null = null;

	const open = () => {
		close();
		if (!isHovering) return;
		if (elRef.value == null) return;
		const el = elRef.value instanceof Element ? elRef.value : elRef.value.$el;
		if (!el.isConnected) return;

		const showing = ref(true);
		onShow(showing);
		changeShowingState = () => {
			showing.value = false;
		};

		autoHidingTimer = window.setInterval(() => {
			const current = elRef.value == null ? null : (elRef.value instanceof Element ? elRef.value : elRef.value.$el);
			if (current == null || !current.isConnected) {
				if (!isHovering) {
					if (autoHidingTimer != null) {
						window.clearInterval(autoHidingTimer);
						autoHidingTimer = null;
					}
					return;
				}
				isHovering = false;
				window.clearTimeout(timeoutId);
				close();
			}
		}, 1000);
	};

	const close = () => {
		if (autoHidingTimer != null) {
			window.clearInterval(autoHidingTimer);
			autoHidingTimer = null;
		}
		if (changeShowingState != null) {
			changeShowingState();
			changeShowingState = null;
		}
	};

	const onMouseover = () => {
		if (isHovering) return;
		if (shouldIgnoreMouseover) return;
		isHovering = true;
		timeoutId = window.setTimeout(open, delay);
	};

	const onMouseleave = () => {
		if (!isHovering) return;
		isHovering = false;
		window.clearTimeout(timeoutId);
		close();
	};

	const onTouchstart = () => {
		shouldIgnoreMouseover = true;
		if (isHovering) return;
		isHovering = true;
		timeoutId = window.setTimeout(open, delay);
	};

	const onTouchend = () => {
		if (!isHovering) return;
		isHovering = false;
		window.clearTimeout(timeoutId);
		close();
	};

	const addListeners = (el: HTMLElement) => {
		el.addEventListener('mouseover', onMouseover, { passive: true });
		el.addEventListener('mouseleave', onMouseleave, { passive: true });
		el.addEventListener('touchstart', onTouchstart, { passive: true });
		el.addEventListener('touchend', onTouchend, { passive: true });
		el.addEventListener('click', close, { passive: true });
	};

	const removeListeners = (el: HTMLElement) => {
		el.removeEventListener('mouseover', onMouseover);
		el.removeEventListener('mouseleave', onMouseleave);
		el.removeEventListener('touchstart', onTouchstart);
		el.removeEventListener('touchend', onTouchend);
		el.removeEventListener('click', close);
	};

	let boundEl: HTMLElement | null = null;

	watch(() => elRef.value == null ? null : elRef.value instanceof Element ? elRef.value : elRef.value.$el, (el) => {
		if (el === boundEl) return;
		if (boundEl != null) {
			removeListeners(boundEl);
			onMouseleave();
		}
		boundEl = el;
		if (boundEl != null) addListeners(boundEl);
	}, {
		immediate: true,
		flush: 'post',
	});

	onBeforeUnmount(() => {
		isHovering = false;
		window.clearTimeout(timeoutId);
		close();
		if (boundEl != null) {
			removeListeners(boundEl);
			boundEl = null;
		}
	});
}
