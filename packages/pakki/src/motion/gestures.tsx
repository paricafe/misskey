/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { usePref } from '@/core/preferences.js';
import { getTopDismissableLayerZIndex } from '@/motion/layers.js';
import styles from '@/motion/motion.module.scss';
import { Spring1D, SPRING_PRESETS, hapticTick, motionEnabled } from '@/motion/spring.js';
import type { PakkiDrawerDragEventDetail } from '@/shell/drawer-gesture.js';
import { cx } from '@/shell/h.js';

let activeHorizontalGestureCount = 0;

export function isHorizontalGestureActive(): boolean {
	return activeHorizontalGestureCount > 0;
}

export function hasConflictingScrollAncestor(
	target: EventTarget | null,
	boundary: HTMLElement | null,
	axis: 'x' | 'y',
): boolean {
	if (!(target instanceof Element)) return false;
	if (target.closest('[data-pakki-no-swipe="true"], input, textarea, select, [contenteditable="true"], [role="slider"]')) {
		return true;
	}
	let cur: Element | null = target;
	while (cur && cur !== boundary) {
		const cs = window.getComputedStyle(cur);
		if (axis === 'x') {
			if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && cur.scrollWidth > cur.clientWidth + 2) {
				return true;
			}
			if (cs.touchAction === 'none') return true;
		} else {
			if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && cur.scrollTop > 1) {
				return true;
			}
		}
		cur = cur.parentElement;
	}
	return false;
}

function clampVelocity(v: number, maxAbs = 1200): number {
	return Math.max(-maxAbs, Math.min(maxAbs, v));
}

function suppressNextClick(durationMs = 140): () => void {
	const swallow = (ev: MouseEvent) => {
		ev.preventDefault();
		ev.stopPropagation();
		cleanup();
	};
	const timer = window.setTimeout(() => cleanup(), durationMs);
	const cleanup = () => {
		window.clearTimeout(timer);
		window.removeEventListener('click', swallow, true);
	};
	window.addEventListener('click', swallow, true);
	return cleanup;
}

