/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../core/host-context.js';
import {
	PAKKI_SPRINGS,
	clamp,
	createScrollAnchorTracker,
	lerp,
	remapProgress,
	runPakkiSpring,
	shouldAnimatePakki,
} from '../core/pakki-motion.js';
import type {
	PakkiAnchorRect,
	PakkiMotionHandle,
	PakkiScrollAnchorTracker,
	PakkiSpringConfig,
} from '../core/pakki-motion.js';
import { claimPakkiZIndex } from '../overlays/overlay-stack.js';
import { usePakkiMfmContext } from './mfm-context.js';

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
	anchorEl: RefObject<HTMLElement | null>;
	popoverEl: RefObject<HTMLDivElement | null>;
	innerEl: RefObject<HTMLDivElement | null>;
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
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const mfmCtx = usePakkiMfmContext();

	const minWidthOpt = options.minWidth ?? 210;
	const maxWidthOpt = options.maxWidth ?? 360;
	const maxHeightOpt = options.maxHeight ?? 320;
	const padding = options.viewportPadding ?? 8;
	const radiusPx = options.borderRadiusPx ?? 16;
	const startRadiusOpt = options.startRadiusPx;
	const openSpring = options.openSpring ?? PAKKI_SPRINGS.morphOpen;
	const closeSpring = options.closeSpring ?? PAKKI_SPRINGS.morphClose;
	const animated = snapshot ? snapshot.animation : shouldAnimatePakki();

	const [isOpen, setIsOpen] = useState(false);
	const [phase, setPhase] = useState<MorphPhase>('closed');
	const [zIndex, setZIndex] = useState(2_000_000);

	const isOpenRef = useRef(isOpen);
	const phaseRef = useRef(phase);
	isOpenRef.current = isOpen;
	phaseRef.current = phase;

	const animatedRef = useRef(animated);
	animatedRef.current = animated;

	const optionsRef = useRef(options);
	optionsRef.current = options;

	const activeMotionRef = useRef<PakkiMotionHandle | null>(null);
	const listenersAttachedRef = useRef(false);
	const routeUnsubRef = useRef<(() => void) | null>(null);
	const openBaseRef = useRef<MorphRectBox | null>(null);
	const anchorOffsetRef = useRef({ x: 0, y: 0 });
	const openedAtMsRef = useRef(0);
	const anchorTrackerRef = useRef<PakkiScrollAnchorTracker | null>(null);
	const currentVelocityRef = useRef(0);
	const liveStateRef = useRef<{ box: MorphRectBox; targetBox: MorphRectBox; progress: number }>({
		box: ZERO_BOX,
		targetBox: ZERO_BOX,
		progress: 0,
	});
	const runGenRef = useRef(0);
	const collapseRef = useRef<() => void>(() => {});

	const cancelMotion = useCallback(() => {
		if (activeMotionRef.current) {
			activeMotionRef.current.cancel();
			activeMotionRef.current = null;
		}
	}, []);

	const resolveStartRadius = useCallback((anchorBox: MorphRectBox): number => {
		if (startRadiusOpt != null) return startRadiusOpt;
		return Math.min(radiusPx, Math.max(6, anchorBox.height / 2));
	}, [radiusPx, startRadiusOpt]);

	const applyTriggerFade = useCallback((curPhase: MorphPhase, progress: number) => {
		const trigger = optionsRef.current.anchorEl.current;
		if (!trigger) return;
		if (curPhase === 'closed' || curPhase === 'measuring') {
			trigger.style.opacity = '';
			trigger.style.pointerEvents = '';
			return;
		}
		const baseOp = optionsRef.current.getTriggerBaseOpacity?.() ?? 1;
		const triggerOp = curPhase === 'open'
			? 0
			: baseOp * (1 - remapProgress(progress, 0.03, 0.16));
		trigger.style.opacity = triggerOp.toFixed(3);
		trigger.style.pointerEvents = 'none';
	}, []);

	const writeBoxFrame = useCallback((
		curBox: MorphRectBox,
		anchorBox: MorphRectBox,
		targetBox: MorphRectBox,
		progress: number,
		rawProgress: number,
		curPhase: MorphPhase,
	) => {
		liveStateRef.current = { box: curBox, targetBox, progress };
		const startR = resolveStartRadius(anchorBox);
		const curR = lerp(startR, radiusPx, clamp(progress, 0, 1));
		applyPopoverDomBox(
			optionsRef.current.popoverEl.current,
			curBox,
			curR,
			curPhase === 'open' ? 'auto' : 'none',
		);
		applyTriggerFade(curPhase, progress);
		optionsRef.current.onFrame?.({
			progress,
			rawProgress,
			phase: curPhase,
			anchorBox,
			curBox,
			targetBox,
		});
	}, [applyTriggerFade, radiusPx, resolveStartRadius]);

	const handlersRef = useRef<{
		onOutsidePointerDown: (ev: PointerEvent) => void;
		onOutsideScroll: (ev: Event) => void;
		onKeydown: (ev: KeyboardEvent) => void;
		closeImmediate: () => void;
	} | null>(null);

	const detachListeners = useCallback(() => {
		if (listenersAttachedRef.current && handlersRef.current) {
			listenersAttachedRef.current = false;
			if (typeof window !== 'undefined') {
				window.document.removeEventListener('pointerdown', handlersRef.current.onOutsidePointerDown, true);
				window.document.removeEventListener('keydown', handlersRef.current.onKeydown, true);
				window.removeEventListener('scroll', handlersRef.current.onOutsideScroll, true);
				window.removeEventListener('resize', handlersRef.current.closeImmediate);
			}
		}
		if (routeUnsubRef.current) {
			routeUnsubRef.current();
			routeUnsubRef.current = null;
		}
	}, []);

	const finishClose = useCallback(() => {
		const hadPopoverFocus = typeof window !== 'undefined'
			&& (optionsRef.current.popoverEl.current?.contains(window.document.activeElement) ?? false);
		runGenRef.current++;
		cancelMotion();
		detachListeners();
		openBaseRef.current = null;
		anchorTrackerRef.current = null;
		currentVelocityRef.current = 0;
		liveStateRef.current = { box: ZERO_BOX, targetBox: ZERO_BOX, progress: 0 };
		isOpenRef.current = false;
		phaseRef.current = 'closed';
		setIsOpen(false);
		setPhase('closed');
		applyTriggerFade('closed', 0);
		optionsRef.current.onFrame?.({
			progress: 0,
			rawProgress: 0,
			phase: 'closed',
			anchorBox: ZERO_BOX,
			curBox: ZERO_BOX,
			targetBox: ZERO_BOX,
		});
		if (hadPopoverFocus) {
			optionsRef.current.anchorEl.current?.focus({ preventScroll: true });
		}
	}, [applyTriggerFade, cancelMotion, detachListeners]);

	const closeImmediate = useCallback(() => {
		finishClose();
	}, [finishClose]);

	const measureTargetBox = useCallback((startRect: PakkiAnchorRect): MorphRectBox => {
		const inner = optionsRef.current.innerEl.current;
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
	}, [maxHeightOpt, maxWidthOpt, minWidthOpt, padding]);

	const computeLiveTargetBox = useCallback((anchor: PakkiAnchorRect, base: MorphRectBox): MorphRectBox => {
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		return {
			left: clamp(anchor.left + anchorOffsetRef.current.x, padding, vw - base.width - padding),
			top: clamp(anchor.top + anchorOffsetRef.current.y, padding, Math.max(padding, vh - base.height - padding)),
			width: base.width,
			height: base.height,
		};
	}, [padding]);

	const collapse = useCallback(() => {
		if (!isOpenRef.current || phaseRef.current === 'closing') return;
		const token = ++runGenRef.current;
		const wasOpening = phaseRef.current === 'opening';
		const wasOpen = phaseRef.current === 'open';
		const openingVel = wasOpening ? currentVelocityRef.current : 0;
		cancelMotion();
		detachListeners();

		const tracker = anchorTrackerRef.current ?? createScrollAnchorTracker(optionsRef.current.anchorEl.current);
		const collapseStartAnchor = tracker.sampleRect();
		if (!animatedRef.current || !openBaseRef.current || !isUsableRect(collapseStartAnchor)) {
			finishClose();
			return;
		}

		const startSnapshot = {
			box: { ...liveStateRef.current.box },
			targetBox: { ...liveStateRef.current.targetBox },
			progress: liveStateRef.current.progress,
		};
		if (wasOpen) {
			optionsRef.current.onBeforeCollapse?.({
				anchorBox: collapseStartAnchor,
				targetBox: startSnapshot.targetBox,
			});
		}

		const startRelX = startSnapshot.box.left - collapseStartAnchor.left;
		const startRelY = startSnapshot.box.top - collapseStartAnchor.top;
		const targetRelX = startSnapshot.targetBox.left - collapseStartAnchor.left;
		const targetRelY = startSnapshot.targetBox.top - collapseStartAnchor.top;
		const initialVel = wasOpening ? -openingVel * 0.35 : 0;

		phaseRef.current = 'closing';
		setPhase('closing');
		if (optionsRef.current.popoverEl.current) {
			optionsRef.current.popoverEl.current.style.pointerEvents = 'none';
		}

		activeMotionRef.current = runPakkiSpring({
			from: 0,
			to: 1,
			velocity: initialVel,
			config: closeSpring,
			onUpdate: (val) => {
				if (token !== runGenRef.current || phaseRef.current !== 'closing' || !openBaseRef.current) {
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
				if (token === runGenRef.current) {
					finishClose();
				}
			},
		});
	}, [cancelMotion, closeSpring, detachListeners, finishClose, writeBoxFrame]);

	collapseRef.current = collapse;

	handlersRef.current = {
		onOutsidePointerDown: (ev: PointerEvent) => {
			if (!isOpenRef.current) return;
			const target = ev.target;
			if (target instanceof Node && optionsRef.current.popoverEl.current?.contains(target)) return;
			collapseRef.current();
		},
		onOutsideScroll: (ev: Event) => {
			if (!isOpenRef.current || phaseRef.current === 'measuring' || phaseRef.current === 'closing') return;
			const target = ev.target;
			if (target instanceof Node && optionsRef.current.popoverEl.current?.contains(target)) return;
			if (window.performance.now() - openedAtMsRef.current < OPEN_SCROLL_GRACE_MS) return;
			if ((anchorTrackerRef.current?.getMaxScrollDelta() ?? 0) < SCROLL_TRIGGER_THRESHOLD_PX) return;
			collapseRef.current();
		},
		onKeydown: (ev: KeyboardEvent) => {
			if (ev.key === 'Escape') {
				ev.stopPropagation();
				collapseRef.current();
			}
		},
		closeImmediate,
	};

	const attachListeners = useCallback(() => {
		if (typeof window === 'undefined') return;
		if (!listenersAttachedRef.current && handlersRef.current) {
			listenersAttachedRef.current = true;
			window.document.addEventListener('pointerdown', handlersRef.current.onOutsidePointerDown, true);
			window.document.addEventListener('keydown', handlersRef.current.onKeydown, true);
			window.addEventListener('scroll', handlersRef.current.onOutsideScroll, true);
			window.addEventListener('resize', handlersRef.current.closeImmediate);
		}
		routeUnsubRef.current?.();
		const unsubs: Array<() => void> = [];
		if (mfmCtx?.subscribeRouteChange) {
			unsubs.push(mfmCtx.subscribeRouteChange(closeImmediate));
		}
		if (bridge) {
			let prevPath = bridge.getSnapshot().fullPath;
			unsubs.push(bridge.subscribe(() => {
				const nextPath = bridge.getSnapshot().fullPath;
				if (nextPath !== prevPath) {
					prevPath = nextPath;
					closeImmediate();
				}
			}));
		}
		const onPopstate = () => closeImmediate();
		window.addEventListener('popstate', onPopstate);
		unsubs.push(() => window.removeEventListener('popstate', onPopstate));
		routeUnsubRef.current = () => {
			for (const unsub of unsubs) unsub();
		};
	}, [bridge, closeImmediate, mfmCtx]);

	const open = useCallback((): boolean => {
		if (isOpenRef.current && phaseRef.current !== 'closing') {
			collapse();
			return false;
		}
		const anchor = optionsRef.current.anchorEl.current;
		if (!anchor || typeof window === 'undefined') return false;
		const tracker = createScrollAnchorTracker(anchor);
		const startRect = tracker.sampleRect();
		if (!isUsableRect(startRect)) return false;

		optionsRef.current.onBeforeOpen?.();
		runGenRef.current++;
		cancelMotion();

		anchorTrackerRef.current = tracker;
		openedAtMsRef.current = window.performance.now();
		currentVelocityRef.current = 0;
		const claimed = claimPakkiZIndex('middle');
		setZIndex(claimed);
		phaseRef.current = 'measuring';
		isOpenRef.current = true;
		setPhase('measuring');
		setIsOpen(true);
		attachListeners();
		return true;
	}, [attachListeners, cancelMotion, collapse]);

	useLayoutEffect(() => {
		if (!isOpen || phase !== 'measuring' || typeof window === 'undefined') return;
		const token = runGenRef.current;
		const tracker = anchorTrackerRef.current;
		if (!tracker) {
			finishClose();
			return;
		}
		const liveStart = tracker.sampleRect();
		if (!isUsableRect(liveStart)) {
			finishClose();
			return;
		}

		const popEl = optionsRef.current.popoverEl.current;
		const inner = optionsRef.current.innerEl.current;
		resetPopoverDom(popEl, inner);
		optionsRef.current.onBeforeMeasure?.();
		const measured = measureTargetBox(liveStart);
		openBaseRef.current = measured;
		anchorOffsetRef.current = {
			x: measured.left - liveStart.left,
			y: measured.top - liveStart.top,
		};

		if (inner) {
			inner.style.width = `${measured.width}px`;
		}
		applyPopoverDomBox(popEl, measured, radiusPx, 'none');
		optionsRef.current.onAfterMeasure?.({ anchorBox: liveStart, targetBox: measured });

		if (!animatedRef.current) {
			phaseRef.current = 'open';
			setPhase('open');
			writeBoxFrame(measured, liveStart, measured, 1, 1, 'open');
			return;
		}

		phaseRef.current = 'opening';
		setPhase('opening');
		writeBoxFrame(liveStart, liveStart, measured, 0, 0, 'opening');

		activeMotionRef.current = runPakkiSpring({
			from: 0,
			to: 1,
			velocity: 0,
			config: openSpring,
			onUpdate: (val, vel) => {
				if (token !== runGenRef.current || phaseRef.current !== 'opening' || !openBaseRef.current) {
					cancelMotion();
					return;
				}
				const curAnchor = tracker.sampleRect();
				if (!isUsableRect(curAnchor)) {
					finishClose();
					return;
				}

				currentVelocityRef.current = vel;
				const pClamp = clamp(val, 0, 1);
				const targetBox = computeLiveTargetBox(curAnchor, openBaseRef.current);
				const curX = lerp(curAnchor.left, targetBox.left, val);
				const curY = lerp(curAnchor.top, targetBox.top, val);
				const curW = Math.max(1, lerp(curAnchor.width, openBaseRef.current.width, pClamp));
				const curH = Math.max(1, lerp(curAnchor.height, openBaseRef.current.height, pClamp));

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
				if (token !== runGenRef.current || !openBaseRef.current) return;
				const curAnchor = tracker.sampleRect();
				if (!isUsableRect(curAnchor)) {
					finishClose();
					return;
				}
				const targetBox = computeLiveTargetBox(curAnchor, openBaseRef.current);
				currentVelocityRef.current = 0;
				phaseRef.current = 'open';
				setPhase('open');
				writeBoxFrame(targetBox, curAnchor, targetBox, 1, 1, 'open');
			},
		});
	}, [cancelMotion, computeLiveTargetBox, finishClose, isOpen, measureTargetBox, openSpring, phase, radiusPx, writeBoxFrame]);

	const recomputeSize = useCallback(() => {
		if (!isOpenRef.current || !openBaseRef.current || typeof window === 'undefined') return;
		if (phaseRef.current !== 'open' && phaseRef.current !== 'opening') return;
		window.requestAnimationFrame(() => {
			if (!isOpenRef.current || !openBaseRef.current) return;
			if (phaseRef.current !== 'open' && phaseRef.current !== 'opening') return;
			const anchor = optionsRef.current.anchorEl.current;
			const inner = optionsRef.current.innerEl.current;
			if (!anchor || !inner) return;
			const curAnchor = anchor.getBoundingClientRect();
			if (curAnchor.width <= 0 || curAnchor.height <= 0) return;

			optionsRef.current.onBeforeMeasure?.();
			const vw = window.innerWidth;
			const vh = window.innerHeight;
			const maxW = Math.max(180, Math.min(maxWidthOpt, vw - padding * 2));
			const maxH = Math.max(44, Math.min(maxHeightOpt, vh - padding * 2));
			inner.style.width = 'max-content';
			const naturalW = Math.ceil(Math.max(inner.offsetWidth, inner.scrollWidth)) + 4;
			const naturalH = Math.ceil(inner.scrollHeight) + 2;
			const nextW = Math.min(maxW, Math.max(openBaseRef.current.width, naturalW));
			const nextH = Math.min(maxH, Math.max(openBaseRef.current.height, naturalH));
			inner.style.width = `${nextW}px`;
			const nextLeft = clamp(openBaseRef.current.left, padding, vw - nextW - padding);
			const nextTop = clamp(openBaseRef.current.top, padding, Math.max(padding, vh - nextH - padding));
			openBaseRef.current = { left: nextLeft, top: nextTop, width: nextW, height: nextH };
			anchorOffsetRef.current = {
				x: nextLeft - curAnchor.left,
				y: nextTop - curAnchor.top,
			};
			if (phaseRef.current === 'open') {
				writeBoxFrame(openBaseRef.current, curAnchor, openBaseRef.current, 1, 1, 'open');
				optionsRef.current.onAfterMeasure?.({ anchorBox: curAnchor, targetBox: openBaseRef.current });
			}
		});
	}, [maxHeightOpt, maxWidthOpt, padding, writeBoxFrame]);

	useEffect(() => () => {
		finishClose();
	}, [finishClose]);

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
