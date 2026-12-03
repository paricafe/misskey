/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePakkiRouter } from '../../core/context.js';
import {
	PAKKI_SPRINGS,
	clamp,
	createScrollAnchorTracker,
	lerp,
	remapProgress,
	runPakkiSpring,
	shouldAnimatePakki,
} from '../../core/motion.js';
import type { CSSProperties, RefObject } from 'react';
import type {
	PakkiAnchorRect,
	PakkiMotionHandle,
	PakkiScrollAnchorTracker,
	PakkiSpringConfig,
} from '../../core/motion.js';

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
	anchorEl: RefObject<HTMLElement | null>;
	popoverEl: RefObject<HTMLDivElement | null>;
	innerEl: RefObject<HTMLDivElement | null>;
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
	const { store: router } = usePakkiRouter();
	const minWidthOpt = options.minWidth ?? 210;
	const maxWidthOpt = options.maxWidth ?? 360;
	const maxHeightOpt = options.maxHeight ?? 320;
	const padding = options.viewportPadding ?? 8;
	const openSpring = options.openSpring ?? PAKKI_SPRINGS.morphOpen;
	const closeSpring = options.closeSpring ?? PAKKI_SPRINGS.morphClose;

	const [isOpen, setIsOpen] = useState(false);
	const [phase, setPhase] = useState<MorphPhase>('closed');
	const [boxStyle, setBoxStyle] = useState<CSSProperties>({
		left: '0px',
		top: '0px',
		width: '0px',
		height: '0px',
		transform: 'translate3d(0px, 0px, 0px) scale(1, 1)',
		opacity: '0',
		zIndex: 80,
	});

	const optionsRef = useRef(options);
	optionsRef.current = options;

	const phaseRef = useRef<MorphPhase>('closed');
	const isOpenRef = useRef(false);
	const activeMotionRef = useRef<PakkiMotionHandle | null>(null);
	const openBaseRef = useRef<RectBox | null>(null);
	const anchorOffsetRef = useRef({ x: 0, y: 0 });
	const openedAtMsRef = useRef(0);
	const trackerRef = useRef<PakkiScrollAnchorTracker | null>(null);
	const currentVelocityRef = useRef(0);
	const liveStateRef = useRef({ x: 0, y: 0, sx: 1, sy: 1, opacity: 0, progress: 0 });
	const runGenRef = useRef(0);
	const listenersAttachedRef = useRef(false);
	const routePathRef = useRef(router.getSnapshot().fullPath);

	const cancelMotion = useCallback(() => {
		if (activeMotionRef.current) {
			activeMotionRef.current.cancel();
			activeMotionRef.current = null;
		}
	}, []);

	const updatePhase = useCallback((nextPhase: MorphPhase, nextOpen = isOpenRef.current) => {
		phaseRef.current = nextPhase;
		isOpenRef.current = nextOpen;
		setPhase(nextPhase);
		setIsOpen(nextOpen);
	}, []);

	const finishClose = useCallback(() => {
		runGenRef.current += 1;
		cancelMotion();
		openBaseRef.current = null;
		trackerRef.current = null;
		currentVelocityRef.current = 0;
		liveStateRef.current = { x: 0, y: 0, sx: 1, sy: 1, opacity: 0, progress: 0 };
		updatePhase('closed', false);
		optionsRef.current.onFrame?.({ progress: 0, phase: 'closed' });
	}, [cancelMotion, updatePhase]);

	const closeImmediate = useCallback(() => {
		finishClose();
	}, [finishClose]);

	const writeTransformFrame = useCallback((
		x: number,
		y: number,
		sx: number,
		sy: number,
		opacity: number,
		progress: number,
		framePhase: MorphPhase,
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
		}
		optionsRef.current.onFrame?.({ progress, phase: framePhase });
	}, []);

	const applyStaticBoxStyle = useCallback((
		base: RectBox,
		x: number,
		y: number,
		sx: number,
		sy: number,
		opacity: number,
		progress: number,
		framePhase: MorphPhase,
	) => {
		const tx = x - base.left;
		const ty = y - base.top;
		liveStateRef.current = { x, y, sx, sy, opacity, progress };
		setBoxStyle({
			left: `${base.left}px`,
			top: `${base.top}px`,
			width: `${base.width}px`,
			height: `${base.height}px`,
			transform: `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0px) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
			opacity: clamp(opacity, 0, 1).toFixed(3),
			zIndex: 80,
		});
		optionsRef.current.onFrame?.({ progress, phase: framePhase });
	}, []);

	const collapse = useCallback(() => {
		if (!isOpenRef.current || phaseRef.current === 'closing') return;
		const token = ++runGenRef.current;
		cancelMotion();

		const tracker = trackerRef.current ?? createScrollAnchorTracker(optionsRef.current.anchorEl.current);
		trackerRef.current = tracker;
		const startAnchor = tracker.sampleRect();
		const base = openBaseRef.current;
		if (!shouldAnimatePakki() || !base || !isUsableRect(startAnchor)) {
			finishClose();
			return;
		}

		const startSnapshot = { ...liveStateRef.current };
		const startRelX = startSnapshot.x - startAnchor.left;
		const startRelY = startSnapshot.y - startAnchor.top;
		const initialVel = phaseRef.current === 'opening' ? -currentVelocityRef.current * 0.35 : 0;

		updatePhase('closing', true);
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
				const endSx = openBaseRef.current.width > 0 ? curAnchor.width / openBaseRef.current.width : 1;
				const endSy = openBaseRef.current.height > 0 ? curAnchor.height / openBaseRef.current.height : 1;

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
	}, [cancelMotion, closeSpring, finishClose, updatePhase, writeTransformFrame]);

	const open = useCallback(() => {
		if (isOpenRef.current && phaseRef.current !== 'closing') {
			collapse();
			return;
		}
		const anchor = optionsRef.current.anchorEl.current;
		if (!anchor) return;
		const tracker = createScrollAnchorTracker(anchor);
		const startRect = tracker.sampleRect();
		if (!isUsableRect(startRect)) return;

		optionsRef.current.onBeforeOpen?.();
		runGenRef.current += 1;
		cancelMotion();

		trackerRef.current = tracker;
		openedAtMsRef.current = window.performance.now();
		currentVelocityRef.current = 0;
		setBoxStyle({
			left: '0px',
			top: '0px',
			width: 'max-content',
			height: 'auto',
			transform: 'translate3d(0px, 0px, 0px) scale(1, 1)',
			opacity: '0',
			zIndex: 80,
		});
		updatePhase('measuring', true);
	}, [cancelMotion, collapse, updatePhase]);

	const measureTargetBox = useCallback((startRect: PakkiAnchorRect): RectBox => {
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
		const top = clamp(rawTop, padding, vh - height - padding);
		return { left, top, width, height };
	}, [maxHeightOpt, maxWidthOpt, minWidthOpt, padding]);

	useLayoutEffect(() => {
		if (!isOpen || phase !== 'measuring') return;
		const token = runGenRef.current;
		const tracker = trackerRef.current;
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
			updatePhase('open', true);
			applyStaticBoxStyle(measured, measured.left, measured.top, 1, 1, 1, 1, 'open');
			return;
		}

		const initSx = measured.width > 0 ? liveStart.width / measured.width : 1;
		const initSy = measured.height > 0 ? liveStart.height / measured.height : 1;
		updatePhase('opening', true);
		applyStaticBoxStyle(measured, liveStart.left, liveStart.top, initSx, initSy, 0.92, 0, 'opening');

		void token;
	}, [applyStaticBoxStyle, finishClose, isOpen, measureTargetBox, phase, updatePhase]);

	useLayoutEffect(() => {
		if (!isOpen || phase !== 'opening') return;
		const token = runGenRef.current;
		const tracker = trackerRef.current;
		const base = openBaseRef.current;
		if (!tracker || !base) return;

		void optionsRef.current.popoverEl.current?.getBoundingClientRect();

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
				const vw = window.innerWidth;
				const vh = window.innerHeight;
				const targetX = clamp(curAnchor.left + anchorOffsetRef.current.x, padding, vw - openBaseRef.current.width - padding);
				const targetY = clamp(curAnchor.top + anchorOffsetRef.current.y, padding, vh - openBaseRef.current.height - padding);
				const fromSx = openBaseRef.current.width > 0 ? curAnchor.width / openBaseRef.current.width : 1;
				const fromSy = openBaseRef.current.height > 0 ? curAnchor.height / openBaseRef.current.height : 1;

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
				const vw = window.innerWidth;
				const vh = window.innerHeight;
				const targetX = clamp(curAnchor.left + anchorOffsetRef.current.x, padding, vw - openBaseRef.current.width - padding);
				const targetY = clamp(curAnchor.top + anchorOffsetRef.current.y, padding, vh - openBaseRef.current.height - padding);
				currentVelocityRef.current = 0;
				updatePhase('open', true);
				applyStaticBoxStyle(openBaseRef.current, targetX, targetY, 1, 1, 1, 1, 'open');
			},
		});
	}, [applyStaticBoxStyle, cancelMotion, finishClose, isOpen, openSpring, padding, phase, updatePhase, writeTransformFrame]);

	useEffect(() => {
		if (!isOpen || phase === 'closing') {
			listenersAttachedRef.current = false;
			return;
		}
		if (listenersAttachedRef.current) return;
		listenersAttachedRef.current = true;

		const onOutsidePointerDown = (ev: PointerEvent) => {
			if (!isOpenRef.current) return;
			const target = ev.target;
			if (target instanceof Node && optionsRef.current.popoverEl.current?.contains(target)) return;
			if (target instanceof Node && optionsRef.current.anchorEl.current?.contains(target)) return;
			collapse();
		};

		const onOutsideScroll = (ev: Event) => {
			if (!isOpenRef.current || phaseRef.current === 'measuring' || phaseRef.current === 'closing') return;
			const target = ev.target;
			if (target instanceof Node && optionsRef.current.popoverEl.current?.contains(target)) return;
			if (window.performance.now() - openedAtMsRef.current < OPEN_SCROLL_GRACE_MS) return;
			if ((trackerRef.current?.getMaxScrollDelta() ?? 0) < SCROLL_TRIGGER_THRESHOLD_PX) return;
			collapse();
		};

		const onKeydown = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape') {
				ev.stopPropagation();
				collapse();
			}
		};

		const onResize = () => {
			closeImmediate();
		};

		const unsubRouter = router.subscribe(() => {
			const nextPath = router.getSnapshot().fullPath;
			if (nextPath !== routePathRef.current) {
				routePathRef.current = nextPath;
				closeImmediate();
			}
		});

		window.document.addEventListener('pointerdown', onOutsidePointerDown, true);
		window.document.addEventListener('keydown', onKeydown, true);
		window.addEventListener('scroll', onOutsideScroll, true);
		window.addEventListener('resize', onResize);

		return () => {
			listenersAttachedRef.current = false;
			unsubRouter();
			window.document.removeEventListener('pointerdown', onOutsidePointerDown, true);
			window.document.removeEventListener('keydown', onKeydown, true);
			window.removeEventListener('scroll', onOutsideScroll, true);
			window.removeEventListener('resize', onResize);
		};
	}, [closeImmediate, collapse, isOpen, phase, router]);

	useEffect(() => {
		return () => {
			cancelMotion();
		};
	}, [cancelMotion]);

	const recomputeSize = useCallback(() => {
		if (!isOpenRef.current || phaseRef.current !== 'open' || !openBaseRef.current) return;
		const anchor = optionsRef.current.anchorEl.current;
		const inner = optionsRef.current.innerEl.current;
		if (!anchor || !inner) return;
		const curAnchor = anchor.getBoundingClientRect();
		if (curAnchor.width <= 0 || curAnchor.height <= 0) return;

		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const maxW = Math.max(180, Math.min(maxWidthOpt, vw - padding * 2));
		const maxH = Math.max(44, Math.min(maxHeightOpt, vh - padding * 2));
		const naturalW = Math.ceil(Math.max(inner.offsetWidth, inner.scrollWidth)) + 4;
		const naturalH = Math.ceil(inner.scrollHeight) + 2;
		const nextW = Math.min(maxW, Math.max(openBaseRef.current.width, naturalW));
		const nextH = Math.min(maxH, Math.max(openBaseRef.current.height, naturalH));
		const nextLeft = clamp(openBaseRef.current.left, padding, vw - nextW - padding);
		const nextTop = clamp(openBaseRef.current.top, padding, vh - nextH - padding);
		const nextBase: RectBox = { left: nextLeft, top: nextTop, width: nextW, height: nextH };
		openBaseRef.current = nextBase;
		anchorOffsetRef.current = {
			x: nextLeft - curAnchor.left,
			y: nextTop - curAnchor.top,
		};
		applyStaticBoxStyle(nextBase, nextLeft, nextTop, 1, 1, 1, 1, 'open');
	}, [applyStaticBoxStyle, maxHeightOpt, maxWidthOpt, padding]);

	return {
		isOpen,
		phase,
		boxStyle,
		open,
		collapse,
		closeImmediate,
		recomputeSize,
	};
}
