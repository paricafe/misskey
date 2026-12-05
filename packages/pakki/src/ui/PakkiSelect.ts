/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from 'react';
import { createPortal } from 'react-dom';
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { cx, h } from '../shell/h.js';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import styles from './pakki-ui-form.module.scss';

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
	const snapshot = useOptionalPakkiSnapshot();
	const isMobileViewport = snapshot?.viewport === 'mobile';

	const containerRef = useRef<HTMLDivElement | null>(null);
	const inputElRef = useRef<HTMLDivElement | null>(null);
	const prefixRef = useRef<HTMLDivElement | null>(null);
	const suffixRef = useRef<HTMLDivElement | null>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);

	const [focused, setFocused] = useState(false);
	const [opening, setOpening] = useState(false);
	const [popupPos, setPopupPos] = useState<{ left: number; top: number; width: number }>({
		left: 0,
		top: 0,
		width: 200,
	});

	const currentText = useMemo(() => findLabel(items, value) ?? placeholder ?? '', [items, placeholder, value]);

	useEffect(() => {
		if (autofocus && containerRef.current) {
			containerRef.current.focus();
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

	const closeMenu = useCallback((returnFocus = false) => {
		setOpening(false);
		if (returnFocus) {
			window.requestAnimationFrame(() => {
				containerRef.current?.focus();
			});
		}
	}, []);

	const updatePopupPosition = useCallback(() => {
		const anchor = containerRef.current;
		if (!anchor) return;
		const rect = anchor.getBoundingClientRect();
		const menuEl = menuRef.current;
		const menuHeight = menuEl ? menuEl.getBoundingClientRect().height : 220;
		const width = Math.max(200, Math.round(rect.width));
		const margin = 12;
		const belowTop = rect.bottom + 4;
		const flipUp = belowTop + menuHeight > window.innerHeight - margin && rect.top - menuHeight - 4 >= margin;
		const top = flipUp ? Math.max(margin, rect.top - menuHeight - 4) : Math.min(belowTop, window.innerHeight - menuHeight - margin);
		const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
		setPopupPos({
			left: Math.round(left),
			top: Math.round(Math.max(margin, top)),
			width,
		});
	}, []);

	useLayoutEffect(() => {
		if (!opening || isMobileViewport) return;
		updatePopupPosition();
	}, [isMobileViewport, items, opening, updatePopupPosition]);

	useEffect(() => {
		if (!opening) return;
		const raf = window.requestAnimationFrame(() => {
			const activeBtn = menuRef.current?.querySelector<HTMLButtonElement>('button[data-pakki-select-active="true"]');
			const firstBtn = menuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
			(activeBtn ?? firstBtn)?.focus();
		});
		const onKeyDown = (ev: globalThis.KeyboardEvent) => {
			if (ev.key === 'Escape') {
				ev.preventDefault();
				ev.stopPropagation();
				closeMenu(true);
				return;
			}
			const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []);
			if (buttons.length === 0) return;
			const currentIdx = buttons.indexOf(window.document.activeElement as HTMLButtonElement);
			if (ev.key === 'ArrowDown' || ev.key === 'j' || (ev.key === 'Tab' && !ev.shiftKey)) {
				ev.preventDefault();
				const nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % buttons.length;
				buttons[nextIdx]?.focus();
			} else if (ev.key === 'ArrowUp' || ev.key === 'k' || (ev.key === 'Tab' && ev.shiftKey)) {
				ev.preventDefault();
				const prevIdx = currentIdx <= 0 ? buttons.length - 1 : currentIdx - 1;
				buttons[prevIdx]?.focus();
			}
		};
		window.addEventListener('keydown', onKeyDown, true);
		return () => {
			window.cancelAnimationFrame(raf);
			window.removeEventListener('keydown', onKeyDown, true);
		};
	}, [closeMenu, opening]);

	const openMenu = useCallback(() => {
		if (opening || disabled || readonly) return;
		containerRef.current?.focus();
		setOpening(true);
	}, [disabled, opening, readonly]);

	const handleMouseDown = useCallback((ev: MouseEvent<HTMLDivElement>) => {
		ev.preventDefault();
		if (opening) {
			closeMenu(true);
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
		const alreadySelected = opt.value === value;
		closeMenu(true);
		if (!alreadySelected) {
			onChange?.(opt.value);
		}
	}, [closeMenu, onChange, value]);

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

	const menuPortal = opening && typeof window !== 'undefined' && window.document?.body
		? createPortal(
			h('div', {
				className: cx(styles.menuBackdrop, isMobileViewport && styles.menuBackdropDrawer),
				onMouseDown: (ev: MouseEvent<HTMLDivElement>) => {
					if (ev.target === ev.currentTarget) {
						closeMenu(true);
					}
				},
			},
			h('div', {
				ref: menuRef,
				role: 'listbox',
				className: cx(
					'_popup',
					'_shadow',
					styles.menuList,
					!isMobileViewport && styles.menuPopup,
					isMobileViewport && styles.menuDrawerSheet,
				),
				style: isMobileViewport ? undefined : {
					left: `${popupPos.left}px`,
					top: `${popupPos.top}px`,
					width: `${popupPos.width}px`,
				},
			}, renderMenuNodes()),
			),
			window.document.body,
		)
		: null;

	return h('div', { className, style },
		h('div', {
			className: styles.fieldLabel,
			onClick: () => containerRef.current?.focus(),
		}, label),
		h('div', {
			ref: containerRef,
			tabIndex: disabled ? -1 : 0,
			role: 'combobox',
			'aria-expanded': opening,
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
				(focused || opening) && styles.fieldWrapFocused,
			),
			onFocus: () => setFocused(true),
			onBlur: () => setFocused(false),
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
