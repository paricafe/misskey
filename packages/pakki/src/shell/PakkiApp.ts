/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Suspense, memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { PakkiHostProvider, PakkiShownRouteProvider } from '../core/host-context.js';
import { PAKKI_LEFT_EDGE_SWIPE_PX, PAKKI_SWIPE_LOCK_PX, isPakkiDrawerOpen, pakkiPanDistance } from '../core/pakki-motion.js';
import {
	cancelPakkiRouteOnHover,
	isPakkiRouteLoaderSettled,
	prefetchPakkiRoute,
	prefetchPakkiRouteChunks,
	prefetchPakkiRouteOnHover,
} from '../core/pakki-warmup.js';
import { isPakkiRouteReadySync } from '../pages/shared/lazy-route.js';
import {
	getPakkiReactRoutesVersion,
	matchPakkiReactRoute,
	subscribePakkiReactRoutes,
} from '../core/route-registry.js';
import { consumeDismissPress } from '../ui/pakki-dismiss-press.js';
import { installPakkiGlobalViewportGuard } from '../overlays/compose-viewport.js';
import { subscribePakkiShortcuts, hasPakkiFocusTrap, isEditableKeyboardTarget } from '../overlays/overlay-stack.js';
import { usePakkiLayoutMotion } from '../ui/use-pakki-layout-motion.js';
import { capturePakkiProfile } from '../ui/pakki-profile-motion.js';
import { handleExternalLinkClick } from '../overlays/PakkiExternalLink.js';
import { PakkiOverlayHost } from '../overlays/PakkiOverlayHost.js';
import { cx, Fragment, h } from './h.js';
import { isPakkiPeerRoute, isTimelinePath, shouldUseWideLayout } from './layout-rules.js';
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
import type { PakkiReactRouteMatch } from '../core/route-registry.js';
import type { PakkiDrawerDragEventDetail } from './drawer-gesture.js';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';

type PakkiAppProps = {
	bridge: PakkiBridge;
	onScrollContainerReady?: (el: HTMLElement | null) => void;
	onShownRouteCommit?: (fullPath: string) => void;
	renderRouteProviders?: (children: ReactNode) => ReactNode;
	renderBanners?: () => ReactNode;
	renderGlobalChrome?: () => ReactNode;
};

function resolveEventTargetElement(target: EventTarget | null): Element | null {
	if (target instanceof Element) return target;
	if (target instanceof Node) return target.parentElement;
	return null;
}

function guardTextSelection() {
	let release: (() => void) | undefined;
	const onPress = (ev: PointerEvent) => {
		release?.();
		release = undefined;
		if (ev.button !== 0 || ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey) return;
		const selection = window.getSelection();
		if (!selection?.rangeCount || selection.isCollapsed) return;
		const source = resolveEventTargetElement(selection.anchorNode);
		if (isEditableKeyboardTarget(source) || isEditableKeyboardTarget(window.document.activeElement)) return;
		const range = selection.getRangeAt(0);
		if (ev.target instanceof Node && range.intersectsNode(ev.target) && Array.from(range.getClientRects()).some(rect =>
			ev.clientX >= rect.left && ev.clientX <= rect.right && ev.clientY >= rect.top && ev.clientY <= rect.bottom)) return;

		// The browser collapses the selection before click. Consume only this pointer sequence.
		selection.removeAllRanges();
		ev.stopImmediatePropagation();
		const control = resolveEventTargetElement(ev.target)?.closest('button, a, input, textarea, label, select, [contenteditable="true"], [role="button"]');
		if (control) ev.preventDefault();
		release = consumeDismissPress(ev, ['click', 'touchend']);
	};
	window.addEventListener('pointerdown', onPress, true);
	return () => {
		release?.();
		window.removeEventListener('pointerdown', onPress, true);
	};
}

const NOTE_CARD_PREFETCH_EXCLUSION_SELECTOR = 'a, button, [role="button"], [role="option"], [role="radio"], [role="checkbox"], [role="switch"], input, textarea, select, summary, details, label, img, video, audio, figure, li, ul, [data-no-note-prefetch], [data-pakki-lightbox-source], [contenteditable="true"]';