export function useHorizontalTabSwipe<T extends string>({
	enabled = true,
	tabs,
	activeTab,
	onChangeTab,
	overswipeStart = false,
	containerRef,
	trackRef,
	onProgress,
}: {
	enabled?: boolean;
	tabs: readonly T[];
	activeTab: T;
	onChangeTab: (next: T) => void;
	overswipeStart?: boolean;
	containerRef: RefObject<HTMLElement | null>;
	trackRef?: RefObject<HTMLElement | null>;
	onProgress?: (offsetRatio: number) => void;
}): void {
	const stateRef = useRef({ tabs, activeTab, onChangeTab, onProgress, overswipeStart });
	stateRef.current = { tabs, activeTab, onChangeTab, onProgress, overswipeStart };
	const springRef = useRef<Spring1D | null>(null);
	const prevTabRef = useRef<T>(activeTab);
	const swipeCommittedTabRef = useRef<T | null>(null);

	useLayoutEffect(() => {
		const prev = prevTabRef.current;
		prevTabRef.current = activeTab;
		if (prev === activeTab) return;
		if (swipeCommittedTabRef.current === activeTab) {
			swipeCommittedTabRef.current = null;
			return;
		}
		const node = trackRef?.current ?? containerRef.current;
		if (!node || !motionEnabled()) return;
		const list = stateRef.current.tabs;
		const prevIdx = list.indexOf(prev);
		const nextIdx = list.indexOf(activeTab);
		if (prevIdx < 0 || nextIdx < 0 || prevIdx === nextIdx) return;
		const dir = nextIdx > prevIdx ? 1 : -1;
		const travel = 42;
		if (!springRef.current) springRef.current = new Spring1D(0);
		const sp = springRef.current;
		sp.stop();
		sp.setImmediate(dir * travel);
		node.style.transform = `translate3d(${(dir * travel).toFixed(2)}px, 0, 0)`;
		node.style.opacity = '0.72';
		sp.animateTo({
			to: 0,
			config: SPRING_PRESETS.tabSlide,
			onWrite: (v) => {
				const p = Math.max(0, Math.min(1, 1 - Math.abs(v) / travel));
				node.style.transform = Math.abs(v) < 0.05 ? '' : `translate3d(${v.toFixed(2)}px, 0, 0)`;
				node.style.opacity = Math.abs(v) < 0.05 ? '' : (0.72 + p * 0.28).toFixed(3);
			},
			onComplete: () => {
				node.style.transform = '';
				node.style.opacity = '';
			},
		});
	}, [activeTab, containerRef, trackRef]);

	useEffect(() => {
		const capturedNode = trackRef?.current ?? containerRef.current;
		return () => {
			springRef.current?.stop();
			const node = trackRef?.current ?? containerRef.current ?? capturedNode;
			if (node) {
				node.style.transform = '';
				node.style.opacity = '';
			}
		};
	}, [containerRef, trackRef]);

	useEffect(() => {
		const el = containerRef.current;
		if (!enabled || !el) return;

		if (!springRef.current) springRef.current = new Spring1D(0);
		const spring = springRef.current;
		let tracking = false;
		let pointerId = -1;
		let lockedAxis: 'x' | 'y' | null = null;
		let overswipingDrawer = false;
		let startX = 0;
		let startY = 0;
		let lastX = 0;
		let lastT = 0;
		let velocityX = 0;
		let activeHeld = false;
		let cleanupClickGuard: (() => void) | null = null;

		const preventLockedTouchScroll = (ev: TouchEvent) => {
			if (lockedAxis === 'x' && ev.cancelable) {
				ev.preventDefault();
			}
		};

		const detachTouchLock = () => {
			window.removeEventListener('touchmove', preventLockedTouchScroll);
		};

		const releaseHorizontalFlag = () => {
			detachTouchLock();
			if (activeHeld) {
				activeHeld = false;
				activeHorizontalGestureCount = Math.max(0, activeHorizontalGestureCount - 1);
			}
		};

		const applyOffset = (dx: number) => {
			const node = trackRef?.current ?? el;
			const w = Math.max(1, el.clientWidth);
			node.style.transform = dx === 0 ? '' : `translate3d(${dx.toFixed(1)}px, 0, 0)`;
			node.style.opacity = '';
			stateRef.current.onProgress?.(dx / w);
		};

		const reset = (vel = 0) => {
			releaseHorizontalFlag();
			spring.animateTo({
				to: 0,
				velocity: clampVelocity(vel),
				config: SPRING_PRESETS.rebound,
				onWrite: (v) => applyOffset(v),
				onComplete: () => {
					const node = trackRef?.current ?? el;
					node.style.transform = '';
					node.style.opacity = '';
				},
			});
		};

		const emitDrawerDrag = (detail: PakkiDrawerDragEventDetail) => {
			window.dispatchEvent(new CustomEvent<PakkiDrawerDragEventDetail>('pakki:drawer-drag', { detail }));
		};

		const onPointerDown = (ev: PointerEvent) => {
			if (ev.pointerType === 'mouse') return;
			if (!ev.isPrimary || getTopDismissableLayerZIndex() > 0) return;
			if (window.document.body.dataset.pakkiDrawerOpen === 'true') return;
			if (isHorizontalGestureActive()) return;
			if (hasConflictingScrollAncestor(ev.target, el, 'x')) return;
			// Leave the left 28px screen edge exclusively to edge-swipe drawer / back navigation.
			if (ev.clientX <= 28) return;
			tracking = true;
			pointerId = ev.pointerId;
			lockedAxis = null;
			overswipingDrawer = false;
			startX = ev.clientX;
			startY = ev.clientY;
			lastX = startX;
			lastT = window.performance.now();
			velocityX = 0;
		};

		const onPointerMove = (ev: PointerEvent) => {
			if (!tracking || ev.pointerId !== pointerId) return;
			const dx = ev.clientX - startX;
			const dy = ev.clientY - startY;
			const absX = Math.abs(dx);
			const absY = Math.abs(dy);

			if (!lockedAxis) {
				if (absX < 10 && absY < 10) return;
				const angleDeg = (Math.atan2(absY, absX) * 180) / Math.PI;
				if (angleDeg > 32) {
					tracking = false;
					lockedAxis = 'y';
					return;
				}
				lockedAxis = 'x';
				spring.stop();
				const lockNode = trackRef?.current ?? el;
				lockNode.style.opacity = '';
				if (!activeHeld) {
					activeHeld = true;
					activeHorizontalGestureCount++;
				}
				window.addEventListener('touchmove', preventLockedTouchScroll, { passive: false });
			}

			const now = window.performance.now();
			const rawDt = (now - lastT) / 1000;
			const delta = ev.clientX - lastX;
			if (rawDt >= 0.006 && delta !== 0) {
				const inst = clampVelocity(delta / rawDt, 2400);
				velocityX = velocityX === 0 ? inst : velocityX * 0.35 + inst * 0.65;
				lastX = ev.clientX;
				lastT = now;
			}

			const { tabs: list, activeTab: cur, overswipeStart: canOverswipe } = stateRef.current;
			const idx = list.indexOf(cur);

			if (canOverswipe && idx <= 0 && (overswipingDrawer || dx > 0)) {
				overswipingDrawer = true;
				applyOffset(0);
				emitDrawerDrag({
					phase: 'move',
					deltaX: Math.max(0, dx),
				});
				return;
			}

			if (list.length <= 1) return;

			const atStartEdge = idx <= 0 && dx > 0;
			const atEndEdge = idx >= list.length - 1 && dx < 0;
			const damped = (atStartEdge || atEndEdge) ? dx * 0.24 : dx * 0.55;
			const capped = Math.max(-140, Math.min(140, damped));
			spring.setImmediate(capped);
			applyOffset(capped);
		};

		const finishGesture = (ev: PointerEvent, canceled: boolean) => {
			if (!tracking || ev.pointerId !== pointerId) return;
			const dx = ev.clientX - startX;
			const wasLockedX = lockedAxis === 'x';
			const wasDrawerDrag = overswipingDrawer;
			tracking = false;
			lockedAxis = null;
			overswipingDrawer = false;

			if (!wasLockedX) {
				releaseHorizontalFlag();
				return;
			}

			cleanupClickGuard?.();
			cleanupClickGuard = suppressNextClick(140);

			const stale = window.performance.now() - lastT > 100;
			const effVel = stale ? 0 : velocityX;

			if (wasDrawerDrag) {
				releaseHorizontalFlag();
				emitDrawerDrag({
					phase: 'end',
					deltaX: Math.max(0, dx),
					velocityX: effVel / 1000,
					canceled,
				});
				return;
			}

			if (canceled) {
				reset(0);
				return;
			}

			const { tabs: list, activeTab: cur, onChangeTab: commit } = stateRef.current;
			const idx = list.indexOf(cur);
			if (idx < 0 || list.length <= 1) {
				reset(effVel * 0.25);
				return;
			}

			const triggerPrev = idx > 0 && (dx > 60 || (dx > 22 && effVel > 340));
			const triggerNext = idx < list.length - 1 && (dx < -60 || (dx < -22 && effVel < -340));
			const slideIn = (fromPx: number, vel: number) => {
				releaseHorizontalFlag();
				const node = trackRef?.current ?? el;
				const absTravel = Math.max(1, Math.abs(fromPx));
				spring.setImmediate(fromPx);
				node.style.transform = `translate3d(${fromPx.toFixed(2)}px, 0, 0)`;
				node.style.opacity = '0.74';
				spring.animateTo({
					to: 0,
					velocity: clampVelocity(vel, 540),
					config: SPRING_PRESETS.tabSlide,
					onWrite: (v) => {
						const p = Math.max(0, Math.min(1, 1 - Math.abs(v) / absTravel));
						node.style.transform = Math.abs(v) < 0.05 ? '' : `translate3d(${v.toFixed(2)}px, 0, 0)`;
						node.style.opacity = Math.abs(v) < 0.05 ? '' : (0.74 + p * 0.26).toFixed(3);
						stateRef.current.onProgress?.(v / Math.max(1, el.clientWidth));
					},
					onComplete: () => {
						node.style.transform = '';
						node.style.opacity = '';
					},
				});
			};
			if (triggerPrev) {
				const target = list[idx - 1];
				swipeCommittedTabRef.current = target;
				hapticTick('tap');
				commit(target);
				slideIn(-48, effVel * 0.22);
			} else if (triggerNext) {
				const target = list[idx + 1];
				swipeCommittedTabRef.current = target;
				hapticTick('tap');
				commit(target);
				slideIn(48, effVel * 0.22);
			} else {
				reset(clampVelocity(effVel * 0.25, 600));
			}
		};

		const onPointerUp = (ev: PointerEvent) => finishGesture(ev, false);
		const onPointerCancel = (ev: PointerEvent) => finishGesture(ev, true);

		el.addEventListener('pointerdown', onPointerDown);
		window.addEventListener('pointermove', onPointerMove, { passive: true });
		window.addEventListener('pointerup', onPointerUp);
		window.addEventListener('pointercancel', onPointerCancel);
		return () => {
			spring.stop();
			cleanupClickGuard?.();
			releaseHorizontalFlag();
			if (trackRef?.current) {
				trackRef.current.style.transform = '';
				trackRef.current.style.opacity = '';
			}
			el.removeEventListener('pointerdown', onPointerDown);
			window.removeEventListener('pointermove', onPointerMove);
			window.removeEventListener('pointerup', onPointerUp);
			window.removeEventListener('pointercancel', onPointerCancel);
		};
	}, [containerRef, enabled, trackRef]);
}

