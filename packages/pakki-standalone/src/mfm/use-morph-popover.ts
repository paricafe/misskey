/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
	PAKKI_SPRINGS,
	clamp,
	createScrollAnchorTracker,
	lerp,
	shouldAnimatePakki,
	type PakkiAnchorRect,
	type PakkiScrollAnchorTracker,
	type PakkiSpringConfig,
} from '@/core/motion.js';
import { subscribeRoute } from '@/core/router.js';
import {
	claimZIndex,
	measureSafeContentBounds,
	readFixedContainingBlockOrigin,
	registerDismissableLayer,
	resolveMorphPortalHost,
	type SafeContentBounds,
} from '@/motion/layers.js';
import { Spring1D, hapticTick } from '@/motion/spring.js';
import {
	applyMorphPopoverDomBox,
	computeLiveTargetBox,
	computeMorphTargetBox,
	computeResizedMorphBox,
	isUsableRect,
	moveFocusToPopoverIfTriggerFocused,
	resetMorphPopoverDom,
	type MorphRectBox,
} from '@/mfm/morph-popover-geometry.js';

export type MorphPhase = 'closed' | 'measuring' | 'opening' | 'open' | 'closing';

export type MorphFramePayload = {
	progress: number;
	rawProgress: number;
	phase: MorphPhase;
	anchorBox: MorphRectBox;
	curBox: MorphRectBox;
	contentBox: MorphRectBox;
	targetBox: MorphRectBox;
};

export type UseMorphPopoverOptions = {
	anchorEl: RefObject<HTMLElement | null>;
	popoverEl: RefObject<HTMLDivElement | null>;
	surfaceEl?: RefObject<HTMLDivElement | null>;
	clipEl?: RefObject<HTMLDivElement | null>;
	borderEl?: RefObject<HTMLDivElement | null>;
	innerEl: RefObject<HTMLDivElement | null>;
	minWidth?: number;
	maxWidth?: number;
	maxHeight?: number;
	viewportPadding?: number;
	startRadiusPx?: number;
	borderRadiusPx?: number;
	openSpring?: PakkiSpringConfig;
	closeSpring?: PakkiSpringConfig;
	onBeforeOpen?: () => void;
	onBeforeMeasure?: () => void;
	onAfterMeasure?: (ctx: { anchorBox: MorphRectBox; targetBox: MorphRectBox }) => void;
	onBeforeCollapse?: (ctx: { anchorBox: MorphRectBox; targetBox: MorphRectBox }) => void;
	onFrame?: (frame: MorphFramePayload) => void;
};

const OPEN_SCROLL_GRACE_MS = 80;
const SCROLL_TRIGGER_THRESHOLD_PX = 3;
const ZERO_BOX: MorphRectBox = { left: 0, top: 0, width: 0, height: 0 };

