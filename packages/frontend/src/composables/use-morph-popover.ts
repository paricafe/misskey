/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import type { Ref } from 'vue';
import { prefersReducedMotion } from '@@/js/config.js';
import { claimZIndex } from '@/os.js';
import { prefer } from '@/preferences.js';
import { mainRouter } from '@/router.js';

export type MorphPhase = 'closed' | 'measuring' | 'opening' | 'open' | 'closing';

type RectBox = {
	left: number;
	top: number;
	width: number;
	height: number;
};

type ScrollAncestorEntry = {
	target: Element | Window;
	top: number;
	left: number;
};

export type UseMorphPopoverOptions = {
	anchorEl: Ref<HTMLElement | null>;
	popoverEl: Ref<HTMLDivElement | null>;
	innerEl: Ref<HTMLDivElement | null>;
	minWidth?: number;
	maxWidth?: number;
	maxHeight?: number;
	viewportPadding?: number;
	openDurationMs?: number;
	closeDurationMs?: number;
	onBeforeOpen?: () => void;
};

const OPEN_SCROLL_GRACE_MS = 80;
const SCROLL_TRIGGER_THRESHOLD_PX = 3;

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

function easeOutCubic(t: number): number {
	const inv = 1 - t;
	return 1 - inv * inv * inv;
}

function captureScrollAncestors(el: Element | null): ScrollAncestorEntry[] {
	const result: ScrollAncestorEntry[] = [{
		target: window,
		top: window.scrollY,
		left: window.scrollX,
	}];
	let cur = el?.parentElement ?? null;
	while (cur) {
		if (cur.scrollHeight > cur.clientHeight + 1 || cur.scrollWidth > cur.clientWidth + 1) {
			result.push({
				target: cur,
				top: cur.scrollTop,
				left: cur.scrollLeft,
			});
		}
		cur = cur.parentElement;
	}
	return result;
}

function getMaxScrollDelta(snapshot: readonly ScrollAncestorEntry[]): number {
	let maxDelta = 0;
	for (const entry of snapshot) {
		if (entry.target === window) {
			maxDelta = Math.max(
				maxDelta,
				Math.abs(window.scrollY - entry.top),
				Math.abs(window.scrollX - entry.left),
			);
		} else if (entry.target instanceof Element) {
			maxDelta = Math.max(
				maxDelta,
				Math.abs(entry.target.scrollTop - entry.top),
				Math.abs(entry.target.scrollLeft - entry.left),
			);
		}
	}
	return maxDelta;
}

function isUsableRect(rect: DOMRect | null): rect is DOMRect {
	return rect != null && rect.width > 0 && rect.height > 0;
}