export function SwipeableView<T extends string>({
	tabs,
	activeTab,
	onChangeTab,
	overswipeStart = false,
	enabled = true,
	className,
	children,
}: {
	tabs: readonly T[];
	activeTab: T;
	onChangeTab: (next: T) => void;
	overswipeStart?: boolean;
	enabled?: boolean;
	className?: string;
	children: ReactNode;
}) {
	const rootRef = useRef<HTMLDivElement | null>(null);
	const trackRef = useRef<HTMLDivElement | null>(null);
	const horizontalSwipeEnabled = usePref('enableHorizontalSwipe');
	useHorizontalTabSwipe({
		enabled: enabled && horizontalSwipeEnabled && (tabs.length > 1 || overswipeStart),
		tabs,
		activeTab,
		onChangeTab,
		overswipeStart,
		containerRef: rootRef,
		trackRef,
	});
	return (
		<div ref={rootRef} className={cx(styles.swipeStage, className)} data-pakki-swipe-stage="true">
			<div ref={trackRef} className={styles.swipeTrack} data-pakki-swipe-track="true">
				{children}
			</div>
		</div>
	);
}

export function useEdgeSwipe({
	enabled,
	edgeWidth = 28,
	triggerPx = 78,
	velocityPx = 420,
	onStart,
	onMove,
	onCommit,
	onCancel,
}: {
	enabled: boolean;
	edgeWidth?: number;
	triggerPx?: number;
	velocityPx?: number;
	onStart?: (ev: PointerEvent) => boolean | void;
	onMove: (dx: number, velocityX: number) => void;
	onCommit: (velocityX: number) => void;
	onCancel: (velocityX: number) => void;
}): void {
	const cbRef = useRef({ triggerPx, velocityPx, onStart, onMove, onCommit, onCancel });
	cbRef.current = { triggerPx, velocityPx, onStart, onMove, onCommit, onCancel };

	useEffect(() => {
		if (!enabled || typeof window === 'undefined') return;
		let tracking = false;
		let locked = false;
		let pointerId = -1;
		let startX = 0;
		let startY = 0;
		let lastX = 0;
		let lastT = 0;
		let velocityX = 0;

		const preventEdgeScroll = (ev: TouchEvent) => {
			if (locked && ev.cancelable) {
				ev.preventDefault();
			}
		};

		const detachEdgeTouchLock = () => {
			window.removeEventListener('touchmove', preventEdgeScroll);
		};

		const finish = (ev: PointerEvent) => {
			if (!tracking || ev.pointerId !== pointerId) return;
			const dx = ev.clientX - startX;
			const wasLocked = locked;
			tracking = false;
			locked = false;
			detachEdgeTouchLock();
			activeHorizontalGestureCount = Math.max(0, activeHorizontalGestureCount - (wasLocked ? 1 : 0));
			if (!wasLocked) return;
			const effVel = window.performance.now() - lastT > 100 ? 0 : velocityX;
			const { triggerPx: threshold, velocityPx: vMin, onCommit: commit, onCancel: cancel } = cbRef.current;
			if (dx >= threshold || (dx > 24 && effVel >= vMin)) {
				commit(effVel);
			} else {
				cancel(effVel);
			}
		};

		const onPointerDown = (ev: PointerEvent) => {
			if (!ev.isPrimary || ev.button !== 0 || ev.clientX > edgeWidth) return;
			if (getTopDismissableLayerZIndex() > 0) return;
			if (cbRef.current.onStart?.(ev) === false) return;
			tracking = true;
			locked = false;
			pointerId = ev.pointerId;
			startX = ev.clientX;
			startY = ev.clientY;
			lastX = startX;
			lastT = window.performance.now();
			velocityX = 0;
		};

		const onPointerMove = (ev: PointerEvent) => {
			if (!tracking || ev.pointerId !== pointerId) return;
			const dx = ev.clientX - startX;
			const dy = ev.clientY - startY;
			if (!locked) {
				if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
				if (Math.abs(dy) > Math.abs(dx) * 0.72 || dx < 0) {
					tracking = false;
					return;
				}
				locked = true;
				activeHorizontalGestureCount++;
				window.addEventListener('touchmove', preventEdgeScroll, { passive: false });
			}
			const now = window.performance.now();
			const rawDt = (now - lastT) / 1000;
			const delta = ev.clientX - lastX;
			if (rawDt >= 0.006 && delta !== 0) {
				const inst = clampVelocity(delta / rawDt, 2400);
				velocityX = velocityX === 0 ? inst : velocityX * 0.35 + inst * 0.65;
				lastX = ev.clientX;
				lastT = now;
			}
			cbRef.current.onMove(Math.max(0, dx), velocityX);
		};

		const cancelGesture = (ev: PointerEvent) => {
			if (!tracking || ev.pointerId !== pointerId) return;
			const wasLocked = locked;
			tracking = false;
			locked = false;
			detachEdgeTouchLock();
			if (wasLocked) {
				activeHorizontalGestureCount = Math.max(0, activeHorizontalGestureCount - 1);
				cbRef.current.onCancel(0);
			}
		};

		window.addEventListener('pointerdown', onPointerDown, true);
		window.addEventListener('pointermove', onPointerMove, { passive: true });
		window.addEventListener('pointerup', finish);
		window.addEventListener('pointercancel', cancelGesture);
		return () => {
			detachEdgeTouchLock();
			if (locked) {
				activeHorizontalGestureCount = Math.max(0, activeHorizontalGestureCount - 1);
			}
			window.removeEventListener('pointerdown', onPointerDown, true);
			window.removeEventListener('pointermove', onPointerMove);
			window.removeEventListener('pointerup', finish);
			window.removeEventListener('pointercancel', cancelGesture);
		};
	}, [edgeWidth, enabled]);
}

