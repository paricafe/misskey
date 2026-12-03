/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { getScrollContainer } from '@@/js/scroll.js';
import { mainRouter } from '@/router.js';
import { easeOutQuart, runPakkiTween, shouldAnimatePakki } from '@/utility/pakki-motion.js';
import type { PakkiMotionHandle } from '@/utility/pakki-motion.js';

export type UseHeightCollapseOptions = {
	el: Ref<HTMLElement | null>;
	collapsed: Ref<boolean>;
	collapsedEm?: number;
	expandDurationMs?: number;
	collapseDurationMs?: number;
};

export function useHeightCollapse(options: UseHeightCollapseOptions) {
	const collapsedEm = options.collapsedEm ?? 9;
	const expandDuration = options.expandDurationMs ?? 340;
	const collapseDuration = options.collapseDurationMs ?? 300;

	const isAnimating = ref(false);
	const useAnimation = computed(() => shouldAnimatePakki());

	let activeMotion: PakkiMotionHandle | null = null;
	let runGeneration = 0;
	let currentVisualHeight: number | null = null;

	function clearInlineStyles(el: HTMLElement | null): void {
		if (!el) return;
		el.style.height = '';
		el.style.maxHeight = '';
		el.style.overflow = '';
	}

	function cancelMotion(): void {
		if (activeMotion) {
			activeMotion.cancel();
			activeMotion = null;
		}
	}

	function cancelImmediately(): void {
		runGeneration++;
		cancelMotion();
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
		cancelMotion();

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
			activeMotion = runPakkiTween({
				durationMs: expandDuration,
				from: fromHeight,
				to: targetHeight,
				easing: easeOutQuart,
				onUpdate: (nextH) => {
					if (token !== runGeneration || !options.el.value?.isConnected) {
						cancelImmediately();
						return;
					}
					currentVisualHeight = nextH;
					options.el.value.style.height = `${nextH.toFixed(1)}px`;
				},
				onComplete: () => {
					if (token === runGeneration) {
						cancelImmediately();
					}
				},
			});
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
		activeMotion = runPakkiTween({
			durationMs: collapseDuration,
			from: fromHeight,
			to: targetHeight,
			easing: easeOutQuart,
			onUpdate: (nextH) => {
				if (token !== runGeneration || !options.el.value?.isConnected) {
					cancelImmediately();
					return;
				}
				if (scrollOffset > 0 && scroller) {
					const dH = prevH - nextH;
					if (dH > 0) {
						scroller.scrollTop = Math.max(0, scroller.scrollTop - dH);
					}
				}
				prevH = nextH;
				currentVisualHeight = nextH;
				options.el.value.style.height = `${nextH.toFixed(1)}px`;
			},
			onComplete: () => {
				if (token === runGeneration) {
					cancelImmediately();
				}
			},
		});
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