export function useMorphPopover(options: UseMorphPopoverOptions) {
	const minWidthOpt = options.minWidth ?? 210;
	const maxWidthOpt = options.maxWidth ?? 360;
	const maxHeightOpt = options.maxHeight ?? 320;
	const padding = options.viewportPadding ?? 8;
	const openDuration = options.openDurationMs ?? 240;
	const closeDuration = options.closeDurationMs ?? 220;

	const isOpen = ref(false);
	const phase = ref<MorphPhase>('closed');
	const morphProgress = ref(0);
	const zIndex = ref(2000000);
	const boxStyle = ref<Record<string, string>>({
		left: '0px',
		top: '0px',
		width: '0px',
		height: '0px',
		transform: 'translate3d(0px, 0px, 0px) scale(1, 1)',
		opacity: '0',
		'--morph-progress': '0',
	});

	const useAnimation = computed(() => Boolean(prefer.s.animation) && !prefersReducedMotion);

	let rafId: number | null = null;
	let listenersAttached = false;
	let routerBound = false;
	let openBase: RectBox | null = null;
	let anchorOffset = { x: 0, y: 0 };
	let openedAtMs = 0;
	let openScrollSnapshot: ScrollAncestorEntry[] = [];
	let liveState = { x: 0, y: 0, sx: 1, sy: 1, opacity: 0, progress: 0 };
	let runGeneration = 0;

	function cancelRaf(): void {
		if (rafId != null) {
			window.cancelAnimationFrame(rafId);
			rafId = null;
		}
	}

	function onOutsidePointerDown(ev: PointerEvent): void {
		if (!isOpen.value) return;
		const target = ev.target;
		if (target instanceof Node && options.popoverEl.value?.contains(target)) return;
		collapse();
	}

	function onOutsideScroll(ev: Event): void {
		if (!isOpen.value || phase.value === 'measuring' || phase.value === 'closing') return;
		const target = ev.target;
		if (target instanceof Node && options.popoverEl.value?.contains(target)) return;
		if (window.performance.now() - openedAtMs < OPEN_SCROLL_GRACE_MS) return;
		if (getMaxScrollDelta(openScrollSnapshot) < SCROLL_TRIGGER_THRESHOLD_PX) return;
		collapse();
	}

	function onKeydown(ev: KeyboardEvent): void {
		if (ev.key === 'Escape') {
			ev.stopPropagation();
			collapse();
		}
	}

	function attachListeners(): void {
		if (!listenersAttached) {
			listenersAttached = true;
			window.document.addEventListener('pointerdown', onOutsidePointerDown, true);
			window.document.addEventListener('keydown', onKeydown, true);
			window.addEventListener('scroll', onOutsideScroll, true);
			window.addEventListener('resize', closeImmediate);
		}
		if (!routerBound) {
			routerBound = true;
			mainRouter.on('change', closeImmediate);
		}
	}

	function detachListeners(): void {
		if (listenersAttached) {
			listenersAttached = false;
			window.document.removeEventListener('pointerdown', onOutsidePointerDown, true);
			window.document.removeEventListener('keydown', onKeydown, true);
			window.removeEventListener('scroll', onOutsideScroll, true);
			window.removeEventListener('resize', closeImmediate);
		}
		if (routerBound) {
			routerBound = false;
			mainRouter.off('change', closeImmediate);
		}
	}

	function finishClose(): void {
		runGeneration++;
		cancelRaf();
		detachListeners();
		openBase = null;
		liveState = { x: 0, y: 0, sx: 1, sy: 1, opacity: 0, progress: 0 };
		morphProgress.value = 0;
		isOpen.value = false;
		phase.value = 'closed';
	}

	function closeImmediate(): void {
		finishClose();
	}

	function writeTransformFrame(x: number, y: number, sx: number, sy: number, opacity: number, progress: number): void {
		if (!openBase) return;
		liveState = { x, y, sx, sy, opacity, progress };
		const el = options.popoverEl.value;
		if (!el) return;
		const tx = x - openBase.left;
		const ty = y - openBase.top;
		el.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
		el.style.opacity = opacity.toFixed(3);
		el.style.setProperty('--morph-progress', progress.toFixed(4));
	}

	function measureTargetBox(startRect: DOMRect): RectBox {
		const inner = options.innerEl.value;
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const maxW = Math.max(180, Math.min(maxWidthOpt, vw - padding * 2));
		const maxH = Math.max(44, Math.min(maxHeightOpt, vh - padding * 2));
		const naturalW = inner ? Math.ceil(Math.max(inner.offsetWidth, inner.scrollWidth)) + 4 : minWidthOpt;
		const naturalH = inner ? Math.ceil(inner.scrollHeight) + 2 : startRect.height;

		const width = Math.min(maxW, Math.max(startRect.width, naturalW, Math.min(minWidthOpt, maxW)));
		const height = Math.min(maxH, Math.max(startRect.height, naturalH));
		const left = clamp(startRect.left, padding, vw - width - padding);
		const rawTop = startRect.top + height <= vh - padding ? startRect.top : startRect.bottom - height;
		const top = clamp(rawTop, padding, vh - height - padding);
		return { left, top, width, height };
	}

	function applyStaticBoxStyle(base: RectBox, x: number, y: number, sx: number, sy: number, opacity: number, progress: number): void {
		const tx = x - base.left;
		const ty = y - base.top;
		liveState = { x, y, sx, sy, opacity, progress };
		morphProgress.value = progress;
		boxStyle.value = {
			left: `${base.left}px`,
			top: `${base.top}px`,
			width: `${base.width}px`,
			height: `${base.height}px`,
			transform: `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
			opacity: opacity.toFixed(3),
			'--morph-progress': progress.toFixed(4),
		};
	}

	function collapse(): void {
		if (!isOpen.value || phase.value === 'closing') return;
		runGeneration++;
		const token = runGeneration;
		cancelRaf();
		detachListeners();

		const anchor = options.anchorEl.value;
		if (!useAnimation.value || !anchor || !openBase) {
			finishClose();
			return;
		}
		const collapseStartAnchor = anchor.getBoundingClientRect();
		if (!isUsableRect(collapseStartAnchor)) {
			finishClose();
			return;
		}

		phase.value = 'closing';
		const startSnapshot = { ...liveState };
		const startRelX = startSnapshot.x - collapseStartAnchor.left;
		const startRelY = startSnapshot.y - collapseStartAnchor.top;
		const startTime = window.performance.now();

		const tick = (now: number) => {
			if (token !== runGeneration || phase.value !== 'closing') return;
			const curAnchorEl = options.anchorEl.value;
			if (!curAnchorEl || !curAnchorEl.isConnected || !openBase) {
				finishClose();
				return;
			}
			const curAnchor = curAnchorEl.getBoundingClientRect();
			if (!isUsableRect(curAnchor)) {
				finishClose();
				return;
			}

			const rawT = clamp((now - startTime) / closeDuration, 0, 1);
			const eased = easeOutCubic(rawT);
			const endSx = openBase.width > 0 ? curAnchor.width / openBase.width : 1;
			const endSy = openBase.height > 0 ? curAnchor.height / openBase.height : 1;

			const curX = curAnchor.left + startRelX * (1 - eased);
			const curY = curAnchor.top + startRelY * (1 - eased);
			const curSx = lerp(startSnapshot.sx, endSx, eased);
			const curSy = lerp(startSnapshot.sy, endSy, eased);
			const curOpacity = lerp(startSnapshot.opacity, 0, eased);
			const curProgress = lerp(startSnapshot.progress, 0, eased);

			writeTransformFrame(curX, curY, curSx, curSy, curOpacity, curProgress);
			morphProgress.value = curProgress;

			if (rawT >= 1) {
				finishClose();
				return;
			}
			rafId = window.requestAnimationFrame(tick);
		};

		rafId = window.requestAnimationFrame(tick);
	}

	async function open(): Promise<void> {
		if (isOpen.value && phase.value !== 'closing') {
			collapse();
			return;
		}
		const anchor = options.anchorEl.value;
		if (!anchor) return;
		const startRect = anchor.getBoundingClientRect();
		if (!isUsableRect(startRect)) return;

		options.onBeforeOpen?.();
		const token = ++runGeneration;
		cancelRaf();

		openedAtMs = window.performance.now();
		openScrollSnapshot = captureScrollAncestors(anchor);
		zIndex.value = claimZIndex('middle');
		boxStyle.value = {
			left: '0px',
			top: '0px',
			width: 'max-content',
			height: 'auto',
			transform: 'translate3d(0px, 0px, 0px) scale(1, 1)',
			opacity: '0',
			'--morph-progress': '0',
		};
		morphProgress.value = 0;
		phase.value = 'measuring';
		isOpen.value = true;
		attachListeners();

		await nextTick();
		if (token !== runGeneration || !isOpen.value || phase.value !== 'measuring') return;

		const liveStart = anchor.getBoundingClientRect();
		if (!isUsableRect(liveStart)) {
			finishClose();
			return;
		}
		const measured = measureTargetBox(liveStart);
		openBase = measured;
		anchorOffset = {
			x: measured.left - liveStart.left,
			y: measured.top - liveStart.top,
		};

		if (!useAnimation.value) {
			phase.value = 'open';
			applyStaticBoxStyle(measured, measured.left, measured.top, 1, 1, 1, 1);
			return;
		}

		const initSx = measured.width > 0 ? liveStart.width / measured.width : 1;
		const initSy = measured.height > 0 ? liveStart.height / measured.height : 1;
		applyStaticBoxStyle(measured, liveStart.left, liveStart.top, initSx, initSy, 0.9, 0);
		phase.value = 'opening';
		await nextTick();
		if (token !== runGeneration || !isOpen.value || phase.value !== 'opening') return;
		void options.popoverEl.value?.getBoundingClientRect();

		const startTime = window.performance.now();
		const tick = (now: number) => {
			if (token !== runGeneration || phase.value !== 'opening' || !openBase) return;
			const curAnchorEl = options.anchorEl.value;
			if (!curAnchorEl || !curAnchorEl.isConnected) {
				finishClose();
				return;
			}
			const curAnchor = curAnchorEl.getBoundingClientRect();
			if (!isUsableRect(curAnchor)) {
				finishClose();
				return;
			}

			const rawT = clamp((now - startTime) / openDuration, 0, 1);
			const eased = easeOutCubic(rawT);
			const vw = window.innerWidth;
			const vh = window.innerHeight;
			const targetX = clamp(curAnchor.left + anchorOffset.x, padding, vw - openBase.width - padding);
			const targetY = clamp(curAnchor.top + anchorOffset.y, padding, vh - openBase.height - padding);
			const fromSx = openBase.width > 0 ? curAnchor.width / openBase.width : 1;
			const fromSy = openBase.height > 0 ? curAnchor.height / openBase.height : 1;

			const curX = lerp(curAnchor.left, targetX, eased);
			const curY = lerp(curAnchor.top, targetY, eased);
			const curSx = lerp(fromSx, 1, eased);
			const curSy = lerp(fromSy, 1, eased);
			const curOpacity = lerp(0.9, 1, eased);

			writeTransformFrame(curX, curY, curSx, curSy, curOpacity, eased);
			morphProgress.value = eased;

			if (rawT >= 1) {
				phase.value = 'open';
				applyStaticBoxStyle(openBase, targetX, targetY, 1, 1, 1, 1);
				return;
			}
			rafId = window.requestAnimationFrame(tick);
		};

		rafId = window.requestAnimationFrame(tick);
	}

	async function recomputeSize(): Promise<void> {
		if (!isOpen.value || phase.value !== 'open' || !openBase) return;
		await nextTick();
		if (!isOpen.value || phase.value !== 'open') return;
		const anchor = options.anchorEl.value;
		const inner = options.innerEl.value;
		if (!anchor || !inner) return;
		const curAnchor = anchor.getBoundingClientRect();
		if (!isUsableRect(curAnchor)) return;
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const maxW = Math.max(180, Math.min(maxWidthOpt, vw - padding * 2));
		const maxH = Math.max(44, Math.min(maxHeightOpt, vh - padding * 2));
		const naturalW = Math.ceil(Math.max(inner.offsetWidth, inner.scrollWidth)) + 4;
		const naturalH = Math.ceil(inner.scrollHeight) + 2;
		const nextW = Math.min(maxW, Math.max(openBase.width, naturalW));
		const nextH = Math.min(maxH, Math.max(openBase.height, naturalH));
		const nextLeft = clamp(openBase.left, padding, vw - nextW - padding);
		const nextTop = clamp(openBase.top, padding, vh - nextH - padding);
		openBase = { left: nextLeft, top: nextTop, width: nextW, height: nextH };
		anchorOffset = {
			x: nextLeft - curAnchor.left,
			y: nextTop - curAnchor.top,
		};
		applyStaticBoxStyle(openBase, nextLeft, nextTop, 1, 1, 1, 1);
	}

	onBeforeUnmount(() => {
		finishClose();
	});

	return {
		isOpen,
		phase,
		morphProgress,
		zIndex,
		boxStyle,
		open,
		collapse,
		closeImmediate,
		recomputeSize,
	};
}
