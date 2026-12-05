/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useRef, type ReactNode } from 'react';
import { usePref } from '@/core/preferences.js';
import { getShellScrollElement } from '@/core/router.js';
import { isHorizontalGestureActive } from '@/motion/gestures.js';
import { getTopDismissableLayerZIndex } from '@/motion/layers.js';
import styles from '@/motion/motion.module.scss';
import { Spring1D, SPRING_PRESETS, hapticTick } from '@/motion/spring.js';
import { cx } from '@/shell/h.js';
import { Spinner } from '@/ui/Spinner.js';

const RAW_FIRE_THRESHOLD_PX = 165;
const MAX_VISUAL_PULL_PX = 76;
const REFRESH_HOLD_PX = 52;

function dampPullDistance(raw: number): number {
	if (raw <= 0) return 0;
	return Math.min(MAX_VISUAL_PULL_PX, Math.round(raw / (1.5 + raw / 170)));
}

function hasScrolledNestedContainer(target: EventTarget | null, boundary: HTMLElement | null): boolean {
	if (typeof window === 'undefined' || !(target instanceof Element)) return false;
	let el: HTMLElement | null = target instanceof HTMLElement ? target : target.parentElement;
	while (el && el !== boundary && el !== window.document.body && el !== window.document.documentElement) {
		const cs = window.getComputedStyle(el);
		const oy = cs.overflowY;
		if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 2 && el.scrollTop > 1) {
			return true;
		}
		el = el.parentElement;
	}
	return false;
}

function isPtrBlockedByOverlay(target: EventTarget | null): boolean {
	if (getTopDismissableLayerZIndex() > 0) return true;
	if (typeof window === 'undefined') return false;
	if (window.document.querySelector('[data-pakki-note-action-drawer-root], [data-pakki-drawer-open="true"]')) {
		return true;
	}
	if (target instanceof Element && target.closest('._modalBg, ._popup, [role="dialog"], [data-pakki-layer-z]')) {
		return true;
	}
	return false;
}

function readPtrTouchPoint(touch: {
	clientX?: number;
	clientY?: number;
	screenX?: number;
	screenY?: number;
}): { x: number; y: number } {
	const rx = touch.clientX;
	const sx = touch.screenX ?? 0;
	const x = rx != null && Number.isFinite(rx) && (rx !== 0 || sx === 0) ? rx : sx;
	const ry = touch.clientY;
	const sy = touch.screenY ?? 0;
	const y = ry != null && Number.isFinite(ry) && (ry !== 0 || sy === 0) ? ry : sy;
	return { x, y };
}

