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
import type {
	CSSProperties,
	KeyboardEvent as ReactKeyboardEvent,
	MouseEvent as ReactMouseEvent,
	ReactNode,
} from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../core/host-context.js';
import {
	cancelPakkiWaapi,
	runPakkiWaapi,
	spawnPakkiTapRipple,
	usePakkiAnimated,
} from '../core/pakki-choreography.js';
import { usePakkiSlidingIndicator } from '../core/use-pakki-sliding-indicator.js';
import { pakkiI18n } from '../core/runtime.js';
import { cx, h } from '../shell/h.js';
import { PakkiAvatar } from '../ui/PakkiAvatar.js';
import { PakkiSwitchButton } from '../ui/PakkiSwitch.js';
import { PakkiEllipsis } from './PakkiSystemIcon.js';
import {
	computePakkiPredictionConePolygonWithY,
	computePakkiSubmenuPosition,
} from './overlay-position.js';
export type {
	PakkiMenuAction,
	PakkiMenuAnchorItem,
	PakkiMenuButtonItem,
	PakkiMenuComponentItem,
	PakkiMenuDividerItem,
	PakkiMenuItem,
	PakkiMenuItemInput,
	PakkiMenuLabelItem,
	PakkiMenuLinkItem,
	PakkiMenuParentItem,
	PakkiMenuPendingItem,
	PakkiMenuRadioItem,
	PakkiMenuRadioOptionItem,
	PakkiMenuRadioValue,
	PakkiMenuSwitchItem,
	PakkiMenuUserItem,
} from './pakki-menu-types.js';
import styles from './pakki-overlays.module.scss';
import type {
	PakkiMenuAction,
	PakkiMenuAnchorItem,
	PakkiMenuButtonItem,
	PakkiMenuComponentItem,
	PakkiMenuDividerItem,
	PakkiMenuItem,
	PakkiMenuItemInput,
	PakkiMenuLabelItem,
	PakkiMenuLinkItem,
	PakkiMenuParentItem,
	PakkiMenuPendingItem,
	PakkiMenuRadioItem,
	PakkiMenuRadioOptionItem,
	PakkiMenuRadioValue,
	PakkiMenuSwitchItem,
	PakkiMenuUserItem,
} from './pakki-menu-types.js';

export type PakkiMenuProps = {
	items: readonly PakkiMenuItemInput[];
	asDrawer?: boolean;
	align?: 'center' | 'left' | 'right' | string;
	width?: number;
	maxHeight?: number;
	isTouchUsing?: boolean;
	debugDisablePredictionCone?: boolean;
	debugShowPredictionCone?: boolean;
	onClose?: (actioned?: boolean) => void;
	onHide?: () => void;
	onOpenDrawerSubmenu?: (items: readonly PakkiMenuItemInput[], anchorEl: HTMLElement | null) => void;
	onNavigate?: (path: string) => void;
};

const NestingMenuContext = createContext(false);
const parentChildrenCache = new WeakMap<object, readonly PakkiMenuItemInput[]>();

function isPromiseLike(val: unknown): val is Promise<unknown> {
	return Boolean(val && typeof (val as Promise<unknown>).then === 'function');
}

function isFocusableMenuChild(el: Element): el is HTMLElement {
	if (!(el instanceof HTMLElement)) return false;
	const role = el.getAttribute('role');
	if (!role || !['menuitem', 'menuitemcheckbox', 'menuitemradio'].includes(role)) {
		return false;
	}
	if (el.getAttribute('tabindex') === '-1' || el.hasAttribute('disabled')) {
		return false;
	}
	return true;
}

type PakkiSubmenuProps = {
	anchorElement: HTMLElement;
	rootElement: HTMLElement;
	items: readonly PakkiMenuItemInput[];
	onClose: (actioned?: boolean) => void;
	onMouseEnter: () => void;
	onMouseLeave: () => void;
	onNavigate?: (path: string) => void;
	debugDisablePredictionCone?: boolean;
	debugShowPredictionCone?: boolean;
};

