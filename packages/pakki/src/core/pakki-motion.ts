/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { isSystemPrefersReducedMotion } from './pakki-locks.js';

export type PakkiSpringConfig = {
	stiffness: number;
	damping: number;
	mass?: number;
	precision?: number;
};

// Match the CSS motion tokens. Keep overshoot off clipped surfaces and measured heights.
export const PAKKI_EASING = {
	move: 'cubic-bezier(.28,.10,.20,1)',
	handoff: 'cubic-bezier(.42,0,.20,1)',
	settle: 'cubic-bezier(.27,.14,.22,1.10)',
	exit: 'cubic-bezier(.34,.03,.31,1)',
} as const;

export const PAKKI_SPRINGS = {
	snappy: { stiffness: 360, damping: 32, mass: 1, precision: 0.001 },
	criticalSnappy: { stiffness: 420, damping: 41, mass: 1, precision: 0.001 },
	bottomInertia: { stiffness: 360, damping: 27, mass: 0.95, precision: 0.001 },
	morphOpen: { stiffness: 480, damping: 39, mass: 1, precision: 0.002 },
	morphClose: { stiffness: 730, damping: 47, mass: 1, precision: 0.002 },
	expand: { stiffness: 210, damping: 27, mass: 1, precision: 0.002 },
} as const satisfies Record<string, PakkiSpringConfig>;

export function computeSpringDampingRatio(config: PakkiSpringConfig): number {
	const safeStiffness = Math.max(0.001, config.stiffness);
	const safeMass = Math.max(0.01, config.mass ?? 1);
	return config.damping / (2 * Math.sqrt(safeStiffness * safeMass));
}

export type PakkiMotionHandle = {
	cancel: () => void;
	isRunning: () => boolean;
};

export type PakkiAnchorRect = {
	left: number;
	top: number;
	width: number;
	height: number;
};

export type PakkiScrollAnchorTracker = {
	getMaxScrollDelta: () => number;
	sampleRect: () => PakkiAnchorRect | null;
};

const SPRING_SUBSTEP_SEC = 1 / 240;
const SPRING_MAX_DT_SEC = 0.05;

let motionEnabledGetter: (() => boolean) | null = null;

export function setPakkiMotionEnabledGetter(getter: (() => boolean) | null): void {
	motionEnabledGetter = getter;
}

export function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

export function lerp(a: number, b: number, t: number): number {
	return a + (b - a) * t;
}

export function remapProgress(value: number, inMin: number, inMax: number): number {
	if (inMax === inMin) return value >= inMax ? 1 : 0;
	return clamp((value - inMin) / (inMax - inMin), 0, 1);
}

export function easePakkiTravel(t: number): number {
	const p = clamp(t, 0, 1);
	return 1 - (1 - p) ** 3 * (1 + 2.6 * p);
}

export function easeOutCubic(t: number): number {
	const inv = 1 - clamp(t, 0, 1);
	return 1 - inv * inv * inv;
}

export function easeOutQuart(t: number): number {
	const inv = 1 - clamp(t, 0, 1);
	return 1 - inv * inv * inv * inv;
}

export function easeOutQuint(t: number): number {
	const inv = 1 - clamp(t, 0, 1);
	return 1 - inv * inv * inv * inv * inv;
}

export function shouldAnimatePakki(): boolean {
	if (motionEnabledGetter) {
		return Boolean(motionEnabledGetter());
	}
	return !isSystemPrefersReducedMotion();
}

export function schedulePakkiEnterFrame(onEnter: () => void): () => void {
	if (typeof window === 'undefined') {
		onEnter();
		return () => {};
	}
	let raf1: number | null = null;
	let raf2: number | null = null;
	raf1 = window.requestAnimationFrame(() => {
		raf1 = null;
		raf2 = window.requestAnimationFrame(() => {
			raf2 = null;
			onEnter();
		});
	});
	return () => {
		if (raf1 != null) {
			window.cancelAnimationFrame(raf1);
			raf1 = null;
		}
		if (raf2 != null) {
			window.cancelAnimationFrame(raf2);
			raf2 = null;
		}
	};
}

