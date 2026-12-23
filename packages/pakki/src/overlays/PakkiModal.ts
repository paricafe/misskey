/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { consumeDismissPress } from '../ui/pakki-dismiss-press.js';
import {
	createContext,
	forwardRef,
	useCallback,
	useContext,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { isPakkiMobile } from '../core/viewport.js';
import { schedulePakkiEnterFrame, shouldAnimatePakki } from '../core/pakki-motion.js';
import { cx, h } from '../shell/h.js';
import { panelDuration, useAnchoredPanel } from '../ui/use-anchored-panel.js';
import { followPakkiPopupAnchor, getPakkiPopupOrigin, getPakkiPopupViewport } from './popup-anchor.js';
import { acquirePakkiOverlayViewport, followComposeViewport } from './compose-viewport.js';
import type { ComposeViewportInitialMetrics, PakkiOverlayViewportMetrics } from './compose-viewport.js';
import {
	computePakkiAnchoredPosition,
	computePakkiModalPopupPosition,
	getPakkiFixedContainer,
	resolvePakkiModalType,
} from './overlay-position.js';
import {
	acquirePakkiFocusTrap,
	claimPakkiZIndex,
	isTopPakkiFocusTrap,
	lockPakkiBodyScroll,
} from './overlay-stack.js';
import styles from './pakki-overlays.module.scss';
import type { PakkiModalAnchor, PakkiModalPreferType, PakkiModalType } from './overlay-position.js';
import type { PakkiZPriority } from './overlay-stack.js';
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from 'react';

const PakkiInModalContext = createContext(false);

function getPakkiModalDurationMs(modalType: PakkiModalType, fromOrigin: boolean, useSendAnimation = false): number {
	if (fromOrigin || useSendAnimation) return 240;
	if (modalType === 'popup') return 120;
	if (modalType === 'drawer') return 240;
	return 200;
}

export function usePakkiInModal(): boolean {
	return useContext(PakkiInModalContext);
}

export type PakkiModalCloseOptions = {
	useSendAnimation?: boolean;
};

export type PakkiModalHandle = {
	close: (opts?: PakkiModalCloseOptions) => void;
};

export type PakkiModalSlotContext = {
	maxHeight: number | undefined;
	type: PakkiModalType;
};

export type PakkiModalProps = {
	manualShowing?: boolean | null;
	anchor?: PakkiModalAnchor;
	anchorElement?: HTMLElement | null;
	dialogOrigin?: HTMLElement;
	preferType?: PakkiModalPreferType;
	popupMinHeight?: number;
	menuStyle?: 'auto' | 'popup' | 'drawer';
	isTouchUsing?: boolean;
	isSmartphone?: boolean;
	zPriority?: PakkiZPriority;
	noOverlap?: boolean;
	transparentBg?: boolean;
	hasInteractionWithOtherFocusTrappedEls?: boolean;
	returnFocusTo?: HTMLElement | null;
	lockScroll?: boolean;
	escInInputs?: boolean;
	portal?: boolean;
	onOpening?: () => void;
	onOpened?: () => void;
	onClick?: () => void;
	onEsc?: () => void;
	onClose?: () => void;
	onClosed?: () => void;
	renderContent?: (ctx: PakkiModalSlotContext) => ReactNode;
	children?: ReactNode;
};

const DEFAULT_MODAL_ANCHOR: PakkiModalAnchor = { x: 'center', y: 'bottom' };
// Clipping a parent would isolate the glass from the page until the last frame.
const popupSurface = `:scope > ._popup:only-child, :scope > .${styles.menuRoot}:only-child > .${styles.menuItems}, :scope > .${styles.modalWindowRoot}:only-child`;

function defaultIsTouchUsing(): boolean {
	if (typeof window === 'undefined') return false;
	return Boolean(window.matchMedia?.('(pointer: coarse)')?.matches || ('ontouchstart' in window && navigator.maxTouchPoints > 0));
}

export const PakkiModal = forwardRef<PakkiModalHandle, PakkiModalProps>(({
	manualShowing = null,
	anchor = DEFAULT_MODAL_ANCHOR,
	anchorElement = null,
	dialogOrigin,
	preferType = 'auto',
	popupMinHeight,
	menuStyle = 'auto',
	isTouchUsing: isTouchUsingProp,
	isSmartphone: isSmartphoneProp,
	zPriority = 'low',
	noOverlap = true,
	transparentBg = false,
	hasInteractionWithOtherFocusTrappedEls = false,
	returnFocusTo = null,
	lockScroll = false,
	escInInputs = false,
	portal = true,
	onOpening,
	onOpened,
	onClick,
	onEsc,
	onClose,
	onClosed,
	renderContent,
	children,
}, ref) => {
	const snapshot = useOptionalPakkiSnapshot();
	const animated = (!snapshot || snapshot.animation) && shouldAnimatePakki();
	const resolvedIsSmartphone = isSmartphoneProp ?? isPakkiMobile(snapshot?.viewport);
	const resolvedIsTouch = isTouchUsingProp ?? (snapshot ? snapshot.viewport === 'mobile' : defaultIsTouchUsing());

	const [originRect] = useState(() => resolvedIsSmartphone && preferType !== 'dialog' ? getPakkiPopupOrigin(anchorElement) : undefined);
	const modalType = useMemo<PakkiModalType>(() => resolvePakkiModalType(preferType, {
		menuStyle,
		isTouchUsing: resolvedIsTouch,
		isSmartphone: resolvedIsSmartphone,
		hasAnchor: anchorElement != null || (resolvedIsSmartphone && originRect != null),
	}), [anchorElement, menuStyle, originRect, preferType, resolvedIsSmartphone, resolvedIsTouch]);
	const mobilePopup = resolvedIsSmartphone && modalType === 'popup';
	// A menu action moves with its closing parent. Keep its original position throughout the handoff.
	const liveAnchor = mobilePopup && originRect && anchorElement?.matches('[role^="menuitem"]') ? null : anchorElement;

	const [internalShowing, setInternalShowing] = useState(manualShowing == null);
	const isShown = manualShowing != null ? manualShowing : internalShowing;

	const [useSendAnimation, setUseSendAnimation] = useState(false);
	const fromOrigin = modalType === 'dialog' && dialogOrigin != null && animated
		&& (dialogOrigin.tagName !== 'BUTTON' || dialogOrigin.isConnected);
	const fromButton = fromOrigin && dialogOrigin.tagName === 'BUTTON';
	const docked = modalType === 'dialog' && dialogOrigin?.hasAttribute('data-pakki-mobile-fab') === true && dialogOrigin.isConnected;
	const mobileComposeEnter = Boolean(docked && fromButton && animated);
	const sending = animated && useSendAnimation && !isShown;
	const anchored = animated && modalType !== 'dialog' && (anchorElement != null || originRect != null) && typeof Element.prototype.animate === 'function';
	const durationMs = !animated ? 0
		: anchored ? panelDuration(isShown, modalType === 'drawer')
		: fromButton && !sending ? (isShown ? (docked ? 300 : 360) : 300)
		: getPakkiModalDurationMs(modalType, fromOrigin, sending);

	const [rendered, setRendered] = useState(isShown);
	const [entered, setEntered] = useState(!animated || mobileComposeEnter);
	const [animatingOpen, setAnimatingOpen] = useState(animated && isShown);
	const [prevShown, setPrevShown] = useState(isShown);
	if (isShown !== prevShown) {
		setPrevShown(isShown);
		if (isShown) {
			setEntered(!animated || mobileComposeEnter);
			setAnimatingOpen(animated);
		}
	}
	const isShownRef = useRef(isShown);
	isShownRef.current = isShown;

	const [zIndex] = useState(() => claimPakkiZIndex(zPriority));
	const [popupStyle, setPopupStyle] = useState<{
		left: number;
		top: number;
		transformOrigin: string;
		fixed: boolean;
		maxHeight: number | undefined;
		maxWidth?: number;
	}>(() => ({
		left: 0,
		top: 0,
		transformOrigin: 'center center',
		fixed: modalType === 'drawer',
		maxHeight: modalType === 'drawer' && typeof window !== 'undefined' ? window.innerHeight / 1.5 : undefined,
	}));

	const rootElRef = useRef<HTMLDivElement | null>(null);
	const contentElRef = useRef<HTMLDivElement | null>(null);
	const pendingOriginFocusRef = useRef(false);
	const panelVisible = useAnchoredPanel(contentElRef, liveAnchor, rendered && isShown, anchored, modalType === 'drawer', originRect, popupSurface);
	const contentClickingRef = useRef(false);
	const releaseTrapRef = useRef<(() => void) | null>(null);
	const releaseScrollRef = useRef<(() => void) | null>(null);
	const wasShownRef = useRef(false);
	const closeFiredRef = useRef(false);
	const initialComposeMetricsRef = useRef<ComposeViewportInitialMetrics | null>(null);
	const activeViewportPanTopRef = useRef(0);
	const alignPopupRef = useRef<(() => void) | null>(null);

	const onOpeningRef = useRef(onOpening);
	onOpeningRef.current = onOpening;
	const onOpenedRef = useRef(onOpened);
	onOpenedRef.current = onOpened;
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;
	const onClosedRef = useRef(onClosed);
	onClosedRef.current = onClosed;
	const onEscRef = useRef(onEsc);
	onEscRef.current = onEsc;

	const restoreAnchorPointerEvents = useCallback((el: HTMLElement | null) => {
		if (el) {
			el.style.pointerEvents = 'auto';
		}
	}, []);

	const close = useCallback((opts?: PakkiModalCloseOptions) => {
		if (opts?.useSendAnimation) {
			setUseSendAnimation(true);
		}
		restoreAnchorPointerEvents(anchorElement);
		if (manualShowing == null) {
			setInternalShowing(false);
		}
		onCloseRef.current?.();
	}, [anchorElement, manualShowing, restoreAnchorPointerEvents]);

	useImperativeHandle(ref, () => ({ close }), [close]);

	// Batch all initial layout reads before writing styles/classes to avoid forced synchronous reflows on open.
	useLayoutEffect(() => {
		if (!rendered || sending) return;
		const surface = contentElRef.current?.firstElementChild;
		const hasSurface = surface instanceof HTMLElement;
		const shouldReadOrigin = fromOrigin && hasSurface;
		const shouldReadRoot = isShown && modalType === 'dialog' && hasSurface && (
			docked || ((resolvedIsSmartphone || resolvedIsTouch) && surface.matches('[data-pakki-compose-dialog], [data-pakki-post-form]'))
		);

		const source = shouldReadOrigin ? dialogOrigin.getBoundingClientRect() : null;
		const target = shouldReadOrigin ? surface.getBoundingClientRect() : null;
		const rootTop = shouldReadRoot && rootElRef.current ? rootElRef.current.getBoundingClientRect().top : null;
		const buttonStyle = shouldReadOrigin && fromButton ? window.getComputedStyle(dialogOrigin) : null;

		if (isShown) {
			initialComposeMetricsRef.current = shouldReadRoot ? { buttonRect: source, rootTop } : null;
			if (fromButton && dialogOrigin) {
				dialogOrigin.classList.add(styles.originInUse);
			}
		}
		if (!shouldReadOrigin || !source || !target) return;
		if (source.width <= 0 || source.height <= 0 || target.width <= 0 || target.height <= 0) return;
		const dx = source.left - target.left;
		const dy = source.top - target.top;
		if (fromButton && buttonStyle) {
			const insetX = (target.width - source.width) / 2;
			const insetY = (target.height - source.height) / 2;
			const offsetX = dx - insetX;
			const offsetY = docked ? insetY : dy - insetY;
			const sx = source.width / target.width;
			const sy = source.height / target.height;
			const formScale = Math.min(1, sx, sy);
			surface.style.setProperty('--pakki-button-inset', `${insetY}px ${insetX}px`);
			surface.style.setProperty('--pakki-button-offset', `${offsetX}px ${offsetY}px`);
			surface.style.setProperty('--pakki-button-scale', `${sx} ${sy}`);
			surface.style.setProperty('--pakki-button-sx', `${sx}`);
			surface.style.setProperty('--pakki-button-sy', `${sy}`);
			surface.style.setProperty('--pakki-button-translate', `translate3d(${offsetX}px, ${offsetY}px, 0)`);
			surface.style.setProperty('--pakki-button-transform', `translate3d(${offsetX}px, ${offsetY}px, 0) scale(${sx}, ${sy})`);
			surface.style.setProperty('--pakki-button-form-transform', `translate3d(${offsetX}px, ${offsetY}px, 0) scale(${formScale})`);
			surface.style.setProperty('--pakki-button-radius', buttonStyle.borderTopLeftRadius);
			surface.style.setProperty('--pakki-button-color', buttonStyle.backgroundColor);
			surface.style.setProperty('--pakki-button-font', buttonStyle.fontSize);
			return;
		}
		surface.style.setProperty('--pakki-origin-transform',
			`translate3d(${dx}px, ${dy}px, 0) scale(${source.width / target.width}, ${source.height / target.height})`);
		surface.style.setProperty('--pakki-origin-offset', `${dx + (source.width - target.width) / 2}px ${dy}px`);
	}, [dialogOrigin, docked, fromButton, fromOrigin, isShown, modalType, rendered, resolvedIsSmartphone, resolvedIsTouch, sending]);

	useLayoutEffect(() => {
		if (!fromButton || !rendered) return;
		dialogOrigin.classList.add(styles.originInUse);
		return () => {
			dialogOrigin.classList.remove(styles.originInUse);
			if (!pendingOriginFocusRef.current) return;
			pendingOriginFocusRef.current = false;
			const activeEl = window.document.activeElement;
			const userMovedFocus = activeEl != null && activeEl !== window.document.body && activeEl !== window.document.documentElement;
			if (!userMovedFocus && dialogOrigin.isConnected && !dialogOrigin.closest('[inert]')) {
				dialogOrigin.focus({ preventScroll: true });
			}
		};
	}, [dialogOrigin, fromButton, rendered]);

	useLayoutEffect(() => {
		if (!rendered) return;
		const rootEl = rootElRef.current;
		const surface = contentElRef.current?.firstElementChild;
		const hasSurface = surface instanceof HTMLElement;
		const isFrozen = () => !isShownRef.current;
		const metrics = initialComposeMetricsRef.current;
		initialComposeMetricsRef.current = null;
		if (modalType === 'dialog' && hasSurface) {
			if (docked) return followComposeViewport(surface, dialogOrigin, animated, isFrozen, metrics);
			if ((resolvedIsSmartphone || resolvedIsTouch) && surface.matches('[data-pakki-compose-dialog], [data-pakki-post-form]')) {
				return followComposeViewport(surface, null, animated, isFrozen, metrics);
			}
		}
		if (!portal || !rootEl) return undefined;

		let initializedVp = false;
		let lastRootTop = 0;
		let lastVpTop = 0;
		let lastVisibleHeight = 0;
		const handleViewport = (vp: PakkiOverlayViewportMetrics) => {
			if (!isShownRef.current) {
				const closePanDelta = vp.top - activeViewportPanTopRef.current;
				if (Math.abs(closePanDelta) > 0.5) {
					rootEl.style.setProperty('--pakki-modal-close-pan', `0 ${closePanDelta}px`);
				} else {
					rootEl.style.removeProperty('--pakki-modal-close-pan');
				}
				return;
			}

			activeViewportPanTopRef.current = vp.top;
			rootEl.style.removeProperty('--pakki-modal-close-pan');
			const effectiveVisibleHeight = Math.min(vp.visibleHeight, vp.anticipatedVisibleHeight);
			const vpBottom = Math.max(0, vp.layoutHeight - (vp.top + effectiveVisibleHeight));
			const hasKeyboardViewport = vp.keyboardVisible || vp.top > 0 || vpBottom > 0;

			if (modalType === 'dialog') {
				if (hasKeyboardViewport) {
					rootEl.style.setProperty('--pakki-modal-vp-top', `${vp.top}px`);
					rootEl.style.setProperty('--pakki-modal-vp-bottom', `${vpBottom}px`);
				} else {
					rootEl.style.removeProperty('--pakki-modal-vp-top');
					rootEl.style.removeProperty('--pakki-modal-vp-bottom');
				}
				return;
			}

			if (modalType === 'drawer') {
				if (hasKeyboardViewport) {
					rootEl.style.setProperty('--pakki-modal-vp-bottom', `${vpBottom}px`);
				} else {
					rootEl.style.removeProperty('--pakki-modal-vp-bottom');
				}
				const nextMaxHeight = hasKeyboardViewport
					? Math.min(vp.layoutHeight / 1.5, Math.max(180, effectiveVisibleHeight - 16))
					: vp.layoutHeight / 1.5;
				setPopupStyle((prev) => (prev.fixed && prev.maxHeight === nextMaxHeight
					? prev
					: { ...prev, fixed: true, maxHeight: nextMaxHeight }
				));
				return;
			}

			if (!initializedVp) {
				initializedVp = true;
				lastRootTop = vp.rootTop;
				lastVpTop = vp.top;
				lastVisibleHeight = effectiveVisibleHeight;
				return;
			}
			if (vp.rootTop !== lastRootTop || vp.top !== lastVpTop || effectiveVisibleHeight !== lastVisibleHeight) {
				lastRootTop = vp.rootTop;
				lastVpTop = vp.top;
				lastVisibleHeight = effectiveVisibleHeight;
				alignPopupRef.current?.();
			}
		};

		const release = acquirePakkiOverlayViewport(rootEl, { onViewport: handleViewport });
		return () => {
			release();
			rootEl.style.removeProperty('--pakki-modal-vp-top');
			rootEl.style.removeProperty('--pakki-modal-vp-bottom');
			rootEl.style.removeProperty('--pakki-modal-close-pan');
		};
	}, [animated, dialogOrigin, docked, mobilePopup, modalType, portal, rendered, resolvedIsSmartphone, resolvedIsTouch]);

	const anchorX = anchor.x;
	const anchorY = anchor.y;

	const alignPopup = useCallback(() => {
		if (modalType === 'drawer') {
			const vp = typeof window !== 'undefined' ? window.visualViewport : null;
			const layoutH = typeof window !== 'undefined' ? window.innerHeight : 0;
			const visibleH = vp?.height ? Math.min(layoutH, vp.height) : layoutH;
			const nextMaxHeight = typeof window !== 'undefined'
				? (layoutH - visibleH > 100
					? Math.min(layoutH / 1.5, Math.max(180, visibleH - 16))
					: layoutH / 1.5)
				: undefined;
			setPopupStyle((prev) => (prev.fixed && prev.maxHeight === nextMaxHeight
				? prev
				: { ...prev, fixed: true, maxHeight: nextMaxHeight }
			));
			return;
		}
		const content = contentElRef.current;
		if (modalType === 'dialog' || !content || typeof window === 'undefined') return;
		if (mobilePopup) {
			const fixedRoot = rootElRef.current;
			const rootRect = fixedRoot?.isConnected ? fixedRoot.getBoundingClientRect() : null;
			const rootLeft = rootRect?.left ?? 0;
			const rootTop = rootRect?.top ?? 0;
			const live = liveAnchor?.isConnected ? liveAnchor.getBoundingClientRect() : null;
			const rawRect = live?.width && live.height
				? { left: live.left - rootLeft, top: live.top - rootTop, width: live.width, height: live.height }
				: originRect;
			const viewport = getPakkiPopupViewport(fixedRoot);
			const pos = computePakkiAnchoredPosition({
				minHeight: popupMinHeight,
				anchorRect: rawRect ?? { left: viewport.left + viewport.width / 2, top: viewport.top + viewport.height / 2, width: 0, height: 0 },
				viewport,
				width: content.offsetWidth,
				height: content.offsetHeight,
			});
			setPopupStyle(prev => prev.fixed && prev.left === pos.left && prev.top === pos.top
				&& prev.maxHeight === pos.maxHeight && prev.maxWidth === pos.maxWidth && prev.transformOrigin === pos.transformOrigin
				? prev : { ...pos, fixed: true });
			return;
		}
		if (!anchorElement) return;
		const fixed = getPakkiFixedContainer(anchorElement) != null;
		const anchorRect = anchorElement.getBoundingClientRect();
		const pos = computePakkiModalPopupPosition({
			anchorRect: {
				left: anchorRect.left,
				top: anchorRect.top,
				width: anchorElement.offsetWidth || anchorRect.width,
				height: anchorElement.offsetHeight || anchorRect.height,
			},
			contentSize: {
				width: content.offsetWidth,
				height: content.offsetHeight,
			},
			viewport: {
				innerWidth: window.visualViewport?.width ? Math.min(window.innerWidth, window.visualViewport.width) : window.innerWidth,
				innerHeight: window.visualViewport?.height ? Math.min(window.innerHeight, window.visualViewport.height) : window.innerHeight,
				scrollX: window.scrollX + (window.visualViewport?.offsetLeft ?? 0),
				scrollY: window.scrollY + (window.visualViewport?.offsetTop ?? 0),
			},
			anchor: { x: anchorX, y: anchorY },
			fixed,
			noOverlap,
		});
		setPopupStyle((prev) => (
			prev.left === pos.left
			&& prev.top === pos.top
			&& prev.transformOrigin === pos.transformOrigin
			&& prev.fixed === fixed
			&& prev.maxHeight === pos.maxHeight
				? prev
				: {
					left: pos.left,
					top: pos.top,
					transformOrigin: pos.transformOrigin,
					fixed,
					maxHeight: pos.maxHeight,
				}
		));
	}, [anchorElement, anchorX, anchorY, liveAnchor, mobilePopup, modalType, noOverlap, originRect, popupMinHeight]);
	alignPopupRef.current = alignPopup;

	useEffect(() => {
		if (isShown && anchorElement) {
			anchorElement.style.pointerEvents = 'none';
		}
		return () => {
			restoreAnchorPointerEvents(anchorElement);
		};
	}, [anchorElement, isShown, restoreAnchorPointerEvents]);

	useEffect(() => {
		if (isShown && !rendered) {
			setRendered(true);
		}
	}, [isShown, rendered]);

	useEffect(() => {
		if (!isShown || !rendered) {
			return undefined;
		}
		closeFiredRef.current = false;
		wasShownRef.current = true;
		onOpeningRef.current?.();

		if (!animated) {
			setEntered(true);
			setAnimatingOpen(false);
			onOpenedRef.current?.();
			return undefined;
		}

		// Mobile FAB composer launches compositor keyframes on frame 0 so iOS keyboard startup does not stall entry.
		if (mobileComposeEnter) {
			setEntered(true);
			setAnimatingOpen(true);
			const openTimer = window.setTimeout(() => {
				setAnimatingOpen(false);
				onOpenedRef.current?.();
			}, durationMs);
			return () => {
				window.clearTimeout(openTimer);
			};
		}

		setEntered(false);
		setAnimatingOpen(true);
		let openTimer: number | null = null;
		const cancelEnter = schedulePakkiEnterFrame(() => {
			setEntered(true);
			openTimer = window.setTimeout(() => {
				openTimer = null;
				setAnimatingOpen(false);
				onOpenedRef.current?.();
			}, durationMs);
		});
		return () => {
			cancelEnter();
			if (openTimer != null) {
				window.clearTimeout(openTimer);
				openTimer = null;
			}
		};
	}, [animated, durationMs, isShown, mobileComposeEnter, rendered]);

	useEffect(() => {
		if (isShown || !wasShownRef.current || (anchored && panelVisible)) {
			return;
		}

		const timer = window.setTimeout(() => {
			setRendered(false);
			setUseSendAnimation(false);
			if (!closeFiredRef.current) {
				closeFiredRef.current = true;
				onClosedRef.current?.();
			}
		}, anchored ? 0 : durationMs);

		return () => window.clearTimeout(timer);
	}, [anchored, durationMs, isShown, panelVisible]);

	useLayoutEffect(() => {
		if (!rendered || !isShown) return;
		alignPopup();

		const ro = typeof window.ResizeObserver === 'function' && contentElRef.current
			? new window.ResizeObserver(() => alignPopup())
			: null;
		if (ro && contentElRef.current) {
			ro.observe(contentElRef.current);
		}

		if (mobilePopup && liveAnchor?.isConnected) ro?.observe(liveAnchor);
		const stopFollowing = mobilePopup ? followPakkiPopupAnchor(liveAnchor, alignPopup) : null;
		window.addEventListener('resize', alignPopup, { passive: true });
		return () => {
			window.removeEventListener('resize', alignPopup);
			ro?.disconnect();
			stopFollowing?.();
		};
	}, [alignPopup, isShown, liveAnchor, mobilePopup, rendered]);

	useEffect(() => {
		if (!rendered || !isShown) return;

		const focusTarget = returnFocusTo ?? anchorElement ?? undefined;
		pendingOriginFocusRef.current = false;
		if (rootElRef.current) {
			releaseTrapRef.current?.();
			releaseTrapRef.current = acquirePakkiFocusTrap(rootElRef.current, {
				onBack: () => onEscRef.current?.(),
				returnFocusTo: focusTarget,
				escInInputs,
				isolate: !hasInteractionWithOtherFocusTrappedEls,
				coveredBy: portal && (docked || (modalType === 'dialog' && rootElRef.current.querySelector('[aria-modal="true"], [data-pakki-compose-dialog]')))
					? rootElRef.current : undefined,
			});
			const activeEl = window.document.activeElement;
			if (isTopPakkiFocusTrap(rootElRef.current) && (!activeEl || !rootElRef.current.contains(activeEl))) {
				rootElRef.current.focus({ preventScroll: true });
			}
		}

		if (lockScroll || mobilePopup || modalType === 'dialog' || modalType === 'drawer') {
			releaseScrollRef.current?.();
			releaseScrollRef.current = lockPakkiBodyScroll();
		}

		return () => {
			if (fromButton && focusTarget === dialogOrigin && dialogOrigin.classList.contains(styles.originInUse)) {
				pendingOriginFocusRef.current = true;
			}
			releaseTrapRef.current?.();
			releaseTrapRef.current = null;
			releaseScrollRef.current?.();
			releaseScrollRef.current = null;
		};
	}, [anchorElement, dialogOrigin, docked, escInInputs, fromButton, hasInteractionWithOtherFocusTrappedEls, isShown, lockScroll, mobilePopup, modalType, portal, rendered, returnFocusTo]);

	const handleContentMouseDown = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		if (ev.target === contentElRef.current) {
			ev.preventDefault();
			return;
		}
		contentClickingRef.current = true;
		const onUp = () => { contentClickingRef.current = false; };
		window.addEventListener('mouseup', onUp, { once: true });
	}, []);

	const handleBgMouseDown = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		ev.preventDefault();
		if (mobilePopup || !isTopPakkiFocusTrap(rootElRef.current)) return;
		consumeDismissPress(ev.nativeEvent, ['click']);
		onClick?.();
	}, [mobilePopup, onClick]);

	const handleBgClick = useCallback(() => {
		if (contentClickingRef.current || !isTopPakkiFocusTrap(rootElRef.current)) return;
		onClick?.();
	}, [onClick]);

	const handleContentSelfClick = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		if (ev.target !== ev.currentTarget) return;
		handleBgClick();
	}, [handleBgClick]);

	if (!rendered) {
		return null;
	}

	const isEnableBgTransparent = transparentBg && modalType === 'popup';
	const rootStyle: CSSProperties & { '--pakki-button-duration'?: string } = {
		'--pakki-button-duration': fromButton ? `${durationMs}ms` : undefined,
		zIndex,
		pointerEvents: isShown ? 'auto' : 'none',
	};
	const contentStyle: CSSProperties & { '--pakki-popup-max-width'?: string; '--pakki-popup-max-height'?: string } = modalType === 'popup'
		? { zIndex, left: `${popupStyle.left}px`, top: `${popupStyle.top}px`, transformOrigin: popupStyle.transformOrigin }
		: { zIndex };

	if (mobilePopup && popupStyle.maxWidth != null && popupStyle.maxHeight != null) {
		contentStyle['--pakki-popup-max-width'] = `${popupStyle.maxWidth}px`;
		contentStyle['--pakki-popup-max-height'] = `${popupStyle.maxHeight}px`;
	}

	const slotContent = renderContent
		? renderContent({ maxHeight: popupStyle.maxHeight, type: modalType })
		: children;

	const tree = h(PakkiInModalContext.Provider, { value: true },
		h('div', {
			ref: rootElRef,
			inert: !isShown,
			tabIndex: -1,
			'data-pakki-modal-type': modalType,
			className: cx(
				styles.modalRoot,
				anchored && styles.modalAnchored,
				modalType === 'drawer' && styles.modalDrawer,
				modalType === 'dialog' && styles.modalDialog,
				modalType === 'popup' && styles.modalPopup,
				mobilePopup && styles.mobilePopup,
				fromOrigin && !fromButton && styles.modalFromOrigin,
				fromButton && styles.modalFromButton,
				docked && styles.modalDocked,
				mobileComposeEnter && animatingOpen && isShown && styles.modalMobileEnter,
				fromOrigin && isShown && !entered && styles.modalMeasuring,
				animated && (animatingOpen || !isShown) && styles.modalAnimating,
				!sending && ((!entered && !anchored) || !isShown) && styles.modalHidden,
				sending && styles.modalSending,
			),
			style: rootStyle,
		},
		h('div', {
			'data-testid': 'bg',
			'data-test-is-transparent': String(isEnableBgTransparent),
			className: cx(
				'_modalBg',
				styles.modalBg,
				isEnableBgTransparent && styles.modalBgTransparent,
			),
			style: { zIndex },
			onClick: handleBgClick,
			onMouseDown: handleBgMouseDown,
			onContextMenu: (ev: ReactMouseEvent<HTMLDivElement>) => {
				ev.preventDefault();
				ev.stopPropagation();
			},
		}),
		h('div', {
			ref: contentElRef,
			className: cx(styles.modalContent, popupStyle.fixed && styles.modalContentFixed),
			style: contentStyle,
			onMouseDown: handleContentMouseDown,
			onClick: handleContentSelfClick,
		}, slotContent),
		),
	);

	if (portal && typeof window !== 'undefined' && window.document?.body) {
		return createPortal(tree, window.document.body);
	}
	return tree;
});