type HoveredPrefetchTarget = {
	el: HTMLElement;
	path: string;
	kind: 'link' | 'note';
};

function resolveHoverPrefetchTarget(targetEl: Element | null): HoveredPrefetchTarget | null {
	if (!targetEl) return null;
	const link = targetEl.closest<HTMLAnchorElement>('a[href^="/"]');
	if (link && !link.target) {
		const href = link.getAttribute('href');
		if (href) return { el: link, path: href, kind: 'link' };
	}
	if (!targetEl.closest(NOTE_CARD_PREFETCH_EXCLUSION_SELECTOR)) {
		const noteCard = targetEl.closest<HTMLElement>('[data-pakki-note-open-id]');
		const noteOpenId = noteCard?.dataset.pakkiNoteOpenId;
		if (noteCard && noteOpenId) {
			return { el: noteCard, path: `/notes/${noteOpenId}`, kind: 'note' };
		}
	}
	return null;
}

function findTouchById(touches: TouchList, id: number): Touch | null {
	for (let i = 0; i < touches.length; i++) {
		const touch = touches[i];
		if (touch && touch.identifier === id) return touch;
	}
	return null;
}

function PakkiPageSlot({
	shown,
	isPending,
	shownIsTimelineRoute,
	fallback,
}: {
	shown: PakkiReactRouteMatch;
	isPending: boolean;
	shownIsTimelineRoute: boolean;
	fallback: ReactNode;
}) {
	const page = useMemo(() => shown.entry.render(shown.params, shown.context), [shown.entry, shown.context.fullPath]);
	const shownRouteValue = useMemo(
		() => ({ fullPath: shown.context.fullPath, isTimelineRoute: shownIsTimelineRoute }),
		[shown.context.fullPath, shownIsTimelineRoute],
	);
	return h('div', {
		className: shellStyles.pageSlot,
		'data-pakki-react-route': shown.entry.id,
		'aria-busy': isPending ? true : undefined,
		inert: isPending,
	},
	h(PakkiShownRouteProvider, { value: shownRouteValue },
		h(PakkiErrorBoundary, {
			resetKey: shown.context.fullPath,
			label: shown.entry.id,
		}, h(Suspense, { fallback }, page)),
	),
	);
}

