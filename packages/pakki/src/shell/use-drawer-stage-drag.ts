/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PakkiOverlayState } from '@/core/types.js';
import { useEdgeSwipe } from '@/motion/gestures.js';
import { Spring1D, SPRING_PRESETS, hapticTick, motionEnabled } from '@/motion/spring.js';
import {
	clampPakkiDrawerOffset,
	resolvePakkiDrawerWidth,
	shouldOpenPakkiDrawerOnRelease,
	syncPointerCapture,
	type PakkiDrawerDragEventDetail,
} from '@/shell/drawer-gesture.js';

const EDGE_SWIPE_BLOCKED_SELECTOR = 'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [aria-modal="true"], [data-pakki-modal="true"], [data-pakki-mobile-dock="true"]';

export function shouldAllowDrawerEdgeSwipeStart(target: EventTarget | null): boolean {
	const el = target instanceof Element
		? target
		: target instanceof Node
			? target.parentElement
			: null;
	if (!el) return true;
	if (el instanceof HTMLElement && el.isContentEditable) return false;
	return el.closest(EDGE_SWIPE_BLOCKED_SELECTOR) == null;
}

export function useDrawerStageDrag(opts: {
	drawerOpen: boolean;
	isMobile: boolean;
	viewport: string;
	canEdgeOpen?: boolean;
	onSetOverlay: (next: PakkiOverlayState) => void;
}) {
	const { drawerOpen, isMobile, viewport, canEdgeOpen = true, onSetOverlay } = opts;
	const [isDrawerDragging, setIsDrawerDragging] = useState(false);
	const [drawerLiveRevealed, setDrawerLiveRevealed] = useState(false);

	const stageElRef = useRef<HTMLDivElement | null>(null);
	const dismissShieldRef = useRef<HTMLDivElement | null>(null);
	const dismissDragSuppressClickRef = useRef(false);
	const drawerDragXRef = useRef<number | null>(null);
	const drawerWidthRef = useRef<number>(300);
	const drawerDragRafRef = useRef<number | null>(null);
	const settleSpringRef = useRef<Spring1D | null>(null);
	const drawerOpenRef = useRef(drawerOpen);
	drawerOpenRef.current = drawerOpen;

	const clearStageInlineStyles = useCallback(() => {
		const stage = stageElRef.current;
		if (!stage) return;
		stage.style.transform = '';
		stage.style.removeProperty('--pakki-stage-shadow-opacity');
	}, []);

	const applyStageOffsetImmediate = useCallback((offset: number) => {
		const stage = stageElRef.current;
		if (!stage) return;
		stage.style.transform = offset === 0 ? '' : `translate3d(${Number.isInteger(offset) ? offset : offset.toFixed(2)}px, 0, 0)`;
		const ratio = drawerWidthRef.current > 0 ? Math.max(0, Math.min(1, offset / drawerWidthRef.current)) : 0;
		if (offset <= 0) {
			stage.style.removeProperty('--pakki-stage-shadow-opacity');
		} else {
			stage.style.setProperty('--pakki-stage-shadow-opacity', ratio.toFixed(3));
		}
	}, []);

	const applyStageDragOffset = useCallback((rawOffsetPx: number) => {
		settleSpringRef.current?.stop();
		if (drawerDragXRef.current == null) {
			drawerWidthRef.current = resolvePakkiDrawerWidth(window.innerWidth);
			setIsDrawerDragging(true);
			setDrawerLiveRevealed(true);
		}
		const width = drawerWidthRef.current;
		const clamped = clampPakkiDrawerOffset(rawOffsetPx, width);
		drawerDragXRef.current = clamped;
		if (drawerDragRafRef.current == null) {
			drawerDragRafRef.current = window.requestAnimationFrame(() => {
				drawerDragRafRef.current = null;
				const offset = drawerDragXRef.current;
				if (offset != null) applyStageOffsetImmediate(offset);
			});
		}
	}, [applyStageOffsetImmediate]);

	const finishStageDrag = useCallback((nextOverlay?: PakkiOverlayState) => {
		settleSpringRef.current?.stop();
		if (drawerDragRafRef.current != null) {
			window.cancelAnimationFrame(drawerDragRafRef.current);
			drawerDragRafRef.current = null;
		}
		drawerDragXRef.current = null;
		setIsDrawerDragging(false);
		setDrawerLiveRevealed(false);
		if (nextOverlay) {
			onSetOverlay(nextOverlay);
		}
	}, [onSetOverlay]);

	const settleWithVelocity = useCallback((targetOpen: boolean, velocityPxPerSec: number) => {
		if (drawerDragRafRef.current != null) {
			window.cancelAnimationFrame(drawerDragRafRef.current);
			drawerDragRafRef.current = null;
		}
		if (!motionEnabled() || drawerDragXRef.current == null) {
			finishStageDrag(targetOpen ? { kind: 'drawer' } : { kind: 'none' });
			return;
		}
		const from = drawerDragXRef.current;
		const target = targetOpen ? drawerWidthRef.current : 0;
		if (targetOpen) {
			hapticTick('tap');
		}
		if (Math.abs(target - from) <= 2) {
			finishStageDrag(targetOpen ? { kind: 'drawer' } : { kind: 'none' });
			return;
		}
		if (!settleSpringRef.current) settleSpringRef.current = new Spring1D(from);
		const sp = settleSpringRef.current;
		sp.stop();
		sp.setImmediate(from);
		sp.animateTo({
			to: target,
			velocity: velocityPxPerSec,
			config: SPRING_PRESETS.sheet,
			onWrite: (v) => {
				if (targetOpen && v >= target - 1.2) {
					applyStageOffsetImmediate(target);
					sp.stop();
					finishStageDrag({ kind: 'drawer' });
					return;
				}
				if (!targetOpen && v <= 1.2) {
					applyStageOffsetImmediate(0);
					sp.stop();
					finishStageDrag({ kind: 'none' });
					return;
				}
				applyStageOffsetImmediate(Math.max(0, Math.min(drawerWidthRef.current, v)));
			},
			onComplete: () => finishStageDrag(targetOpen ? { kind: 'drawer' } : { kind: 'none' }),
		});
	}, [applyStageOffsetImmediate, finishStageDrag]);

	useEdgeSwipe({
		enabled: isMobile && canEdgeOpen && !drawerOpen,
		edgeWidth: 28,
		triggerPx: 68,
		velocityPx: 360,
		onStart: (ev) => drawerDragXRef.current == null && shouldAllowDrawerEdgeSwipeStart(ev.target),
		onMove: (dx) => {
			applyStageDragOffset(dx);
		},
		onCommit: (vx) => {
			settleWithVelocity(true, vx);
		},
		onCancel: (vx) => {
			settleWithVelocity(false, vx);
		},
	});

	useLayoutEffect(() => {
		if (!isDrawerDragging) {
			clearStageInlineStyles();
		}
	}, [clearStageInlineStyles, drawerOpen, isDrawerDragging]);

	useEffect(() => () => {
		settleSpringRef.current?.stop();
		if (drawerDragRafRef.current != null) {
			window.cancelAnimationFrame(drawerDragRafRef.current);
			drawerDragRafRef.current = null;
		}
	}, []);

	useEffect(() => {
		const handleToggleDrawer = () => {
			finishStageDrag();
			onSetOverlay(drawerOpenRef.current ? { kind: 'none' } : { kind: 'drawer' });
		};
		const handleOpenDrawer = () => {
			if (isMobile) {
				finishStageDrag({ kind: 'drawer' });
			}
		};
		const handleDrawerDrag = (ev: Event) => {
			if (!isMobile) return;
			const detail = (ev as CustomEvent<PakkiDrawerDragEventDetail>).detail;
			if (!detail) return;
			if (detail.phase === 'move') {
				applyStageDragOffset(detail.deltaX);
				return;
			}
			const drawerWidth = drawerDragXRef.current != null
				? drawerWidthRef.current
				: resolvePakkiDrawerWidth(window.innerWidth);
			const offsetPx = clampPakkiDrawerOffset(detail.deltaX, drawerWidth);
			const shouldOpen = shouldOpenPakkiDrawerOnRelease({
				offsetPx,
				drawerWidth,
				velocityX: detail.velocityX,
				wasOpen: drawerOpenRef.current,
				canceled: detail.canceled,
			});
			settleWithVelocity(shouldOpen, detail.velocityX * 1000);
		};
		const handleWindowBlur = () => {
			if (drawerDragXRef.current != null) {
				finishStageDrag({ kind: drawerOpenRef.current ? 'drawer' : 'none' });
			}
		};
		window.addEventListener('pakki:toggle-drawer', handleToggleDrawer);
		window.addEventListener('pakki:open-drawer', handleOpenDrawer);
		window.addEventListener('pakki:drawer-drag', handleDrawerDrag);
		window.addEventListener('blur', handleWindowBlur);
		return () => {
			window.removeEventListener('pakki:toggle-drawer', handleToggleDrawer);
			window.removeEventListener('pakki:open-drawer', handleOpenDrawer);
			window.removeEventListener('pakki:drawer-drag', handleDrawerDrag);
			window.removeEventListener('blur', handleWindowBlur);
		};
	}, [applyStageDragOffset, finishStageDrag, isMobile, onSetOverlay, settleWithVelocity]);

	useEffect(() => {
		const el = dismissShieldRef.current;
		if (!drawerOpen || !el) return;

		let pointerId: number | null = null;
		let startX: number | null = null;
		let startY: number | null = null;
		let lastX = 0;
		let lastTime = 0;
		let dragging = false;
		let velocityX = 0;

		const resetShieldDrag = () => {
			pointerId = null;
			startX = null;
			startY = null;
			dragging = false;
			velocityX = 0;
		};

		const onPointerDown = (ev: PointerEvent) => {
			pointerId = ev.pointerId;
			startX = ev.clientX;
			startY = ev.clientY;
			lastX = ev.clientX;
			lastTime = Date.now();
			velocityX = 0;
			dragging = false;
			dismissDragSuppressClickRef.current = false;
		};

		const onPointerMove = (ev: PointerEvent) => {
			if (pointerId !== ev.pointerId || startX == null || startY == null) return;
			const dx = ev.clientX - startX;
			const dy = ev.clientY - startY;
			if (!dragging) {
				if (Math.abs(dx) < 6 || Math.abs(dy) > Math.abs(dx) * 1.2) return;
				dragging = true;
				dismissDragSuppressClickRef.current = true;
				drawerWidthRef.current = resolvePakkiDrawerWidth(window.innerWidth);
				syncPointerCapture(el, ev.pointerId, true);
			}
			const now = Date.now();
			const dt = now - lastTime;
			if (dt > 0) {
				velocityX = (ev.clientX - lastX) / dt;
			}
			lastX = ev.clientX;
			lastTime = now;
			applyStageDragOffset(drawerWidthRef.current + dx);
		};

		const onPointerFinish = (ev: PointerEvent, canceled: boolean) => {
			if (pointerId !== ev.pointerId || startX == null) return;
			syncPointerCapture(el, ev.pointerId, false);
			if (dragging) {
				const drawerWidth = drawerWidthRef.current;
				const offsetPx = clampPakkiDrawerOffset(drawerWidth + (ev.clientX - startX), drawerWidth);
				const recentVelocity = Date.now() - lastTime > 120 ? 0 : velocityX;
				const shouldOpen = shouldOpenPakkiDrawerOnRelease({
					offsetPx,
					drawerWidth,
					velocityX: recentVelocity,
					wasOpen: true,
					canceled,
				});
				finishStageDrag(shouldOpen ? { kind: 'drawer' } : { kind: 'none' });
				window.setTimeout(() => {
					dismissDragSuppressClickRef.current = false;
				}, 0);
			}
			resetShieldDrag();
		};

		const onPointerUp = (ev: PointerEvent) => onPointerFinish(ev, false);
		const onPointerCancel = (ev: PointerEvent) => onPointerFinish(ev, true);
		const onShieldWheelOrTouch = (ev: Event) => {
			ev.preventDefault();
		};

		el.addEventListener('pointerdown', onPointerDown, { passive: true });
		el.addEventListener('pointermove', onPointerMove, { passive: true });
		el.addEventListener('pointerup', onPointerUp, { passive: true });
		el.addEventListener('pointercancel', onPointerCancel, { passive: true });
		el.addEventListener('wheel', onShieldWheelOrTouch, { passive: false });
		el.addEventListener('touchmove', onShieldWheelOrTouch, { passive: false });
		return () => {
			el.removeEventListener('pointerdown', onPointerDown);
			el.removeEventListener('pointermove', onPointerMove);
			el.removeEventListener('pointerup', onPointerUp);
			el.removeEventListener('pointercancel', onPointerCancel);
			el.removeEventListener('wheel', onShieldWheelOrTouch);
			el.removeEventListener('touchmove', onShieldWheelOrTouch);
			resetShieldDrag();
		};
	}, [applyStageDragOffset, drawerOpen, finishStageDrag]);

	useEffect(() => {
		if (!isMobile) {
			finishStageDrag();
		}
	}, [finishStageDrag, isMobile, viewport]);

	return {
		stageElRef,
		dismissShieldRef,
		isDrawerDragging,
		drawerRevealed: drawerOpen || drawerLiveRevealed,
		shouldSuppressShieldClick: () => dismissDragSuppressClickRef.current,
		finishStageDrag,
	};
}