type PakkiSpringTrack = {
	from: number;
	to: number;
	velocity?: number;
	config?: PakkiSpringConfig;
	onUpdate: (value: number, velocity: number) => void;
};

function createSpringStep(opts: PakkiSpringTrack, immediate: boolean): ((dt: number) => boolean) | null {
	const stiffness = opts.config?.stiffness ?? PAKKI_SPRINGS.snappy.stiffness;
	const damping = opts.config?.damping ?? PAKKI_SPRINGS.snappy.damping;
	const mass = Math.max(0.01, opts.config?.mass ?? 1);
	const precision = Math.max(1e-5, opts.config?.precision ?? 0.001);
	const velocityPrecision = precision * 25;

	let x = opts.from;
	let v = opts.velocity ?? 0;
	const atRest = () => Math.abs(opts.to - x) <= precision && Math.abs(v) <= velocityPrecision;
	if (immediate || atRest()) {
		opts.onUpdate(opts.to, 0);
		return null;
	}

	return (dt) => {
		let remaining = dt;
		while (remaining > 0) {
			const step = Math.min(SPRING_SUBSTEP_SEC, remaining);
			const force = -stiffness * (x - opts.to) - damping * v;
			const accel = force / mass;
			v += accel * step;
			x += v * step;
			remaining -= step;
		}

		const done = atRest();
		opts.onUpdate(done ? opts.to : x, done ? 0 : v);
		return done;
	};
}

export function runPakkiSpring(opts: PakkiSpringTrack & {
	immediate?: boolean;
	onComplete?: () => void;
}): PakkiMotionHandle {
	return runPakkiSpringGroup({ tracks: [opts], immediate: opts.immediate, onComplete: opts.onComplete });
}

export function runPakkiSpringGroup(opts: {
	tracks: readonly PakkiSpringTrack[];
	immediate?: boolean;
	onFrame?: () => void;
	onComplete?: () => void;
}): PakkiMotionHandle {
	const immediate = opts.immediate === true || !shouldAnimatePakki();
	const steps = opts.tracks.map(track => createSpringStep(track, immediate));
	let remaining = steps.filter(Boolean).length;
	if (remaining === 0) {
		opts.onFrame?.();
		opts.onComplete?.();
		return { cancel: () => {}, isRunning: () => false };
	}

	let running = true;
	const isRunning = () => running;
	let lastNow = window.performance.now();
	let rafId: number;
	const tick = (now: number) => {
		if (!isRunning()) return;
		if (now <= lastNow) {
			rafId = window.requestAnimationFrame(tick);
			return;
		}

		const dt = Math.min((now - lastNow) / 1000, SPRING_MAX_DT_SEC);
		lastNow = now;
		for (let i = 0; i < steps.length; i++) {
			if (steps[i]?.(dt)) {
				steps[i] = null;
				remaining--;
			}
			if (!isRunning()) return;
		}
		opts.onFrame?.();
		if (!isRunning()) return;
		if (remaining === 0) {
			running = false;
			opts.onComplete?.();
			return;
		}
		rafId = window.requestAnimationFrame(tick);
	};

	rafId = window.requestAnimationFrame(tick);

	return {
		cancel: () => {
			if (!running) return;
			running = false;
			window.cancelAnimationFrame(rafId);
		},
		isRunning,
	};
}

