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

export type MorphRectBox = {
	left: number;
	top: number;
	width: number;
	height: number;
};

export type RelativeSlotRect = {
	x: number;
	y: number;
	width: number;
	height: number;
};

export type MorphFramePayload = {
	progress: number;
	rawProgress: number;
	phase: MorphPhase;
	anchorBox: MorphRectBox;
	curBox: MorphRectBox;
	targetBox: MorphRectBox;
};

export type UseMorphPopoverOptions = {
	anchorEl: Ref<HTMLElement | null>;
	popoverEl: Ref<HTMLDivElement | null>;
	innerEl: Ref<HTMLDivElement | null>;
	minWidth?: number;
	maxWidth?: number;
	maxHeight?: number;
	viewportPadding?: number;
	startRadiusPx?: number;
	borderRadiusPx?: number;
	openSpring?: PakkiSpringConfig;
	closeSpring?: PakkiSpringConfig;
	getTriggerBaseOpacity?: () => number;
	onBeforeOpen?: () => void;
	onBeforeMeasure?: () => void;
	onAfterMeasure?: (ctx: { anchorBox: MorphRectBox; targetBox: MorphRectBox }) => void;
	onBeforeCollapse?: (ctx: { anchorBox: MorphRectBox; targetBox: MorphRectBox }) => void;
	onFrame?: (frame: MorphFramePayload) => void;
};

const OPEN_SCROLL_GRACE_MS = 80;
const SCROLL_TRIGGER_THRESHOLD_PX = 3;
const ZERO_BOX: MorphRectBox = { left: 0, top: 0, width: 0, height: 0 };

function isUsableRect(rect: PakkiAnchorRect | null): rect is PakkiAnchorRect {
	return rect != null && rect.width > 0 && rect.height > 0;
}

export function toRelativeSlot(childRect: MorphRectBox, parentRect: MorphRectBox): RelativeSlotRect {
	return {
		x: childRect.left - parentRect.left,
		y: childRect.top - parentRect.top,
		width: Math.max(1, childRect.width),
		height: Math.max(1, childRect.height),
	};
}

export function computeSharedSlotTransform(opts: {
	startSlot: RelativeSlotRect;
	endSlot: RelativeSlotRect;
	anchorBox: MorphRectBox;
	curBox: MorphRectBox;
	targetBox: MorphRectBox;
	progress: number;
}): { tx: number; ty: number; scale: number; sx: number; sy: number } {
	const { startSlot, endSlot, anchorBox, curBox, targetBox, progress } = opts;
	const startCx = anchorBox.left + startSlot.x + startSlot.width / 2;
	const startCy = anchorBox.top + startSlot.y + startSlot.height / 2;
	const endCx = targetBox.left + endSlot.x + endSlot.width / 2;
	const endCy = targetBox.top + endSlot.y + endSlot.height / 2;

	const cx = lerp(startCx, endCx, progress);
	const cy = lerp(startCy, endCy, progress);
	const natCx = curBox.left + endSlot.x + endSlot.width / 2;
	const natCy = curBox.top + endSlot.y + endSlot.height / 2;

	const sx = lerp(startSlot.width / Math.max(1, endSlot.width), 1, progress);
	const sy = lerp(startSlot.height / Math.max(1, endSlot.height), 1, progress);
	const startMin = Math.min(startSlot.width, startSlot.height);
	const endMin = Math.max(1, Math.min(endSlot.width, endSlot.height));
	const scale = lerp(startMin / endMin, 1, progress);
	return { tx: cx - natCx, ty: cy - natCy, scale, sx, sy };
}

