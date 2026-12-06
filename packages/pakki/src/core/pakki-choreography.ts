/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useOptionalPakkiSnapshot } from './host-context.js';
import {
	clamp,
	schedulePakkiEnterFrame,
	shouldAnimatePakki,
} from './pakki-motion.js';
import type { RefObject } from 'react';

export function runPakkiWaapi(
	el: HTMLElement | null | undefined,
	keyframes: Keyframe[] | PropertyIndexedKeyframes,
	options?: number | KeyframeAnimationOptions,
): Animation | null {
	if (!el || typeof el.animate !== 'function') return null;
	const anim = el.animate(keyframes, options);
	const finished = (anim as { finished?: Promise<unknown> } | null)?.finished;
	if (finished && typeof finished.catch === 'function') {
		finished.catch((err: unknown) => {
			if ((err as { name?: string } | null)?.name !== 'AbortError') {
				throw err;
			}
		});
	}
	return anim;
}

export function cancelPakkiWaapi(anim: Animation | null | undefined): void {
	if (!anim) return;
	const finished = (anim as { finished?: Promise<unknown> } | null)?.finished;
	if (finished && typeof finished.catch === 'function') {
		finished.catch((err: unknown) => {
			if ((err as { name?: string } | null)?.name !== 'AbortError') {
				throw err;
			}
		});
	}
	anim.cancel();
}

export type PakkiInteractionOrigin = {
	x: number;
	y: number;
	timestamp: number;
};

const ORIGIN_MAX_AGE_MS = 480;
const DEFAULT_MAX_GHOST_NODES = 1800;
const PANE_SNAPSHOT_TTL_MS = 260;

let lastInteractionOrigin: PakkiInteractionOrigin | null = null;
let globalTrackerInstalled = false;

type PaneSnapshotCapturer = () => { paneKey: string; ghost: HTMLDivElement | null } | null;
type StoredPaneSnapshot = {
	paneKey: string;
	ghost: HTMLDivElement;
	timestamp: number;
};

const paneSnapshotCapturers = new Map<string, Set<PaneSnapshotCapturer>>();
const pendingPaneSnapshots = new Map<string, StoredPaneSnapshot[]>();