export const PakkiApp = memo<PakkiAppProps>(({ bridge, onScrollContainerReady, onShownRouteCommit, renderRouteProviders, renderBanners, renderGlobalChrome }) => {
	useEffect(guardTextSelection, []);
	const snapshot = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
	useSyncExternalStore(subscribePakkiReactRoutes, getPakkiReactRoutesVersion, getPakkiReactRoutesVersion);
	const [overlay, setOverlay] = useState<PakkiOverlayState>({ kind: 'none' });
	const [wideOverride, setWideOverride] = useState(false);
	const [isDrawerDragging, setIsDrawerDragging] = useState(false);
	const [drawerLiveRevealed, setDrawerLiveRevealed] = useState(false);

	const stageElRef = useRef<HTMLDivElement | null>(null);
	const stageShadowRef = useRef<HTMLDivElement | null>(null);
	const drawerDragXRef = useRef<number | null>(null);
	const drawerWidthRef = useRef<number>(300);
	const drawerDragRafRef = useRef<number | null>(null);
	const shellElRef = useRef<HTMLDivElement | null>(null);
	const searchInputElRef = useRef<HTMLInputElement | null>(null);
	const dismissShieldRef = useRef<HTMLDivElement | null>(null);
	const prevPathRef = useRef(snapshot.fullPath);
	const lastScrollContainerRef = useRef<HTMLElement | null>(null);
	const measuredChromeRef = useRef<{ main: HTMLElement | null; top: number; leadHeight: number; bottom: number }>({
		main: null,
		top: -1,
		leadHeight: -1,
		bottom: -1,
	});
	const hoveredPrefetchTargetRef = useRef<HoveredPrefetchTarget | null>(null);

	const handlePrefetchPointerOver = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
		if (ev.pointerType && ev.pointerType !== 'mouse') return;
		const next = resolveHoverPrefetchTarget(resolveEventTargetElement(ev.target));
		const prev = hoveredPrefetchTargetRef.current;
		if (prev && (!next || prev.el !== next.el || prev.path !== next.path)) {
			cancelPakkiRouteOnHover(prev.path);
			hoveredPrefetchTargetRef.current = null;
		}
		if (next && !hoveredPrefetchTargetRef.current) {
			hoveredPrefetchTargetRef.current = next;
			prefetchPakkiRouteOnHover(next.path);
		}
	}, []);

	const handlePrefetchPointerOut = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
		const current = hoveredPrefetchTargetRef.current;
		if (!current) return;
		const related = ev.relatedTarget;
		if (related instanceof Element) {
			const nextOnRelated = resolveHoverPrefetchTarget(related);
			if (nextOnRelated && nextOnRelated.el === current.el && nextOnRelated.path === current.path) {
				return;
			}
		}
		hoveredPrefetchTargetRef.current = null;
		cancelPakkiRouteOnHover(current.path);
	}, []);

	useEffect(() => () => {
		const prev = hoveredPrefetchTargetRef.current;
		hoveredPrefetchTargetRef.current = null;
		if (prev) cancelPakkiRouteOnHover(prev.path);
	}, []);

	const handlePrefetchPointerDownCapture = useCallback((ev: ReactPointerEvent<HTMLDivElement>) => {
		if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
		const isMouse = !ev.pointerType || ev.pointerType === 'mouse';
		if (isMouse && ev.button !== 0) return;
		const targetEl = resolveEventTargetElement(ev.target);
		if (!targetEl) return;
		const link = targetEl.closest<HTMLAnchorElement>('a[href^="/"]');
		if (link && !link.target) {
			const href = link.getAttribute('href');
			if (href) {
				if (isMouse) prefetchPakkiRoute(href);
				else prefetchPakkiRouteChunks(href);
			}
			return;
		}
		const noteCard = targetEl.closest<HTMLElement>('[data-pakki-note-open-id]');
		if (noteCard && !targetEl.closest(NOTE_CARD_PREFETCH_EXCLUSION_SELECTOR)) {
			const noteOpenId = noteCard.dataset.pakkiNoteOpenId;
			if (noteOpenId) {
				const notePath = `/notes/${noteOpenId}`;
				if (isMouse) prefetchPakkiRoute(notePath);
				else prefetchPakkiRouteChunks(notePath);
			}
		}
	}, []);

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
	const targetFullPath = matchedReactRoute?.context.fullPath ?? snapshot.fullPath;
	const committedFullPathRef = useRef(targetFullPath);
	const lastDeferTokenRef = useRef('');
	const deferDecisionRef = useRef<{ target: string; defer: boolean; committed: string }>({
		target: targetFullPath,
		defer: false,
		committed: targetFullPath,
	});
	if (deferDecisionRef.current.target !== targetFullPath) {
		const routeReadySync = isPakkiRouteReadySync(matchedReactRoute, isPakkiRouteLoaderSettled);
		deferDecisionRef.current = {
			target: targetFullPath,
			defer: Boolean(matchedReactRoute) && !routeReadySync && targetFullPath !== committedFullPathRef.current,
			committed: committedFullPathRef.current,
		};
	}
	const shouldDeferTarget = deferDecisionRef.current.defer && targetFullPath !== committedFullPathRef.current;
	const deferToken = shouldDeferTarget ? `${targetFullPath}\0${deferDecisionRef.current.committed}` : lastDeferTokenRef.current;
	const deferredToken = useDeferredValue(deferToken);
	const previousReactRoute = shouldDeferTarget && deferredToken !== deferToken
		? matchPakkiReactRoute(deferDecisionRef.current.committed)
		: null;
	const shownReactRoute = previousReactRoute ?? matchedReactRoute;
	const shownFullPath = shownReactRoute?.context.fullPath ?? snapshot.fullPath;
	const isDeferringRoute = Boolean(previousReactRoute);
	const shownIsTimelineRoute = previousReactRoute
		? Boolean(snapshot.user) && isTimelinePath(previousReactRoute.context.fullPath)
		: snapshot.isTimelineRoute;
	const committedNeedWideRef = useRef(snapshot.pageNeedWideArea);
	const shownPageNeedWideArea = isDeferringRoute ? committedNeedWideRef.current : snapshot.pageNeedWideArea;
	const wideLayout = shouldUseWideLayout(shownFullPath, shownPageNeedWideArea, wideOverride) || Boolean(shownReactRoute?.entry.wide);
	const isMobile = snapshot.viewport === 'mobile';
	const isPeerRoute = isPakkiPeerRoute(
		shownFullPath,
		Boolean(snapshot.user),
		Boolean(snapshot.user?.chatAvailable),
		snapshot.user?.username,
	);
	const hideRightRail = snapshot.viewport !== 'desktop' || wideLayout;
	const chromeless = Boolean(shownReactRoute?.entry.chromeless);
	useLayoutEffect(() => {
		if (!isDeferringRoute) {
			committedNeedWideRef.current = snapshot.pageNeedWideArea;
			committedFullPathRef.current = shownFullPath;
			lastDeferTokenRef.current = deferredToken;
		}
	}, [deferredToken, isDeferringRoute, shownFullPath, snapshot.pageNeedWideArea]);
	useLayoutEffect(() => {
		if (!isDeferringRoute && shownFullPath === targetFullPath) {
			onShownRouteCommit?.(shownFullPath);
		}
	}, [chromeless, isDeferringRoute, onShownRouteCommit, shownFullPath, targetFullPath]);
	useLayoutEffect(() => {
		const main = lastScrollContainerRef.current;
		const shell = shellElRef.current;
		if (!main || !shell || chromeless) return;
		const bar = main.querySelector<HTMLElement>('[data-pakki-topbar]');
		const lead = main.querySelector<HTMLElement>('[data-pakki-page-lead]');
		const cache = measuredChromeRef.current;
		if (cache.main !== main) {
			cache.main = main;
			cache.top = -1;
			cache.leadHeight = -1;
			cache.bottom = -1;
		}
		const measure = (entries?: ResizeObserverEntry[]) => {
			let nextTop: number | undefined;
			let nextLead: number | undefined;
			let shellResized = false;
			if (entries) {
				for (const entry of entries) {
					const blockSize = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
					if (entry.target === bar) {
						nextTop = Math.round(blockSize);
					} else if (entry.target === lead) {
						nextLead = Math.round(blockSize);
					} else if (entry.target === shell) {
						shellResized = true;
					}
				}
			}
			const top = nextTop ?? (bar?.offsetHeight ?? 0);
			const leadHeight = nextLead ?? (lead?.offsetHeight ?? 0);
			const bottom = (!entries || shellResized || cache.bottom < 0)
				? (Number.parseFloat(window.getComputedStyle(main).paddingBottom) || 0)
				: cache.bottom;
			if (cache.top !== top) {
				cache.top = top;
				main.style.setProperty('--pakki-topbar-height', top + 'px');
				main.dataset.stickyContainerHeaderHeight = String(top);
			}
			if (cache.leadHeight !== leadHeight) {
				cache.leadHeight = leadHeight;
				main.style.setProperty('--pakki-lead-height', leadHeight + 'px');
			}
			if (cache.bottom !== bottom) {
				cache.bottom = bottom;
				main.dataset.stickyContainerFooterHeight = String(bottom);
			}
		};
		measure();
		if (typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(measure);
		observer.observe(shell);
		if (bar) observer.observe(bar);
		if (lead) observer.observe(lead);
		return () => observer.disconnect();
	}, [chromeless, shownIsTimelineRoute, snapshot.viewport]);

	const drawerOpen = overlay.kind === 'drawer';
	const drawerOpenRef = useRef(drawerOpen);
	drawerOpenRef.current = drawerOpen;
	const drawerRevealed = drawerOpen || drawerLiveRevealed;

	const clearStageInlineStyles = useCallback(() => {
		const stage = stageElRef.current;
		if (!stage) return;
		stage.style.transform = '';
		if (stageShadowRef.current) stageShadowRef.current.style.opacity = '';
	}, []);

	const readDrawerWidth = useCallback(() => {
		const drawer = stageElRef.current?.parentElement?.querySelector<HTMLElement>('[data-pakki-drawer]');
		return drawer?.getBoundingClientRect().width || resolvePakkiDrawerWidth(window.innerWidth);
	}, []);

	const applyStageDragOffset = useCallback((deltaX: number, fromOpen = false) => {
		if (drawerDragXRef.current == null) {
			drawerWidthRef.current = readDrawerWidth();
			setIsDrawerDragging(true);
			setDrawerLiveRevealed(true);
		}
		const width = drawerWidthRef.current;
		const clamped = clampPakkiDrawerOffset(fromOpen ? width + deltaX : deltaX, width);
		drawerDragXRef.current = clamped;
		if (drawerDragRafRef.current == null) {
			drawerDragRafRef.current = window.requestAnimationFrame(() => {
				drawerDragRafRef.current = null;
				const stage = stageElRef.current;
				const offset = drawerDragXRef.current;
				if (!stage || offset == null) return;
				stage.style.transform = `translate3d(${Number.isInteger(offset) ? offset : offset.toFixed(2)}px, 0, 0)`;
				const ratio = drawerWidthRef.current > 0 ? Math.max(0, Math.min(1, offset / drawerWidthRef.current)) : 0;
				if (stageShadowRef.current) stageShadowRef.current.style.opacity = ratio.toFixed(3);
			});
		}
	}, [readDrawerWidth]);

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
				: readDrawerWidth();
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
	}, [applyStageDragOffset, finishStageDrag, isMobile, readDrawerWidth]);

	useEffect(() => {
		const handleKeydown = (ev: globalThis.KeyboardEvent) => {
			const key = ev.key.toLowerCase();
			const togglePalette = (ev.metaKey || ev.ctrlKey) && key === 'k';
			if (!togglePalette && key !== '/' && key !== 'n') return;
			if (overlay.kind !== 'none') return;
			if (togglePalette) {
				ev.preventDefault();
				setOverlay({ kind: 'commandPalette' });
				return;
			}
			if (key === '/') {
				ev.preventDefault();
				if (!hideRightRail && searchInputElRef.current) {
					searchInputElRef.current.focus({ preventScroll: true });
				} else {
					setOverlay({ kind: 'commandPalette' });
				}
				return;
			}
			if (key === 'n' && snapshot.user) {
				ev.preventDefault();
				ev.stopPropagation();
				const quickInput = window.document.querySelector<HTMLElement>('[data-pakki-quick-composer-input="true"]');
				if (quickInput) {
					quickInput.focus({ preventScroll: true });
				} else {
					void bridge.actions.openCompose();
				}
			}
		};

		return subscribePakkiShortcuts(handleKeydown);
	}, [bridge.actions, hideRightRail, overlay.kind, snapshot.user]);

	useLayoutEffect(() => installPakkiGlobalViewportGuard(), []);

	useLayoutEffect(() => {
		window.document.body.dataset.pakkiViewport = snapshot.viewport;
	}, [snapshot.viewport]);

	useLayoutEffect(() => {
		window.document.body.dataset.pakkiTimelineManaged = String(shownIsTimelineRoute);
	}, [shownIsTimelineRoute]);

	usePakkiLayoutMotion(stageElRef, `${snapshot.viewport}:${wideLayout}`,
		snapshot.animation && !chromeless && !isDrawerDragging && !navDrag.active);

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
		};

		const onPointerMove = (ev: PointerEvent) => {
			if (pointerId !== ev.pointerId || startX == null || startY == null) return;
			const dx = ev.clientX - startX;
			const dy = ev.clientY - startY;
			if (!dragging) {
				if (Math.abs(dx) < 6 || Math.abs(dy) > Math.abs(dx) * 1.2) return;
				dragging = true;
				syncPointerCapture(el, ev.pointerId, true);
			}
			const now = Date.now();
			const dt = now - lastTime;
			if (dt > 0) {
				velocityX = (ev.clientX - lastX) / dt;
			}
			lastX = ev.clientX;
			lastTime = now;
			applyStageDragOffset(pakkiPanDistance(dx), true);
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
				if (!canceled) consumeDismissPress(ev, ['click']);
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
		let moveListenersAttached = false;
		const guardHomeEdges = shownIsTimelineRoute && window.CSS?.supports?.('-webkit-touch-callout', 'none');

		const onTouchMove = (ev: TouchEvent) => {
			if (touchId == null || aborted) return;
			const touch = findTouchById(ev.touches, touchId);
			if (!touch) return;
			const dx = touch.clientX - startX;
			const dy = touch.clientY - startY;
			if (!dragging) {
				if (Math.max(Math.abs(dx), Math.abs(dy)) <= PAKKI_SWIPE_LOCK_PX) return;
				if (dx <= 0 || Math.abs(dy) > Math.abs(dx) * 1.1 || isPakkiDrawerOpen() || hasPakkiFocusTrap()) {
					aborted = true;
					resetEdgeDrag();
					return;
				}
				dragging = true;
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
			applyStageDragOffset(pakkiPanDistance(dx));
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
					canceled: canceled || isPakkiDrawerOpen() || hasPakkiFocusTrap(),
				});
				finishStageDrag(shouldOpen ? { kind: 'drawer' } : { kind: 'none' });
			}
			resetEdgeDrag();
		};

		const onTouchEnd = (ev: TouchEvent) => onTouchFinish(ev, false);
		const onTouchCancel = (ev: TouchEvent) => onTouchFinish(ev, true);

		const attachEdgeMoveListeners = () => {
			if (moveListenersAttached) return;
			moveListenersAttached = true;
			stage.addEventListener('touchmove', onTouchMove, { passive: false });
			stage.addEventListener('touchend', onTouchEnd, { passive: true });
			stage.addEventListener('touchcancel', onTouchCancel, { passive: true });
		};

		const detachEdgeMoveListeners = () => {
			if (!moveListenersAttached) return;
			moveListenersAttached = false;
			stage.removeEventListener('touchmove', onTouchMove);
			stage.removeEventListener('touchend', onTouchEnd);
			stage.removeEventListener('touchcancel', onTouchCancel);
		};

		const resetEdgeDrag = () => {
			touchId = null;
			dragging = false;
			aborted = false;
			velocityX = 0;
			detachEdgeMoveListeners();
		};

		const onTouchStart = (ev: TouchEvent) => {
			if (ev.touches.length !== 1 || drawerDragXRef.current != null) return;
			const touch = ev.touches[0];
			if (!touch) return;
			const edge = Math.min(touch.clientX, window.innerWidth - touch.clientX);
			if (touch.clientX > PAKKI_LEFT_EDGE_SWIPE_PX && !(guardHomeEdges && edge <= 12)) return;
			if (isEditableKeyboardTarget(ev.target)) return;
			if (ev.target instanceof Element && ev.target.closest('[role="dialog"], [role="menu"], [aria-modal="true"], ._popup, ._modalBg, [data-pakki-mobile-dock="true"]')) {
				return;
			}
			if (hasPakkiFocusTrap()) return;

			// WebKit decides on history navigation before touchmove reaches the drawer.
			if (guardHomeEdges && edge <= 12 && ev.cancelable) ev.preventDefault();
			if (touch.clientX > PAKKI_LEFT_EDGE_SWIPE_PX) return;
			touchId = touch.identifier;
			startX = touch.clientX;
			startY = touch.clientY;
			lastX = touch.clientX;
			lastTime = Date.now();
			velocityX = 0;
			dragging = false;
			aborted = false;
			attachEdgeMoveListeners();
		};

		stage.addEventListener('touchstart', onTouchStart, { passive: !guardHomeEdges });
		return () => {
			stage.removeEventListener('touchstart', onTouchStart);
			if (dragging) {
				finishStageDrag();
			}
			resetEdgeDrag();
		};
	}, [applyStageDragOffset, drawerOpen, finishStageDrag, isMobile, isPeerRoute, overlay.kind, shownIsTimelineRoute]);

	useEffect(() => {
		if (!isMobile) {
			finishStageDrag();
		}
	}, [finishStageDrag, isMobile, snapshot.viewport]);

	useEffect(() => {
		if (prevPathRef.current === snapshot.fullPath) return;
		prevPathRef.current = snapshot.fullPath;
		finishStageDrag({ kind: 'none' });
	}, [finishStageDrag, snapshot.fullPath]);

	const wrapWithProviders = (children: ReactNode): ReactNode => (
		renderRouteProviders ? renderRouteProviders(children) : children
	);

	const routeLoadingFallback = h('div', {
		className: shellStyles.routeLoading,
		'data-pakki-route-loading': 'true',
		'aria-busy': 'true',
	});

	const isChromelessView = chromeless && shownReactRoute != null;

	const viewportContent = isChromelessView
		? h('main', {
			className: shellStyles.chromelessStage,
			'data-pakki-react-route': shownReactRoute.entry.id,
		},
		h(PakkiErrorBoundary, {
			resetKey: shownFullPath,
			label: shownReactRoute.entry.id,
		}, shownReactRoute.entry.render(shownReactRoute.params, shownReactRoute.context)),
		)
		: h(Fragment, null,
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
			isMobile && h('div', { ref: stageShadowRef, className: shellStyles.stageShadow, 'aria-hidden': true }),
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
				shownFullPath,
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
				visible: shownIsTimelineRoute,
				showSearch: hideRightRail && !isMobile,
				actions: bridge.actions,
				overlay,
				onSetOverlay: setOverlay,
				onScrollToTop: scrollToTop,
			}),

			h('div', { className: shellStyles.pageLead, 'data-pakki-page-lead': '' },
				h('div', {
					id: 'pakki-banners-slot',
					className: shellStyles.bannersSlot,
				}, renderBanners?.()),

				h(PakkiQuickComposer, {
					key: snapshot.user?.id ?? snapshot.user?.username,
					snapshot,
					isTimelineRoute: shownIsTimelineRoute,
					actions: bridge.actions,
				}),
			),

			shownReactRoute != null && h(PakkiPageSlot, {
				key: snapshot.user?.id ?? snapshot.user?.username,
				shown: shownReactRoute,
				isPending: Boolean(previousReactRoute),
				shownIsTimelineRoute,
				fallback: routeLoadingFallback,
			}),
			),

			h(PakkiErrorBoundary, {
				resetKey: shownFullPath,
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
					if (navDrag.shouldSuppressClick()) return;
					dismissOverlay();
				},
			}),
			),

			isMobile && h(PakkiMobileNav, {
				snapshot,
				shownFullPath,
				actions: bridge.actions,
				onScrollToTop: scrollToTop,
				inert: drawerOpen ? true : undefined,
			}),
			),

			h(PakkiCommandPalette, {
				isOpen: overlay.kind === 'commandPalette',
				origin: overlay.kind === 'commandPalette' ? overlay.origin : undefined,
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
		);

	return h(PakkiHostProvider, { bridge },
		wrapWithProviders(
			h('div', {
				className: cx(shellStyles.viewportRoot, isChromelessView && shellStyles.chromelessRoot),
				onClick: handleExternalLinkClick,
				onClickCapture: !isChromelessView && snapshot.animation ? capturePakkiProfile : undefined,
				onPointerOver: !isChromelessView ? handlePrefetchPointerOver : undefined,
				onPointerOut: !isChromelessView ? handlePrefetchPointerOut : undefined,
				onPointerDownCapture: !isChromelessView ? handlePrefetchPointerDownCapture : undefined,
				'data-pakki-viewport': snapshot.viewport,
				'data-pakki-chromeless': isChromelessView ? 'true' : undefined,
				'data-pakki-drawer-open': isChromelessView ? undefined : (drawerOpen ? 'true' : 'false'),
			},
			h(Suspense, { fallback: routeLoadingFallback }, viewportContent),
			renderGlobalChrome?.(),
			h(PakkiOverlayHost),
			),
		),
	);
});
