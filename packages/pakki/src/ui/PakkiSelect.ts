/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	useCallback,
	useEffect,
	useEffectEvent,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';
import { cx, h } from '../shell/h.js';
import { usePakkiSnapshotField } from '../core/host-context.js';
import { isPakkiMobile } from '../core/viewport.js';
import { computePakkiAnchoredPosition } from '../overlays/overlay-position.js';
import { acquirePakkiFocusTrap, claimPakkiZIndex, isTopPakkiFocusTrap, lockPakkiBodyScroll } from '../overlays/overlay-stack.js';
import { followPakkiPopupAnchor, getPakkiPopupViewport } from '../overlays/popup-anchor.js';
import { useAnchoredPanel } from './use-anchored-panel.js';
import styles from './pakki-ui-form.module.scss';
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from 'react';

export type PakkiSelectOptionValue = string | number | null;

export type PakkiSelectOption<T extends PakkiSelectOptionValue = PakkiSelectOptionValue> = {
	type?: 'option';
	value: T;
	label: string;
	caption?: string;
};

export type PakkiSelectGroup<T extends PakkiSelectOptionValue = PakkiSelectOptionValue> = {
	type: 'group';
	label?: string;
	items: PakkiSelectOption<T>[];
};

export type PakkiSelectItem<T extends PakkiSelectOptionValue = PakkiSelectOptionValue> =
	| PakkiSelectOption<T>
	| PakkiSelectGroup<T>;

export function usePakkiSelect<T extends PakkiSelectOptionValue>(
	items: readonly PakkiSelectItem<T>[],
	initialValue?: T,
): {
	def: readonly PakkiSelectItem<T>[];
	value: T | undefined;
	setValue: (next: T) => void;
} {
	const [value, setValue] = useState<T | undefined>(initialValue);
	return {
		def: items,
		value,
		setValue,
	};
}

export type PakkiSelectProps<T extends PakkiSelectOptionValue = PakkiSelectOptionValue> = {
	items: readonly PakkiSelectItem<T>[];
	value: T | null | undefined;
	onChange?: (value: T) => void;
	required?: boolean;
	readonly?: boolean;
	disabled?: boolean;
	placeholder?: string;
	autofocus?: boolean;
	inline?: boolean;
	small?: boolean;
	large?: boolean;
	label?: ReactNode;
	prefix?: ReactNode;
	caption?: ReactNode;
	children?: ReactNode;
	className?: string;
	style?: CSSProperties;
	ariaLabel?: string;
};

function findLabel<T extends PakkiSelectOptionValue>(
	items: readonly PakkiSelectItem<T>[],
	value: T | null | undefined,
): string | null {
	for (const item of items) {
		if (item.type === 'group') {
			for (const child of item.items) {
				if (child.value === value) return child.label;
			}
		} else if (item.value === value) {
			return item.label;
		}
	}
	return null;
}

function uniformRowHeight(menu: HTMLElement): number {
	const first = menu.firstElementChild;
	if (!(first instanceof HTMLButtonElement)) return 0;
	// Groups and wrapped labels can have different heights. Only snap a uniform list.
	const row = first.offsetHeight;
	return menu.scrollHeight === row * menu.childElementCount + first.offsetTop * 2 ? row : 0;
}

function fitOptionRows(menu: HTMLElement, limit: number): number {
	if (menu.scrollHeight <= limit) return limit;
	const row = uniformRowHeight(menu);
	if (!row) return limit;
	const padding = menu.scrollHeight - row * menu.childElementCount;
	const count = Math.floor((limit - padding) / row);
	return count > 0 ? count * row + padding : limit;
}

function revealOption(menu: HTMLElement, option: HTMLElement): void {
	const { clientHeight, scrollTop } = menu;
	const { offsetTop, offsetHeight } = option;
	if (!clientHeight || !offsetHeight) return;
	if (offsetTop < scrollTop || offsetTop + offsetHeight > scrollTop + clientHeight) {
		const center = Math.max(0, offsetTop - (clientHeight - offsetHeight) / 2);
		const row = uniformRowHeight(menu);
		menu.scrollTop = row ? Math.round(center / row) * row : center;
	}
}

