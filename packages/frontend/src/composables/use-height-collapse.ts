/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { prefersReducedMotion } from '@@/js/config.js';
import { getScrollContainer } from '@@/js/scroll.js';
import { prefer } from '@/preferences.js';
import { mainRouter } from '@/router.js';

export type UseHeightCollapseOptions = {
	el: Ref<HTMLElement | null>;
	collapsed: Ref<boolean>;
	collapsedEm?: number;
	expandDurationMs?: number;
	collapseDurationMs?: number;
};

function easeOutCubic(t: number): number {
	const inv = 1 - t;
	return 1 - inv * inv * inv;
}

export function useHeightCollapse(options: UseHeightCollapseOptions) {
	const collapsedEm = options.collapsedEm ?? 9;
	const expandDuration = options.expandDurationMs ?? 340;
	const collapseDuration = options.collapseDurationMs ?? 300;

	const isAnimating = ref(false);
	const useAnimation = computed(() => Boolean(prefer.s.animation) && !prefersReducedMotion);

	let rafId: number | null = null;
	let runGeneration = 0;
	let currentVisualHeight: number | null = null;

	function clearInlineStyles(el: HTMLElement | null): void {
		if (!el) return;
		el.style.height = '';
		el.style.maxHeight = '';
		el.style.overflow = '';
	}

	function cancelImmediately(): void {
		runGeneration++;
		if (rafId != null) {
			window.cancelAnimationFrame(rafId);
			rafId = null;
		}
		currentVisualHeight = null;
		isAnimating.value = false;
		clearInlineStyles(options.el.value);
	}

	function measureCollapsedHeight(el: HTMLElement): number {
		const fontSize = Number.parseFloat(window.getComputedStyle(el).fontSize);
		const px = Number.isFinite(fontSize) && fontSize > 0 ? fontSize * collapsedEm : 144;
		return Math.round(px);
	}

	async function animateTransition(toCollapsed: boolean): Promise<void> {
		const el = options.el.value;
		if (!el || !useAnimation.value) {
			cancelImmediately();
			return;
		}

		const token = ++runGeneration;
		if (rafId != null) {
			window.cancelAnimationFrame(rafId);
			rafId = null;
		}

		const startRect = el.getBoundingClientRect();
		const fromHeight = currentVisualHeight ?? startRect.height;

		if (!toCollapsed) {
			isAnimating.value = true;
			el.style.maxHeight = 'none';
			el.style.overflow = 'clip';
			el.style.height = 'auto';
			await nextTick();
			if (token !== runGeneration) return;
			const targetHeight = Math.max(fromHeight, el.scrollHeight);
			if (targetHeight <= fromHeight + 1) {
				cancelImmediately();
				return;
			}
			el.style.height = `${fromHeight.toFixed(1)}px`;
			const startTime = window.performance.now();
			const step = (now: number) => {
				if (token !== runGeneration || !options.el.value?.isConnected) {
					cancelImmediately();
					return;
				}
				const t = Math.min(1, (now - startTime) / expandDuration);
				const eased = easeOutCubic(t);
				const nextH = fromHeight + (targetHeight - fromHeight) * eased;
				currentVisualHeight = nextH;
				options.el.value.style.height = `${nextH.toFixed(1)}px`;
				if (t >= 1) {
					cancelImmediately();
					return;
				}
				rafId = window.requestAnimationFrame(step);
			};
			rafId = window.requestAnimationFrame(step);
			return;
		}

		const targetHeight = Math.min(fromHeight, measureCollapsedHeight(el));
		if (fromHeight <= targetHeight + 1) {
			cancelImmediately();
			return;
		}

		const scroller = getScrollContainer(el);
		const scrollOffset = scroller && startRect.top < 16 ? fromHeight - targetHeight : 0;

		isAnimating.value = true;
		el.style.maxHeight = 'none';
		el.style.overflow = 'clip';
		el.style.height = `${fromHeight.toFixed(1)}px`;

		let prevH = fromHeight;
		const startTime = window.performance.now();
		const step = (now: number) => {
			if (token !== runGeneration || !options.el.value?.isConnected) {
				cancelImmediately();
				return;
			}
			const t = Math.min(1, (now - startTime) / collapseDuration);
			const eased = easeOutCubic(t);
			const nextH = fromHeight + (targetHeight - fromHeight) * eased;
			if (scrollOffset > 0 && scroller) {
				const dH = prevH - nextH;
				if (dH > 0) {
					scroller.scrollTop = Math.max(0, scroller.scrollTop - dH);
				}
			}
			prevH = nextH;
			currentVisualHeight = nextH;
			options.el.value.style.height = `${nextH.toFixed(1)}px`;
			if (t >= 1) {
				cancelImmediately();
				return;
			}
			rafId = window.requestAnimationFrame(step);
		};
		rafId = window.requestAnimationFrame(step);
	}

	watch(options.collapsed, (nextVal, prevVal) => {
		if (nextVal === prevVal) return;
		void animateTransition(nextVal);
	}, { flush: 'sync' });

	mainRouter.on('change', cancelImmediately);

	onBeforeUnmount(() => {
		mainRouter.off('change', cancelImmediately);
		cancelImmediately();
	});

	return {
		isAnimating,
		cancelImmediately,
	};
}
