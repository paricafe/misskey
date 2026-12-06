/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Suspense, memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PakkiHostProvider } from '../core/host-context.js';
import {
	cancelPakkiWaapi,
	computeElementTransformOrigin,
	consumePakkiInteractionOrigin,
	createPakkiVisualGhost,
	installGlobalPakkiOriginTracker,
	resolvePakkiAnimated,
	runPakkiWaapi,
} from '../core/pakki-choreography.js';
import {
	getPakkiReactRoutesVersion,
	matchPakkiReactRoute,
	subscribePakkiReactRoutes,
} from '../core/route-registry.js';
import { subscribeBeforeRouteChange } from '../runtime/router.js';
import { PakkiOverlayHost } from '../overlays/PakkiOverlayHost.js';
import { installPakkiClickSwallower } from '../note/pakki-note-drawer-utils.js';
import { cx, h } from './h.js';
import { isPakkiPeerRoute, shouldUseWideLayout } from './layout-rules.js';
import { PakkiNavRail } from './PakkiNavRail.js';
import { PakkiSideDrawer } from './PakkiSideDrawer.js';
import { PakkiTopBar } from './PakkiTopBar.js';
import { PakkiQuickComposer } from './PakkiQuickComposer.js';
import { PakkiRightRail } from './PakkiRightRail.js';
import { PakkiCommandPalette } from './PakkiCommandPalette.js';
import { PakkiErrorBoundary } from './PakkiErrorBoundary.js';
import { PakkiMobileNav } from './PakkiMobileNav.js';
import { usePakkiNavDrag } from './use-pakki-nav-drag.js';
import shellStyles from './pakki-shell.module.scss';
import {
	clampPakkiDrawerOffset,
	resolvePakkiDrawerWidth,
	shouldOpenPakkiDrawerOnRelease,
	syncPointerCapture,
} from './drawer-gesture.js';
import type { PakkiBridge, PakkiOverlayState } from '../core/types.js';
import type { PakkiDrawerDragEventDetail } from './drawer-gesture.js';
import type { ReactNode } from 'react';

type PakkiAppProps = {
	bridge: PakkiBridge;
	onScrollContainerReady?: (el: HTMLElement | null) => void;
	renderRouteProviders?: (children: ReactNode) => ReactNode;
	renderBanners?: () => ReactNode;
	renderGlobalChrome?: () => ReactNode;
};

const LEFT_EDGE_SWIPE_THRESHOLD_PX = 28;
const POPOVER_SWALLOW_EVENTS = [
	'pointerdown',
	'pointerup',
	'mousedown',
	'mouseup',
	'touchstart',
	'touchend',
	'selectstart',
	'click',
	'contextmenu',
] as const;

function resolvePopoverDismissSelectors(kind: PakkiOverlayState['kind']): string | null {
	if (kind === 'timelineFilter') {
		return '[data-pakki-timeline-filter-menu="true"], [data-pakki-timeline-filter-trigger="true"]';
	}
	if (kind === 'timelineCustomize') {
		return '[data-pakki-timeline-customizer="true"], [data-pakki-timeline-add="true"]';
	}
	return null;
}

function resolveEventTargetElement(target: EventTarget | null): Element | null {
	if (target instanceof Element) return target;
	if (target instanceof Node) return target.parentElement;
	return null;
}

