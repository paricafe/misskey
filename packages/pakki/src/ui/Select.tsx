/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { i18n } from '@/core/i18n.js';
import { claimZIndex, measureSafeContentBounds, registerDismissableLayer } from '@/motion/layers.js';
import { Presence } from '@/motion/presence.js';
import { cx } from '@/shell/h.js';
import { Icon } from '@/ui/Icon.js';
import styles from '@/ui/ui.module.scss';

export type SelectOption<T extends string = string> = {
	value: T;
	label: string;
	caption?: string;
	icon?: string;
	group?: string;
	disabled?: boolean;
};

export function Select<T extends string = string>({
	value,
	onChange,
	options,
	placeholder = i18n.ts.pleaseSelect,
	label,
	caption,
	searchable,
	disabled = false,
	className,
}: {
	value: T | null | undefined;
	onChange: (next: T) => void;
	options: readonly SelectOption<T>[];
	placeholder?: string;
	label?: ReactNode;
	caption?: ReactNode;
	searchable?: boolean;
	disabled?: boolean;
	className?: string;
}) {
	const id = useId();
	const triggerRef = useRef<HTMLButtonElement | null>(null);
	const menuRef = useRef<HTMLDivElement | null>(null);
	const [open, setOpen] = useState(false);
	const [zIndex, setZIndex] = useState(3_000_000);
	const [query, setQuery] = useState('');
	const [activeIndex, setActiveIndex] = useState(0);
	const [coords, setCoords] = useState({ left: 0, top: 0, width: 220, origin: 'top center' });

	const selectedOption = useMemo(() => options.find((o) => o.value === value), [options, value]);
	const allowSearch = searchable ?? options.length > 8;
	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		if (!q) return options;
		return options.filter((o) => o.label.toLowerCase().includes(q) || (o.caption?.toLowerCase().includes(q) ?? false));
	}, [options, query]);

	const reposition = useCallback(() => {
		const trigger = triggerRef.current;
		if (!trigger) return;
		const r = trigger.getBoundingClientRect();
		const bounds = measureSafeContentBounds(trigger, 8);
		const width = Math.max(180, Math.min(r.width, bounds.right - bounds.left));
		const measuredH = menuRef.current?.offsetHeight;
		const estH = measuredH && measuredH > 0 ? measuredH : Math.min(320, filtered.length * 36 + (allowSearch ? 52 : 16));
		const spaceBelow = bounds.bottom - r.bottom;
		const spaceAbove = r.top - bounds.top;
		const flipUp = spaceBelow < estH && spaceAbove > spaceBelow;
		const top = flipUp ? Math.max(bounds.top, r.top - estH - 6) : Math.max(bounds.top, Math.min(bounds.bottom - estH, r.bottom + 6));
		const left = Math.max(bounds.left, Math.min(r.left, bounds.right - width));
		setCoords({
			left,
			top,
			width,
			origin: flipUp ? 'bottom center' : 'top center',
		});
	}, [allowSearch, filtered.length]);

	const toggleOpen = () => {
		if (disabled) return;
		if (open) {
			setOpen(false);
			return;
		}
		setQuery('');
		const selIdx = Math.max(0, options.findIndex((o) => o.value === value));
		setActiveIndex(selIdx);
		setZIndex(claimZIndex('menu', triggerRef.current));
		setOpen(true);
	};

	useLayoutEffect(() => {
		if (!open) return;
		reposition();
	}, [open, reposition]);

	useEffect(() => {
		if (!open) return;
		const unreg = registerDismissableLayer(zIndex, () => setOpen(false));
		const onOutsideDown = (ev: PointerEvent) => {
			const target = ev.target as Node | null;
			if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
			setOpen(false);
		};
		window.document.addEventListener('pointerdown', onOutsideDown, true);
		window.addEventListener('resize', reposition);
		window.addEventListener('scroll', reposition, true);
		return () => {
			unreg();
			window.document.removeEventListener('pointerdown', onOutsideDown, true);
			window.removeEventListener('resize', reposition);
			window.removeEventListener('scroll', reposition, true);
		};
	}, [open, reposition, zIndex]);

	const pick = (opt: SelectOption<T>) => {
		if (opt.disabled) return;
		onChange(opt.value);
		setOpen(false);
		triggerRef.current?.focus();
	};

	return (
		<div className={cx(styles.fieldWrap, className)}>
			{label != null && <label htmlFor={id} className={styles.fieldLabel}>{label}</label>}
			<button
				ref={triggerRef}
				id={id}
				type="button"
				role="combobox"
				aria-expanded={open}
				aria-haspopup="listbox"
				disabled={disabled}
				className={styles.selectTrigger}
				onClick={toggleOpen}
				onKeyDown={(ev) => {
					if (!open && (ev.key === 'ArrowDown' || ev.key === 'Enter' || ev.key === ' ')) {
						ev.preventDefault();
						toggleOpen();
					} else if (open) {
						if (ev.key === 'ArrowDown') {
							ev.preventDefault();
							setActiveIndex((i) => Math.min(filtered.length - 1, i + 1));
						} else if (ev.key === 'ArrowUp') {
							ev.preventDefault();
							setActiveIndex((i) => Math.max(0, i - 1));
						} else if (ev.key === 'Enter' && filtered[activeIndex]) {
							ev.preventDefault();
							pick(filtered[activeIndex]);
						}
					}
				}}
			>
				<span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
					{selectedOption?.icon && <Icon name={selectedOption.icon} size={16} />}
					<span>{selectedOption?.label ?? placeholder}</span>
				</span>
				<Icon name="chevron-down" size={16} className={cx(styles.selectChevron, open && styles.selectChevronOpen)} />
			</button>
			{caption != null && <div className={styles.fieldCaption} data-pakki-caption="true">{caption}</div>}

			<Presence present={open} exitDurationMs={160}>
				{(stage) => createPortal(
					<div
						ref={menuRef}
						role="listbox"
						data-pakki-layer-z={zIndex}
						className={cx(styles.selectMenu, stage === 'entered' && styles.selectMenuEntered)}
						style={{
							left: `${coords.left}px`,
							top: `${coords.top}px`,
							width: `${coords.width}px`,
							zIndex,
							['--pakki-origin' as string]: coords.origin,
						}}
					>
						{allowSearch && (
							<div className={cx(styles.inputShell, styles.inputShellSm)}>
								<Icon name="search" size={14} className={styles.inputAffix} />
								<input
									className={styles.inputCore}
									value={query}
									placeholder={i18n.ts.filter}
									autoFocus
									onChange={(ev) => {
										setQuery(ev.target.value);
										setActiveIndex(0);
									}}
									onKeyDown={(ev) => {
										if (ev.key === 'ArrowDown') {
											ev.preventDefault();
											setActiveIndex((i) => Math.min(filtered.length - 1, i + 1));
										} else if (ev.key === 'ArrowUp') {
											ev.preventDefault();
											setActiveIndex((i) => Math.max(0, i - 1));
										} else if (ev.key === 'Enter' && filtered[activeIndex]) {
											ev.preventDefault();
											pick(filtered[activeIndex]);
										}
									}}
								/>
							</div>
						)}
						<div className={styles.selectList}>
							{filtered.map((opt, idx) => {
								const prevGroup = idx > 0 ? filtered[idx - 1].group : undefined;
								const showGroup = opt.group && opt.group !== prevGroup;
								const isSelected = opt.value === value;
								const isActive = idx === activeIndex;
								return (
									<div key={opt.value}>
										{showGroup && <div className={styles.selectGroupLabel}>{opt.group}</div>}
										<button
											type="button"
											role="option"
											aria-selected={isSelected}
											disabled={opt.disabled}
											className={cx(
												styles.selectOption,
												isSelected && styles.selectOptionSelected,
												isActive && styles.selectOptionActive,
											)}
											onMouseEnter={() => setActiveIndex(idx)}
											onClick={() => pick(opt)}
										>
											<span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
												{opt.icon && <Icon name={opt.icon} size={15} />}
												<span style={{ minWidth: 0 }}>
													<div>{opt.label}</div>
													{opt.caption && <div className={styles.fieldCaption}>{opt.caption}</div>}
												</span>
											</span>
											{isSelected && <Icon name="check" size={15} />}
										</button>
									</div>
								);
							})}
						</div>
					</div>,
					window.document.body,
				)}
			</Presence>
		</div>
	);
}

export const NativeSelectShim = memo(Select);