const PakkiSubmenu = forwardRef<HTMLDivElement, PakkiSubmenuProps>(({
	anchorElement,
	rootElement,
	items,
	onClose,
	onMouseEnter,
	onMouseLeave,
	onNavigate,
	debugDisablePredictionCone,
	debugShowPredictionCone,
}, ref): ReactNode => {
	const childElRef = useRef<HTMLDivElement | null>(null);
	const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

	useImperativeHandle(ref, () => childElRef.current as HTMLDivElement, []);

	const updatePos = useCallback(() => {
		if (!childElRef.current || typeof window === 'undefined') return;
		const anchorRect = anchorElement.getBoundingClientRect();
		const rootRect = rootElement.getBoundingClientRect();
		const subRect = childElRef.current.getBoundingClientRect();
		const next = computePakkiSubmenuPosition({
			anchorRect: {
				left: anchorRect.left,
				top: anchorRect.top,
				width: anchorRect.width,
				height: anchorRect.height,
			},
			rootRect: {
				left: rootRect.left,
				top: rootRect.top,
				width: rootRect.width,
				height: rootRect.height,
			},
			submenuSize: { width: subRect.width, height: subRect.height },
			viewport: { innerWidth: window.innerWidth, innerHeight: window.innerHeight },
			anchorOffsetWidth: anchorElement.offsetWidth,
		});
		setPos(next);
	}, [anchorElement, rootElement]);

	useLayoutEffect(() => {
		updatePos();
		const ro = typeof window.ResizeObserver === 'function' && childElRef.current
			? new window.ResizeObserver(updatePos)
			: null;
		if (ro && childElRef.current) {
			ro.observe(childElRef.current);
		}
		return () => ro?.disconnect();
	}, [updatePos]);

	return h('div', {
		ref: childElRef,
		className: styles.menuChildRoot,
		style: { left: `${pos.left}px`, top: `${pos.top}px` },
		onMouseEnter,
		onMouseLeave,
	},
	h(PakkiMenu, {
		items,
		onClose,
		onNavigate,
		debugDisablePredictionCone,
		debugShowPredictionCone,
	}),
	);
});