export function runPakkiTween(opts: {
	durationMs: number;
	from?: number;
	to?: number;
	easing?: (t: number) => number;
	immediate?: boolean;
	onUpdate: (value: number, rawT: number) => void;
	onComplete?: () => void;
}): PakkiMotionHandle {
	const from = opts.from ?? 0;
	const to = opts.to ?? 1;
	const easing = opts.easing ?? easePakkiTravel;

	if (opts.immediate || !shouldAnimatePakki() || opts.durationMs <= 0) {
		opts.onUpdate(to, 1);
		opts.onComplete?.();
		return {
			cancel: () => {},
			isRunning: () => false,
		};
	}

	let running = true;
	let rafId: number | null = null;
	const startTime = window.performance.now();

	const tick = (now: number) => {
		if (!running) return;
		rafId = null;
		const rawT = clamp((now - startTime) / opts.durationMs, 0, 1);
		const eased = easing(rawT);
		const value = lerp(from, to, eased);

		if (rawT >= 1) {
			running = false;
			opts.onUpdate(to, 1);
			opts.onComplete?.();
			return;
		}

		opts.onUpdate(value, rawT);
		if (!running) return;
		rafId = window.requestAnimationFrame(tick);
	};

	rafId = window.requestAnimationFrame(tick);

	return {
		cancel: () => {
			if (!running) return;
			running = false;
			if (rafId != null) {
				window.cancelAnimationFrame(rafId);
				rafId = null;
			}
		},
		isRunning: () => running,
	};
}

type ScrollTargetEntry = {
	target: Element | Window;
	top: number;
	left: number;
};

function readTargetScroll(target: Element | Window): { top: number; left: number } {
	if (target === window) {
		return { top: window.scrollY, left: window.scrollX };
	}
	if (target instanceof Element) {
		return { top: target.scrollTop, left: target.scrollLeft };
	}
	return { top: 0, left: 0 };
}

function isScrollableElement(el: Element): boolean {
	if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) {
		return true;
	}
	const style = window.getComputedStyle(el);
	const oy = style.overflowY;
	const ox = style.overflowX;
	return oy === 'auto' || oy === 'scroll' || oy === 'overlay' || ox === 'auto' || ox === 'scroll' || ox === 'overlay';
}

function collectScrollEntries(anchor: Element | null): ScrollTargetEntry[] {
	const entries: ScrollTargetEntry[] = [{
		target: window,
		top: window.scrollY,
		left: window.scrollX,
	}];
	const seen = new Set<Element | Window>([window]);
	let cur = anchor?.parentElement ?? null;
	const rootEl = window.document.documentElement;
	while (cur && cur !== rootEl) {
		if (!seen.has(cur) && isScrollableElement(cur)) {
			seen.add(cur);
			entries.push({
				target: cur,
				top: cur.scrollTop,
				left: cur.scrollLeft,
			});
		}
		cur = cur.parentElement;
	}
	return entries;
}

export function createScrollAnchorTracker(anchor: Element | null): PakkiScrollAnchorTracker {
	const initialEntries = collectScrollEntries(anchor);
	let lastValidScroll = initialEntries.map((entry) => ({ ...entry }));
	let lastValidRect: PakkiAnchorRect | null = null;

	if (anchor && anchor.isConnected) {
		const rect = anchor.getBoundingClientRect();
		if (rect.width > 0 && rect.height > 0) {
			lastValidRect = {
				left: rect.left,
				top: rect.top,
				width: rect.width,
				height: rect.height,
			};
		}
	}

	const getMaxScrollDelta = (): number => {
		let maxDelta = 0;
		for (const entry of initialEntries) {
			const cur = readTargetScroll(entry.target);
			maxDelta = Math.max(
				maxDelta,
				Math.abs(cur.top - entry.top),
				Math.abs(cur.left - entry.left),
			);
		}
		return maxDelta;
	};

	const sampleRect = (): PakkiAnchorRect | null => {
		if (anchor && anchor.isConnected) {
			const rect = anchor.getBoundingClientRect();
			if (rect.width > 0 && rect.height > 0) {
				lastValidRect = {
					left: rect.left,
					top: rect.top,
					width: rect.width,
					height: rect.height,
				};
				lastValidScroll = initialEntries.map((entry) => {
					const pos = readTargetScroll(entry.target);
					return { target: entry.target, top: pos.top, left: pos.left };
				});
				return { ...lastValidRect };
			}
		}

		if (!lastValidRect) return null;

		let dx = 0;
		let dy = 0;
		for (const prev of lastValidScroll) {
			const cur = readTargetScroll(prev.target);
			dx += cur.left - prev.left;
			dy += cur.top - prev.top;
		}
		return {
			left: lastValidRect.left - dx,
			top: lastValidRect.top - dy,
			width: lastValidRect.width,
			height: lastValidRect.height,
		};
	};

	return {
		getMaxScrollDelta,
		sampleRect,
	};
}