export function isPakkiReducedMotion(): boolean {
	return typeof window !== 'undefined'
		&& typeof window.matchMedia === 'function'
		&& window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function resolvePakkiAnimated(snapshotAnimation?: boolean, explicit?: boolean): boolean {
	if (explicit !== undefined) {
		return explicit && !isPakkiReducedMotion();
	}
	if (snapshotAnimation !== undefined) {
		return Boolean(snapshotAnimation) && !isPakkiReducedMotion();
	}
	return shouldAnimatePakki();
}

export function usePakkiAnimated(explicit?: boolean): boolean {
	const snapshot = useOptionalPakkiSnapshot();
	return resolvePakkiAnimated(snapshot?.animation, explicit);
}

export function installGlobalPakkiOriginTracker(): void {
	if (globalTrackerInstalled || typeof window === 'undefined' || !window.document) return;
	globalTrackerInstalled = true;
	window.document.addEventListener('pointerdown', (event) => {
		if (event.clientX === 0 && event.clientY === 0) {
			recordPakkiInteractionOrigin(event.target);
			return;
		}
		recordPakkiInteractionOrigin(event);
	}, { capture: true, passive: true });
}

export function recordPakkiInteractionOrigin(
	input?: EventTarget | { clientX?: number; clientY?: number; currentTarget?: EventTarget | null; target?: EventTarget | null } | null,
): void {
	if (typeof window === 'undefined' || !input) return;
	const now = typeof performance !== 'undefined' ? performance.now() : Date.now();

	if (typeof (input as { clientX?: unknown }).clientX === 'number' && typeof (input as { clientY?: unknown }).clientY === 'number') {
		const ev = input as { clientX: number; clientY: number; currentTarget?: EventTarget | null; target?: EventTarget | null };
		if (ev.clientX > 0 || ev.clientY > 0) {
			lastInteractionOrigin = { x: ev.clientX, y: ev.clientY, timestamp: now };
			return;
		}
		const target = ev.currentTarget ?? ev.target;
		if (target && target instanceof Element) {
			const rect = target.getBoundingClientRect();
			if (rect.width > 0 || rect.height > 0) {
				lastInteractionOrigin = {
					x: rect.left + rect.width / 2,
					y: rect.top + rect.height / 2,
					timestamp: now,
				};
			}
		}
		return;
	}

	if (input instanceof Element) {
		const rect = input.getBoundingClientRect();
		if (rect.width > 0 || rect.height > 0) {
			lastInteractionOrigin = {
				x: rect.left + rect.width / 2,
				y: rect.top + rect.height / 2,
				timestamp: now,
			};
		}
	}
}

export function consumePakkiInteractionOrigin(maxAgeMs = ORIGIN_MAX_AGE_MS): PakkiInteractionOrigin | null {
	if (!lastInteractionOrigin) return null;
	const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
	const captured = lastInteractionOrigin;
	lastInteractionOrigin = null;
	if (now - captured.timestamp > maxAgeMs) {
		return null;
	}
	return captured;
}

export function computeElementTransformOrigin(
	container: Element,
	origin: PakkiInteractionOrigin | null,
): string {
	if (!origin) return 'center top';
	const rect = container.getBoundingClientRect();
	if (rect.width <= 0 || rect.height <= 0) return 'center top';
	const px = clamp(((origin.x - rect.left) / rect.width) * 100, 8, 92);
	const py = clamp(((origin.y - rect.top) / rect.height) * 100, 6, 88);
	return `${px.toFixed(1)}% ${py.toFixed(1)}%`;
}

export function usePakkiPresence(
	isOpen: boolean,
	options?: {
		exitMs?: number;
		animated?: boolean;
		onExited?: () => void;
	},
): { rendered: boolean; entered: boolean } {
	const exitMs = options?.exitMs ?? 200;
	const animated = usePakkiAnimated(options?.animated);
	const [rendered, setRendered] = useState(isOpen);
	const [entered, setEntered] = useState(!animated && isOpen);
	const renderedRef = useRef(rendered);
	const wasOpenRef = useRef(isOpen);
	const exitTimerRef = useRef<number | null>(null);
	const enterCancelRef = useRef<(() => void) | null>(null);
	const onExitedRef = useRef(options?.onExited);
	onExitedRef.current = options?.onExited;
	renderedRef.current = rendered;

	const clearPending = useCallback(() => {
		if (exitTimerRef.current != null) {
			window.clearTimeout(exitTimerRef.current);
			exitTimerRef.current = null;
		}
		if (enterCancelRef.current != null) {
			enterCancelRef.current();
			enterCancelRef.current = null;
		}
	}, []);

	useLayoutEffect(() => {
		if (!animated) {
			clearPending();
			setRendered(isOpen);
			setEntered(isOpen);
			if (!isOpen && wasOpenRef.current) {
				wasOpenRef.current = false;
				onExitedRef.current?.();
			} else {
				wasOpenRef.current = isOpen;
			}
			return undefined;
		}

		if (isOpen) {
			wasOpenRef.current = true;
			if (exitTimerRef.current != null) {
				window.clearTimeout(exitTimerRef.current);
				exitTimerRef.current = null;
			}
			setRendered(true);
			renderedRef.current = true;
			setEntered(false);
			enterCancelRef.current?.();
			enterCancelRef.current = schedulePakkiEnterFrame(() => {
				enterCancelRef.current = null;
				setEntered(true);
			});
			return undefined;
		}

		enterCancelRef.current?.();
		enterCancelRef.current = null;
		setEntered(false);
		if (renderedRef.current) {
			if (exitTimerRef.current != null) {
				window.clearTimeout(exitTimerRef.current);
			}
			exitTimerRef.current = window.setTimeout(() => {
				exitTimerRef.current = null;
				renderedRef.current = false;
				setRendered(false);
				if (wasOpenRef.current) {
					wasOpenRef.current = false;
					onExitedRef.current?.();
				}
			}, exitMs);
		}
		return undefined;
	}, [isOpen, animated, exitMs, clearPending]);

	useLayoutEffect(() => () => {
		clearPending();
	}, [clearPending]);

	if (!animated) {
		return { rendered: isOpen, entered: isOpen };
	}
	return { rendered, entered };
}

function sanitizeClonedSubtree(root: HTMLElement): void {
	const scrubElement = (el: Element): void => {
		el.removeAttribute('id');
		el.removeAttribute('autofocus');
		el.removeAttribute('tabindex');
		el.removeAttribute('data-testid');
		el.removeAttribute('role');
		el.removeAttribute('aria-label');
		el.removeAttribute('aria-modal');
		el.removeAttribute('aria-expanded');
		el.removeAttribute('aria-selected');
		el.removeAttribute('aria-checked');
		el.removeAttribute('aria-current');
		for (const attr of Array.from(el.attributes)) {
			if (attr.name.startsWith('data-pakki-')) {
				el.removeAttribute(attr.name);
			}
		}
		const tag = el.tagName;
		if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'FORM') {
			el.removeAttribute('name');
		}
		if (tag === 'VIDEO' || tag === 'AUDIO') {
			const media = el as HTMLMediaElement;
			media.autoplay = false;
			media.muted = true;
			media.removeAttribute('autoplay');
			if (typeof media.pause === 'function') {
				try {
					media.pause();
				} catch {
					// noop in non-media jsdom stubs
				}
			}
		}
		if (tag === 'IFRAME' || tag === 'WEBVIEW') {
			const placeholder = el.ownerDocument.createElement('div');
			const cls = el.getAttribute('class');
			const style = el.getAttribute('style');
			if (cls) placeholder.setAttribute('class', cls);
			if (style) placeholder.setAttribute('style', style);
			placeholder.setAttribute('aria-hidden', 'true');
			el.replaceWith(placeholder);
		}
	};

	scrubElement(root);
	const nested = Array.from(root.querySelectorAll('*'));
	for (const node of nested) {
		if (!node.isConnected && node.parentNode == null) continue;
		scrubElement(node);
	}
}