export const PullToRefresh = memo(({
	onRefresh,
	enabled = true,
	className,
	children,
}: {
	onRefresh: () => Promise<void> | void;
	enabled?: boolean;
	className?: string;
	children: ReactNode;
}) => {
	const prefEnabled = usePref('enablePullToRefresh');
	const active = enabled && prefEnabled;
	const rootRef = useRef<HTMLDivElement | null>(null);
	const indicatorRef = useRef<HTMLDivElement | null>(null);
	const contentRef = useRef<HTMLDivElement | null>(null);
	const arcRef = useRef<SVGPathElement | null>(null);
	const refreshRef = useRef(onRefresh);
	refreshRef.current = onRefresh;

	useEffect(() => {
		const root = rootRef.current;
		if (!active || !root) return;

		type PtrTouchPhase = 'idle' | 'watching' | 'ready' | 'pulling';
		const spring = new Spring1D(0);
		let disposed = false;
		let ptrPhase: PtrTouchPhase = 'idle';
		let activeTouchId: number | null = null;
		let startY = 0;
		let startX = 0;
		let lastY = 0;
		let pullAnchorY = 0;
		let crossedThreshold = false;
		let refreshing = false;
		let windowListenersAttached = false;

		const findScroller = (): HTMLElement | null => getShellScrollElement() ?? root.closest('[data-pakki-shell="true"]') ?? null;

		const detachWindowListeners = () => {
			if (!windowListenersAttached) return;
			windowListenersAttached = false;
			window.removeEventListener('touchmove', onTouchMove);
			window.removeEventListener('touchend', onTouchEnd);
			window.removeEventListener('touchcancel', onTouchCancel);
		};

		const writePullFrame = (visualPx: number, spinning: boolean) => {
			const ind = indicatorRef.current;
			const content = contentRef.current;
			if (content) {
				content.style.transform = visualPx > 0.2 ? `translate3d(0, ${visualPx.toFixed(1)}px, 0)` : '';
			}
			if (ind) {
				ind.style.opacity = Math.min(1, visualPx / 28).toFixed(3);
				ind.style.transform = `translate3d(-50%, ${Math.max(-36, visualPx - 40).toFixed(1)}px, 0) scale(${Math.min(1, 0.72 + (visualPx / REFRESH_HOLD_PX) * 0.28).toFixed(3)})`;
				ind.dataset.state = spinning ? 'refreshing' : visualPx >= REFRESH_HOLD_PX ? 'ready' : 'idle';
			}
			if (arcRef.current) {
				const pct = Math.min(1, visualPx / REFRESH_HOLD_PX);
				arcRef.current.style.strokeDashoffset = (1 - pct * 0.85).toFixed(3);
			}
		};

		const startRefresh = async () => {
			refreshing = true;
			spring.animateTo({
				to: REFRESH_HOLD_PX,
				config: SPRING_PRESETS.pill,
				onWrite: (v) => writePullFrame(v, true),
			});
			try {
				await refreshRef.current();
			} finally {
				refreshing = false;
				crossedThreshold = false;
				if (!disposed) {
					spring.animateTo({
						to: 0,
						config: SPRING_PRESETS.rebound,
						onWrite: (v) => writePullFrame(v, false),
					});
				}
			}
		};

		const onTouchMove = (ev: TouchEvent) => {
			if (ptrPhase === 'idle') return;
			if (ev.touches.length !== 1 || isHorizontalGestureActive() || isPtrBlockedByOverlay(ev.target)) {
				const wasPulling = ptrPhase === 'pulling';
				ptrPhase = 'idle';
				activeTouchId = null;
				crossedThreshold = false;
				detachWindowListeners();
				if (wasPulling || spring.value > 0) {
					spring.animateTo({ to: 0, config: SPRING_PRESETS.rebound, onWrite: (v) => writePullFrame(v, false) });
				}
				return;
			}
			const touches = Array.from(ev.touches);
			const t = activeTouchId != null
				? (touches.find((x) => x.identifier === activeTouchId) ?? touches[0])
				: touches[0];
			if (!t) return;

			const pt = readPtrTouchPoint(t);
			const stepDy = pt.y - lastY;
			lastY = pt.y;

			if (ptrPhase !== 'pulling') {
				const totalDx = Math.abs(pt.x - startX);
				const totalDy = Math.abs(pt.y - startY);
				if (totalDx > 10 && totalDx > totalDy * 1.15) {
					ptrPhase = 'idle';
					activeTouchId = null;
					detachWindowListeners();
					return;
				}
			}

			const scroller = findScroller();
			const scrollTop = scroller ? scroller.scrollTop : window.scrollY;

			if (ptrPhase === 'watching') {
				if (hasScrolledNestedContainer(ev.target, scroller)) return;
				if (scrollTop <= 1 && stepDy > 0) {
					ptrPhase = 'ready';
					pullAnchorY = pt.y;
					if (ev.cancelable) ev.preventDefault();
				}
				return;
			}

			if (ptrPhase === 'ready') {
				if (scrollTop > 2) {
					ptrPhase = 'watching';
					return;
				}
				const rawPull = pt.y - pullAnchorY;
				if (rawPull < -4) {
					ptrPhase = 'watching';
					return;
				}
				if (rawPull <= 0) return;
				spring.stop();
				ptrPhase = 'pulling';
			}

			if (ptrPhase === 'pulling') {
				if (scrollTop > 2 + spring.value) {
					ptrPhase = 'watching';
					crossedThreshold = false;
					spring.setImmediate(0);
					writePullFrame(0, false);
					return;
				}
				const rawPull = pt.y - pullAnchorY;
				if (rawPull <= 0) {
					crossedThreshold = false;
					spring.setImmediate(0);
					writePullFrame(0, false);
					ptrPhase = scrollTop <= 1 ? 'ready' : 'watching';
					return;
				}
				if (ev.cancelable) ev.preventDefault();
				const visual = dampPullDistance(rawPull);
				spring.setImmediate(visual);
				writePullFrame(visual, false);

				const ready = rawPull >= RAW_FIRE_THRESHOLD_PX;
				if (ready && !crossedThreshold) {
					crossedThreshold = true;
					hapticTick('tap');
				} else if (!ready) {
					crossedThreshold = false;
				}
			}
		};

		const onTouchEnd = () => {
			detachWindowListeners();
			const wasPulling = ptrPhase === 'pulling';
			ptrPhase = 'idle';
			activeTouchId = null;
			if (!wasPulling) {
				crossedThreshold = false;
				return;
			}
			if (crossedThreshold) {
				void startRefresh();
			} else {
				spring.animateTo({
					to: 0,
					config: SPRING_PRESETS.rebound,
					onWrite: (v) => writePullFrame(v, false),
				});
			}
		};

		const onTouchCancel = () => {
			detachWindowListeners();
			const wasPulling = ptrPhase === 'pulling';
			ptrPhase = 'idle';
			activeTouchId = null;
			crossedThreshold = false;
			if (wasPulling || spring.value > 0) {
				spring.animateTo({
					to: 0,
					config: SPRING_PRESETS.rebound,
					onWrite: (v) => writePullFrame(v, false),
				});
			}
		};

		const onTouchStart = (ev: TouchEvent) => {
			if (refreshing || ev.touches.length !== 1 || isHorizontalGestureActive() || isPtrBlockedByOverlay(ev.target)) return;
			const scroller = findScroller();
			if (hasScrolledNestedContainer(ev.target, scroller)) return;
			const t = ev.touches[0]!;
			const pt = readPtrTouchPoint(t);
			const curScrollTop = scroller ? scroller.scrollTop : window.scrollY;
			spring.stop();
			detachWindowListeners();
			ptrPhase = curScrollTop <= 1 ? 'ready' : 'watching';
			activeTouchId = t.identifier ?? null;
			startX = pt.x;
			startY = pt.y;
			lastY = pt.y;
			pullAnchorY = pt.y;
			crossedThreshold = false;
			windowListenersAttached = true;
			window.addEventListener('touchmove', onTouchMove, { passive: false });
			window.addEventListener('touchend', onTouchEnd, { passive: true });
			window.addEventListener('touchcancel', onTouchCancel, { passive: true });
		};

		root.addEventListener('touchstart', onTouchStart, { passive: true });
		return () => {
			disposed = true;
			detachWindowListeners();
			spring.stop();
			root.removeEventListener('touchstart', onTouchStart);
		};
	}, [active]);

	return (
		<div ref={rootRef} className={cx(styles.pullRoot, className)} data-pakki-pull-to-refresh="true">
			{active && (
				<div ref={indicatorRef} className={styles.pullIndicator} data-state="idle" aria-hidden="true">
					<svg className={styles.pullArcSvg} viewBox="0 0 24 24">
						<circle cx="12" cy="12" r="9.25" fill="none" stroke="currentColor" strokeOpacity="0.14" strokeWidth="1.6" />
						<path
							ref={arcRef}
							d="M12 2.75 A9.25 9.25 0 1 1 2.75 12"
							fill="none"
							stroke="currentColor"
							strokeWidth="1.6"
							strokeLinecap="round"
							pathLength={1}
							strokeDasharray="1"
							strokeDashoffset="1"
						/>
					</svg>
					<span className={styles.pullSpinnerWrap}>
						<Spinner size={20} inline />
					</span>
				</div>
			)}
			<div ref={contentRef} className={styles.pullContent}>
				{children}
			</div>
		</div>
	);
});