export function computeSharedLeftAlignedTransform(opts: {
	startSlot: RelativeSlotRect;
	endSlot: RelativeSlotRect;
	anchorBox: MorphRectBox;
	curBox: MorphRectBox;
	targetBox: MorphRectBox;
	progress: number;
}): { tx: number; ty: number; scale: number } {
	const { startSlot, endSlot, anchorBox, curBox, targetBox, progress } = opts;
	const startLeft = anchorBox.left + startSlot.x;
	const startCy = anchorBox.top + startSlot.y + startSlot.height / 2;
	const endLeft = targetBox.left + endSlot.x;
	const endCy = targetBox.top + endSlot.y + endSlot.height / 2;

	const curLeft = lerp(startLeft, endLeft, progress);
	const curCy = lerp(startCy, endCy, progress);
	const natLeft = curBox.left + endSlot.x;
	const natCy = curBox.top + endSlot.y + endSlot.height / 2;
	const scale = lerp(startSlot.height / Math.max(1, endSlot.height), 1, progress);
	return { tx: curLeft - natLeft, ty: curCy - natCy, scale };
}

export function computeClockwiseAvatarFanTransform(opts: {
	index: number;
	pivotStartSlot: RelativeSlotRect;
	pivotEndSlot: RelativeSlotRect;
	startSlot: RelativeSlotRect;
	endSlot: RelativeSlotRect;
	anchorBox: MorphRectBox;
	curBox: MorphRectBox;
	targetBox: MorphRectBox;
	progress: number;
	isOverflow?: boolean;
}): { tx: number; ty: number; scale: number; rotateDeg: number } {
	const {
		index,
		pivotStartSlot,
		pivotEndSlot,
		startSlot,
		endSlot,
		anchorBox,
		curBox,
		targetBox,
		progress,
		isOverflow = false,
	} = opts;
	const p = clamp(progress, 0, 1);
	const baseStartScale = isOverflow
		? 0.55
		: startSlot.width / Math.max(1, endSlot.width);
	const scale = lerp(baseStartScale, 1, p);

	const natCx = curBox.left + endSlot.x + endSlot.width / 2;
	const natCy = curBox.top + endSlot.y + endSlot.height / 2;

	const pStartCx = anchorBox.left + pivotStartSlot.x + pivotStartSlot.width / 2;
	const pStartCy = anchorBox.top + pivotStartSlot.y + pivotStartSlot.height / 2;
	const pEndCx = targetBox.left + pivotEndSlot.x + pivotEndSlot.width / 2;
	const pEndCy = targetBox.top + pivotEndSlot.y + pivotEndSlot.height / 2;
	const pivotCx = lerp(pStartCx, pEndCx, p);
	const pivotCy = lerp(pStartCy, pEndCy, p);

	if (index === 0) {
		return { tx: pivotCx - natCx, ty: pivotCy - natCy, scale, rotateDeg: 0 };
	}

	const sCx = anchorBox.left + startSlot.x + startSlot.width / 2;
	const sCy = anchorBox.top + startSlot.y + startSlot.height / 2;
	const eCx = targetBox.left + endSlot.x + endSlot.width / 2;
	const eCy = targetBox.top + endSlot.y + endSlot.height / 2;

	const sdx = sCx - pStartCx;
	const sdy = sCy - pStartCy;
	const edx = eCx - pEndCx;
	const edy = eCy - pEndCy;

	const rStart = Math.hypot(sdx, sdy);
	const rEnd = Math.hypot(edx, edy);
	const thetaStart = Math.atan2(sdy, sdx);
	const thetaEnd = Math.atan2(edy, edx);
	let deltaTheta = thetaEnd - thetaStart;
	if (deltaTheta < 0) deltaTheta += Math.PI * 2;
	if (deltaTheta > Math.PI * 1.25) deltaTheta -= Math.PI * 2;

	const theta = thetaStart + deltaTheta * p;
	const r = lerp(rStart, rEnd, p);
	const rawCx = pivotCx + r * Math.cos(theta);
	const rawCy = pivotCy + r * Math.sin(theta);

	const marginRight = lerp(startSlot.width * 0.45, endSlot.width * 0.55, p);
	const maxCx = Math.max(pivotCx, curBox.left + curBox.width - marginRight + 2);
	const cx = p > 0.02 && p < 0.98 ? Math.min(rawCx, maxCx) : rawCx;
	const cy = rawCy;
	const rotateDeg = Math.sin(p * Math.PI) * 26;

	return { tx: cx - natCx, ty: cy - natCy, scale, rotateDeg };
}

