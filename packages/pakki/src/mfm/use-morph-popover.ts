/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import {
	PAKKI_SPRINGS,
	clamp,
	createScrollAnchorTracker,
	lerp,
	remapProgress,
	shouldAnimatePakki,
	type PakkiAnchorRect,
	type PakkiScrollAnchorTracker,
	type PakkiSpringConfig,
} from '@/core/motion.js';
import { subscribeRoute } from '@/core/router.js';
import { claimZIndex, measureSafeContentBounds, registerDismissableLayer, type SafeContentBounds } from '@/motion/layers.js';
import { Spring1D, hapticTick } from '@/motion/spring.js';
import {
	INITIAL_MORPH_BOX_STYLE,
	MEASURING_MORPH_BOX_STYLE,
	computeMorphTargetBox,
	computeStickyClipPath,
	isUsableRect,
	type MorphRectBox,
} from '@/mfm/morph-popover-geometry.js';

export type MorphPhase = 'closed' | 'measuring' | 'opening' | 'open' | 'closing';

export type MorphFramePayload = {
	progress: number;
	phase: MorphPhase;
};

export type UseMorphPopoverOptions = {
	anchorEl: RefObject<HTMLElement | null>;
	popoverEl: RefObject<HTMLDivElement | null>;
	innerEl: RefObject<HTMLDivElement | null>;
	minWidth?: number;
	maxWidth?: number;
	maxHeight?: number;
	viewportPadding?: number;
	borderRadiusPx?: number;
	openSpring?: PakkiSpringConfig;
	closeSpring?: PakkiSpringConfig;
	onBeforeOpen?: () => void;
	onBeforeMeasure?: () => void;
	onFrame?: (frame: MorphFramePayload) => void;
};

const OPEN_SCROLL_GRACE_MS = 80;
const SCROLL_TRIGGER_THRESHOLD_PX = 3;

