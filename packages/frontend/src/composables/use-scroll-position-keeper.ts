/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { throttle } from 'throttle-debounce';
import { nextTick, onActivated, onDeactivated, watch } from 'vue';
import type { Ref } from 'vue';

export function useScrollPositionKeeper(scrollContainerRef: Ref<HTMLElement | null | undefined>): void {
	let anchorId: string | null = null;
	let anchorContainerLocalY = 0;
	let savedScrollTop = 0;
	let ready = true;

	watch(scrollContainerRef, (el) => {
		if (!el) return;

		const recordScrollTop = () => {
			if (!el || !ready || !el.isConnected) return;
			savedScrollTop = el.scrollTop;
		};

		const captureAnchor = () => {
			if (!el) return;
			if (!ready) return;
			if (el.isConnected) {
				savedScrollTop = el.scrollTop;
			}

			if (el.scrollTop < 100) {
				anchorId = null;
				return;
			}

			const scrollContainerRect = el.getBoundingClientRect();
			const viewPosition = scrollContainerRect.top + scrollContainerRect.height / 2;

			const anchorEls = el.querySelectorAll<HTMLElement>('[data-scroll-anchor]');
			let matched = false;
			for (let i = anchorEls.length - 1; i > -1; i--) {
				const anchorEl = anchorEls[i];
				const anchorTop = anchorEl.getBoundingClientRect().top;
				if (anchorTop <= viewPosition) {
					anchorId = anchorEl.getAttribute('data-scroll-anchor');
					anchorContainerLocalY = anchorTop - scrollContainerRect.top;
					matched = true;
					break;
				}
			}
			if (!matched) {
				anchorId = null;
			}
		};

		el.addEventListener('scroll', recordScrollTop, { passive: true });
		el.addEventListener('scroll', throttle(1000, captureAnchor), { passive: true });
		el.addEventListener('pointerdown', captureAnchor, { passive: true });
	}, {
		immediate: true,
	});

	const restore = () => {
		const scrollContainer = scrollContainerRef.value;
		if (!scrollContainer) return;
		if (anchorId) {
			const scrollAnchorEl = scrollContainer.querySelector<HTMLElement>(`[data-scroll-anchor="${CSS.escape(anchorId)}"]`);
			if (scrollAnchorEl) {
				const containerRect = scrollContainer.getBoundingClientRect();
				const anchorRect = scrollAnchorEl.getBoundingClientRect();
				if (containerRect.height > 0 || anchorRect.height > 0) {
					const anchorContentY = scrollContainer.scrollTop + anchorRect.top - containerRect.top;
					scrollContainer.scrollTop = anchorContentY - anchorContainerLocalY;
					return;
				}
			}
		}
		if (savedScrollTop > 0) {
			scrollContainer.scrollTop = savedScrollTop;
		}
	};

	onDeactivated(() => {
		const el = scrollContainerRef.value;
		if (el && el.isConnected) {
			savedScrollTop = el.scrollTop;
		}
		ready = false;
	});

	onActivated(() => {
		restore();
		nextTick(() => {
			restore();
			window.setTimeout(() => {
				restore();
				ready = true;
			}, 100);
		});
	});
}