export function PakkiMenu({
	items,
	asDrawer = false,
	align,
	width,
	maxHeight,
	isTouchUsing: isTouchProp,
	debugDisablePredictionCone = false,
	debugShowPredictionCone = false,
	onClose,
	onHide,
	onOpenDrawerSubmenu,
	onNavigate,
}: PakkiMenuProps): ReactNode {
	const isNesting = useContext(NestingMenuContext);
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const animated = usePakkiAnimated(snapshot?.animation);
	const isTouchUsing = isTouchProp ?? (snapshot?.viewport === 'mobile');
	const preferClick = isTouchUsing || asDrawer;

	const [resolvedItems, setResolvedItems] = useState<PakkiMenuItem[]>(() =>
		items
			.filter((x): x is NonNullable<PakkiMenuItemInput> => x != null)
			.map((x) => (isPromiseLike(x) ? ({ type: 'pending' } as PakkiMenuPendingItem) : x)),
	);

	useEffect(() => {
		let cancelled = false;
		const nonNull = items.filter((x): x is NonNullable<PakkiMenuItemInput> => x != null);
		const initial = nonNull.map((x) => (isPromiseLike(x) ? ({ type: 'pending' } as PakkiMenuPendingItem) : x));
		setResolvedItems(initial);

		nonNull.forEach((raw, idx) => {
			if (!isPromiseLike(raw)) return;
			raw.then((val) => {
				if (cancelled) return;
				setResolvedItems((prev) => {
					const copy = prev.slice();
					if (val == null) {
						copy[idx] = { type: 'divider' };
					} else {
						copy[idx] = val;
					}
					return copy;
				});
			});
		});

		return () => {
			cancelled = true;
		};
	}, [items]);

	const rootElRef = useRef<HTMLDivElement | null>(null);
	const itemsElRef = useRef<HTMLDivElement | null>(null);
	const itemRefs = useRef<Map<string, HTMLElement>>(new Map());
	const [hoveredKey, setHoveredKey] = useState<string | null>(null);
	const childElRef = useRef<HTMLDivElement | null>(null);
	const childShowingItemRef = useRef<PakkiMenuItem | null>(null);
	const childAnchorElRef = useRef<HTMLElement | null>(null);
	const childCloseTimerRef = useRef<number | null>(null);

	const [activeSubmenu, setActiveSubmenu] = useState<{
		item: PakkiMenuItem;
		anchorEl: HTMLElement;
		items: readonly PakkiMenuItemInput[];
	} | null>(null);

	const [guardState, setGuardState] = useState<{
		enabled: boolean;
		top: number;
		polygon: string;
	}>({
		enabled: false,
		top: 0,
		polygon: 'polygon(0 0, 0 0, 0 0)',
	});

	const clearChildCloseTimer = useCallback(() => {
		if (childCloseTimerRef.current != null) {
			window.clearTimeout(childCloseTimerRef.current);
			childCloseTimerRef.current = null;
		}
	}, []);

	const closeChild = useCallback(() => {
		clearChildCloseTimer();
		childShowingItemRef.current = null;
		childAnchorElRef.current = null;
		setActiveSubmenu(null);
		setGuardState((prev) => (prev.enabled ? { enabled: false, top: 0, polygon: 'polygon(0 0, 0 0, 0 0)' } : prev));
	}, [clearChildCloseTimer]);

	const close = useCallback((actioned = false) => {
		closeChild();
		onClose?.(actioned);
	}, [closeChild, onClose]);

	const openSubmenuForItem = useCallback((
		item: PakkiMenuParentItem | PakkiMenuRadioItem,
		childItems: readonly PakkiMenuItemInput[],
		anchorEl: HTMLElement,
	) => {
		if (preferClick) {
			if (onOpenDrawerSubmenu) {
				onHide?.();
				onOpenDrawerSubmenu(childItems, anchorEl);
				return;
			}
		}
		clearChildCloseTimer();
		childShowingItemRef.current = item;
		childAnchorElRef.current = anchorEl;
		setActiveSubmenu({ item, anchorEl, items: childItems });
	}, [clearChildCloseTimer, onHide, onOpenDrawerSubmenu, preferClick]);

	const handleParentActivate = useCallback((item: PakkiMenuParentItem, anchorEl: HTMLElement) => {
		clearChildCloseTimer();
		if (childShowingItemRef.current === item && !preferClick) return;
		if (typeof item.children !== 'function') {
			openSubmenuForItem(item, item.children, anchorEl);
			return;
		}
		const cached = parentChildrenCache.get(item);
		if (cached) {
			openSubmenuForItem(item, cached, anchorEl);
			return;
		}
		const result = item.children();
		if (!isPromiseLike(result)) {
			parentChildrenCache.set(item, result);
			openSubmenuForItem(item, result, anchorEl);
			return;
		}
		openSubmenuForItem(item, [{ type: 'pending' } as PakkiMenuPendingItem], anchorEl);
		void result.then((loaded) => {
			parentChildrenCache.set(item, loaded);
			openSubmenuForItem(item, loaded, anchorEl);
		});
	}, [clearChildCloseTimer, openSubmenuForItem, preferClick]);

	const handleRadioActivate = useCallback((item: PakkiMenuRadioItem, anchorEl: HTMLElement) => {
		clearChildCloseTimer();
		const radioChildren: PakkiMenuRadioOptionItem[] = item.options.map((opt) => ({
			type: 'radioOption',
			text: opt.label,
			caption: opt.caption,
			active: item.value === opt.value,
			action: () => {
				item.onChange(opt.value);
			},
		}));
		openSubmenuForItem(item, radioChildren, anchorEl);
	}, [clearChildCloseTimer, openSubmenuForItem]);

	const focusRelative = useCallback((dir: -1 | 1) => {
		const container = itemsElRef.current;
		if (!container) return;
		const focusables = Array.from(container.children).filter(isFocusableMenuChild);
		if (focusables.length === 0) return;
		const activeEl = window.document.activeElement as HTMLElement | null;
		const idx = activeEl ? focusables.indexOf(activeEl) : -1;
		if (idx === -1) {
			const target = dir === 1 ? focusables[0] : focusables[focusables.length - 1];
			target?.focus({ preventScroll: true });
			return;
		}
		const nextIdx = (idx + dir + focusables.length) % focusables.length;
		focusables[nextIdx]?.focus({ preventScroll: true });
	}, []);

	const handleKeyDown = useCallback((ev: ReactKeyboardEvent<HTMLDivElement>) => {
		ev.stopPropagation();
		if (ev.key === 'Escape') {
			ev.preventDefault();
			close(false);
			return;
		}
		if (ev.key === 'ArrowUp' || ev.key === 'k' || (ev.key === 'Tab' && ev.shiftKey)) {
			ev.preventDefault();
			focusRelative(-1);
			return;
		}
		if (ev.key === 'ArrowDown' || ev.key === 'j' || (ev.key === 'Tab' && !ev.shiftKey)) {
			ev.preventDefault();
			focusRelative(1);
		}
	}, [close, focusRelative]);

	useEffect(() => {
		if (isNesting || typeof window === 'undefined') return;
		itemsElRef.current?.focus({ preventScroll: true });

		const onDocumentFocusIn = (ev: FocusEvent) => {
			if (childElRef.current) return;
			const target = ev.target as Node | null;
			if (!itemsElRef.current || !target) return;
			if (!itemsElRef.current.contains(target)) {
				focusRelative(1);
			}
		};

		const onDocumentMouseDown = (ev: MouseEvent) => {
			const target = ev.target as Node | null;
			if (!target) return;
			if (childElRef.current?.contains(target)) return;
			if (childAnchorElRef.current?.contains(target)) return;
			closeChild();
		};

		window.document.addEventListener('focusin', onDocumentFocusIn);
		window.document.addEventListener('mousedown', onDocumentMouseDown);
		return () => {
			window.document.removeEventListener('focusin', onDocumentFocusIn);
			window.document.removeEventListener('mousedown', onDocumentMouseDown);
		};
	}, [closeChild, focusRelative, isNesting]);

	useEffect(() => () => clearChildCloseTimer(), [clearChildCloseTimer]);

	const handleParentMouseMove = useCallback((ev: ReactMouseEvent<HTMLElement>) => {
		if (debugDisablePredictionCone || isTouchUsing) return;
		if (!childElRef.current || !itemsElRef.current) return;
		ev.stopPropagation();

		const itemBounding = ev.currentTarget.getBoundingClientRect();
		const rootBounding = itemsElRef.current.getBoundingClientRect();
		const childBounding = childElRef.current.getBoundingClientRect();

		const cone = computePakkiPredictionConePolygonWithY({
			clientX: ev.clientX,
			itemRect: {
				left: itemBounding.left,
				top: itemBounding.top,
				width: itemBounding.width,
				height: itemBounding.height,
			},
			rootRect: {
				left: rootBounding.left,
				top: rootBounding.top,
				width: rootBounding.width,
				height: rootBounding.height,
			},
			childRect: {
				left: childBounding.left,
				top: childBounding.top,
				width: childBounding.width,
				height: childBounding.height,
			},
		});

		setGuardState({
			enabled: true,
			top: itemsElRef.current.scrollTop,
			polygon: cone.polygon,
		});
	}, [debugDisablePredictionCone, isTouchUsing]);

	const hoverIndicator = usePakkiSlidingIndicator({
		containerRef: itemsElRef,
		itemRefs,
		activeKey: hoveredKey,
		axis: 'y',
		inset: { x: 8, y: 0 },
		impulseStrength: 0.14,
		layoutKey: resolvedItems.length,
		animated,
	});

	useLayoutEffect(() => {
		const container = itemsElRef.current;
		if (!animated || !container) return;
		const rows = Array.from(container.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]'));
		const anims: Animation[] = [];
		rows.forEach((row, idx) => {
			if (idx >= 8) return;
			const anim = runPakkiWaapi(row, [
				{ opacity: 0.01, transform: 'translate3d(0, -6px, 0) scale(0.985)' },
				{ opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
			], {
				duration: 190,
				delay: idx * 18,
				easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
			});
			if (anim) anims.push(anim);
		});
		return () => {
			for (const anim of anims) cancelPakkiWaapi(anim);
		};
	}, [animated]);

	const handleItemMouseEnter = useCallback((rowKey?: string) => {
		if (rowKey) {
			setHoveredKey(rowKey);
		}
		if (!activeSubmenu) return;
		clearChildCloseTimer();
		childCloseTimerRef.current = window.setTimeout(() => {
			closeChild();
		}, 300);
	}, [activeSubmenu, clearChildCloseTimer, closeChild]);

	const navigatePath = useCallback((to: string) => {
		if (onNavigate) {
			onNavigate(to);
		} else if (bridge) {
			bridge.actions.navigate(to);
		}
	}, [bridge, onNavigate]);

	const listStyle: CSSProperties = useMemo(() => ({
		width: width != null && !asDrawer ? `${width}px` : undefined,
		maxHeight: maxHeight != null ? `min(${maxHeight}px, calc(100dvh - 32px))` : 'calc(100dvh - 32px)',
	}), [asDrawer, maxHeight, width]);

	return h(NestingMenuContext.Provider, { value: true },
		h('div', {
			ref: rootElRef,
			role: 'menu',
			className: cx(
				styles.menuRoot,
				align === 'center' && styles.menuCenter,
				isTouchUsing && styles.menuBig,
				asDrawer && styles.menuAsDrawer,
				width != null && !asDrawer && styles.menuWidthSpecified,
			),
			onMouseLeave: () => setGuardState((prev) => ({ ...prev, enabled: false })),
			onMouseMove: () => setGuardState((prev) => ({ ...prev, enabled: false })),
			onKeyDown: handleKeyDown,
		},
		h('div', {
			ref: itemsElRef,
			tabIndex: 0,
			className: cx('_popup', '_shadow', styles.menuItems),
			'data-pakki-menu-pill': hoverIndicator.visible ? 'true' : undefined,
			style: listStyle,
			onMouseLeave: () => setHoveredKey(null),
			onBlur: (ev) => {
				const nextTarget = ev.relatedTarget as Node | null;
				if (!nextTarget || !itemsElRef.current?.contains(nextTarget)) {
					setHoveredKey(null);
				}
			},
		},
		h('div', {
			className: styles.menuHoverPill,
			'aria-hidden': true,
			style: hoverIndicator.style,
		}, h('span', {
			ref: hoverIndicator.impulseRef,
			className: styles.menuHoverPillFill,
		})),
		guardState.enabled && activeSubmenu && h('div', {
			className: cx(styles.menuGuard, debugShowPredictionCone && styles.menuGuardShow),
			style: {
				top: `${guardState.top}px`,
				clipPath: guardState.polygon,
			},
			onMouseMove: (ev: ReactMouseEvent<HTMLDivElement>) => ev.stopPropagation(),
		}),
		resolvedItems.length === 0 && h('span', { className: cx(styles.menuItem, styles.menuItemNone) }, pakkiI18n.ts.none),
		resolvedItems.map((item, idx) => {
			if (item.type === 'divider') {
				return h('div', { key: `div-${idx}`, role: 'separator', tabIndex: -1, className: styles.menuDivider });
			}
			if (item.type === 'label') {
				return h('div', {
					key: `lbl-${idx}`,
					role: 'menuitem',
					tabIndex: -1,
					className: styles.menuItemLabel,
				}, item.text);
			}
			if (item.type === 'pending') {
				return h('span', {
					key: `pend-${idx}`,
					role: 'menuitem',
					tabIndex: -1,
					className: cx(styles.menuItem, styles.menuItemPending),
				}, h(PakkiEllipsis));
			}
			if (item.type === 'component') {
				return h('div', { key: `comp-${idx}` }, item.render());
			}
			if (item.type === 'link') {
				const rowKey = `link-${idx}`;
				return h('a', {
					key: rowKey,
					ref: (el: HTMLAnchorElement | null) => {
						if (el) itemRefs.current.set(rowKey, el);
						else itemRefs.current.delete(rowKey);
					},
					href: item.to,
					role: 'menuitem',
					tabIndex: 0,
					className: cx('_button', styles.menuItem),
					onMouseEnter: () => handleItemMouseEnter(rowKey),
					onFocus: () => setHoveredKey(rowKey),
					onMouseLeave: clearChildCloseTimer,
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
						spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
						if (!ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey && ev.button === 0) {
							ev.preventDefault();
							navigatePath(item.to);
							close(true);
						}
					},
				},
				item.icon && h('i', { className: cx(item.icon, 'ti-fw', styles.menuItemIcon) }),
				item.avatar && h(PakkiAvatar, { user: item.avatar, className: styles.menuItemAvatar }),
				h('span', { className: styles.menuItemText },
					h('div', { className: styles.menuItemTitle }, item.text),
					item.caption && h('div', { className: styles.menuItemCaption }, item.caption),
				),
				item.indicate && h('span', { className: cx(styles.menuIndicate, '_blink') }),
				);
			}
			if (item.type === 'a') {
				const rowKey = `a-${idx}`;
				return h('a', {
					key: rowKey,
					ref: (el: HTMLAnchorElement | null) => {
						if (el) itemRefs.current.set(rowKey, el);
						else itemRefs.current.delete(rowKey);
					},
					href: item.href,
					target: item.target,
					rel: item.target === '_blank' ? 'noopener noreferrer' : undefined,
					download: item.download,
					role: 'menuitem',
					tabIndex: 0,
					className: cx('_button', styles.menuItem),
					onMouseEnter: () => handleItemMouseEnter(rowKey),
					onFocus: () => setHoveredKey(rowKey),
					onMouseLeave: clearChildCloseTimer,
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
						spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
						close(true);
					},
				},
				item.icon && h('i', { className: cx(item.icon, 'ti-fw', styles.menuItemIcon) }),
				h('span', { className: styles.menuItemText },
					h('div', { className: styles.menuItemTitle }, item.text),
					item.caption && h('div', { className: styles.menuItemCaption }, item.caption),
				),
				item.indicate && h('span', { className: cx(styles.menuIndicate, '_blink') }),
				);
			}
			if (item.type === 'user') {
				const rowKey = `usr-${idx}`;
				return h('button', {
					key: rowKey,
					ref: (el: HTMLButtonElement | null) => {
						if (el) itemRefs.current.set(rowKey, el);
						else itemRefs.current.delete(rowKey);
					},
					type: 'button',
					role: 'menuitem',
					tabIndex: 0,
					className: cx('_button', styles.menuItem, item.active && styles.menuItemActive),
					onMouseEnter: () => handleItemMouseEnter(rowKey),
					onFocus: () => setHoveredKey(rowKey),
					onMouseLeave: clearChildCloseTimer,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
						if (item.active) {
							close(false);
						} else {
							item.action(ev);
							close(true);
						}
					},
				},
				h(PakkiAvatar, { user: item.user, className: styles.menuItemAvatar }),
				h('span', { className: styles.menuItemText },
					h('div', { className: styles.menuItemTitle }, item.user.name || item.user.username),
				),
				item.indicate && h('span', { className: cx(styles.menuIndicate, '_blink') }),
				);
			}
			if (item.type === 'switch') {
				const rowKey = `sw-${idx}`;
				const toggle = () => {
					if (item.disabled) return;
					item.onChange(!item.checked);
				};
				return h('button', {
					key: rowKey,
					ref: (el: HTMLButtonElement | null) => {
						if (el) itemRefs.current.set(rowKey, el);
						else itemRefs.current.delete(rowKey);
					},
					type: 'button',
					role: 'menuitemcheckbox',
					tabIndex: 0,
					disabled: item.disabled,
					'aria-checked': item.checked,
					className: cx('_button', styles.menuItem),
					onMouseEnter: () => handleItemMouseEnter(rowKey),
					onFocus: () => setHoveredKey(rowKey),
					onMouseLeave: clearChildCloseTimer,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
						toggle();
					},
				},
				!item.icon && h(PakkiSwitchButton, { checked: item.checked, disabled: item.disabled, onToggle: toggle }),
				item.icon && h('i', { className: cx(item.icon, 'ti-fw', styles.menuItemIcon) }),
				h('span', { className: cx(styles.menuItemText, !item.icon && styles.menuSwitchText) },
					h('div', { className: styles.menuItemTitle }, item.text),
					item.caption && h('div', { className: styles.menuItemCaption }, item.caption),
				),
				item.icon && h('span', { className: styles.menuItemCaret },
					h(PakkiSwitchButton, { checked: item.checked, disabled: item.disabled, onToggle: toggle }),
				),
				);
			}
			if (item.type === 'radio') {
				const rowKey = `rad-${idx}`;
				const isOpen = activeSubmenu?.item === item;
				return h('button', {
					key: rowKey,
					ref: (el: HTMLButtonElement | null) => {
						if (el) itemRefs.current.set(rowKey, el);
						else itemRefs.current.delete(rowKey);
					},
					type: 'button',
					role: 'menuitem',
					tabIndex: 0,
					disabled: item.disabled,
					className: cx('_button', styles.menuItem, styles.menuItemRadio, isOpen && styles.menuItemActive),
					onMouseEnter: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						setHoveredKey(rowKey);
						if (!preferClick && !item.disabled) handleRadioActivate(item, ev.currentTarget);
					},
					onFocus: () => setHoveredKey(rowKey),
					onMouseMove: handleParentMouseMove,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
						if (preferClick && !item.disabled) handleRadioActivate(item, ev.currentTarget);
					},
					onKeyDown: (ev: ReactKeyboardEvent<HTMLButtonElement>) => {
						if (ev.key === 'Enter' && !item.disabled) {
							ev.preventDefault();
							handleRadioActivate(item, ev.currentTarget);
						}
					},
				},
				item.icon && h('i', { className: cx(item.icon, 'ti-fw', styles.menuItemIcon) }),
				h('span', { className: styles.menuItemText },
					h('div', { className: styles.menuItemTitle }, item.text),
					item.caption && h('div', { className: styles.menuItemCaption }, item.caption),
				),
				h('span', { className: styles.menuItemCaret }, h('i', { className: 'ti ti-chevron-right ti-fw' })),
				);
			}
			if (item.type === 'radioOption') {
				const rowKey = `ropt-${idx}`;
				return h('button', {
					key: rowKey,
					ref: (el: HTMLButtonElement | null) => {
						if (el) itemRefs.current.set(rowKey, el);
						else itemRefs.current.delete(rowKey);
					},
					type: 'button',
					role: 'menuitemradio',
					tabIndex: 0,
					'aria-checked': Boolean(item.active),
					className: cx('_button', styles.menuItem, item.active && styles.menuItemActive),
					onMouseEnter: () => handleItemMouseEnter(rowKey),
					onFocus: () => setHoveredKey(rowKey),
					onMouseLeave: clearChildCloseTimer,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
						item.action(ev);
						close(false);
					},
				},
				h('span', { className: cx(styles.menuRadioIcon, item.active && styles.menuRadioChecked) }),
				h('span', { className: styles.menuItemText },
					h('div', { className: styles.menuItemTitle }, item.text),
					item.caption && h('div', { className: styles.menuItemCaption }, item.caption),
				),
				);
			}
			if (item.type === 'parent') {
				const rowKey = `par-${idx}`;
				const isOpen = activeSubmenu?.item === item;
				return h('button', {
					key: rowKey,
					ref: (el: HTMLButtonElement | null) => {
						if (el) itemRefs.current.set(rowKey, el);
						else itemRefs.current.delete(rowKey);
					},
					type: 'button',
					role: 'menuitem',
					tabIndex: 0,
					className: cx('_button', styles.menuItem, styles.menuItemParent, isOpen && styles.menuItemActive),
					onMouseEnter: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						setHoveredKey(rowKey);
						if (!preferClick) void handleParentActivate(item, ev.currentTarget);
					},
					onFocus: () => setHoveredKey(rowKey),
					onMouseMove: handleParentMouseMove,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
						if (preferClick) void handleParentActivate(item, ev.currentTarget);
					},
					onKeyDown: (ev: ReactKeyboardEvent<HTMLButtonElement>) => {
						if (ev.key === 'Enter') {
							ev.preventDefault();
							void handleParentActivate(item, ev.currentTarget);
						}
					},
				},
				item.icon && h('i', { className: cx(item.icon, 'ti-fw', styles.menuItemIcon) }),
				h('span', { className: styles.menuItemText },
					h('div', { className: styles.menuItemTitle }, item.text),
					item.caption && h('div', { className: styles.menuItemCaption }, item.caption),
				),
				h('span', { className: styles.menuItemCaret }, h('i', { className: 'ti ti-chevron-right ti-fw' })),
				);
			}

			const rowKey = `btn-${idx}`;
			return h('button', {
				key: rowKey,
				ref: (el: HTMLButtonElement | null) => {
					if (el) itemRefs.current.set(rowKey, el);
					else itemRefs.current.delete(rowKey);
				},
				type: 'button',
				role: 'menuitem',
				tabIndex: 0,
				className: cx(
					'_button',
					styles.menuItem,
					item.danger && styles.menuItemDanger,
					item.active && styles.menuItemActive,
				),
				onMouseEnter: () => handleItemMouseEnter(rowKey),
				onFocus: () => setHoveredKey(rowKey),
				onMouseLeave: clearChildCloseTimer,
				onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
					spawnPakkiTapRipple(ev.currentTarget, ev, { animated });
					if (item.active) {
						close(false);
					} else {
						item.action(ev);
						close(true);
					}
				},
			},
			item.icon && h('i', { className: cx(item.icon, 'ti-fw', styles.menuItemIcon) }),
			item.avatar && h(PakkiAvatar, { user: item.avatar, className: styles.menuItemAvatar }),
			h('span', { className: styles.menuItemText },
				h('div', { className: styles.menuItemTitle }, item.text),
				item.caption && h('div', { className: styles.menuItemCaption }, item.caption),
			),
			item.indicate && h('span', { className: cx(styles.menuIndicate, '_blink') }),
			);
		}),
		),
		activeSubmenu && rootElRef.current && h(PakkiSubmenu, {
			ref: childElRef,
			anchorElement: activeSubmenu.anchorEl,
			rootElement: rootElRef.current,
			items: activeSubmenu.items,
			onClose: close,
			onMouseEnter: clearChildCloseTimer,
			onMouseLeave: handleItemMouseEnter,
			onNavigate: navigatePath,
			debugDisablePredictionCone,
			debugShowPredictionCone,
		}),
		),
	);
}
