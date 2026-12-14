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
import { PAKKI_EASING, shouldAnimatePakki } from '../core/pakki-motion.js';
import { pakkiI18n } from '../core/runtime.js';
import { isPakkiMobile } from '../core/viewport.js';
import { cx, h } from '../shell/h.js';
import { PakkiAvatar } from '../ui/PakkiAvatar.js';
import { PakkiSwitchButton } from '../ui/PakkiSwitch.js';
import { acquirePakkiFocusTrap, ownsPakkiFocus } from './overlay-stack.js';
import { usePakkiInModal } from './PakkiModal.js';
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
	parentMenu?: { title: string; back: () => void };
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

export function PakkiMenu(props: PakkiMenuProps): ReactNode {
	const {
		items,
		asDrawer = false,
		align,
		width,
		maxHeight,
		isTouchUsing: isTouchProp,
		debugDisablePredictionCone = false,
		debugShowPredictionCone = false,
		onClose,
		parentMenu,
		onNavigate,
	} = props;
	const isNesting = useContext(NestingMenuContext);
	const inModal = usePakkiInModal();
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const isTouchUsing = isTouchProp ?? isPakkiMobile(snapshot?.viewport);
	const preferClick = isTouchUsing || asDrawer;
	const isSubmenu = parentMenu != null;
	const animated = snapshot?.animation !== false && shouldAnimatePakki();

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
	const childElRef = useRef<HTMLDivElement | null>(null);
	const childShowingItemRef = useRef<PakkiMenuItem | null>(null);
	const childAnchorElRef = useRef<HTMLElement | null>(null);
	const childCloseTimerRef = useRef<number | null>(null);
	const returnPosition = useRef<{ top: number; index: number } | null>(null);

	const [activeSubmenu, setActiveSubmenu] = useState<{
		item: PakkiMenuParentItem | PakkiMenuRadioItem;
		anchorEl: HTMLElement;
		items: readonly PakkiMenuItemInput[];
	} | null>(null);
	const replacing = preferClick && activeSubmenu != null;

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
		const list = itemsElRef.current;
		if (preferClick && list) {
			returnPosition.current = { top: list.scrollTop, index: Array.from(list.children).indexOf(anchorEl) };
		}
		clearChildCloseTimer();
		childShowingItemRef.current = item;
		childAnchorElRef.current = anchorEl;
		setActiveSubmenu({ item, anchorEl, items: childItems });
	}, [clearChildCloseTimer, preferClick]);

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
		const update = (children: readonly PakkiMenuItemInput[]) => {
			if (childAnchorElRef.current === anchorEl) openSubmenuForItem(item, children, anchorEl);
		};
		void result.then((loaded) => {
			parentChildrenCache.set(item, loaded);
			update(loaded);
		}, (error: unknown) => {
			console.warn('[pakki] Failed to load submenu', error);
			update([{ type: 'label', text: pakkiI18n.ts.somethingHappened }]);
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

	const back = parentMenu?.back;
	useLayoutEffect(() => {
		const child = childElRef.current;
		const root = child ?? rootElRef.current;
		const onBack = child ? closeChild : back;
		if (!root || !onBack) return;
		return acquirePakkiFocusTrap(root, {
			onBack,
			isolate: false,
			returnFocusTo: child ? childAnchorElRef.current : null,
		});
	}, [activeSubmenu, back, closeChild]);

	const handleKeyDown = useCallback((ev: ReactKeyboardEvent<HTMLDivElement>) => {
		if (ev.nativeEvent.isComposing || ev.keyCode === 229 || ev.defaultPrevented) return;
		if (ev.key === 'Escape' && (isNesting || childElRef.current)) return;
		ev.stopPropagation();
		if (parentMenu && (ev.key === 'Escape' || ev.key === 'ArrowLeft')) {
			ev.preventDefault();
			parentMenu.back();
			return;
		}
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
	}, [close, focusRelative, isNesting, parentMenu]);

	useLayoutEffect(() => {
		if (isNesting || replacing || typeof window === 'undefined') return;
		const list = itemsElRef.current;
		const position = returnPosition.current;
		returnPosition.current = null;
		if (list && position) list.scrollTop = position.top;
		const trigger = position && list?.children.item(position.index);
		(trigger instanceof HTMLElement ? trigger : list)?.focus({ preventScroll: true });
		const motion = animated && (position || isSubmenu) ? list?.animate?.([
			{ opacity: 0.65, translate: position ? '-8px 0' : '8px 0' },
			{ opacity: 1, translate: '0 0' },
		], { duration: 160, easing: PAKKI_EASING.settle }) : undefined;

		const onDocumentFocusIn = (ev: FocusEvent) => {
			if (childElRef.current) return;
			const target = ev.target as Node | null;
			if (!itemsElRef.current || !target || !ownsPakkiFocus(itemsElRef.current)) return;
			if (!itemsElRef.current.contains(target)) {
				focusRelative(1);
			}
		};

		const onDocumentMouseDown = (ev: MouseEvent) => {
			const target = ev.target as Node | null;
			if (!target || !childElRef.current || !ownsPakkiFocus(childElRef.current)) return;
			if (childElRef.current.contains(target)) return;
			if (childAnchorElRef.current?.contains(target)) return;
			closeChild();
		};

		if (!inModal) window.document.addEventListener('focusin', onDocumentFocusIn);
		window.document.addEventListener('mousedown', onDocumentMouseDown);
		return () => {
			motion?.cancel();
			window.document.removeEventListener('focusin', onDocumentFocusIn);
			window.document.removeEventListener('mousedown', onDocumentMouseDown);
		};
	}, [animated, closeChild, focusRelative, inModal, isNesting, isSubmenu, replacing]);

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

	const handleItemMouseEnter = useCallback(() => {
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

	if (replacing) {
		return h(PakkiMenu, {
			...props,
			items: activeSubmenu.items,
			parentMenu: { title: activeSubmenu.item.text, back: closeChild },
		});
	}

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
			style: listStyle,
		},
		parentMenu && h('button', {
			type: 'button',
			role: 'menuitem',
			className: cx('_button', styles.menuItem, styles.menuBack),
			'aria-label': pakkiI18n.ts.goBack,
			onClick: parentMenu.back,
		},
		h('i', { className: cx('ti ti-chevron-left ti-fw', styles.menuItemIcon), 'aria-hidden': true }),
		h('span', { className: styles.menuItemTitle }, parentMenu.title),
		),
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
				return h('a', {
					key: `link-${idx}`,
					href: item.to,
					role: 'menuitem',
					tabIndex: 0,
					className: cx('_button', styles.menuItem),
					onMouseEnter: handleItemMouseEnter,
					onMouseLeave: clearChildCloseTimer,
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => {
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
				return h('a', {
					key: `a-${idx}`,
					href: item.href,
					target: item.target,
					rel: item.target === '_blank' ? 'noopener noreferrer' : undefined,
					download: item.download,
					role: 'menuitem',
					tabIndex: 0,
					className: cx('_button', styles.menuItem),
					onMouseEnter: handleItemMouseEnter,
					onMouseLeave: clearChildCloseTimer,
					onClick: () => close(true),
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
				return h('button', {
					key: `usr-${idx}`,
					type: 'button',
					role: 'menuitem',
					tabIndex: 0,
					className: cx('_button', styles.menuItem, item.active && styles.menuItemActive),
					onMouseEnter: handleItemMouseEnter,
					onMouseLeave: clearChildCloseTimer,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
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
				const toggle = () => {
					if (item.disabled) return;
					item.onChange(!item.checked);
					if (item.closeOnChange) close(true);
				};
				return h('button', {
					key: `sw-${idx}`,
					type: 'button',
					role: 'menuitemcheckbox',
					tabIndex: 0,
					disabled: item.disabled,
					'aria-checked': item.checked,
					className: cx('_button', styles.menuItem),
					onMouseEnter: handleItemMouseEnter,
					onMouseLeave: clearChildCloseTimer,
					onClick: toggle,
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
				const isOpen = activeSubmenu?.item === item;
				return h('button', {
					key: `rad-${idx}`,
					type: 'button',
					role: 'menuitem',
					tabIndex: 0,
					disabled: item.disabled,
					className: cx('_button', styles.menuItem, styles.menuItemRadio, isOpen && styles.menuItemActive),
					onMouseEnter: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						if (!preferClick && !item.disabled) handleRadioActivate(item, ev.currentTarget);
					},
					onMouseMove: handleParentMouseMove,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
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
				return h('button', {
					key: `ropt-${idx}`,
					type: 'button',
					role: 'menuitemradio',
					tabIndex: 0,
					'aria-checked': Boolean(item.active),
					className: cx('_button', styles.menuItem, item.active && styles.menuItemActive),
					onMouseEnter: handleItemMouseEnter,
					onMouseLeave: clearChildCloseTimer,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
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
				const isOpen = activeSubmenu?.item === item;
				return h('button', {
					key: `par-${idx}`,
					type: 'button',
					role: 'menuitem',
					tabIndex: 0,
					className: cx('_button', styles.menuItem, styles.menuItemParent, isOpen && styles.menuItemActive),
					onMouseEnter: (ev: ReactMouseEvent<HTMLButtonElement>) => {
						if (!preferClick) void handleParentActivate(item, ev.currentTarget);
					},
					onMouseMove: handleParentMouseMove,
					onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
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

			return h('button', {
				key: `btn-${idx}`,
				type: 'button',
				role: 'menuitem',
				tabIndex: 0,
				className: cx(
					'_button',
					styles.menuItem,
					item.danger && styles.menuItemDanger,
					item.active && styles.menuItemActive,
				),
				onMouseEnter: handleItemMouseEnter,
				onMouseLeave: clearChildCloseTimer,
				onClick: (ev: ReactMouseEvent<HTMLButtonElement>) => {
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