export function useMorphPopover(options: UseMorphPopoverOptions) {
	const minWidthOpt = options.minWidth ?? 210;
	const maxWidthOpt = options.maxWidth ?? 360;
	const maxHeightOpt = options.maxHeight ?? 320;
	const padding = options.viewportPadding ?? 8;
	const radiusPx = options.borderRadiusPx ?? 16;
	const startRadiusOpt = options.startRadiusPx;
	const openSpring = options.openSpring ?? PAKKI_SPRINGS.morphOpen;
	const closeSpring = options.closeSpring ?? PAKKI_SPRINGS.morphClose;

	const [isOpen, setIsOpen] = useState(false);
	const [phase, setPhase] = useState<MorphPhase>('closed');
	const [zIndex, setZIndex] = useState(1_000_000);
	const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);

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
	const portalContainingBlockRef = useRef<HTMLElement | null>(null);
	const safeBoundsRef = useRef<SafeContentBounds>({ top: padding, bottom: 9999, left: padding, right: 9999, isInsideModal: false, fabRect: null });
	const liveStateRef = useRef<{ box: MorphRectBox; targetBox: MorphRectBox; progress: number }>({
		box: ZERO_BOX,
		targetBox: ZERO_BOX,
		progress: 0,
	});
	const runGenRef = useRef(0);
	const collapseRef = useRef<() => void>(() => {});

	const cancelMotion = useCallback(() => {
		springRef.current?.stop();
	}, []);

	const resolveStartRadius = useCallback((anchorBox: MorphRectBox): number => {
		if (startRadiusOpt != null) return startRadiusOpt;
		return Math.min(radiusPx, Math.max(6, anchorBox.height / 2));
	}, [radiusPx, startRadiusOpt]);

	const applyTriggerFade = useCallback((curPhase: MorphPhase) => {
		const trigger = optionsRef.current.anchorEl.current;
		if (!trigger) return;
		if (curPhase === 'closed' || curPhase === 'measuring') {
			trigger.style.opacity = '';
			trigger.style.pointerEvents = '';
			return;
		}
		trigger.style.opacity = '0';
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
		const cbOrigin = readFixedContainingBlockOrigin(portalContainingBlockRef.current);
		const contentBox = applyMorphPopoverDomBox({
			popEl: optionsRef.current.popoverEl.current,
			surfaceEl: optionsRef.current.surfaceEl?.current,
			clipEl: optionsRef.current.clipEl?.current,
			borderEl: optionsRef.current.borderEl?.current,
			curBox,
			targetBox,
			curRadiusPx: curR,
			targetRadiusPx: radiusPx,
			pointerEvents: curPhase === 'open' ? 'auto' : 'none',
			cbOrigin,
			clearClip: curPhase === 'open',
		});
		applyTriggerFade(curPhase);
		optionsRef.current.onFrame?.({ progress, rawProgress, phase: curPhase, anchorBox, curBox, contentBox, targetBox });
	}, [applyTriggerFade, radiusPx, resolveStartRadius]);

	const measureTargetBox = useCallback((startRect: PakkiAnchorRect): { box: MorphRectBox; maxHeight: number } => {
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
		const hadPopoverFocus = optionsRef.current.popoverEl.current?.contains(window.document.activeElement) ?? false;
		runGenRef.current++;
		cancelMotion();
		detachListeners();
		openBaseRef.current = null;
		anchorTrackerRef.current = null;
		portalContainingBlockRef.current = null;
		liveStateRef.current = { box: ZERO_BOX, targetBox: ZERO_BOX, progress: 0 };
		isOpenRef.current = false;
		phaseRef.current = 'closed';
		setIsOpen(false);
		setPhase('closed');
		setPortalHost(null);
		applyTriggerFade('closed');
		optionsRef.current.onFrame?.({
			progress: 0,
			rawProgress: 0,
			phase: 'closed',
			anchorBox: ZERO_BOX,
			curBox: ZERO_BOX,
			contentBox: ZERO_BOX,
			targetBox: ZERO_BOX,
		});
		if (hadPopoverFocus) {
			optionsRef.current.anchorEl.current?.focus({ preventScroll: true });
		}
	}, [applyTriggerFade, cancelMotion, detachListeners]);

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
		const startSnapshot = {
			box: { ...liveStateRef.current.box },
			targetBox: { ...liveStateRef.current.targetBox },
			progress: liveStateRef.current.progress,
		};
		if (phaseRef.current === 'open') {
			optionsRef.current.onBeforeCollapse?.({
				anchorBox: collapseStartAnchor,
				targetBox: startSnapshot.targetBox,
			});
		}

		const startRelX = startSnapshot.box.left - collapseStartAnchor.left;
		const startRelY = startSnapshot.box.top - collapseStartAnchor.top;
		const targetRelX = startSnapshot.targetBox.left - collapseStartAnchor.left;
		const targetRelY = startSnapshot.targetBox.top - collapseStartAnchor.top;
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
				const sClamp = clamp(val, 0, 1);
				const curProgress = clamp(startSnapshot.progress * (1 - sClamp), 0, 1);
				const curX = curAnchor.left + startRelX * (1 - sClamp);
				const curY = curAnchor.top + startRelY * (1 - sClamp);
				const curW = Math.max(1, lerp(startSnapshot.box.width, curAnchor.width, sClamp));
				const curH = Math.max(1, lerp(startSnapshot.box.height, curAnchor.height, sClamp));
				const targetNow: MorphRectBox = {
					left: curAnchor.left + targetRelX,
					top: curAnchor.top + targetRelY,
					width: startSnapshot.targetBox.width,
					height: startSnapshot.targetBox.height,
				};
				writeBoxFrame({ left: curX, top: curY, width: curW, height: curH }, curAnchor, targetNow, curProgress, curProgress, 'closing');
			},
			onComplete: () => {
				if (token === runGenRef.current) {
					finishClose();
				}
			},
		});
	}, [cancelMotion, closeSpring, detachListeners, finishClose, padding, writeBoxFrame]);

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

		const portal = resolveMorphPortalHost(anchor, () => claimZIndex('popover', anchor));
		portalContainingBlockRef.current = portal.containingBlock;
		anchorTrackerRef.current = tracker;
		openedAtMsRef.current = window.performance.now();
		setPortalHost(portal.host);
		setZIndex(portal.zIndex);
		phaseRef.current = 'measuring';
		isOpenRef.current = true;
		setPhase('measuring');
		setIsOpen(true);
		attachListeners(portal.zIndex);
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
		const popEl = optionsRef.current.popoverEl.current;
		const inner = optionsRef.current.innerEl.current;
		const surface = optionsRef.current.surfaceEl?.current;
		const clip = optionsRef.current.clipEl?.current;
		const border = optionsRef.current.borderEl?.current;
		resetMorphPopoverDom(popEl, inner, surface, clip, border);
		optionsRef.current.onBeforeMeasure?.();
		const measuredRes = measureTargetBox(liveStart);
		const measured = measuredRes.box;
		openBaseRef.current = measured;
		anchorOffsetRef.current = {
			x: measured.left - liveStart.left,
			y: measured.top - liveStart.top,
		};

		if (inner) {
			inner.style.width = `${measured.width}px`;
			inner.style.maxHeight = `${measuredRes.maxHeight}px`;
		}
		const cbOrigin = readFixedContainingBlockOrigin(portalContainingBlockRef.current);
		applyMorphPopoverDomBox({
			popEl,
			surfaceEl: surface,
			clipEl: clip,
			borderEl: border,
			curBox: measured,
			targetBox: measured,
			curRadiusPx: radiusPx,
			targetRadiusPx: radiusPx,
			pointerEvents: 'none',
			cbOrigin,
			clearClip: true,
		});
		optionsRef.current.onAfterMeasure?.({ anchorBox: liveStart, targetBox: measured });

		if (!shouldAnimatePakki()) {
			phaseRef.current = 'open';
			setPhase('open');
			writeBoxFrame(measured, liveStart, measured, 1, 1, 'open');
			moveFocusToPopoverIfTriggerFocused(optionsRef.current.anchorEl.current, popEl);
			return;
		}

		phaseRef.current = 'opening';
		setPhase('opening');
		writeBoxFrame(liveStart, liveStart, measured, 0, 0, 'opening');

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
				const pClamp = clamp(val, 0, 1);
				const targetBox = computeLiveTargetBox(curAnchor, anchorOffsetRef.current, curBase, safeBoundsRef.current, window.innerWidth, padding);

				const curX = lerp(curAnchor.left, targetBox.left, pClamp);
				const curY = lerp(curAnchor.top, targetBox.top, pClamp);
				const curW = Math.max(1, lerp(curAnchor.width, curBase.width, pClamp));
				const curH = Math.max(1, lerp(curAnchor.height, curBase.height, pClamp));

				writeBoxFrame({ left: curX, top: curY, width: curW, height: curH }, curAnchor, targetBox, pClamp, pClamp, 'opening');
			},
			onComplete: () => {
				if (token !== runGenRef.current || !openBaseRef.current) return;
				const curAnchor = tracker.sampleRect();
				if (!isUsableRect(curAnchor)) {
					finishClose();
					return;
				}
				const targetBox = computeLiveTargetBox(curAnchor, anchorOffsetRef.current, openBaseRef.current, safeBoundsRef.current, window.innerWidth, padding);
				phaseRef.current = 'open';
				setPhase('open');
				writeBoxFrame(targetBox, curAnchor, targetBox, 1, 1, 'open');
				moveFocusToPopoverIfTriggerFocused(optionsRef.current.anchorEl.current, optionsRef.current.popoverEl.current);
			},
		});
	}, [finishClose, isOpen, measureTargetBox, openSpring, padding, phase, radiusPx, writeBoxFrame]);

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
			optionsRef.current.onBeforeMeasure?.();
			const safe = measureSafeContentBounds(anchor, padding);
			safeBoundsRef.current = safe;
			const resized = computeResizedMorphBox({
				curAnchor,
				innerEl: inner,
				curBase: openBaseRef.current,
				safe,
				viewportWidth: window.innerWidth,
				padding,
				maxWidth: maxWidthOpt,
				maxHeight: maxHeightOpt,
			});
			openBaseRef.current = resized.box;
			anchorOffsetRef.current = { x: resized.box.left - curAnchor.left, y: resized.box.top - curAnchor.top };
			if (phaseRef.current === 'open') {
				writeBoxFrame(resized.box, curAnchor, resized.box, 1, 1, 'open');
				optionsRef.current.onAfterMeasure?.({ anchorBox: curAnchor, targetBox: resized.box });
			}
		});
	}, [maxHeightOpt, maxWidthOpt, padding, writeBoxFrame]);

	useEffect(() => () => {
		finishClose();
	}, [finishClose]);

	return { isOpen, phase, zIndex, portalHost, open, collapse, closeImmediate: finishClose, recomputeSize };
}