function resetPopoverDom(popEl: HTMLDivElement | null, innerEl: HTMLDivElement | null): void {
	if (popEl) {
		popEl.style.width = '';
		popEl.style.height = '';
		popEl.style.transform = '';
		popEl.style.borderRadius = '';
		popEl.style.opacity = '0';
		popEl.style.pointerEvents = 'none';
	}
	if (innerEl) {
		innerEl.style.width = '';
	}
}

function applyPopoverDomBox(
	popEl: HTMLDivElement | null,
	curBox: MorphRectBox,
	radiusPx: number,
	pointerEvents: 'auto' | 'none',
): void {
	if (!popEl) return;
	popEl.style.left = '0px';
	popEl.style.top = '0px';
	popEl.style.width = `${curBox.width.toFixed(2)}px`;
	popEl.style.height = `${curBox.height.toFixed(2)}px`;
	popEl.style.transform = `translate3d(${curBox.left.toFixed(2)}px, ${curBox.top.toFixed(2)}px, 0px)`;
	popEl.style.borderRadius = `${radiusPx.toFixed(2)}px`;
	popEl.style.pointerEvents = pointerEvents;
}

export function useMorphPopover(options: UseMorphPopoverOptions) {
	const minWidthOpt = options.minWidth ?? 210;
	const maxWidthOpt = options.maxWidth ?? 360;
	const maxHeightOpt = options.maxHeight ?? 320;
	const padding = options.viewportPadding ?? 8;
	const radiusPx = options.borderRadiusPx ?? 16;
	const startRadiusOpt = options.startRadiusPx;
	const openSpring = options.openSpring ?? PAKKI_SPRINGS.morphOpen;
	const closeSpring = options.closeSpring ?? PAKKI_SPRINGS.morphClose;

	const isOpen = ref(false);
	const phase = ref<MorphPhase>('closed');
	const zIndex = ref(2000000);

	const useAnimation = computed(() => shouldAnimatePakki());

	let activeMotion: PakkiMotionHandle | null = null;
	let listenersAttached = false;
	let routerBound = false;
	let openBase: MorphRectBox | null = null;
	let anchorOffset = { x: 0, y: 0 };
	let openedAtMs = 0;
	let anchorTracker: PakkiScrollAnchorTracker | null = null;
	let currentVelocity = 0;
	let liveState: { box: MorphRectBox; targetBox: MorphRectBox; progress: number } = {
		box: ZERO_BOX,
		targetBox: ZERO_BOX,
		progress: 0,
	};
	let runGeneration = 0;

	function cancelMotion(): void {
		if (activeMotion) {
			activeMotion.cancel();
			activeMotion = null;
		}
	}

	function resolveStartRadius(anchorBox: MorphRectBox): number {
		if (startRadiusOpt != null) return startRadiusOpt;
		return Math.min(radiusPx, Math.max(6, anchorBox.height / 2));
	}

	function applyTriggerFade(curPhase: MorphPhase, progress: number): void {
		const trigger = options.anchorEl.value;
		if (!trigger) return;
		if (curPhase === 'closed' || curPhase === 'measuring') {
			trigger.style.opacity = '';
			trigger.style.pointerEvents = '';
			return;
		}
		const baseOp = options.getTriggerBaseOpacity?.() ?? 1;
		const triggerOp = curPhase === 'open'
			? 0
			: baseOp * (1 - remapProgress(progress, 0.03, 0.16));
		trigger.style.opacity = triggerOp.toFixed(3);
		trigger.style.pointerEvents = 'none';
	}

	function writeBoxFrame(
		curBox: MorphRectBox,
		anchorBox: MorphRectBox,
		targetBox: MorphRectBox,
		progress: number,
		rawProgress: number,
		curPhase: MorphPhase,
	): void {
		liveState = { box: curBox, targetBox, progress };
		const startR = resolveStartRadius(anchorBox);
		const curR = lerp(startR, radiusPx, clamp(progress, 0, 1));
		applyPopoverDomBox(
			options.popoverEl.value,
			curBox,
			curR,
			curPhase === 'open' ? 'auto' : 'none',
		);
		applyTriggerFade(curPhase, progress);
		options.onFrame?.({
			progress,
			rawProgress,
			phase: curPhase,
			anchorBox,
			curBox,
			targetBox,
		});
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
		const hadPopoverFocus = options.popoverEl.value?.contains(window.document.activeElement) ?? false;
		runGeneration++;
		cancelMotion();
		detachListeners();
		openBase = null;
		anchorTracker = null;
		currentVelocity = 0;
		liveState = { box: ZERO_BOX, targetBox: ZERO_BOX, progress: 0 };
		isOpen.value = false;
		phase.value = 'closed';
		applyTriggerFade('closed', 0);
		options.onFrame?.({
			progress: 0,
			rawProgress: 0,
			phase: 'closed',
			anchorBox: ZERO_BOX,
			curBox: ZERO_BOX,
			targetBox: ZERO_BOX,
		});
		if (hadPopoverFocus) {
			options.anchorEl.value?.focus({ preventScroll: true });
		}
	}

	function closeImmediate(): void {
		finishClose();
	}

	function measureTargetBox(startRect: PakkiAnchorRect): MorphRectBox {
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
		const top = clamp(rawTop, padding, Math.max(padding, vh - height - padding));
		return { left, top, width, height };
	}

	function computeLiveTargetBox(anchor: PakkiAnchorRect, base: MorphRectBox): MorphRectBox {
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		return {
			left: clamp(anchor.left + anchorOffset.x, padding, vw - base.width - padding),
			top: clamp(anchor.top + anchorOffset.y, padding, Math.max(padding, vh - base.height - padding)),
			width: base.width,
			height: base.height,
		};
	}

	function collapse(): void {
		if (!isOpen.value || phase.value === 'closing') return;
		runGeneration++;
		const token = runGeneration;
		const wasOpening = phase.value === 'opening';
		const wasOpen = phase.value === 'open';
		const openingVel = wasOpening ? currentVelocity : 0;
		cancelMotion();
		detachListeners();

		const tracker = anchorTracker ?? createScrollAnchorTracker(options.anchorEl.value);
		const collapseStartAnchor = tracker.sampleRect();
		if (!useAnimation.value || !openBase || !isUsableRect(collapseStartAnchor)) {
			finishClose();
			return;
		}

		const startSnapshot = {
			box: { ...liveState.box },
			targetBox: { ...liveState.targetBox },
			progress: liveState.progress,
		};
		if (wasOpen) {
			options.onBeforeCollapse?.({
				anchorBox: collapseStartAnchor,
				targetBox: startSnapshot.targetBox,
			});
		}

		const startRelX = startSnapshot.box.left - collapseStartAnchor.left;
		const startRelY = startSnapshot.box.top - collapseStartAnchor.top;
		const targetRelX = startSnapshot.targetBox.left - collapseStartAnchor.left;
		const targetRelY = startSnapshot.targetBox.top - collapseStartAnchor.top;
		const initialVel = wasOpening ? -openingVel * 0.35 : 0;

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
				const curProgress = clamp(startSnapshot.progress * (1 - sClamp), 0, 1);
				const curX = curAnchor.left + startRelX * (1 - val);
				const curY = curAnchor.top + startRelY * (1 - val);
				const curW = Math.max(1, lerp(startSnapshot.box.width, curAnchor.width, sClamp));
				const curH = Math.max(1, lerp(startSnapshot.box.height, curAnchor.height, sClamp));
				const targetNow: MorphRectBox = {
					left: curAnchor.left + targetRelX,
					top: curAnchor.top + targetRelY,
					width: startSnapshot.targetBox.width,
					height: startSnapshot.targetBox.height,
				};

				writeBoxFrame(
					{ left: curX, top: curY, width: curW, height: curH },
					curAnchor,
					targetNow,
					curProgress,
					curProgress,
					'closing',
				);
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

		const popEl = options.popoverEl.value;
		const inner = options.innerEl.value;
		resetPopoverDom(popEl, inner);
		options.onBeforeMeasure?.();
		const measured = measureTargetBox(liveStart);
		openBase = measured;
		anchorOffset = {
			x: measured.left - liveStart.left,
			y: measured.top - liveStart.top,
		};

		if (inner) {
			inner.style.width = `${measured.width}px`;
		}
		applyPopoverDomBox(popEl, measured, radiusPx, 'none');
		options.onAfterMeasure?.({ anchorBox: liveStart, targetBox: measured });

		if (!useAnimation.value) {
			phase.value = 'open';
			writeBoxFrame(measured, liveStart, measured, 1, 1, 'open');
			return;
		}

		phase.value = 'opening';
		writeBoxFrame(liveStart, liveStart, measured, 0, 0, 'opening');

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
				const targetBox = computeLiveTargetBox(curAnchor, openBase);
				const curX = lerp(curAnchor.left, targetBox.left, val);
				const curY = lerp(curAnchor.top, targetBox.top, val);
				const curW = Math.max(1, lerp(curAnchor.width, openBase.width, pClamp));
				const curH = Math.max(1, lerp(curAnchor.height, openBase.height, pClamp));

				writeBoxFrame(
					{ left: curX, top: curY, width: curW, height: curH },
					curAnchor,
					targetBox,
					pClamp,
					val,
					'opening',
				);
			},
			onComplete: () => {
				if (token !== runGeneration || !openBase) return;
				const curAnchor = tracker.sampleRect();
				if (!isUsableRect(curAnchor)) {
					finishClose();
					return;
				}
				const targetBox = computeLiveTargetBox(curAnchor, openBase);
				currentVelocity = 0;
				phase.value = 'open';
				writeBoxFrame(targetBox, curAnchor, targetBox, 1, 1, 'open');
			},
		});
	}

	async function recomputeSize(): Promise<void> {
		if (!isOpen.value || !openBase) return;
		if (phase.value !== 'open' && phase.value !== 'opening') return;
		await nextTick();
		if (!isOpen.value || !openBase) return;
		if (phase.value !== 'open' && phase.value !== 'opening') return;
		const anchor = options.anchorEl.value;
		const inner = options.innerEl.value;
		if (!anchor || !inner) return;
		const curAnchor = anchor.getBoundingClientRect();
		if (curAnchor.width <= 0 || curAnchor.height <= 0) return;

		options.onBeforeMeasure?.();
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const maxW = Math.max(180, Math.min(maxWidthOpt, vw - padding * 2));
		const maxH = Math.max(44, Math.min(maxHeightOpt, vh - padding * 2));
		inner.style.width = 'max-content';
		const naturalW = Math.ceil(Math.max(inner.offsetWidth, inner.scrollWidth)) + 4;
		const naturalH = Math.ceil(inner.scrollHeight) + 2;
		const nextW = Math.min(maxW, Math.max(openBase.width, naturalW));
		const nextH = Math.min(maxH, Math.max(openBase.height, naturalH));
		inner.style.width = `${nextW}px`;
		const nextLeft = clamp(openBase.left, padding, vw - nextW - padding);
		const nextTop = clamp(openBase.top, padding, Math.max(padding, vh - nextH - padding));
		openBase = { left: nextLeft, top: nextTop, width: nextW, height: nextH };
		anchorOffset = {
			x: nextLeft - curAnchor.left,
			y: nextTop - curAnchor.top,
		};
		if (phase.value === 'open') {
			writeBoxFrame(openBase, curAnchor, openBase, 1, 1, 'open');
			options.onAfterMeasure?.({ anchorBox: curAnchor, targetBox: openBase });
		}
	}

	onBeforeUnmount(() => {
		finishClose();
	});

	return {
		isOpen,
		phase,
		zIndex,
		open,
		collapse,
		closeImmediate,
		recomputeSize,
	};
}
