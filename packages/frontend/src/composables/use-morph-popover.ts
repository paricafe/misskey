/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, nextTick, onBeforeUnmount, ref } from 'vue';
import type { Ref } from 'vue';
import { claimZIndex } from '@/os.js';
import { mainRouter } from '@/router.js';
import {
	PAKKI_SPRINGS,
	clamp,
	createScrollAnchorTracker,
	lerp,
	remapProgress,
	runPakkiSpring,
	shouldAnimatePakki,
} from '@/utility/pakki-motion.js';
import type {
	PakkiAnchorRect,
	PakkiMotionHandle,
	PakkiScrollAnchorTracker,
	PakkiSpringConfig,
} from '@/utility/pakki-motion.js';

export type MorphPhase = 'closed' | 'measuring' | 'opening' | 'open' | 'closing';

export type MorphFramePayload = {
	progress: number;
	phase: MorphPhase;
};

type RectBox = {
	left: number;
	top: number;
	width: number;
	height: number;
};

export type UseMorphPopoverOptions = {
	anchorEl: Ref<HTMLElement | null>;
	popoverEl: Ref<HTMLDivElement | null>;
	innerEl: Ref<HTMLDivElement | null>;
	minWidth?: number;
	maxWidth?: number;
	maxHeight?: number;
	viewportPadding?: number;
	openSpring?: PakkiSpringConfig;
	closeSpring?: PakkiSpringConfig;
	onBeforeOpen?: () => void;
	onBeforeMeasure?: () => void;
	onFrame?: (frame: MorphFramePayload) => void;
};

const OPEN_SCROLL_GRACE_MS = 80;
const SCROLL_TRIGGER_THRESHOLD_PX = 3;

function isUsableRect(rect: PakkiAnchorRect | null): rect is PakkiAnchorRect {
	return rect != null && rect.width > 0 && rect.height > 0;
}