export type PakkiExitGhostOptions = {
	keyframes: Keyframe[] | PropertyIndexedKeyframes;
	durationMs: number;
	easing?: string;
	transformOrigin?: string;
	zIndex?: number;
	allowZeroRect?: boolean;
	fallbackRect?: { left: number; top: number; width: number; height: number } | null;
	animated?: boolean;
};

export function spawnPakkiExitGhost(
	source: HTMLElement | null | undefined,
	options: PakkiExitGhostOptions,
): HTMLElement | null {
	if (typeof window === 'undefined' || !window.document || !source) return null;
	if (!(options.animated ?? shouldAnimatePakki())) return null;
	if (source.querySelectorAll('*').length > DEFAULT_MAX_GHOST_NODES) return null;

	const liveRect = source.getBoundingClientRect();
	const rect = (liveRect.width > 0 || liveRect.height > 0)
		? liveRect
		: (options.fallbackRect ?? liveRect);
	if (rect.width <= 0 && rect.height <= 0 && !options.allowZeroRect) {
		return null;
	}

	const clone = source.cloneNode(true) as HTMLElement;
	sanitizeClonedSubtree(clone);
	clone.setAttribute('aria-hidden', 'true');
	clone.setAttribute('data-pakki-exit-ghost', 'true');
	(clone as HTMLElement & { inert?: boolean }).inert = true;
	clone.style.position = 'fixed';
	clone.style.left = `${rect.left}px`;
	clone.style.top = `${rect.top}px`;
	clone.style.width = `${rect.width}px`;
	clone.style.height = `${rect.height}px`;
	clone.style.right = 'auto';
	clone.style.bottom = 'auto';
	clone.style.margin = '0';
	clone.style.pointerEvents = 'none';
	clone.style.zIndex = String(options.zIndex ?? 90);
	clone.style.transformOrigin = options.transformOrigin
		?? (window.getComputedStyle ? window.getComputedStyle(source).transformOrigin : '')
		?? 'center center';

	window.document.body.appendChild(clone);
	let cleaned = false;
	const cleanup = () => {
		if (cleaned) return;
		cleaned = true;
		clone.remove();
	};
	const anim = runPakkiWaapi(clone, options.keyframes, {
		duration: options.durationMs,
		easing: options.easing ?? 'cubic-bezier(0.22, 1, 0.36, 1)',
		fill: 'forwards',
	});
	if (anim) {
		anim.onfinish = cleanup;
	}
	window.setTimeout(cleanup, options.durationMs + 40);
	return clone;
}

