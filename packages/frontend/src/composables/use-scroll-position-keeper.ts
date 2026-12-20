/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { throttle } from 'throttle-debounce';
import { nextTick, onActivated, onDeactivated, onScopeDispose, watch } from 'vue';
import { recordScrollRestore } from '@@/js/telemetry/index.js';
import type { Ref } from 'vue';

export function useScrollPositionKeeper(scrollContainerRef: Ref<HTMLElement | null | undefined>): void {
	let anchorId: string | null = null;
	let anchorContainerLocalY = 0;
	let savedScrollTop = 0;
	let ready = true;
	let active = true;
	let restoreGen = 0;
	let restoreTimerId: number | null = null;
	let lastRestoredScrollTop: number | null = null;

	const cancelPendingRestore = (markReady: boolean) => {
		restoreGen += 1;
		if (restoreTimerId != null) {
			window.clearTimeout(restoreTimerId);
			restoreTimerId = null;
		}
		lastRestoredScrollTop = null;
		if (markReady) {
			ready = true;
		}
	};

	watch(scrollContainerRef, (el, _prev, onCleanup) => {
		if (!el) return;

		const recordScrollTop = () => {
			if (!el || !active || !el.isConnected) return;
			if (!ready) {
				if (lastRestoredScrollTop != null && Math.abs(el.scrollTop - lastRestoredScrollTop) <= 1) {
					return;
				}
				cancelPendingRestore(true);
			}
			savedScrollTop = el.scrollTop;
		};

		const cancelRestoreOnUserInput = () => {
			if (!active || ready) return;
			cancelPendingRestore(true);
			recordScrollRestore(typeof window !== 'undefined' ? window.location.pathname : '/', { aborted: true });
			if (el.isConnected) {
				savedScrollTop = el.scrollTop;
			}
		};

		const captureAnchor = () => {
			if (!el || !active) return;
			if (!ready) {
				cancelPendingRestore(true);
			}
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

		const throttledCaptureAnchor = throttle(1000, captureAnchor);
		el.addEventListener('scroll', recordScrollTop, { passive: true });
		el.addEventListener('scroll', throttledCaptureAnchor, { passive: true });
		el.addEventListener('pointerdown', captureAnchor, { passive: true });
		el.addEventListener('wheel', cancelRestoreOnUserInput, { passive: true });
		el.addEventListener('touchstart', cancelRestoreOnUserInput, { passive: true });

		onCleanup(() => {
			throttledCaptureAnchor.cancel();
			el.removeEventListener('scroll', recordScrollTop);
			el.removeEventListener('scroll', throttledCaptureAnchor);
			el.removeEventListener('pointerdown', captureAnchor);
			el.removeEventListener('wheel', cancelRestoreOnUserInput);
			el.removeEventListener('touchstart', cancelRestoreOnUserInput);
		});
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
					lastRestoredScrollTop = scrollContainer.scrollTop;
					return;
				}
			}
		}
		if (savedScrollTop > 0) {
			scrollContainer.scrollTop = savedScrollTop;
			lastRestoredScrollTop = scrollContainer.scrollTop;
		}
	};

	onDeactivated(() => {
		const el = scrollContainerRef.value;
		if (el && el.isConnected) {
			savedScrollTop = el.scrollTop;
		}
		active = false;
		ready = false;
		cancelPendingRestore(false);
	});

	onActivated(() => {
		active = true;
		cancelPendingRestore(false);
		if (!anchorId && savedScrollTop <= 0) {
			ready = true;
			return;
		}
		ready = false;
		const gen = restoreGen;
		const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
		const restorePath = typeof window !== 'undefined' ? window.location.pathname : '/';
		restore();
		nextTick(() => {
			if (gen !== restoreGen || !active) return;
			restore();
			restoreTimerId = window.setTimeout(() => {
				restoreTimerId = null;
				if (gen !== restoreGen || !active) return;
				restore();
				lastRestoredScrollTop = null;
				ready = true;
				recordScrollRestore(restorePath, {
					durationMs: Math.max(0, (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt),
				});
			}, 100);
		});
	});

	onScopeDispose(() => {
		active = false;
		cancelPendingRestore(false);
	});
}