export function useMorphPopover(options: UseMorphPopoverOptions) {
	const minWidthOpt = options.minWidth ?? 210;
	const maxWidthOpt = options.maxWidth ?? 360;
	const maxHeightOpt = options.maxHeight ?? 320;
	const padding = options.viewportPadding ?? 8;
	const openSpring = options.openSpring ?? PAKKI_SPRINGS.morphOpen;
	const closeSpring = options.closeSpring ?? PAKKI_SPRINGS.morphClose;

	const isOpen = ref(false);
	const phase = ref<MorphPhase>('closed');
	const zIndex = ref(2000000);
	const boxStyle = ref<Record<string, string>>({
		left: '0px',
		top: '0px',
		width: '0px',
		height: '0px',
		transform: 'translate3d(0px, 0px, 0px) scale(1, 1)',
		opacity: '0',
	});

	const useAnimation = computed(() => shouldAnimatePakki());

	let activeMotion: PakkiMotionHandle | null = null;
	let listenersAttached = false;
	let routerBound = false;
	let openBase: RectBox | null = null;
	let anchorOffset = { x: 0, y: 0 };
	let openedAtMs = 0;
	let anchorTracker: PakkiScrollAnchorTracker | null = null;
	let currentVelocity = 0;
	let liveState = { x: 0, y: 0, sx: 1, sy: 1, opacity: 0, progress: 0 };
	let runGeneration = 0;

	function cancelMotion(): void {
		if (activeMotion) {
			activeMotion.cancel();
			activeMotion = null;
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
		if ((anchorTracker?.getMaxScrollDelta() ?? 0) < SCROLL_TRIGGER_THRESHOLD_PX) return;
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
		cancelMotion();
		detachListeners();
		openBase = null;
		anchorTracker = null;
		currentVelocity = 0;
		liveState = { x: 0, y: 0, sx: 1, sy: 1, opacity: 0, progress: 0 };
		isOpen.value = false;
		phase.value = 'closed';
		options.onFrame?.({ progress: 0, phase: 'closed' });
	}

	function closeImmediate(): void {
		finishClose();
	}

	function writeTransformFrame(
		x: number,
		y: number,
		sx: number,
		sy: number,
		opacity: number,
		progress: number,
	): void {
		if (!openBase) return;
		liveState = { x, y, sx, sy, opacity, progress };
		const el = options.popoverEl.value;
		if (el) {
			const tx = x - openBase.left;
			const ty = y - openBase.top;
			el.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
			el.style.opacity = clamp(opacity, 0, 1).toFixed(3);
		}
		options.onFrame?.({ progress, phase: phase.value });
	}

	function measureTargetBox(startRect: PakkiAnchorRect): RectBox {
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
		const rawTop = startRect.top + height <= vh - padding ? startRect.top : startRect.top + startRect.height - height;
		const top = clamp(rawTop, padding, vh - height - padding);
		return { left, top, width, height };
	}

	function applyStaticBoxStyle(
		base: RectBox,
		x: number,
		y: number,
		sx: number,
		sy: number,
		opacity: number,
		progress: number,
	): void {
		const tx = x - base.left;
		const ty = y - base.top;
		liveState = { x, y, sx, sy, opacity, progress };
		boxStyle.value = {
			left: `${base.left}px`,
			top: `${base.top}px`,
			width: `${base.width}px`,
			height: `${base.height}px`,
			transform: `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
			opacity: clamp(opacity, 0, 1).toFixed(3),
		};
		options.onFrame?.({ progress, phase: phase.value });
	}

	function collapse(): void {
		if (!isOpen.value || phase.value === 'closing') return;
		runGeneration++;
		const token = runGeneration;
		cancelMotion();
		detachListeners();

		const tracker = anchorTracker ?? createScrollAnchorTracker(options.anchorEl.value);
		const collapseStartAnchor = tracker.sampleRect();
		if (!useAnimation.value || !openBase || !isUsableRect(collapseStartAnchor)) {
			finishClose();
			return;
		}

		const startSnapshot = { ...liveState };
		const startRelX = startSnapshot.x - collapseStartAnchor.left;
		const startRelY = startSnapshot.y - collapseStartAnchor.top;
		const initialVel = phase.value === 'opening' ? -currentVelocity * 0.35 : 0;

		phase.value = 'closing';
		if (options.popoverEl.value) {
			options.popoverEl.value.style.pointerEvents = 'none';
		}

		activeMotion = runPakkiSpring({
			from: 0,
			to: 1,
			velocity: initialVel,
			config: closeSpring,
			onUpdate: (val) => {
				if (token !== runGeneration || phase.value !== 'closing' || !openBase) {
					cancelMotion();
					return;
				}
				const curAnchor = tracker.sampleRect();
				if (!isUsableRect(curAnchor)) {
					finishClose();
					return;
				}

				const sClamp = clamp(val, 0, 1);
				const endSx = openBase.width > 0 ? curAnchor.width / openBase.width : 1;
				const endSy = openBase.height > 0 ? curAnchor.height / openBase.height : 1;

				const curX = curAnchor.left + startRelX * (1 - val);
				const curY = curAnchor.top + startRelY * (1 - val);
				const curSx = lerp(startSnapshot.sx, endSx, sClamp);
				const curSy = lerp(startSnapshot.sy, endSy, sClamp);
				const curProgress = startSnapshot.progress * (1 - sClamp);
				const earlyFade = lerp(startSnapshot.opacity, startSnapshot.opacity * 0.88, remapProgress(sClamp, 0, 0.62));
				const curOpacity = earlyFade * (1 - remapProgress(sClamp, 0.62, 1));

				writeTransformFrame(curX, curY, curSx, curSy, curOpacity, curProgress);
			},
			onComplete: () => {
				if (token === runGeneration) {
					finishClose();
				}
			},
		});
	}

	async function open(): Promise<void> {
		if (isOpen.value && phase.value !== 'closing') {
			collapse();
			return;
		}
		const anchor = options.anchorEl.value;
		if (!anchor) return;
		const tracker = createScrollAnchorTracker(anchor);
		const startRect = tracker.sampleRect();
		if (!isUsableRect(startRect)) return;

		options.onBeforeOpen?.();
		const token = ++runGeneration;
		cancelMotion();

		anchorTracker = tracker;
		openedAtMs = window.performance.now();
		currentVelocity = 0;
		zIndex.value = claimZIndex('middle');
		boxStyle.value = {
			left: '0px',
			top: '0px',
			width: 'max-content',
			height: 'auto',
			transform: 'translate3d(0px, 0px, 0px) scale(1, 1)',
			opacity: '0',
		};
		phase.value = 'measuring';
		isOpen.value = true;
		attachListeners();

		await nextTick();
		if (token !== runGeneration || !isOpen.value || phase.value !== 'measuring') return;

		const liveStart = tracker.sampleRect();
		if (!isUsableRect(liveStart)) {
			finishClose();
			return;
		}
		options.onBeforeMeasure?.();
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
		phase.value = 'opening';
		applyStaticBoxStyle(measured, liveStart.left, liveStart.top, initSx, initSy, 0.92, 0);

		await nextTick();
		if (token !== runGeneration || !isOpen.value || phase.value !== 'opening') return;
		void options.popoverEl.value?.getBoundingClientRect();

		activeMotion = runPakkiSpring({
			from: 0,
			to: 1,
			velocity: 0,
			config: openSpring,
			onUpdate: (val, vel) => {
				if (token !== runGeneration || phase.value !== 'opening' || !openBase) {
					cancelMotion();
					return;
				}
				const curAnchor = tracker.sampleRect();
				if (!isUsableRect(curAnchor)) {
					finishClose();
					return;
				}

				currentVelocity = vel;
				const pClamp = clamp(val, 0, 1);
				const vw = window.innerWidth;
				const vh = window.innerHeight;
				const targetX = clamp(curAnchor.left + anchorOffset.x, padding, vw - openBase.width - padding);
				const targetY = clamp(curAnchor.top + anchorOffset.y, padding, vh - openBase.height - padding);
				const fromSx = openBase.width > 0 ? curAnchor.width / openBase.width : 1;
				const fromSy = openBase.height > 0 ? curAnchor.height / openBase.height : 1;

				const curX = lerp(curAnchor.left, targetX, val);
				const curY = lerp(curAnchor.top, targetY, val);
				const curSx = lerp(fromSx, 1, val);
				const curSy = lerp(fromSy, 1, val);
				const curOpacity = lerp(0.92, 1, remapProgress(pClamp, 0, 0.35));

				writeTransformFrame(curX, curY, curSx, curSy, curOpacity, pClamp);
			},
			onComplete: () => {
				if (token !== runGeneration || !openBase) return;
				const curAnchor = tracker.sampleRect();
				if (!isUsableRect(curAnchor)) {
					finishClose();
					return;
				}
				const vw = window.innerWidth;
				const vh = window.innerHeight;
				const targetX = clamp(curAnchor.left + anchorOffset.x, padding, vw - openBase.width - padding);
				const targetY = clamp(curAnchor.top + anchorOffset.y, padding, vh - openBase.height - padding);
				currentVelocity = 0;
				phase.value = 'open';
				applyStaticBoxStyle(openBase, targetX, targetY, 1, 1, 1, 1);
			},
		});
	}

	async function recomputeSize(): Promise<void> {
		if (!isOpen.value || phase.value !== 'open' || !openBase) return;
		await nextTick();
		if (!isOpen.value || phase.value !== 'open') return;
		const anchor = options.anchorEl.value;
		const inner = options.innerEl.value;
		if (!anchor || !inner) return;
		const curAnchor = anchor.getBoundingClientRect();
		if (curAnchor.width <= 0 || curAnchor.height <= 0) return;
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
		zIndex,
		boxStyle,
		open,
		collapse,
		closeImmediate,
		recomputeSize,
	};
}