export function usePakkiExitGhost(
	elRef: RefObject<HTMLElement | null>,
	isOpen: boolean,
	options: {
		enterKeyframes?: Keyframe[] | PropertyIndexedKeyframes;
		enterDurationMs?: number;
		enterEasing?: string;
		exitKeyframes: Keyframe[] | PropertyIndexedKeyframes;
		exitDurationMs: number;
		exitEasing?: string;
		transformOrigin?: string;
		zIndex?: number;
		allowZeroRect?: boolean;
		animated?: boolean;
	},
): void {
	const animated = usePakkiAnimated(options.animated);
	const isOpenRef = useRef(isOpen);
	isOpenRef.current = isOpen;
	const optsRef = useRef(options);
	optsRef.current = options;

	useLayoutEffect(() => {
		if (!isOpen || !animated) return undefined;
		const el = elRef.current;
		if (!el) return undefined;
		const cfg = optsRef.current;
		if (cfg.transformOrigin) {
			el.style.transformOrigin = cfg.transformOrigin;
		}
		const measuredRect = el.getBoundingClientRect();
		const cachedRect = (measuredRect.width > 0 || measuredRect.height > 0)
			? {
				left: measuredRect.left,
				top: measuredRect.top,
				width: measuredRect.width,
				height: measuredRect.height,
			}
			: null;
		const enterAnim = cfg.enterKeyframes
			? runPakkiWaapi(el, cfg.enterKeyframes, {
				duration: cfg.enterDurationMs ?? 200,
				easing: cfg.enterEasing ?? 'cubic-bezier(0.16, 1, 0.3, 1)',
			})
			: null;
		return () => {
			cancelPakkiWaapi(enterAnim);
			if (!isOpenRef.current) {
				spawnPakkiExitGhost(el, {
					keyframes: optsRef.current.exitKeyframes,
					durationMs: optsRef.current.exitDurationMs,
					easing: optsRef.current.exitEasing,
					transformOrigin: optsRef.current.transformOrigin,
					zIndex: optsRef.current.zIndex,
					allowZeroRect: optsRef.current.allowZeroRect,
					fallbackRect: cachedRect,
					animated,
				});
			}
		};
	}, [animated, elRef, isOpen]);
}

export function createPakkiVisualGhost(
	source: HTMLElement,
	options?: {
		scrollTop?: number;
		maxNodes?: number;
	},
): HTMLDivElement | null {
	if (typeof window === 'undefined' || !window.document || !source) return null;
	const doc = window.document;
	const maxNodes = options?.maxNodes ?? DEFAULT_MAX_GHOST_NODES;
	const scrollTop = Math.max(0, options?.scrollTop ?? 0);
	const descendantCount = source.querySelectorAll('*').length;
	if (descendantCount > maxNodes) {
		return null;
	}

	const clone = source.cloneNode(true) as HTMLElement;
	sanitizeClonedSubtree(clone);

	const host = doc.createElement('div');
	host.className = 'pakki-route-ghost-host';
	host.setAttribute('aria-hidden', 'true');
	(host as HTMLElement & { inert?: boolean }).inert = true;

	const inner = doc.createElement('div');
	inner.className = 'pakki-route-ghost-inner';
	if (scrollTop > 0) {
		inner.style.transform = `translate3d(0, -${scrollTop}px, 0)`;
	}
	inner.appendChild(clone);
	host.appendChild(inner);
	return host;
}

