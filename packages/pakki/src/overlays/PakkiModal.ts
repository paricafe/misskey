/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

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
import { schedulePakkiEnterFrame, shouldAnimatePakki } from '../core/pakki-motion.js';
import { cx, h } from '../shell/h.js';
import {
	computePakkiModalPopupPosition,
	getPakkiFixedContainer,
	resolvePakkiModalType,
} from './overlay-position.js';
import {
	acquirePakkiFocusTrap,
	claimPakkiZIndex,
	isEditableKeyboardTarget,
	isTopPakkiFocusTrap,
	lockPakkiBodyScroll,
} from './overlay-stack.js';
import styles from './pakki-overlays.module.scss';
import type { PakkiModalAnchor, PakkiModalPreferType, PakkiModalType } from './overlay-position.js';
import type { PakkiZPriority } from './overlay-stack.js';
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from 'react';

const PakkiInModalContext = createContext(false);

function getPakkiModalDurationMs(modalType: PakkiModalType, useSendAnimation = false): number {
	if (useSendAnimation) return 280;
	if (modalType === 'popup') return 160;
	if (modalType === 'drawer') return 240;
	return 220;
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
	preferType?: PakkiModalPreferType;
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

function defaultIsTouchUsing(): boolean {
	if (typeof window === 'undefined') return false;
	return Boolean(window.matchMedia?.('(pointer: coarse)')?.matches || ('ontouchstart' in window && navigator.maxTouchPoints > 0));
}

export const PakkiModal = forwardRef<PakkiModalHandle, PakkiModalProps>(({
	manualShowing = null,
	anchor = DEFAULT_MODAL_ANCHOR,
	anchorElement = null,
	preferType = 'auto',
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
	const animated = snapshot ? snapshot.animation : shouldAnimatePakki();
	const resolvedIsSmartphone = isSmartphoneProp ?? (snapshot ? snapshot.viewport === 'mobile' : (typeof window !== 'undefined' && window.innerWidth < 600));
	const resolvedIsTouch = isTouchUsingProp ?? (snapshot ? snapshot.viewport === 'mobile' : defaultIsTouchUsing());

	const modalType = useMemo<PakkiModalType>(() => resolvePakkiModalType(preferType, {
		menuStyle,
		isTouchUsing: resolvedIsTouch,
		isSmartphone: resolvedIsSmartphone,
		hasAnchor: anchorElement != null,
	}), [anchorElement, menuStyle, preferType, resolvedIsSmartphone, resolvedIsTouch]);

	const [internalShowing, setInternalShowing] = useState(manualShowing == null);
	const isShown = manualShowing != null ? manualShowing : internalShowing;

	const [rendered, setRendered] = useState(isShown);
	const [entered, setEntered] = useState(!animated);
	const [useSendAnimation, setUseSendAnimation] = useState(false);

	const [zIndex] = useState(() => claimPakkiZIndex(zPriority));
	const [popupStyle, setPopupStyle] = useState<{
		left: number;
		top: number;
		transformOrigin: string;
		fixed: boolean;
		maxHeight: number | undefined;
	}>(() => ({
		left: 0,
		top: 0,
		transformOrigin: 'center center',
		fixed: modalType === 'drawer',
		maxHeight: modalType === 'drawer' && typeof window !== 'undefined' ? window.innerHeight / 1.5 : undefined,
	}));

	const rootElRef = useRef<HTMLDivElement | null>(null);
	const contentElRef = useRef<HTMLDivElement | null>(null);
	const contentClickingRef = useRef(false);
	const bgMouseDownHandledRef = useRef(false);
	const releaseTrapRef = useRef<(() => void) | null>(null);
	const releaseScrollRef = useRef<(() => void) | null>(null);
	const wasShownRef = useRef(false);
	const closeFiredRef = useRef(false);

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

	const anchorX = anchor.x;
	const anchorY = anchor.y;

	const alignPopup = useCallback(() => {
		if (modalType === 'drawer') {
			const nextMaxHeight = typeof window !== 'undefined' ? window.innerHeight / 1.5 : undefined;
			setPopupStyle((prev) => (prev.fixed && prev.maxHeight === nextMaxHeight
				? prev
				: { ...prev, fixed: true, maxHeight: nextMaxHeight }
			));
			return;
		}
		if (modalType === 'dialog' || !anchorElement || !contentElRef.current || typeof window === 'undefined') {
			return;
		}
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
				width: contentElRef.current.offsetWidth,
				height: contentElRef.current.offsetHeight,
			},
			viewport: {
				innerWidth: window.innerWidth,
				innerHeight: window.innerHeight,
				scrollX: window.scrollX,
				scrollY: window.scrollY,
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
	}, [anchorElement, anchorX, anchorY, modalType, noOverlap]);

	useEffect(() => {
		if (isShown && anchorElement) {
			anchorElement.style.pointerEvents = 'none';
		}
		return () => {
			restoreAnchorPointerEvents(anchorElement);
		};
	}, [anchorElement, isShown, restoreAnchorPointerEvents]);

	useEffect(() => {
		if (!isShown) {
			return;
		}
		setRendered(true);
		closeFiredRef.current = false;
		wasShownRef.current = true;
		onOpeningRef.current?.();

		if (!animated) {
			setEntered(true);
		} else {
			setEntered(false);
			const cancelEnter = schedulePakkiEnterFrame(() => {
				setEntered(true);
			});
			const openMs = getPakkiModalDurationMs(modalType);
			const openTimer = window.setTimeout(() => {
				onOpenedRef.current?.();
			}, openMs);
			return () => {
				cancelEnter();
				window.clearTimeout(openTimer);
			};
		}

		onOpenedRef.current?.();
		return undefined;
	}, [animated, isShown, modalType]);

	useEffect(() => {
		if (isShown || !wasShownRef.current) {
			return;
		}
		const durationMs = !animated ? 0 : getPakkiModalDurationMs(modalType, useSendAnimation);

		const timer = window.setTimeout(() => {
			setRendered(false);
			setUseSendAnimation(false);
			if (!closeFiredRef.current) {
				closeFiredRef.current = true;
				onClosedRef.current?.();
			}
		}, durationMs);

		return () => window.clearTimeout(timer);
	}, [animated, isShown, modalType, useSendAnimation]);

	useLayoutEffect(() => {
		if (!rendered || !isShown) return;
		alignPopup();

		const ro = typeof window.ResizeObserver === 'function' && contentElRef.current
			? new window.ResizeObserver(() => alignPopup())
			: null;
		if (ro && contentElRef.current) {
			ro.observe(contentElRef.current);
		}

		return () => {
			ro?.disconnect();
		};
	}, [alignPopup, isShown, rendered]);

	useEffect(() => {
		if (!rendered || !isShown) return;

		if (rootElRef.current) {
			releaseTrapRef.current?.();
			releaseTrapRef.current = acquirePakkiFocusTrap(rootElRef.current, {
				returnFocusTo: returnFocusTo ?? anchorElement,
				hasInteractionWithOtherFocusTrappedEls,
			});
			const activeEl = window.document.activeElement;
			if (!activeEl || !rootElRef.current.contains(activeEl)) {
				rootElRef.current.focus({ preventScroll: true });
			}
		}

		if (lockScroll || modalType === 'dialog' || modalType === 'drawer') {
			releaseScrollRef.current?.();
			releaseScrollRef.current = lockPakkiBodyScroll();
		}

		return () => {
			releaseTrapRef.current?.();
			releaseTrapRef.current = null;
			releaseScrollRef.current?.();
			releaseScrollRef.current = null;
		};
	}, [anchorElement, hasInteractionWithOtherFocusTrappedEls, isShown, lockScroll, modalType, rendered, returnFocusTo]);

	useEffect(() => {
		if (!isShown || typeof window === 'undefined') return;
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key !== 'Escape') return;
			if (!isTopPakkiFocusTrap(rootElRef.current)) return;
			if (!escInInputs && isEditableKeyboardTarget(ev.target)) return;
			onEscRef.current?.();
		};
		window.document.addEventListener('keydown', onKeyDown);
		return () => window.document.removeEventListener('keydown', onKeyDown);
	}, [escInInputs, isShown]);

	const handleContentMouseDown = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		if (ev.target === contentElRef.current) {
			ev.preventDefault();
			return;
		}
		contentClickingRef.current = true;
		const onUp = () => {
			window.setTimeout(() => {
				contentClickingRef.current = false;
			}, 100);
		};
		window.addEventListener('mouseup', onUp, { once: true });
	}, []);

	const handleBgMouseDown = useCallback((ev: ReactMouseEvent<HTMLDivElement>) => {
		if (contentClickingRef.current) return;
		ev.preventDefault();
		bgMouseDownHandledRef.current = true;
		window.setTimeout(() => {
			bgMouseDownHandledRef.current = false;
		}, 0);
		onClick?.();
	}, [onClick]);

	const handleBgClick = useCallback(() => {
		if (bgMouseDownHandledRef.current) {
			bgMouseDownHandledRef.current = false;
			return;
		}
		if (contentClickingRef.current) return;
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
	const rootStyle: CSSProperties = {
		zIndex,
		pointerEvents: isShown ? 'auto' : 'none',
	};
	const contentStyle: CSSProperties = modalType === 'popup'
		? { zIndex, left: `${popupStyle.left}px`, top: `${popupStyle.top}px`, transformOrigin: popupStyle.transformOrigin }
		: { zIndex };

	const slotContent = renderContent
		? renderContent({ maxHeight: popupStyle.maxHeight, type: modalType })
		: children;

	const tree = h(PakkiInModalContext.Provider, { value: true },
		h('div', {
			ref: rootElRef,
			tabIndex: -1,
			'data-pakki-modal-type': modalType,
			className: cx(
				styles.modalRoot,
				modalType === 'drawer' && styles.modalDrawer,
				modalType === 'dialog' && styles.modalDialog,
				modalType === 'popup' && styles.modalPopup,
				(!entered || !isShown) && styles.modalHidden,
				useSendAnimation && !isShown && styles.modalSending,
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
