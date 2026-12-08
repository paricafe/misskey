/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { prefer } from '@/preferences.js';

export function useCollapseAnimation(
	elRef: Ref<HTMLElement | null>,
	collapsed: Ref<boolean>,
	enabled: Ref<boolean> | (() => boolean),
): { isAnimating: Ref<boolean> } {
	const isAnimating = ref(false);
	let animToken = 0;
	let cleanupTimer: number | null = null;
	let currentTransitionEl: HTMLElement | null = null;
	let currentTransitionHandler: ((ev: TransitionEvent) => void) | null = null;

	const resolveEnabled = (): boolean => (typeof enabled === 'function' ? enabled() : enabled.value);

	const clearPendingListeners = () => {
		if (cleanupTimer != null) {
			window.clearTimeout(cleanupTimer);
			cleanupTimer = null;
		}
		if (currentTransitionEl && currentTransitionHandler) {
			currentTransitionEl.removeEventListener('transitionend', currentTransitionHandler);
		}
		currentTransitionEl = null;
		currentTransitionHandler = null;
	};

	const resetInlineStyles = (el: HTMLElement | null) => {
		if (!el) return;
		el.style.height = '';
		el.style.maxHeight = '';
		el.style.overflow = '';
		el.style.transition = '';
	};

	watch(collapsed, async (nextCollapsed) => {
		const el = elRef.value;
		const myToken = ++animToken;
		clearPendingListeners();

		const allowAnimation = resolveEnabled()
			&& prefer.r.animation.value !== false
			&& (typeof window === 'undefined' || window.document.documentElement.dataset.miAnimate !== 'false');

		if (!allowAnimation || !el) {
			resetInlineStyles(el);
			isAnimating.value = false;
			return;
		}

		const startHeight = el.getBoundingClientRect().height;
		if (startHeight <= 0) {
			resetInlineStyles(el);
			isAnimating.value = false;
			return;
		}

		el.style.transition = 'none';
		el.style.overflow = 'clip';
		el.style.maxHeight = 'none';
		el.style.height = `${startHeight}px`;
		isAnimating.value = true;

		await nextTick();
		if (animToken !== myToken) return;
		const targetEl = elRef.value;
		if (!targetEl) {
			isAnimating.value = false;
			return;
		}

		if (!nextCollapsed) {
			targetEl.style.height = 'auto';
			targetEl.style.maxHeight = 'none';
		} else {
			targetEl.style.height = '';
			targetEl.style.maxHeight = '';
		}
		const targetHeight = targetEl.getBoundingClientRect().height;

		if (Math.abs(targetHeight - startHeight) < 1) {
			resetInlineStyles(targetEl);
			isAnimating.value = false;
			return;
		}

		targetEl.style.maxHeight = 'none';
		targetEl.style.height = `${startHeight}px`;
		void targetEl.offsetHeight;

		const durationMs = Math.round(Math.max(200, Math.min(340, 180 + Math.sqrt(Math.abs(targetHeight - startHeight)) * 5)));
		targetEl.style.transition = `height ${durationMs}ms var(--MI-ease-out, cubic-bezier(0.22, 1, 0.36, 1))`;
		targetEl.style.height = `${targetHeight}px`;

		const finish = () => {
			if (animToken !== myToken) return;
			clearPendingListeners();
			resetInlineStyles(targetEl);
			isAnimating.value = false;
		};

		currentTransitionEl = targetEl;
		currentTransitionHandler = (ev: TransitionEvent) => {
			if (ev.target === targetEl && ev.propertyName === 'height') {
				finish();
			}
		};
		targetEl.addEventListener('transitionend', currentTransitionHandler);
		cleanupTimer = window.setTimeout(finish, durationMs + 80);
	}, { flush: 'pre' });

	onBeforeUnmount(() => {
		animToken++;
		clearPendingListeners();
		resetInlineStyles(elRef.value);
		isAnimating.value = false;
	});

	return { isAnimating };
}