export function useMorphPopover(options: UseMorphPopoverOptions) {
	const minWidthOpt = options.minWidth ?? 210;
	const maxWidthOpt = options.maxWidth ?? 360;
	const maxHeightOpt = options.maxHeight ?? 320;
	const padding = options.viewportPadding ?? 8;
	const radiusPx = options.borderRadiusPx ?? 16;
	const openSpring = options.openSpring ?? PAKKI_SPRINGS.morphOpen;
	const closeSpring = options.closeSpring ?? PAKKI_SPRINGS.morphClose;

	const [isOpen, setIsOpen] = useState(false);
	const [phase, setPhase] = useState<MorphPhase>('closed');
	const [zIndex, setZIndex] = useState(1_000_000);
	const [boxStyle, setBoxStyle] = useState<CSSProperties>(INITIAL_MORPH_BOX_STYLE);

	const isOpenRef = useRef(isOpen);
	const phaseRef = useRef(phase);
	isOpenRef.current = isOpen;
	phaseRef.current = phase;

	const optionsRef = useRef(options);
	optionsRef.current = options;

	const springRef = useRef<Spring1D | null>(null);
	const listenersAttachedRef = useRef(false);
	const dismissUnregRef = useRef<(() => void) | null>(null);
	const routerUnsubRef = useRef<(() => void) | null>(null);
	const openBaseRef = useRef<MorphRectBox | null>(null);
	const anchorOffsetRef = useRef({ x: 0, y: 0 });
	const openedAtMsRef = useRef(0);
	const anchorTrackerRef = useRef<PakkiScrollAnchorTracker | null>(null);
	const safeBoundsRef = useRef<SafeContentBounds>({ top: padding, bottom: 9999, left: padding, right: 9999, isInsideModal: false });
	const liveStateRef = useRef({ x: 0, y: 0, sx: 1, sy: 1, opacity: 0, progress: 0 });
	const runGenRef = useRef(0);
	const collapseRef = useRef<() => void>(() => {});

	const cancelMotion = useCallback(() => {
		springRef.current?.stop();
	}, []);

	const writeTransformFrame = useCallback((
		x: number,
		y: number,
		sx: number,
		sy: number,
		opacity: number,
		progress: number,
		curPhase: MorphPhase,
	) => {
		const base = openBaseRef.current;
		if (!base) return;
		liveStateRef.current = { x, y, sx, sy, opacity, progress };
		const el = optionsRef.current.popoverEl.current;
		if (el) {
			const tx = x - base.left;
			const ty = y - base.top;
			el.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
			el.style.opacity = clamp(opacity, 0, 1).toFixed(3);
			el.style.clipPath = computeStickyClipPath(y, base.height, sy, safeBoundsRef.current, radiusPx);
		}
		optionsRef.current.onFrame?.({ progress, phase: curPhase });
	}, [radiusPx]);

	const applyStaticBoxStyle = useCallback((
		base: MorphRectBox,
		x: number,
		y: number,
		sx: number,
		sy: number,
		opacity: number,
		progress: number,
		curPhase: MorphPhase,
	) => {
		const tx = x - base.left;
		const ty = y - base.top;
		liveStateRef.current = { x, y, sx, sy, opacity, progress };
		const clipPath = computeStickyClipPath(y, base.height, sy, safeBoundsRef.current, radiusPx);
		setBoxStyle({
			left: `${base.left}px`,
			top: `${base.top}px`,
			width: `${base.width}px`,
			height: `${base.height}px`,
			transform: `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
			opacity: clamp(opacity, 0, 1).toFixed(3),
			...(clipPath ? { clipPath } : {}),
		});
		optionsRef.current.onFrame?.({ progress, phase: curPhase });
	}, [radiusPx]);

	const measureTargetBox = useCallback((startRect: PakkiAnchorRect): MorphRectBox => {
		const inner = optionsRef.current.innerEl.current;
		const safe = measureSafeContentBounds(optionsRef.current.anchorEl.current, padding);
		safeBoundsRef.current = safe;
		return computeMorphTargetBox({
			startRect,
			innerEl: inner,
			safe,
			viewportWidth: window.innerWidth,
			padding,
			minWidth: minWidthOpt,
			maxWidth: maxWidthOpt,
			maxHeight: maxHeightOpt,
		});
	}, [maxHeightOpt, maxWidthOpt, minWidthOpt, padding]);

	const handlersRef = useRef<{
		onOutsidePointerDown: (ev: PointerEvent) => void;
		onOutsideScroll: (ev: Event) => void;
		closeImmediate: () => void;
	} | null>(null);

	const detachListeners = useCallback(() => {
		if (listenersAttachedRef.current && handlersRef.current) {
			listenersAttachedRef.current = false;
			window.document.removeEventListener('pointerdown', handlersRef.current.onOutsidePointerDown, true);
			window.removeEventListener('scroll', handlersRef.current.onOutsideScroll, true);
			window.removeEventListener('resize', handlersRef.current.closeImmediate);
		}
		if (dismissUnregRef.current) {
			dismissUnregRef.current();
			dismissUnregRef.current = null;
		}
		if (routerUnsubRef.current) {
			routerUnsubRef.current();
			routerUnsubRef.current = null;
		}
	}, []);

	const finishClose = useCallback(() => {
		runGenRef.current++;
		cancelMotion();
		detachListeners();
		openBaseRef.current = null;
		anchorTrackerRef.current = null;
		liveStateRef.current = { x: 0, y: 0, sx: 1, sy: 1, opacity: 0, progress: 0 };
		isOpenRef.current = false;
		phaseRef.current = 'closed';
		setIsOpen(false);
		setPhase('closed');
		optionsRef.current.onFrame?.({ progress: 0, phase: 'closed' });
	}, [cancelMotion, detachListeners]);

	const collapse = useCallback(() => {
		if (!isOpenRef.current || phaseRef.current === 'closing') return;
		const token = ++runGenRef.current;
		const spring = springRef.current ?? new Spring1D(0);
		springRef.current = spring;
		const openingVel = phaseRef.current === 'opening' ? spring.velocity : 0;
		cancelMotion();
		detachListeners();

		const tracker = anchorTrackerRef.current ?? createScrollAnchorTracker(optionsRef.current.anchorEl.current);
		const collapseStartAnchor = tracker.sampleRect();
		const base = openBaseRef.current;
		if (!shouldAnimatePakki() || !base || !isUsableRect(collapseStartAnchor)) {
			finishClose();
			return;
		}

		safeBoundsRef.current = measureSafeContentBounds(optionsRef.current.anchorEl.current, padding);
		const startSnapshot = { ...liveStateRef.current };
		const startRelX = startSnapshot.x - collapseStartAnchor.left;
		const startRelY = startSnapshot.y - collapseStartAnchor.top;
		const initialVel = phaseRef.current === 'opening' ? -openingVel * 0.35 : 0;

		phaseRef.current = 'closing';
		setPhase('closing');
		if (optionsRef.current.popoverEl.current) {
			optionsRef.current.popoverEl.current.style.pointerEvents = 'none';
		}

		let sampledAnchor: PakkiAnchorRect | null = collapseStartAnchor;
		spring.setImmediate(0);
		spring.animateTo({
			to: 1,
			velocity: initialVel,
			config: closeSpring,
			measure: () => {
				sampledAnchor = tracker.sampleRect();
			},
			onWrite: (val) => {
				if (token !== runGenRef.current || phaseRef.current !== 'closing' || !openBaseRef.current) {
					spring.stop();
					return;
				}
				const curAnchor = sampledAnchor;
				if (!isUsableRect(curAnchor)) {
					finishClose();
					return;
				}
				const curBase = openBaseRef.current;
				const sClamp = clamp(val, 0, 1);
				const endSx = curBase.width > 0 ? curAnchor.width / curBase.width : 1;
				const endSy = curBase.height > 0 ? curAnchor.height / curBase.height : 1;

				const curX = curAnchor.left + startRelX * (1 - val);
				const curY = curAnchor.top + startRelY * (1 - val);
				const curSx = lerp(startSnapshot.sx, endSx, sClamp);
				const curSy = lerp(startSnapshot.sy, endSy, sClamp);
				const curProgress = startSnapshot.progress * (1 - sClamp);
				const earlyFade = lerp(startSnapshot.opacity, startSnapshot.opacity * 0.88, remapProgress(sClamp, 0, 0.62));
				const curOpacity = earlyFade * (1 - remapProgress(sClamp, 0.62, 1));

				writeTransformFrame(curX, curY, curSx, curSy, curOpacity, curProgress, 'closing');
			},
			onComplete: () => {
				if (token === runGenRef.current) {
					finishClose();
				}
			},
		});
	}, [cancelMotion, closeSpring, detachListeners, finishClose, padding, writeTransformFrame]);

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
		closeImmediate: finishClose,
	};

	const attachListeners = useCallback((layerZ: number) => {
		if (!listenersAttachedRef.current && handlersRef.current) {
			listenersAttachedRef.current = true;
			window.document.addEventListener('pointerdown', handlersRef.current.onOutsidePointerDown, true);
			window.addEventListener('scroll', handlersRef.current.onOutsideScroll, true);
			window.addEventListener('resize', handlersRef.current.closeImmediate);
		}
		dismissUnregRef.current?.();
		dismissUnregRef.current = registerDismissableLayer(layerZ, () => collapseRef.current());
		if (!routerUnsubRef.current) {
			routerUnsubRef.current = subscribeRoute(finishClose);
		}
	}, [finishClose]);

	const open = useCallback(() => {
		if (isOpenRef.current && phaseRef.current !== 'closing') {
			collapse();
			return false;
		}
		const anchor = optionsRef.current.anchorEl.current;
		if (!anchor) return false;
		const tracker = createScrollAnchorTracker(anchor);
		const startRect = tracker.sampleRect();
		if (!isUsableRect(startRect)) return false;

		optionsRef.current.onBeforeOpen?.();
		runGenRef.current++;
		cancelMotion();
		hapticTick('tap');

		const claimedZ = claimZIndex('popover', anchor);
		anchorTrackerRef.current = tracker;
		openedAtMsRef.current = window.performance.now();
		setZIndex(claimedZ);
		setBoxStyle(MEASURING_MORPH_BOX_STYLE);
		phaseRef.current = 'measuring';
		isOpenRef.current = true;
		setPhase('measuring');
		setIsOpen(true);
		attachListeners(claimedZ);
		return true;
	}, [attachListeners, cancelMotion, collapse]);

	useLayoutEffect(() => {
		if (!isOpen || phase !== 'measuring') return;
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
		optionsRef.current.onBeforeMeasure?.();
		const measured = measureTargetBox(liveStart);
		openBaseRef.current = measured;
		anchorOffsetRef.current = {
			x: measured.left - liveStart.left,
			y: measured.top - liveStart.top,
		};

		if (!shouldAnimatePakki()) {
			phaseRef.current = 'open';
			setPhase('open');
			applyStaticBoxStyle(measured, measured.left, measured.top, 1, 1, 1, 1, 'open');
			return;
		}

		const initSx = measured.width > 0 ? liveStart.width / measured.width : 1;
		const initSy = measured.height > 0 ? liveStart.height / measured.height : 1;
		phaseRef.current = 'opening';
		setPhase('opening');
		applyStaticBoxStyle(measured, liveStart.left, liveStart.top, initSx, initSy, 0.92, 0, 'opening');

		const spring = springRef.current ?? new Spring1D(0);
		springRef.current = spring;
		spring.setImmediate(0);
		let sampledAnchor: PakkiAnchorRect | null = liveStart;

		spring.animateTo({
			to: 1,
			velocity: 0,
			config: openSpring,
			measure: () => {
				sampledAnchor = tracker.sampleRect();
			},
			onWrite: (val) => {
				if (token !== runGenRef.current || phaseRef.current !== 'opening' || !openBaseRef.current) {
					spring.stop();
					return;
				}
				const curAnchor = sampledAnchor;
				if (!isUsableRect(curAnchor)) {
					finishClose();
					return;
				}
				const curBase = openBaseRef.current;
				const safe = safeBoundsRef.current;
				const pClamp = clamp(val, 0, 1);
				const vw = window.innerWidth;
				const targetX = clamp(curAnchor.left + anchorOffsetRef.current.x, padding, vw - curBase.width - padding);
				const targetY = clamp(curAnchor.top + anchorOffsetRef.current.y, safe.top, Math.max(safe.top, safe.bottom - curBase.height));
				const fromSx = curBase.width > 0 ? curAnchor.width / curBase.width : 1;
				const fromSy = curBase.height > 0 ? curAnchor.height / curBase.height : 1;

				const curX = lerp(curAnchor.left, targetX, val);
				const curY = lerp(curAnchor.top, targetY, val);
				const curSx = lerp(fromSx, 1, val);
				const curSy = lerp(fromSy, 1, val);
				const curOpacity = lerp(0.92, 1, remapProgress(pClamp, 0, 0.35));

				writeTransformFrame(curX, curY, curSx, curSy, curOpacity, pClamp, 'opening');
			},
			onComplete: () => {
				if (token !== runGenRef.current || !openBaseRef.current) return;
				const curAnchor = tracker.sampleRect();
				if (!isUsableRect(curAnchor)) {
					finishClose();
					return;
				}
				const curBase = openBaseRef.current;
				const safe = safeBoundsRef.current;
				const vw = window.innerWidth;
				const targetX = clamp(curAnchor.left + anchorOffsetRef.current.x, padding, vw - curBase.width - padding);
				const targetY = clamp(curAnchor.top + anchorOffsetRef.current.y, safe.top, Math.max(safe.top, safe.bottom - curBase.height));
				phaseRef.current = 'open';
				setPhase('open');
				applyStaticBoxStyle(curBase, targetX, targetY, 1, 1, 1, 1, 'open');
			},
		});
	}, [applyStaticBoxStyle, finishClose, isOpen, measureTargetBox, openSpring, padding, phase, writeTransformFrame]);

	const recomputeSize = useCallback(() => {
		if (!isOpenRef.current || !openBaseRef.current) return;
		if (phaseRef.current !== 'open' && phaseRef.current !== 'opening') return;
		window.requestAnimationFrame(() => {
			if (!isOpenRef.current || !openBaseRef.current) return;
			if (phaseRef.current !== 'open' && phaseRef.current !== 'opening') return;
			const anchor = optionsRef.current.anchorEl.current;
			const inner = optionsRef.current.innerEl.current;
			if (!anchor || !inner) return;
			const curAnchor = anchor.getBoundingClientRect();
			if (curAnchor.width <= 0 || curAnchor.height <= 0) return;
			const safe = measureSafeContentBounds(anchor, padding);
			safeBoundsRef.current = safe;
			const vw = window.innerWidth;
			const maxW = Math.max(180, Math.min(maxWidthOpt, vw - padding * 2));
			const maxH = Math.max(44, Math.min(maxHeightOpt, Math.max(96, safe.bottom - safe.top)));
			const naturalW = Math.ceil(Math.max(inner.offsetWidth, inner.scrollWidth)) + 4;
			const naturalH = Math.ceil(inner.scrollHeight) + 2;
			const curBase = openBaseRef.current;
			const nextW = Math.min(maxW, Math.max(curBase.width, naturalW));
			const nextH = Math.min(maxH, Math.max(curBase.height, naturalH));
			const nextLeft = clamp(curBase.left, padding, vw - nextW - padding);
			const nextTop = clamp(curBase.top, safe.top, Math.max(safe.top, safe.bottom - nextH));
			const nextBase = { left: nextLeft, top: nextTop, width: nextW, height: nextH };
			openBaseRef.current = nextBase;
			anchorOffsetRef.current = {
				x: nextLeft - curAnchor.left,
				y: nextTop - curAnchor.top,
			};
			if (phaseRef.current === 'open') {
				applyStaticBoxStyle(nextBase, nextLeft, nextTop, 1, 1, 1, 1, 'open');
			}
		});
	}, [applyStaticBoxStyle, maxHeightOpt, maxWidthOpt, padding]);

	useEffect(() => () => {
		finishClose();
	}, [finishClose]);

	return {
		isOpen,
		phase,
		zIndex,
		boxStyle,
		open,
		collapse,
		closeImmediate: finishClose,
		recomputeSize,
	};
}