// Changing a window wheel listener invalidates hit testing across the page in WebKit.
type WheelSubscriber = (event: WheelEvent) => void;
const wheelSubscribers = new WeakMap<Window, Set<WheelSubscriber>>();

export function subscribePakkiWheel(stop: WheelSubscriber): () => void {
	let listeners = wheelSubscribers.get(window);
	if (!listeners) {
		const callbacks = new Set<WheelSubscriber>();
		window.addEventListener('wheel', event => {
			for (const fn of [...callbacks]) fn(event);
		}, { capture: true, passive: true });
		wheelSubscribers.set(window, callbacks);
		listeners = callbacks;
	}
	listeners.add(stop);
	return () => listeners.delete(stop);
}

function isBackNavigationTrigger(ev: Event): boolean {
	if (ev.target instanceof Element && ev.target.closest('[data-pakki-back-btn]') != null) {
		return true;
	}
	if (ev instanceof window.KeyboardEvent) {
		if (ev.key === 'BrowserBack') return true;
		if (ev.altKey && ev.key === 'ArrowLeft') return true;
		if (ev.metaKey && (ev.key === 'ArrowLeft' || ev.key === '[')) return true;
	}
	return false;
}

export function onPakkiMotionInterrupt(stop: () => void, signal: AbortSignal): void {
	if (signal.aborted) return;
	signal.addEventListener('abort', subscribePakkiWheel(stop), { once: true });
	const onEvent = (ev: Event) => {
		if ((ev.type === 'pointerdown' || ev.type === 'touchstart' || ev.type === 'keydown') && isBackNavigationTrigger(ev)) {
			return;
		}
		stop();
	};
	for (const type of ['pointerdown', 'touchstart', 'keydown', 'resize', 'pakki:before-history-restore']) {
		window.addEventListener(type, onEvent, { capture: true, passive: true, signal });
	}
}

const suppressedRoots = new WeakMap<HTMLElement, number>();

function preventPakkiSelectStart(ev: Event): void {
	ev.preventDefault();
	ev.stopPropagation();
}

export function acquirePakkiSelectionSuppression(scope?: HTMLElement): () => void {
	if (typeof window === 'undefined' || !window.document) {
		return () => {};
	}
	const root = scope ?? window.document.documentElement;
	const count = suppressedRoots.get(root) ?? 0;
	suppressedRoots.set(root, count + 1);
	const target = scope ?? window;
	if (count === 0) {
		root.setAttribute('data-pakki-suppress-select', 'true');
		target.addEventListener('selectstart', preventPakkiSelectStart, true);
	}
	let released = false;
	return () => {
		if (released) return;
		released = true;
		const remaining = (suppressedRoots.get(root) ?? 1) - 1;
		if (remaining === 0) {
			suppressedRoots.delete(root);
			root.removeAttribute('data-pakki-suppress-select');
			target.removeEventListener('selectstart', preventPakkiSelectStart, true);
		} else {
			suppressedRoots.set(root, remaining);
		}
	};
}

export function clearPakkiWindowSelection(): void {
	try {
		window.getSelection?.()?.removeAllRanges();
	} catch {
		// Ignore environments without selection APIs
	}
}

