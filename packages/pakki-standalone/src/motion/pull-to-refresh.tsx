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

		const spring = new Spring1D(0);
		let disposed = false;
		let tracking = false;
		let activeTouchId: number | null = null;
		let startY = 0;
		let startX = 0;
		let crossedThreshold = false;
		let refreshing = false;

		const findScroller = (): HTMLElement | null => getShellScrollElement() ?? root.closest('[data-pakki-shell="true"]') ?? null;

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

		const onTouchStart = (ev: TouchEvent) => {
			if (refreshing || ev.touches.length !== 1 || getTopDismissableLayerZIndex() > 0 || isHorizontalGestureActive()) return;
			const scroller = findScroller();
			if (scroller && scroller.scrollTop > 1) return;
			const t = ev.touches[0];
			spring.stop();
			tracking = true;
			activeTouchId = t.identifier;
			startX = t.screenX;
			startY = t.screenY;
			crossedThreshold = false;
		};

		const onTouchMove = (ev: TouchEvent) => {
			if (!tracking || activeTouchId == null) return;
			if (isHorizontalGestureActive()) {
				tracking = false;
				spring.animateTo({ to: 0, config: SPRING_PRESETS.rebound, onWrite: (v) => writePullFrame(v, false) });
				return;
			}
			const t = Array.from(ev.touches).find((x) => x.identifier === activeTouchId);
			if (!t) return;
			const scroller = findScroller();
			const dy = t.screenY - startY;
			const dx = t.screenX - startX;
			if (scroller && scroller.scrollTop > 2) {
				tracking = false;
				writePullFrame(0, false);
				return;
			}
			if (dy <= 4 && !crossedThreshold && spring.value === 0) return;
			if (Math.abs(dx) > Math.abs(dy) * 1.15 && spring.value < 8) {
				tracking = false;
				return;
			}
			const visual = dampPullDistance(dy);
			spring.setImmediate(visual);
			writePullFrame(visual, false);

			const ready = dy >= RAW_FIRE_THRESHOLD_PX;
			if (ready && !crossedThreshold) {
				crossedThreshold = true;
				hapticTick('tap');
			} else if (!ready) {
				crossedThreshold = false;
			}
		};

		const onTouchEnd = () => {
			if (!tracking) return;
			tracking = false;
			activeTouchId = null;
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
			if (!tracking) return;
			tracking = false;
			activeTouchId = null;
			crossedThreshold = false;
			spring.animateTo({
				to: 0,
				config: SPRING_PRESETS.rebound,
				onWrite: (v) => writePullFrame(v, false),
			});
		};

		root.addEventListener('touchstart', onTouchStart, { passive: true });
		root.addEventListener('touchmove', onTouchMove, { passive: true });
		root.addEventListener('touchend', onTouchEnd, { passive: true });
		root.addEventListener('touchcancel', onTouchCancel, { passive: true });
		return () => {
			disposed = true;
			spring.stop();
			root.removeEventListener('touchstart', onTouchStart);
			root.removeEventListener('touchmove', onTouchMove);
			root.removeEventListener('touchend', onTouchEnd);
			root.removeEventListener('touchcancel', onTouchCancel);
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