function isEditableElement(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function hasActiveModalOverlay(): boolean {
	const modals = window.document.querySelectorAll('._modalBg');
	for (const node of modals) {
		const root = node.parentElement;
		if (root && window.getComputedStyle(root).display === 'none') continue;
		if (window.getComputedStyle(node).display === 'none') continue;
		return true;
	}
	return false;
}

function findTouchById(touches: TouchList, id: number): Touch | null {
	for (let i = 0; i < touches.length; i++) {
		const touch = touches[i];
		if (touch && touch.identifier === id) return touch;
	}
	return null;
}

function splitPathParts(fullPath: string): { pathname: string; search: string } {
	const hashIdx = fullPath.indexOf('#');
	const noHash = hashIdx >= 0 ? fullPath.slice(0, hashIdx) : fullPath;
	const qIdx = noHash.indexOf('?');
	return {
		pathname: (qIdx >= 0 ? noHash.slice(0, qIdx) : noHash) || '/',
		search: qIdx >= 0 ? noHash.slice(qIdx) : '',
	};
}

function isSplitSettingsPath(pathname: string): boolean {
	return pathname === '/settings' || pathname.startsWith('/settings/');
}

export const PakkiApp = memo<PakkiAppProps>(({ bridge, onScrollContainerReady, renderRouteProviders, renderBanners, renderGlobalChrome }) => {
	const snapshot = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
	useSyncExternalStore(subscribePakkiReactRoutes, getPakkiReactRoutesVersion, getPakkiReactRoutesVersion);
	const [overlay, setOverlay] = useState<PakkiOverlayState>({ kind: 'none' });
	const [wideOverride, setWideOverride] = useState(false);
	const [isDrawerDragging, setIsDrawerDragging] = useState(false);
	const [drawerLiveRevealed, setDrawerLiveRevealed] = useState(false);

	const stageElRef = useRef<HTMLDivElement | null>(null);
	const drawerDragXRef = useRef<number | null>(null);
	const drawerWidthRef = useRef<number>(300);
	const drawerDragRafRef = useRef<number | null>(null);
	const shellElRef = useRef<HTMLDivElement | null>(null);
	const searchInputElRef = useRef<HTMLInputElement | null>(null);
	const dismissShieldRef = useRef<HTMLDivElement | null>(null);
	const dismissDragSuppressClickRef = useRef(false);
	const prevPathRef = useRef(snapshot.fullPath);
	const prevTransitionPathRef = useRef(snapshot.fullPath);
	const pageStageElRef = useRef<HTMLDivElement | null>(null);
	const routeGhostLayerRef = useRef<HTMLDivElement | null>(null);
	const pageSlotElRef = useRef<HTMLDivElement | null>(null);
	const pendingRouteGhostRef = useRef<{
		fromPath: string;
		toPath: string;
		direction: 'forward' | 'back' | 'peer';
		mode: 'peer' | 'push' | 'replace';
		scrollTop: number;
		ghost: HTMLDivElement | null;
	} | null>(null);
	const routeAnimStateRef = useRef<{
		outgoingAnim: Animation | null;
		incomingAnim: Animation | null;
		cleanupTimer: number | null;
	}>({ outgoingAnim: null, incomingAnim: null, cleanupTimer: null });
	const lastScrollContainerRef = useRef<HTMLElement | null>(null);

	const setScrollContainerRef = useCallback((node: HTMLElement | null) => {
		if (lastScrollContainerRef.current === node) return;
		lastScrollContainerRef.current = node;
		onScrollContainerReady?.(node);
	}, [onScrollContainerReady]);

	const setSearchInputRef = useCallback((node: HTMLInputElement | null) => {
		searchInputElRef.current = node;
	}, []);

	const scrollToTop = useCallback(() => {
		shellElRef.current?.scrollTo({ top: 0, behavior: snapshot.animation ? 'smooth' : 'instant' });
	}, [snapshot.animation]);

	const toggleWide = useCallback(() => {
		setWideOverride((prev) => !prev);
	}, []);

	const dismissOverlay = useCallback(() => {
		setOverlay({ kind: 'none' });
	}, []);

	const matchedReactRoute = matchPakkiReactRoute(snapshot.fullPath);
	const wideLayout = shouldUseWideLayout(snapshot.fullPath, snapshot.pageNeedWideArea, wideOverride) || Boolean(matchedReactRoute?.entry.wide);
	const isMobile = snapshot.viewport === 'mobile';
	const isPeerRoute = isPakkiPeerRoute(
		snapshot.fullPath,
		Boolean(snapshot.user),
		Boolean(snapshot.user?.chatAvailable),
	);
	const hideRightRail = isMobile || snapshot.viewport !== 'desktop' || wideLayout;
	const drawerOpen = overlay.kind === 'drawer';
	const drawerOpenRef = useRef(drawerOpen);
	drawerOpenRef.current = drawerOpen;
	const drawerRevealed = drawerOpen || drawerLiveRevealed;

	const clearStageInlineStyles = useCallback(() => {
		const stage = stageElRef.current;
		if (!stage) return;
		stage.style.transform = '';
		stage.style.removeProperty('--pakki-stage-shadow-opacity');
	}, []);

	const applyStageDragOffset = useCallback((rawOffsetPx: number) => {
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
				const stage = stageElRef.current;
				const offset = drawerDragXRef.current;
				if (!stage || offset == null) return;
				stage.style.transform = `translate3d(${Number.isInteger(offset) ? offset : offset.toFixed(2)}px, 0, 0)`;
				const ratio = drawerWidthRef.current > 0 ? Math.max(0, Math.min(1, offset / drawerWidthRef.current)) : 0;
				stage.style.setProperty('--pakki-stage-shadow-opacity', ratio.toFixed(3));
			});
		}
	}, []);

	const finishStageDrag = useCallback((nextOverlay?: PakkiOverlayState) => {
		if (drawerDragRafRef.current != null) {
			window.cancelAnimationFrame(drawerDragRafRef.current);
			drawerDragRafRef.current = null;
		}
		drawerDragXRef.current = null;
		setIsDrawerDragging(false);
		setDrawerLiveRevealed(false);
		if (nextOverlay) {
			setOverlay(nextOverlay);
		}
	}, []);

	useLayoutEffect(() => {
		if (!isDrawerDragging) {
			clearStageInlineStyles();
		}
	}, [clearStageInlineStyles, drawerOpen, isDrawerDragging]);

	useEffect(() => () => {
		if (drawerDragRafRef.current != null) {
			window.cancelAnimationFrame(drawerDragRafRef.current);
			drawerDragRafRef.current = null;
		}
	}, []);
	const navDrag = usePakkiNavDrag({
		enabled: Boolean(snapshot.user) && (!isMobile || drawerOpen),
		drawerOpen,
		routeKey: snapshot.fullPath,
		viewport: snapshot.viewport,
		navPrimary: snapshot.navPrimary,
		navDrawer: isMobile ? snapshot.navMobileDrawer : snapshot.navSecondary,
		animate: snapshot.animation,
		actions: bridge.actions,
	});

	useEffect(() => {
		const handleToggleDrawer = () => {
			finishStageDrag();
			setOverlay((prev) => prev.kind === 'drawer' ? { kind: 'none' } : { kind: 'drawer' });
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
			finishStageDrag(shouldOpen ? { kind: 'drawer' } : { kind: 'none' });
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
	}, [applyStageDragOffset, finishStageDrag, isMobile]);

	useEffect(() => {
		const handleKeydown = (ev: globalThis.KeyboardEvent) => {
			if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
				ev.preventDefault();
				setOverlay((prev) => prev.kind === 'commandPalette' ? { kind: 'none' } : { kind: 'commandPalette' });
				return;
			}
			if (ev.key === 'Escape') {
				setOverlay((prev) => prev.kind === 'none' ? prev : { kind: 'none' });
				return;
			}
			if (ev.key === '/' && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !isEditableElement(ev.target)) {
				ev.preventDefault();
				if (!hideRightRail && searchInputElRef.current) {
					searchInputElRef.current.focus();
				} else {
					setOverlay({ kind: 'commandPalette' });
				}
				return;
			}
			if (ev.key.toLowerCase() === 'n' && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !isEditableElement(ev.target) && snapshot.user) {
				ev.preventDefault();
				ev.stopPropagation();
				const quickInput = window.document.querySelector<HTMLTextAreaElement>('[data-pakki-quick-composer-input="true"]');
				if (quickInput) {
					quickInput.focus();
				} else {
					void bridge.actions.openCompose();
				}
			}
		};

		window.addEventListener('keydown', handleKeydown, true);
		return () => window.removeEventListener('keydown', handleKeydown, true);
	}, [bridge.actions, hideRightRail, snapshot.user]);

	useEffect(() => {
		window.document.body.dataset.pakkiDrawerOpen = drawerOpen ? 'true' : 'false';
		return () => {
			delete window.document.body.dataset.pakkiDrawerOpen;
		};
	}, [drawerOpen]);

	useEffect(() => {
		const el = dismissShieldRef.current;
		if (!drawerOpen || !el) return;
		let pointerId: number | null = null;
		let startX: number | null = null;
		let startY: number | null = null;
		let lastX = 0;
		let lastTime = 0;
		let velocityX = 0;
		let dragging = false;

		const resetShieldDrag = () => {
			pointerId = null;
			startX = null;
			startY = null;
			dragging = false;
			velocityX = 0;
		};

		const onPointerDown = (ev: PointerEvent) => {
			if (ev.pointerType === 'mouse' && ev.button !== 0) return;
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
		const stage = stageElRef.current;
		if (!isMobile || drawerOpen || !isPeerRoute || overlay.kind !== 'none' || !stage) return;

		let touchId: number | null = null;
		let startX = 0;
		let startY = 0;
		let lastX = 0;
		let lastTime = 0;
		let velocityX = 0;
		let dragging = false;
		let aborted = false;

		const resetEdgeDrag = () => {
			touchId = null;
			dragging = false;
			aborted = false;
			velocityX = 0;
		};

		const onTouchStart = (ev: TouchEvent) => {
			if (ev.touches.length !== 1 || drawerDragXRef.current != null) return;
			const touch = ev.touches[0];
			if (!touch || touch.clientX > LEFT_EDGE_SWIPE_THRESHOLD_PX) return;
			if (isEditableElement(ev.target)) return;
			if (ev.target instanceof Element && ev.target.closest('[role="dialog"], [role="menu"], [aria-modal="true"], ._popup, ._modalBg, [data-pakki-mobile-dock="true"]')) {
				return;
			}
			if (hasActiveModalOverlay()) return;

			touchId = touch.identifier;
			startX = touch.clientX;
			startY = touch.clientY;
			lastX = touch.clientX;
			lastTime = Date.now();
			velocityX = 0;
			dragging = false;
			aborted = false;
		};

		const onTouchMove = (ev: TouchEvent) => {
			if (touchId == null || aborted) return;
			const touch = findTouchById(ev.touches, touchId);
			if (!touch) return;
			const dx = touch.clientX - startX;
			const dy = touch.clientY - startY;
			if (!dragging) {
				if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
				if (dx <= 0 || Math.abs(dy) > Math.abs(dx) * 1.1) {
					aborted = true;
					return;
				}
				dragging = true;
				drawerWidthRef.current = resolvePakkiDrawerWidth(window.innerWidth);
			}
			if (ev.cancelable) {
				ev.preventDefault();
			}
			const now = Date.now();
			const dt = now - lastTime;
			if (dt > 0) {
				velocityX = (touch.clientX - lastX) / dt;
			}
			lastX = touch.clientX;
			lastTime = now;
			applyStageDragOffset(dx);
		};

		const onTouchFinish = (ev: TouchEvent, canceled: boolean) => {
			if (touchId == null) return;
			const touch = findTouchById(ev.changedTouches, touchId);
			if (!touch) return;
			if (dragging) {
				const drawerWidth = drawerWidthRef.current;
				const offsetPx = clampPakkiDrawerOffset(touch.clientX - startX, drawerWidth);
				const recentVelocity = Date.now() - lastTime > 120 ? 0 : velocityX;
				const shouldOpen = shouldOpenPakkiDrawerOnRelease({
					offsetPx,
					drawerWidth,
					velocityX: recentVelocity,
					wasOpen: false,
					canceled,
				});
				finishStageDrag(shouldOpen ? { kind: 'drawer' } : { kind: 'none' });
			}
			resetEdgeDrag();
		};

		const onTouchEnd = (ev: TouchEvent) => onTouchFinish(ev, false);
		const onTouchCancel = (ev: TouchEvent) => onTouchFinish(ev, true);

		stage.addEventListener('touchstart', onTouchStart, { passive: true });
		stage.addEventListener('touchmove', onTouchMove, { passive: false });
		stage.addEventListener('touchend', onTouchEnd, { passive: true });
		stage.addEventListener('touchcancel', onTouchCancel, { passive: true });
		return () => {
			stage.removeEventListener('touchstart', onTouchStart);
			stage.removeEventListener('touchmove', onTouchMove);
			stage.removeEventListener('touchend', onTouchEnd);
			stage.removeEventListener('touchcancel', onTouchCancel);
			if (dragging) {
				finishStageDrag();
			}
			resetEdgeDrag();
		};
	}, [applyStageDragOffset, drawerOpen, finishStageDrag, isMobile, isPeerRoute, overlay.kind]);

	useEffect(() => {
		if (!isMobile) {
			finishStageDrag();
		}
	}, [finishStageDrag, isMobile, snapshot.viewport]);

	useEffect(() => {
		const insideSelector = resolvePopoverDismissSelectors(overlay.kind);
		if (!insideSelector) return;

		let stopSwallow: (() => void) | null = null;
		const dismissFromOutside = (ev: Event) => {
			const targetEl = resolveEventTargetElement(ev.target);
			if (targetEl && targetEl.closest(insideSelector) != null) return;
			ev.preventDefault();
			ev.stopPropagation();
			ev.stopImmediatePropagation?.();
			stopSwallow?.();
			stopSwallow = installPakkiClickSwallower({
				durationMs: 320,
				ignoreSelector: insideSelector,
				events: POPOVER_SWALLOW_EVENTS,
			});
			setOverlay({ kind: 'none' });
		};

		const opts: AddEventListenerOptions = { capture: true, passive: false };
		const dismissEvents = ['pointerdown', 'touchstart', 'mousedown', 'click', 'contextmenu'] as const;
		for (const type of dismissEvents) {
			window.addEventListener(type, dismissFromOutside, opts);
		}
		return () => {
			for (const type of dismissEvents) {
				window.removeEventListener(type, dismissFromOutside, true);
			}
			// Keep short trailing click swallower alive if dismissal happened mid-gesture.
		};
	}, [overlay.kind]);

	useEffect(() => {
		installGlobalPakkiOriginTracker();
	}, []);

	const clearActiveRouteAnimations = useCallback(() => {
		const state = routeAnimStateRef.current;
		if (state.cleanupTimer != null) {
			window.clearTimeout(state.cleanupTimer);
			state.cleanupTimer = null;
		}
		cancelPakkiWaapi(state.outgoingAnim);
		state.outgoingAnim = null;
		cancelPakkiWaapi(state.incomingAnim);
		state.incomingAnim = null;
		if (routeGhostLayerRef.current) {
			routeGhostLayerRef.current.replaceChildren();
		}
		if (pageSlotElRef.current) {
			pageSlotElRef.current.style.transformOrigin = '';
		}
	}, []);

	useEffect(() => {
		return subscribeBeforeRouteChange((info) => {
			if (!resolvePakkiAnimated(snapshot.animation)) {
				pendingRouteGhostRef.current = null;
				return;
			}
			const fromParts = splitPathParts(info.fromPath);
			const toParts = splitPathParts(info.toPath);
			if (fromParts.pathname === toParts.pathname && fromParts.search === toParts.search) {
				return;
			}
			if (isSplitSettingsPath(fromParts.pathname) && isSplitSettingsPath(toParts.pathname)) {
				pendingRouteGhostRef.current = null;
				return;
			}
			const slot = pageSlotElRef.current;
			if (!slot) {
				pendingRouteGhostRef.current = {
					fromPath: info.fromPath,
					toPath: info.toPath,
					direction: info.direction,
					mode: info.mode,
					scrollTop: 0,
					ghost: null,
				};
				return;
			}
			const scrollTop = shellElRef.current?.scrollTop || window.scrollY || 0;
			const ghost = createPakkiVisualGhost(slot, { scrollTop });
			pendingRouteGhostRef.current = {
				fromPath: info.fromPath,
				toPath: info.toPath,
				direction: info.direction,
				mode: info.mode,
				scrollTop,
				ghost,
			};
		});
	}, [snapshot.animation]);

	useLayoutEffect(() => {
		const prevPath = prevTransitionPathRef.current;
		if (prevPath === snapshot.fullPath) return;
		prevTransitionPathRef.current = snapshot.fullPath;

		const pending = pendingRouteGhostRef.current;
		pendingRouteGhostRef.current = null;

		const prevParts = splitPathParts(prevPath);
		const nextParts = splitPathParts(snapshot.fullPath);
		if (prevParts.pathname === nextParts.pathname && prevParts.search === nextParts.search) {
			return;
		}
		if (isSplitSettingsPath(prevParts.pathname) && isSplitSettingsPath(nextParts.pathname)) {
			clearActiveRouteAnimations();
			return;
		}

		if (!resolvePakkiAnimated(snapshot.animation)) {
			clearActiveRouteAnimations();
			return;
		}

		clearActiveRouteAnimations();
		const stage = pageStageElRef.current;
		const slot = pageSlotElRef.current;
		const ghostLayer = routeGhostLayerRef.current;
		const direction = pending?.direction ?? 'peer';
		const origin = consumePakkiInteractionOrigin();
		const transformOrigin = stage ? computeElementTransformOrigin(stage, origin) : 'center top';

		if (pending?.ghost && ghostLayer) {
			const ghostEl = pending.ghost;
			if (pending.mode !== 'replace' && direction !== 'back' && shellElRef.current && pending.scrollTop > 0) {
				shellElRef.current.scrollTop = 0;
			}
			const currentScroll = shellElRef.current?.scrollTop || window.scrollY || 0;
			const compensatedScroll = Math.max(0, pending.scrollTop - currentScroll);
			const ghostInner = ghostEl.firstElementChild as HTMLElement | null;
			if (ghostInner) {
				ghostInner.style.transform = compensatedScroll > 0
					? `translate3d(0, -${compensatedScroll}px, 0)`
					: '';
			}
			ghostEl.style.transformOrigin = transformOrigin;
			ghostLayer.appendChild(ghostEl);
			if (typeof ghostEl.animate === 'function') {
				const outKeyframes = direction === 'forward'
					? [
						{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
						{ opacity: 0, transform: 'translate3d(-32px, 0, 0) scale(0.965)' },
					]
					: direction === 'back'
						? [
							{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
							{ opacity: 0, transform: 'translate3d(42px, 0, 0) scale(0.98)' },
						]
						: [
							{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
							{ opacity: 0, transform: 'translate3d(0, -6px, 0) scale(0.96)' },
						];
				const anim = runPakkiWaapi(ghostEl, outKeyframes, {
					duration: 220,
					easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
				});
				if (anim) {
					routeAnimStateRef.current.outgoingAnim = anim;
					anim.onfinish = () => {
						ghostEl.remove();
						if (routeAnimStateRef.current.outgoingAnim === anim) {
							routeAnimStateRef.current.outgoingAnim = null;
						}
					};
				}
			}
			routeAnimStateRef.current.cleanupTimer = window.setTimeout(() => {
				ghostEl.remove();
				routeAnimStateRef.current.cleanupTimer = null;
			}, 260);
		}

		if (slot && typeof slot.animate === 'function') {
			slot.style.transformOrigin = transformOrigin;
			const inKeyframes = direction === 'forward'
				? [
					{ opacity: 0.01, transform: 'translate3d(38px, 0, 0) scale(0.985)' },
					{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
				]
				: direction === 'back'
					? [
						{ opacity: 0.01, transform: 'translate3d(-32px, 0, 0) scale(0.978)' },
						{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
					]
					: [
						{ opacity: 0.01, transform: 'translate3d(0, 14px, 0) scale(0.972)' },
						{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
					];
			const inAnim = runPakkiWaapi(slot, inKeyframes, {
				duration: 340,
				easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
			});
			if (inAnim) {
				routeAnimStateRef.current.incomingAnim = inAnim;
				const clearSlotOrigin = () => {
					slot.style.transformOrigin = '';
					if (routeAnimStateRef.current.incomingAnim === inAnim) {
						routeAnimStateRef.current.incomingAnim = null;
					}
				};
				inAnim.onfinish = clearSlotOrigin;
				inAnim.oncancel = clearSlotOrigin;
			}
		}
	}, [clearActiveRouteAnimations, snapshot.animation, snapshot.fullPath]);

	useEffect(() => () => {
		clearActiveRouteAnimations();
	}, [clearActiveRouteAnimations]);

	useEffect(() => {
		if (prevPathRef.current === snapshot.fullPath) return;
		prevPathRef.current = snapshot.fullPath;
		finishStageDrag({ kind: 'none' });
		if (isMobile) {
			shellElRef.current?.scrollTo({ top: 0, behavior: 'instant' });
		}
	}, [finishStageDrag, isMobile, snapshot.fullPath]);

	const wrapWithProviders = (children: ReactNode): ReactNode => (
		renderRouteProviders ? renderRouteProviders(children) : children
	);

	const routeLoadingFallback = h('div', {
		className: shellStyles.routeLoading,
		'data-pakki-route-loading': 'true',
		'aria-busy': 'true',
	});

	if (matchedReactRoute?.entry.chromeless) {
		return h(PakkiHostProvider, { bridge },
			wrapWithProviders(
				h('div', {
					className: cx(shellStyles.viewportRoot, shellStyles.chromelessRoot),
					'data-pakki-viewport': snapshot.viewport,
					'data-pakki-chromeless': 'true',
				},
				h('main', {
					className: shellStyles.chromelessStage,
					'data-pakki-react-route': matchedReactRoute.entry.id,
				},
				h(PakkiErrorBoundary, {
					resetKey: snapshot.fullPath,
					label: matchedReactRoute.entry.id,
				}, h(Suspense, { fallback: routeLoadingFallback }, matchedReactRoute.entry.render(matchedReactRoute.params, matchedReactRoute.context))),
				),
				renderGlobalChrome?.(),
				h(PakkiOverlayHost),
				),
			),
		);
	}

	return h(PakkiHostProvider, { bridge },
		wrapWithProviders(
			h('div', {
				className: shellStyles.viewportRoot,
				'data-pakki-viewport': snapshot.viewport,
				'data-pakki-drawer-open': drawerOpen ? 'true' : 'false',
			},
			h(PakkiSideDrawer, {
				isOpen: drawerOpen,
				isRevealed: drawerRevealed,
				snapshot,
				actions: bridge.actions,
				wideOverride,
				navDrag,
				onToggleWide: toggleWide,
				onDismiss: dismissOverlay,
			}),

			h('div', {
				ref: stageElRef,
				className: cx(
					shellStyles.stage,
					drawerOpen && !isDrawerDragging && shellStyles.stageDrawerOpen,
					isDrawerDragging && shellStyles.stageDragging,
				),
				'data-pakki-stage': 'true',
				'data-pakki-stage-dragging': isDrawerDragging ? 'true' : 'false',
			},
			h('div', {
				ref: shellElRef,
				className: cx(shellStyles.shell, drawerOpen && shellStyles.shellLocked),
				'data-pakki-shell': 'true',
			},
			h('div', {
				className: cx(shellStyles.layout, wideLayout && shellStyles.layoutWide),
			},
			!isMobile && h(PakkiNavRail, {
				snapshot,
				actions: bridge.actions,
				overlay,
				navDrag,
				onSetOverlay: setOverlay,
				onScrollToTop: scrollToTop,
			}),

			h('main', {
				ref: setScrollContainerRef,
				className: cx(
					shellStyles.centerColumn,
					wideLayout && !isMobile && shellStyles.centerColumnWide,
					isMobile && shellStyles.centerColumnMobile,
				),
				inert: drawerOpen ? true : undefined,
			},
			h(PakkiTopBar, {
				snapshot,
				actions: bridge.actions,
				overlay,
				onSetOverlay: setOverlay,
				onScrollToTop: scrollToTop,
			}),

			h('div', {
				id: 'pakki-banners-slot',
				className: shellStyles.bannersSlot,
			}, renderBanners?.()),

			h(PakkiQuickComposer, {
				snapshot,
				actions: bridge.actions,
			}),

			h('div', {
				ref: pageStageElRef,
				className: shellStyles.pageStage,
			},
			h('div', {
				ref: routeGhostLayerRef,
				className: shellStyles.routeGhostLayer,
				'aria-hidden': true,
			}),
			matchedReactRoute != null && h('div', {
				ref: pageSlotElRef,
				className: shellStyles.pageSlot,
				'data-pakki-react-route': matchedReactRoute.entry.id,
			},
			h(PakkiErrorBoundary, {
				resetKey: snapshot.fullPath,
				label: matchedReactRoute.entry.id,
			}, h(Suspense, { fallback: routeLoadingFallback }, matchedReactRoute.entry.render(matchedReactRoute.params, matchedReactRoute.context))),
			),
			),
			),

			h(PakkiErrorBoundary, {
				resetKey: snapshot.fullPath,
				silentFallback: true,
				label: 'right-rail',
			},
			h(PakkiRightRail, {
				snapshot,
				actions: bridge.actions,
				hidden: hideRightRail,
				searchInputRef: setSearchInputRef,
				onSetOverlay: setOverlay,
				inert: drawerOpen ? true : undefined,
			}),
			),
			),

			drawerOpen && h('div', {
				ref: dismissShieldRef,
				className: shellStyles.stageDismissShield,
				'data-pakki-stage-dismiss': 'true',
				onClick: () => {
					if (navDrag.shouldSuppressClick() || dismissDragSuppressClickRef.current) return;
					dismissOverlay();
				},
			}),
			),

			isMobile && h(PakkiMobileNav, {
				snapshot,
				actions: bridge.actions,
				onScrollToTop: scrollToTop,
				inert: drawerOpen ? true : undefined,
			}),
			),

			h(PakkiCommandPalette, {
				isOpen: overlay.kind === 'commandPalette',
				snapshot,
				actions: bridge.actions,
				wideOverride,
				onToggleWide: toggleWide,
				onDismiss: dismissOverlay,
			}),

			navDrag.active && h('div', {
				ref: navDrag.setGhostRef,
				className: cx(
					shellStyles.navDragGhost,
					snapshot.viewport === 'compact' && navDrag.active.source === 'primary' && shellStyles.navItemCompact,
				),
				'data-pakki-nav-ghost': navDrag.active.item.id,
				style: {
					width: `${navDrag.active.width}px`,
					transform: `translate3d(${Math.round(navDrag.active.pointerX - navDrag.active.offsetX)}px, ${Math.round(navDrag.active.pointerY - navDrag.active.offsetY)}px, 0)`,
				},
			},
			h('span', { className: shellStyles.navIconWrap },
				h('i', { className: navDrag.active.item.icon }),
			),
			!(snapshot.viewport === 'compact' && navDrag.active.source === 'primary') && h('span', { className: shellStyles.navLabel }, navDrag.active.item.label),
			),
			renderGlobalChrome?.(),
			h(PakkiOverlayHost),
			),
		),
	);
});