export function PakkiSelect<T extends PakkiSelectOptionValue = PakkiSelectOptionValue>({
	items,
	value,
	onChange,
	required,
	readonly,
	disabled,
	placeholder,
	autofocus,
	inline,
	small,
	large,
	label,
	prefix,
	caption,
	children,
	className,
	style,
	ariaLabel,
}: PakkiSelectProps<T>) {
	const viewport = usePakkiSnapshotField('viewport');
	const animation = usePakkiSnapshotField('animation');
	const isMobileViewport = isPakkiMobile(viewport);
	const listId = useId();

	const containerRef = useRef<HTMLDivElement | null>(null);
	const inputElRef = useRef<HTMLDivElement | null>(null);
	const prefixRef = useRef<HTMLDivElement | null>(null);
	const suffixRef = useRef<HTMLDivElement | null>(null);
	const backdropRef = useRef<HTMLDivElement | null>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);

	const [opening, setOpening] = useState(false);
	const [menuZIndex, setMenuZIndex] = useState<number>(() => claimPakkiZIndex('high'));
	const visible = useAnchoredPanel(menuRef, containerRef, opening, isMobileViewport && (animation ?? true));

	const currentText = useMemo(() => findLabel(items, value) ?? placeholder ?? '', [items, placeholder, value]);

	useEffect(() => {
		if (autofocus && containerRef.current) {
			containerRef.current.focus({ preventScroll: true });
		}
	}, [autofocus]);

	useEffect(() => {
		if (typeof window.ResizeObserver !== 'function') return;
		const observer = new window.ResizeObserver((entries) => {
			const inputEl = inputElRef.current;
			if (!inputEl) return;
			for (const entry of entries) {
				const width = entry.borderBoxSize?.[0]?.inlineSize
					?? entry.target.getBoundingClientRect().width;
				if (entry.target === prefixRef.current) {
					inputEl.style.paddingLeft = width > 0 ? `${width}px` : '';
				} else if (entry.target === suffixRef.current) {
					inputEl.style.paddingRight = width > 0 ? `${width}px` : '';
				}
			}
		});
		if (prefixRef.current) observer.observe(prefixRef.current);
		if (suffixRef.current) observer.observe(suffixRef.current);
		return () => observer.disconnect();
	}, [prefix]);

	const closeMenu = useCallback(() => setOpening(false), []);

	useLayoutEffect(() => {
		const anchor = containerRef.current;
		const menuEl = menuRef.current;
		if (!opening || !anchor || !menuEl) return;
		let lastWidth = 0;
		let lastHeight = 0;
		const align = () => {
			const anchorRect = anchor.getBoundingClientRect();
			// In WebKit, a translating ancestor can vary the rect width and retrigger the menu observer.
			const fieldWidth = anchor.offsetWidth;
			const viewport = getPakkiPopupViewport();
			const bounds = {
				anchorRect,
				viewport,
				width: isMobileViewport ? Math.min(420, Math.max(224, fieldWidth)) : Math.max(200, fieldWidth),
				minHeight: 0,
				gap: isMobileViewport ? 6 : 4,
				align: isMobileViewport ? 'center' : 'start',
			} as const;
			const { maxWidth, maxHeight } = computePakkiAnchoredPosition({ ...bounds, height: 0 });
			const width = Math.min(bounds.width, maxWidth);
			menuEl.style.width = `${width}px`;
			// Measure the full list after wrapping labels at the final width, independent of its current clip.
			const limit = isMobileViewport ? Math.min(maxHeight, 400, Math.max(3 * 44 + 16, viewport.height * 0.44)) : maxHeight;
			const heightLimit = fitOptionRows(menuEl, limit);
			const height = Math.min(menuEl.scrollHeight, heightLimit);
			const pos = computePakkiAnchoredPosition({ ...bounds, height });
			menuEl.style.maxHeight = `${heightLimit}px`;
			menuEl.style.left = `${pos.left}px`;
			menuEl.style.top = `${pos.top}px`;
			menuEl.style.transformOrigin = isMobileViewport ? pos.transformOrigin : '';
			if (width !== lastWidth || height !== lastHeight) {
				lastWidth = width;
				lastHeight = height;
				const active = window.document.activeElement;
				if (active instanceof HTMLElement && menuEl.contains(active)) revealOption(menuEl, active);
			}
		};
		// Layout animations translate the column after a resize without resizing the field again.
		const layout: HTMLElement[] = [];
		for (let el = anchor.parentElement; el; el = el.parentElement) {
			if (el.matches('main, [data-pakki-stage], [data-pakki-react-route], [data-pakki-split-content]')) layout.push(el);
		}
		let frame: number | undefined;
		const followLayout = () => {
			align();
			if (frame != null || !layout.some(el => el.getAnimations?.().some(motion =>
				motion.playState === 'running' && motion.playbackRate !== 0 && motion.effect?.getTiming().iterations !== Infinity,
			))) return;
			frame = window.requestAnimationFrame(() => {
				frame = undefined;
				followLayout();
			});
		};
		followLayout();
		const observer = typeof window.ResizeObserver === 'function' ? new window.ResizeObserver(() => {
			// The scroll container can finish resizing after the window changes orientation.
			anchor.scrollIntoView?.({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
			followLayout();
		}) : null;
		for (const el of layout) {
			observer?.observe(el);
			if (!el.matches('main, [data-pakki-split-content]')) continue;
			if (el.previousElementSibling) observer?.observe(el.previousElementSibling);
			if (el.nextElementSibling) observer?.observe(el.nextElementSibling);
		}
		observer?.observe(anchor);
		observer?.observe(menuEl);
		const stopFollowing = followPakkiPopupAnchor(anchor, align);
		return () => {
			if (frame != null) window.cancelAnimationFrame(frame);
			observer?.disconnect();
			stopFollowing();
		};
	}, [isMobileViewport, items, opening]);

	const handleKey = useEffectEvent((ev: globalThis.KeyboardEvent) => {
		const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
		if (buttons.length === 0) return;
		const currentIdx = buttons.indexOf(window.document.activeElement as HTMLButtonElement);
		if (ev.key === 'ArrowDown' || ev.key === 'j' || (ev.key === 'Tab' && !ev.shiftKey)) {
			ev.preventDefault();
			const nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % buttons.length;
			buttons[nextIdx]?.focus({ preventScroll: true });
		} else if (ev.key === 'ArrowUp' || ev.key === 'k' || (ev.key === 'Tab' && ev.shiftKey)) {
			ev.preventDefault();
			const prevIdx = currentIdx <= 0 ? buttons.length - 1 : currentIdx - 1;
			buttons[prevIdx]?.focus({ preventScroll: true });
		}
	});

	useLayoutEffect(() => {
		if (!opening || !visible || !backdropRef.current) return;
		const unlock = isMobileViewport ? lockPakkiBodyScroll() : null;
		const release = acquirePakkiFocusTrap(backdropRef.current, {
			onBack: closeMenu,
			onKeyDown: handleKey,
			returnFocusTo: containerRef.current,
		});
		return () => {
			unlock?.();
			release();
		};
	}, [closeMenu, opening, visible, isMobileViewport]);

	useLayoutEffect(() => {
		if (!opening) return;
		const menu = menuRef.current;
		const option = menu?.querySelector<HTMLButtonElement>('[aria-selected="true"]') ?? menu?.querySelector<HTMLButtonElement>('button:not(:disabled)');
		if (menu && option && isTopPakkiFocusTrap(backdropRef.current)) {
			option.focus({ preventScroll: true });
			revealOption(menu, option);
		}
	}, [opening]);

	const openMenu = useCallback(() => {
		if (opening || disabled || readonly) return;
		containerRef.current?.focus({ preventScroll: true });
		setMenuZIndex(claimPakkiZIndex('high'));
		setOpening(true);
	}, [disabled, opening, readonly]);

	const handleMouseDown = useCallback((ev: MouseEvent<HTMLDivElement>) => {
		ev.preventDefault();
		if (opening) {
			closeMenu();
		} else {
			openMenu();
		}
	}, [closeMenu, openMenu, opening]);

	const handleContainerKeyDown = useCallback((ev: KeyboardEvent<HTMLDivElement>) => {
		if (ev.key === ' ' || ev.key === 'Enter' || ev.key === 'ArrowDown') {
			ev.preventDefault();
			openMenu();
		}
	}, [openMenu]);

	const selectOption = useCallback((opt: PakkiSelectOption<T>) => {
		if (!opening) return;
		const alreadySelected = opt.value === value;
		closeMenu();
		if (!alreadySelected) {
			onChange?.(opt.value);
		}
	}, [closeMenu, onChange, opening, value]);

	const renderOption = (opt: PakkiSelectOption<T>, key: string) => {
		const isSelected = opt.value === value;
		return h('button', {
			key,
			type: 'button',
			role: 'option',
			'aria-selected': isSelected,
			'data-pakki-select-active': isSelected ? 'true' : undefined,
			className: cx('_button', styles.menuItem, isSelected && styles.menuItemActive),
			onClick: () => selectOption(opt),
		}, h('span', { className: styles.menuItemContent },
			h('span', { className: styles.menuItemText },
				h('div', { className: styles.menuItemTitle }, opt.label),
				opt.caption && h('div', { className: styles.menuItemCaption }, opt.caption),
			),
		));
	};

	const renderMenuNodes = (): ReactNode[] => {
		const nodes: ReactNode[] = [];
		items.forEach((item, idx) => {
			if (item.type === 'group') {
				if (idx > 0) {
					nodes.push(h('div', { key: `div-${idx}`, className: styles.menuDivider }));
				}
				if (item.label) {
					nodes.push(h('div', { key: `grp-${idx}`, className: styles.menuGroupLabel }, item.label));
				}
				item.items.forEach((opt, optIdx) => {
					nodes.push(renderOption(opt, `grp-${idx}-opt-${optIdx}`));
				});
			} else {
				nodes.push(renderOption(item, `opt-${idx}`));
			}
		});
		return nodes;
	};

	const menuPortal = visible && typeof window !== 'undefined' && window.document?.body
		? createPortal(
			h('div', {
				ref: backdropRef,
				inert: !opening,
				className: styles.menuBackdrop,
				style: { zIndex: menuZIndex },
				onPointerDown: (ev) => ev.stopPropagation(),
				onMouseDown: (ev: MouseEvent<HTMLDivElement>) => {
					ev.stopPropagation();
					if (ev.target === ev.currentTarget) {
						ev.preventDefault();
						if (!isMobileViewport) closeMenu();
					}
				},
				onClick: (ev: MouseEvent<HTMLDivElement>) => {
					ev.stopPropagation();
					if (ev.target === ev.currentTarget) closeMenu();
				},
			},
			h('div', {
				ref: menuRef,
				id: listId,
				role: 'listbox',
				inert: !opening,
				'aria-label': ariaLabel,
				className: cx(
					'_popup',
					'_shadow',
					styles.menuList,
					isMobileViewport && styles.menuMobile,
				),
			}, renderMenuNodes()),
			),
			window.document.body,
		)
		: null;

	return h('div', { className, style },
		h('div', {
			className: styles.fieldLabel,
			onClick: () => containerRef.current?.focus({ preventScroll: true }),
		}, label),
		h('div', {
			ref: containerRef,
			tabIndex: disabled ? -1 : 0,
			role: 'combobox',
			'aria-expanded': opening,
			'aria-controls': visible ? listId : undefined,
			'aria-haspopup': 'listbox',
			'aria-disabled': Boolean(disabled),
			'aria-label': ariaLabel,
			className: cx(
				styles.fieldWrap,
				styles.selectWrap,
				small && styles.fieldHeightSm,
				large && styles.fieldHeightLg,
				inline && styles.fieldWrapInline,
				disabled && styles.fieldWrapDisabled,
				opening && styles.fieldWrapFocused,
			),
			onMouseDown: handleMouseDown,
			onKeyDown: handleContainerKeyDown,
		},
		h('div', { ref: prefixRef, className: styles.fieldPrefix }, prefix),
		h('div', {
			ref: inputElRef,
			tabIndex: -1,
			className: cx(styles.fieldCore, styles.selectCore),
			'data-required': required ? 'true' : undefined,
			'data-readonly': readonly ? 'true' : undefined,
		},
		h('div', { className: styles.selectValueText }, currentText),
		children && h('div', { style: { display: 'none' } }, children),
		),
		h('div', { ref: suffixRef, className: styles.fieldSuffix },
			h('i', {
				className: cx(
					'ti ti-chevron-down',
					styles.selectChevron,
					opening && styles.selectChevronOpening,
				),
			}),
		),
		),
		h('div', {
			className: styles.fieldCaption,
			'data-pakki-caption': 'true',
		}, caption),
		menuPortal,
	);
}
