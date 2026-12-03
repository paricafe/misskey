/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useRef } from 'react';
import { clamp, lerp, runPakkiSpring, shouldAnimatePakki } from '../../core/motion.js';
import type { PakkiMotionHandle } from '../../core/motion.js';
import type { RefObject } from 'react';

export function useStageDrawerGesture(opts: {
	isOpen: boolean;
	onOpenChange: (open: boolean) => void;
	stageEl: RefObject<HTMLElement | null>;
	drawerEl: RefObject<HTMLElement | null>;
	drawerWidthPx?: number;
}) {
	const drawerWidth = opts.drawerWidthPx ?? 316;
	const progressRef = useRef(0);
	const motionRef = useRef<PakkiMotionHandle | null>(null);
	const isOpenRef = useRef(opts.isOpen);
	isOpenRef.current = opts.isOpen;

	const applyFrame = useCallback((p: number) => {
		progressRef.current = clamp(p, 0, 1);
		const stage = opts.stageEl.current;
		const drawer = opts.drawerEl.current;
		if (stage) {
			if (p <= 0.001) {
				stage.style.transform = '';
				stage.style.borderRadius = '';
			} else {
				const shift = p * drawerWidth;
				const scale = lerp(1, 0.94, p);
				stage.style.transform = `translate3d(${shift.toFixed(1)}px, 0, 0) scale(${scale.toFixed(4)})`;
				stage.style.borderRadius = `${(p * 24).toFixed(1)}px`;
			}
		}
		if (drawer) {
			const shift = lerp(-24, 0, p);
			drawer.style.transform = `translate3d(${shift.toFixed(1)}px, 0, 0)`;
			drawer.style.opacity = clamp(p * 1.15, 0, 1).toFixed(3);
		}
	}, [drawerWidth, opts.drawerEl, opts.stageEl]);

	const animateTo = useCallback((target: number, velocity = 0) => {
		motionRef.current?.cancel();
		if (!shouldAnimatePakki()) {
			applyFrame(target);
			return;
		}
		motionRef.current = runPakkiSpring({
			from: progressRef.current,
			to: target,
			velocity,
			config: { stiffness: 260, damping: 28, mass: 1, precision: 0.002 },
			onUpdate: (val) => applyFrame(val),
			onComplete: () => applyFrame(target),
		});
	}, [applyFrame]);

	useEffect(() => {
		animateTo(opts.isOpen ? 1 : 0);
	}, [animateTo, opts.isOpen]);

	useEffect(() => {
		return () => {
			motionRef.current?.cancel();
			applyFrame(0);
		};
	}, [applyFrame]);

	useEffect(() => {
		if (typeof window === 'undefined') return;
		let startX = 0;
		let startY = 0;
		let lastX = 0;
		let lastTime = 0;
		let active: 'open' | 'close' | null = null;
		let dragging = false;

		const isMobileViewport = () => window.innerWidth < 768;

		const onTouchStart = (ev: TouchEvent) => {
			if (!isMobileViewport() || ev.touches.length !== 1) return;
			const t = ev.touches[0];
			startX = t.clientX;
			startY = t.clientY;
			lastX = t.clientX;
			lastTime = performance.now();
			dragging = false;
			if (!isOpenRef.current && t.clientX <= 28) {
				active = 'open';
			} else if (isOpenRef.current) {
				active = 'close';
			} else {
				active = null;
			}
		};

		const onTouchMove = (ev: TouchEvent) => {
			if (!active || ev.touches.length !== 1) return;
			const t = ev.touches[0];
			const dx = t.clientX - startX;
			const dy = t.clientY - startY;
			if (!dragging) {
				if (Math.abs(dy) > 14 && Math.abs(dy) >= Math.abs(dx)) {
					active = null;
					return;
				}
				if ((active === 'open' && dx > 12) || (active === 'close' && dx < -12)) {
					dragging = true;
					motionRef.current?.cancel();
				}
			}
			if (!dragging) return;
			lastX = t.clientX;
			lastTime = performance.now();
			const base = active === 'open' ? 0 : 1;
			applyFrame(base + dx / drawerWidth);
		};

		const onTouchEnd = (ev: TouchEvent) => {
			if (!active) return;
			const wasDragging = dragging;
			const endX = ev.changedTouches[0]?.clientX ?? lastX;
			const dt = Math.max(16, performance.now() - lastTime);
			const vx = ((endX - lastX) / dt) * 1000 / drawerWidth;
			active = null;
			dragging = false;
			if (!wasDragging) return;
			const shouldOpen = vx > 0.6 ? true : vx < -0.6 ? false : progressRef.current >= 0.38;
			if (shouldOpen !== isOpenRef.current) {
				opts.onOpenChange(shouldOpen);
			} else {
				animateTo(shouldOpen ? 1 : 0, vx);
			}
		};

		window.addEventListener('touchstart', onTouchStart, { passive: true });
		window.addEventListener('touchmove', onTouchMove, { passive: true });
		window.addEventListener('touchend', onTouchEnd, { passive: true });
		return () => {
			window.removeEventListener('touchstart', onTouchStart);
			window.removeEventListener('touchmove', onTouchMove);
			window.removeEventListener('touchend', onTouchEnd);
		};
	}, [animateTo, applyFrame, drawerWidth, opts]);
}