export function registerPakkiPaneSnapshotCapturer(
	group: string,
	capturer: PaneSnapshotCapturer,
): () => void {
	let set = paneSnapshotCapturers.get(group);
	if (!set) {
		set = new Set();
		paneSnapshotCapturers.set(group, set);
	}
	set.add(capturer);
	return () => {
		const target = paneSnapshotCapturers.get(group);
		if (!target) return;
		target.delete(capturer);
		if (target.size === 0) {
			paneSnapshotCapturers.delete(group);
		}
	};
}

export function capturePakkiPaneSnapshot(group: string): void {
	const set = paneSnapshotCapturers.get(group);
	if (!set || set.size === 0) return;
	const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
	const capturedList: StoredPaneSnapshot[] = [];
	for (const fn of set) {
		const res = fn();
		if (res?.ghost) {
			capturedList.push({
				paneKey: res.paneKey,
				ghost: res.ghost,
				timestamp: now,
			});
		}
	}
	if (capturedList.length > 0) {
		pendingPaneSnapshots.set(group, capturedList);
	}
}

export function consumePakkiPaneSnapshot(
	group: string,
	nextPaneKey?: string,
): HTMLDivElement | null {
	const list = pendingPaneSnapshots.get(group);
	if (!list || list.length === 0) return null;
	const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
	for (let i = 0; i < list.length; i += 1) {
		const item = list[i]!;
		if (now - item.timestamp > PANE_SNAPSHOT_TTL_MS) {
			list.splice(i, 1);
			i -= 1;
			continue;
		}
		if (nextPaneKey !== undefined && item.paneKey === nextPaneKey) {
			continue;
		}
		list.splice(i, 1);
		if (list.length === 0) pendingPaneSnapshots.delete(group);
		return item.ghost;
	}
	if (list.length === 0) pendingPaneSnapshots.delete(group);
	return null;
}

export function spawnPakkiTapRipple(
	target: HTMLElement | null,
	event?: { clientX?: number; clientY?: number } | null,
	options?: { color?: string; durationMs?: number; animated?: boolean },
): void {
	if (!target || typeof window === 'undefined' || !window.document) return;
	if (!(options?.animated ?? shouldAnimatePakki())) return;

	const doc = target.ownerDocument ?? window.document;
	const rect = target.getBoundingClientRect();
	const size = Math.max(rect.width, rect.height, 44) * 2.1;
	const hasCoords = event != null
		&& typeof event.clientX === 'number'
		&& typeof event.clientY === 'number'
		&& (event.clientX > 0 || event.clientY > 0);
	const x = hasCoords && rect.width > 0 ? event.clientX! - rect.left : rect.width / 2;
	const y = hasCoords && rect.height > 0 ? event.clientY! - rect.top : rect.height / 2;

	const ripple = doc.createElement('span');
	ripple.className = 'pakki-tap-ripple';
	ripple.setAttribute('aria-hidden', 'true');
	ripple.style.width = `${size}px`;
	ripple.style.height = `${size}px`;
	ripple.style.left = `${rect.width > 0 ? x : 22}px`;
	ripple.style.top = `${rect.height > 0 ? y : 22}px`;
	if (options?.color) {
		ripple.style.setProperty('--pakki-ripple-color', options.color);
	}
	const durationMs = options?.durationMs ?? 440;
	if (durationMs !== 440) {
		ripple.style.animationDuration = `${durationMs}ms`;
	}

	target.appendChild(ripple);
	let cleaned = false;
	const cleanup = () => {
		if (cleaned) return;
		cleaned = true;
		ripple.removeEventListener('animationend', cleanup);
		ripple.remove();
	};
	ripple.addEventListener('animationend', cleanup);
	window.setTimeout(cleanup, durationMs + 60);
}