export function hasScrolledNestedContainer(target: EventTarget | null, boundary: HTMLElement | null): boolean {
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

export const PAKKI_LEFT_EDGE_SWIPE_PX = 28;
export const PAKKI_SWIPE_LOCK_PX = 8;
export const PAKKI_EDGE_SWIPE_HIJACK_WINDOW_MS = 1500;
export type PakkiBeforeHistoryRestoreDetail = { hasUAVisualTransition: boolean };
const PAN_SLOP = 2;
const PAN_RAMP = 2 * (PAKKI_SWIPE_LOCK_PX - PAN_SLOP);

type EdgeSwipeCandidate = {
	id: number;
	startX: number;
	startY: number;
};

type EdgeSwipeTrackerState = {
	touchCandidate: EdgeSwipeCandidate | null;
	pointerCandidate: EdgeSwipeCandidate | null;
	hijackedAt: number | null;
};

const edgeSwipeTrackers = new WeakMap<Window, EdgeSwipeTrackerState>();

function isNearHorizontalViewportEdge(x: number): boolean {
	return Number.isFinite(x) && (x <= PAKKI_LEFT_EDGE_SWIPE_PX || (window.innerWidth > 0 && x >= window.innerWidth - PAKKI_LEFT_EDGE_SWIPE_PX));
}

function readEdgeTouchCoords(touch: {
	clientX?: number;
	clientY?: number;
	screenX?: number;
	screenY?: number;
}): { x: number; y: number } {
	const x = typeof touch.clientX === 'number' && Number.isFinite(touch.clientX)
		? touch.clientX
		: (typeof touch.screenX === 'number' ? touch.screenX : Number.NaN);
	const y = typeof touch.clientY === 'number' && Number.isFinite(touch.clientY)
		? touch.clientY
		: (typeof touch.screenY === 'number' ? touch.screenY : Number.NaN);
	return { x, y };
}

export function initPakkiEdgeSwipeTracker(): void {
	if (typeof window === 'undefined' || edgeSwipeTrackers.has(window)) return;
	const state: EdgeSwipeTrackerState = {
		touchCandidate: null,
		pointerCandidate: null,
		hijackedAt: null,
	};
	edgeSwipeTrackers.set(window, state);

	const clearCandidates = () => {
		state.touchCandidate = null;
		state.pointerCandidate = null;
	};
	const resetAll = () => {
		state.touchCandidate = null;
		state.pointerCandidate = null;
		state.hijackedAt = null;
	};
	const onPointerDown = (ev: PointerEvent) => {
		state.hijackedAt = null;
		if (ev.pointerType === 'touch' && ev.isPrimary && isNearHorizontalViewportEdge(ev.clientX)) {
			state.pointerCandidate = { id: ev.pointerId, startX: ev.clientX, startY: ev.clientY };
		} else {
			clearCandidates();
		}
	};
	const onPointerMove = (ev: PointerEvent) => {
		const candidate = state.pointerCandidate;
		if (!candidate || ev.pointerType !== 'touch' || ev.pointerId !== candidate.id) return;
		const dx = ev.clientX - candidate.startX;
		const dy = ev.clientY - candidate.startY;
		if (Math.abs(dy) > PAKKI_SWIPE_LOCK_PX && Math.abs(dy) > Math.abs(dx)) {
			clearCandidates();
		}
	};
	const onPointerCancel = (ev: PointerEvent) => {
		if (state.pointerCandidate && ev.pointerType === 'touch' && ev.pointerId === state.pointerCandidate.id) {
			state.hijackedAt = window.performance.now();
		}
		state.pointerCandidate = null;
	};
	const onTouchStart = (ev: TouchEvent) => {
		state.hijackedAt = null;
		if (!ev.touches || ev.touches.length !== 1) {
			clearCandidates();
			return;
		}
		const touch = ev.touches[0];
		if (!touch) {
			clearCandidates();
			return;
		}
		const { x, y } = readEdgeTouchCoords(touch);
		if (isNearHorizontalViewportEdge(x) && Number.isFinite(y)) {
			state.touchCandidate = { id: touch.identifier, startX: x, startY: y };
		} else {
			clearCandidates();
		}
	};
	const onTouchMove = (ev: TouchEvent) => {
		const candidate = state.touchCandidate;
		if (!candidate) return;
		if (!ev.touches || ev.touches.length !== 1) {
			clearCandidates();
			return;
		}
		const touch = ev.touches[0];
		if (!touch || touch.identifier !== candidate.id) return;
		const { x, y } = readEdgeTouchCoords(touch);
		const dx = x - candidate.startX;
		const dy = y - candidate.startY;
		if (Math.abs(dy) > PAKKI_SWIPE_LOCK_PX && Math.abs(dy) > Math.abs(dx)) {
			clearCandidates();
		}
	};
	const onTouchCancel = (ev: TouchEvent) => {
		if (state.touchCandidate) {
			const candidateId = state.touchCandidate.id;
			const changed = ev.changedTouches;
			let matched = !changed || changed.length === 0;
			if (!matched && changed) {
				for (let i = 0; i < changed.length; i++) {
					if (changed[i]?.identifier === candidateId) {
						matched = true;
						break;
					}
				}
			}
			if (matched) {
				state.hijackedAt = window.performance.now();
			}
		}
		state.touchCandidate = null;
	};
	const onVisibilityChange = () => {
		if (window.document?.visibilityState === 'hidden') {
			resetAll();
		}
	};

	const opts = { capture: true, passive: true };
	window.addEventListener('pointerdown', onPointerDown, opts);
	window.addEventListener('pointermove', onPointerMove, opts);
	window.addEventListener('pointerup', resetAll, opts);
	window.addEventListener('pointercancel', onPointerCancel, opts);
	window.addEventListener('touchstart', onTouchStart, opts);
	window.addEventListener('touchmove', onTouchMove, opts);
	window.addEventListener('touchend', resetAll, opts);
	window.addEventListener('touchcancel', onTouchCancel, opts);
	window.addEventListener('keydown', resetAll, opts);
	window.addEventListener('pagehide', resetAll, opts);
	subscribePakkiWheel(resetAll);
	window.document?.addEventListener('visibilitychange', onVisibilityChange);
}

export function clearPakkiEdgeSwipeNavigation(): void {
	if (typeof window === 'undefined') return;
	const state = edgeSwipeTrackers.get(window);
	if (!state) return;
	state.touchCandidate = null;
	state.pointerCandidate = null;
	state.hijackedAt = null;
}

export function consumePakkiEdgeSwipeNavigation(): boolean {
	if (typeof window === 'undefined') return false;
	const state = edgeSwipeTrackers.get(window);
	if (!state) return false;
	const hijackedAt = state.hijackedAt;
	state.touchCandidate = null;
	state.pointerCandidate = null;
	state.hijackedAt = null;
	if (hijackedAt == null) return false;
	const elapsed = window.performance.now() - hijackedAt;
	return elapsed >= 0 && elapsed <= PAKKI_EDGE_SWIPE_HIJACK_WINDOW_MS;
}

export function isPakkiUAVisualTransition(ev: Event): boolean {
	if (typeof window !== 'undefined' && ev instanceof window.CustomEvent) {
		const detail = ev.detail as Partial<PakkiBeforeHistoryRestoreDetail> | null | undefined;
		if (typeof detail?.hasUAVisualTransition === 'boolean') {
			return detail.hasUAVisualTransition;
		}
	}
	const hijacked = consumePakkiEdgeSwipeNavigation();
	return Boolean((ev as PopStateEvent).hasUAVisualTransition) || hijacked;
}

export function canPreviewPakkiPan(dx: number, dy: number): boolean {
	return Math.abs(dx) > PAN_SLOP && Math.abs(dy) <= Math.abs(dx) * 0.5;
}

// Integrate a linear speed ramp. At the join, both position and speed match the old 1:1 track.
export function pakkiPanDistance(dx: number): number {
	const travel = Math.max(0, Math.abs(dx) - PAN_SLOP);
	return travel < PAN_RAMP
		? Math.sign(dx) * travel * travel / (2 * PAN_RAMP)
		: dx - Math.sign(dx) * PAKKI_SWIPE_LOCK_PX;
}

export function isPakkiDrawerOpen(): boolean {
	return typeof window !== 'undefined' && !!window.document.querySelector('[data-pakki-note-action-drawer-root]:not([inert]), [data-pakki-drawer-open="true"]');
}

export function isPtrBlockedByOverlay(target: EventTarget | null): boolean {
	if (typeof window === 'undefined') return false;
	if (isPakkiDrawerOpen()) return true;
	if (target instanceof Element && target.closest('._modalBg, ._popup, [role="dialog"], [data-pakki-layer-z]')) {
		return true;
	}
	return false;
}

export function readPtrTouchPoint(touch: {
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