export function useSwipeToReply({
	enabled,
	elementRef,
	onReply,
}: {
	enabled: boolean;
	elementRef: RefObject<HTMLElement | null>;
	onReply: () => void;
}): void {
	const onReplyRef = useRef(onReply);
	onReplyRef.current = onReply;

	useEffect(() => {
		const el = elementRef.current;
		if (!enabled || !el || !motionEnabled()) return;
		const spring = new Spring1D(0);
		let tracking = false;
		let locked = false;
		let pointerId = -1;
		let startX = 0;
		let startY = 0;
		let crossed = false;

		const reset = () => {
			spring.animateTo({
				to: 0,
				config: SPRING_PRESETS.rebound,
				onWrite: (v) => {
					el.style.transform = v === 0 ? '' : `translate3d(${v.toFixed(1)}px, 0, 0)`;
				},
			});
		};

		const onDown = (ev: PointerEvent) => {
			if (!ev.isPrimary || ev.pointerType === 'mouse' || hasConflictingScrollAncestor(ev.target, el, 'x')) return;
			spring.stop();
			tracking = true;
			locked = false;
			crossed = false;
			pointerId = ev.pointerId;
			startX = ev.clientX;
			startY = ev.clientY;
		};

		const onMove = (ev: PointerEvent) => {
			if (!tracking || ev.pointerId !== pointerId) return;
			const dx = ev.clientX - startX;
			const dy = ev.clientY - startY;
			if (!locked) {
				if (Math.abs(dx) < 12 && Math.abs(dy) < 12) return;
				if (Math.abs(dy) > Math.abs(dx) * 0.65 || dx >= 0) {
					tracking = false;
					return;
				}
				locked = true;
			}
			const pull = Math.max(-68, Math.min(0, dx * 0.62));
			spring.setImmediate(pull);
			el.style.transform = `translate3d(${pull.toFixed(1)}px, 0, 0)`;
			if (pull <= -44 && !crossed) {
				crossed = true;
				hapticTick('tap');
			} else if (pull > -44) {
				crossed = false;
			}
		};

		const onUp = (ev: PointerEvent) => {
			if (!tracking || ev.pointerId !== pointerId) return;
			const fire = locked && crossed;
			tracking = false;
			locked = false;
			reset();
			if (fire) onReplyRef.current();
		};

		const onCancel = (ev: PointerEvent) => {
			if (!tracking || ev.pointerId !== pointerId) return;
			tracking = false;
			locked = false;
			crossed = false;
			reset();
		};

		el.addEventListener('pointerdown', onDown);
		window.addEventListener('pointermove', onMove, { passive: true });
		window.addEventListener('pointerup', onUp);
		window.addEventListener('pointercancel', onCancel);
		return () => {
			spring.stop();
			el.style.transform = '';
			el.removeEventListener('pointerdown', onDown);
			window.removeEventListener('pointermove', onMove);
			window.removeEventListener('pointerup', onUp);
			window.removeEventListener('pointercancel', onCancel);
		};
	}, [elementRef, enabled]);
}