export function spawnPakkiParticleBurst(
	target: HTMLElement | null,
	options?: {
		color?: string;
		count?: number;
		radiusPx?: number;
		ring?: boolean;
		animated?: boolean;
	},
): void {
	if (!target || typeof window === 'undefined' || !window.document) return;
	if (!(options?.animated ?? shouldAnimatePakki())) return;

	const doc = target.ownerDocument ?? window.document;
	const count = clamp(options?.count ?? 6, 4, 8);
	const radiusPx = options?.radiusPx ?? 20;
	const host = doc.createElement('span');
	host.className = 'pakki-burst-host';
	host.setAttribute('aria-hidden', 'true');
	if (options?.color) {
		host.style.setProperty('--pakki-burst-color', options.color);
	}

	if (options?.ring !== false) {
		const ring = doc.createElement('span');
		ring.className = 'pakki-burst-ring';
		host.appendChild(ring);
	}

	for (let i = 0; i < count; i += 1) {
		const angle = ((Math.PI * 2) / count) * i - Math.PI / 2;
		const dist = radiusPx * (i % 2 === 0 ? 1 : 0.78);
		const dot = doc.createElement('span');
		dot.className = 'pakki-burst-dot';
		dot.style.setProperty('--bx', `${(Math.cos(angle) * dist).toFixed(1)}px`);
		dot.style.setProperty('--by', `${(Math.sin(angle) * dist).toFixed(1)}px`);
		host.appendChild(dot);
	}

	target.appendChild(host);
	window.setTimeout(() => {
		host.remove();
	}, 520);
}

const activeNumberAnimations = new WeakMap<HTMLElement, Animation>();

export function animatePakkiNumberFlip(
	el: HTMLElement | null,
	direction: 1 | -1,
	animated: boolean,
): void {
	if (!animated || !el || typeof el.animate !== 'function') return;
	cancelPakkiWaapi(activeNumberAnimations.get(el));
	const offsetY = direction > 0 ? 7 : -7;
	const anim = runPakkiWaapi(el, [
		{ opacity: 0.35, transform: `translate3d(0, ${offsetY}px, 0) scale(0.84)` },
		{ opacity: 1, transform: 'translate3d(0, -1px, 0) scale(1.06)', offset: 0.68 },
		{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
	], {
		duration: 240,
		easing: 'cubic-bezier(0.22, 1.24, 0.36, 1)',
	});
	if (anim) activeNumberAnimations.set(el, anim);
}

const activeItemAnimations = new WeakMap<HTMLElement, Animation>();

export function triggerPakkiItemActivation(options: {
	currentEl: HTMLElement | null;
	previousEl?: HTMLElement | null;
	animated: boolean;
}): void {
	const { currentEl, previousEl, animated } = options;
	if (!animated) return;

	if (previousEl && previousEl !== currentEl && typeof previousEl.animate === 'function') {
		cancelPakkiWaapi(activeItemAnimations.get(previousEl));
		const prevAnim = runPakkiWaapi(previousEl, [
			{ transform: 'scale(1)', opacity: 1 },
			{ transform: 'scale(0.955)', opacity: 0.78, offset: 0.38 },
			{ transform: 'scale(1)', opacity: 1 },
		], {
			duration: 200,
			easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
		});
		if (prevAnim) activeItemAnimations.set(previousEl, prevAnim);
	}

	if (currentEl && typeof currentEl.animate === 'function') {
		cancelPakkiWaapi(activeItemAnimations.get(currentEl));
		const isReclick = previousEl === currentEl;
		const currAnim = runPakkiWaapi(currentEl, isReclick
			? [
				{ transform: 'scale(1)' },
				{ transform: 'scale(0.92)', offset: 0.28 },
				{ transform: 'scale(1.06)', offset: 0.68 },
				{ transform: 'scale(1)' },
			]
			: [
				{ transform: 'scale(0.94)', opacity: 0.86 },
				{ transform: 'scale(1.035)', opacity: 1, offset: 0.62 },
				{ transform: 'scale(1)', opacity: 1 },
			], {
			duration: isReclick ? 240 : 270,
			easing: 'cubic-bezier(0.22, 1.24, 0.36, 1)',
		});
		if (currAnim) activeItemAnimations.set(currentEl, currAnim);
	}
}
