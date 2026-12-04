/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { i18n, tr } from '@/core/i18n.js';
import {
	closeContextMenu,
	closeDialog,
	dismissToast,
	useOverlaySnapshot,
	type ContextMenuItem,
} from '@/core/overlay.js';
import styles from '@/modals/modals.module.scss';
import polish from '@/modals/overlay-polish.module.scss';
import { claimZIndex, measureSafeContentBounds, registerDismissableLayer } from '@/motion/layers.js';
import { Presence } from '@/motion/presence.js';
import { hapticTick } from '@/motion/spring.js';
import { cx } from '@/shell/h.js';
import { AuthDialogHost, Button, Icon, ImageCropModalHost, Input, Modal, SystemIcon, normalizeIconSlug } from '@/ui/index.js';

function MenuItemsPanel({
	items,
	focusedIndex,
	onHoverIndex,
	onOpenSubmenu,
	onCloseAll,
}: {
	items: ContextMenuItem[];
	focusedIndex: number;
	onHoverIndex?: (idx: number, el: HTMLElement | null) => void;
	onOpenSubmenu?: (subItems: ContextMenuItem[], anchorEl: HTMLElement) => void;
	onCloseAll: () => void;
}) {
	return (
		<>
			{items.map((item, idx) => {
				if (item.type === 'divider') {
					return <div key={`d-${idx}`} className={styles.menuDivider} />;
				}
				if (item.type === 'label') {
					return <div key={`l-${idx}`} className={styles.menuLabel}>{item.text}</div>;
				}
				if (item.type === 'switch') {
					const isOn = item.checked;
					return (
						<button
							key={`s-${idx}-${item.text}`}
							type="button"
							role="menuitemcheckbox"
							aria-checked={isOn}
							className={cx(styles.menuItem, focusedIndex === idx && polish.menuItemFocused)}
							onMouseEnter={(ev) => onHoverIndex?.(idx, ev.currentTarget)}
							onClick={() => {
								hapticTick('tap');
								void Promise.resolve(item.action(!isOn));
							}}
						>
							<span className={polish.menuItemRow}>
								<span className={polish.menuItemMain}>
									{item.icon && <Icon name={normalizeIconSlug(item.icon)} size={16} />}
									<span>{item.text}</span>
								</span>
								<span className={cx(polish.menuSwitchPill, isOn && polish.menuSwitchPillOn)} aria-hidden="true">
									<span className={polish.menuSwitchThumb} />
								</span>
							</span>
						</button>
					);
				}
				const hasSub = Boolean(item.children && item.children.length > 0);
				return (
					<button
						key={`b-${idx}-${item.text}`}
						type="button"
						role="menuitem"
						aria-haspopup={hasSub ? 'menu' : undefined}
						className={cx(
							styles.menuItem,
							item.danger && styles.menuItemDanger,
							focusedIndex === idx && polish.menuItemFocused,
						)}
						onMouseEnter={(ev) => {
							onHoverIndex?.(idx, ev.currentTarget);
							if (hasSub && item.children) {
								onOpenSubmenu?.(item.children, ev.currentTarget);
							}
						}}
						onClick={() => {
							if (hasSub && item.children) return;
							onCloseAll();
							void Promise.resolve(item.action?.());
						}}
					>
						<span className={polish.menuItemRow}>
							<span className={polish.menuItemMain}>
								{item.icon && <Icon name={normalizeIconSlug(item.icon)} size={16} />}
								<span>{item.text}</span>
							</span>
							{hasSub && <Icon name="chevron-right" size={14} />}
						</span>
					</button>
				);
			})}
		</>
	);
}

const ContextMenuLayer = memo(({
	x,
	y,
	items,
	entered,
	open,
}: {
	x: number;
	y: number;
	items: ContextMenuItem[];
	entered: boolean;
	open: boolean;
}) => {
	const menuRef = useRef<HTMLDivElement | null>(null);
	const subRef = useRef<HTMLDivElement | null>(null);
	const zIndex = useMemo(() => claimZIndex('menu'), []);
	const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });
	const [focusedIndex, setFocusedIndex] = useState(-1);
	const [submenu, setSubmenu] = useState<{ items: ContextMenuItem[]; left: number; top: number } | null>(null);

	const interactiveIndices = useMemo(() => (
		items
			.map((it, idx) => (it.type === 'divider' || it.type === 'label' ? -1 : idx))
			.filter((idx) => idx >= 0)
	), [items]);

	useEffect(() => {
		if (!open) return;
		return registerDismissableLayer(zIndex, closeContextMenu);
	}, [open, zIndex]);

	useLayoutEffect(() => {
		const el = menuRef.current;
		if (!el) return;
		const bounds = measureSafeContentBounds(null, 8);
		const rect = el.getBoundingClientRect();
		const w = rect.width || 224;
		const h = rect.height || 200;
		const nextLeft = x + w > bounds.right
			? Math.max(bounds.left, x - w)
			: Math.max(bounds.left, x);
		const nextTop = y + h > bounds.bottom
			? Math.max(bounds.top, y - h)
			: Math.max(bounds.top, y);
		setPos({ left: nextLeft, top: nextTop });
	}, [items, x, y]);

	const openSubmenu = useCallback((subItems: ContextMenuItem[], anchorEl: HTMLElement) => {
		const anchorRect = anchorEl.getBoundingClientRect();
		const bounds = measureSafeContentBounds(null, 8);
		const estW = 210;
		const estH = Math.min(340, subItems.length * 36 + 16);
		const left = anchorRect.right + estW + 6 <= bounds.right
			? anchorRect.right + 4
			: Math.max(bounds.left, anchorRect.left - estW - 4);
		const top = Math.max(bounds.top, Math.min(bounds.bottom - estH, anchorRect.top));
		setSubmenu({ items: subItems, left, top });
	}, []);

	useLayoutEffect(() => {
		if (!submenu || !subRef.current) return;
		const rect = subRef.current.getBoundingClientRect();
		const bounds = measureSafeContentBounds(null, 8);
		if (rect.bottom > bounds.bottom || rect.right > bounds.right) {
			setSubmenu((prev) => {
				if (!prev) return null;
				return {
					...prev,
					left: Math.max(bounds.left, Math.min(bounds.right - rect.width, prev.left)),
					top: Math.max(bounds.top, Math.min(bounds.bottom - rect.height, prev.top)),
				};
			});
		}
	}, [submenu]);

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (ev: KeyboardEvent) => {
			if (interactiveIndices.length === 0) return;
			if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
				ev.preventDefault();
				const curPos = interactiveIndices.indexOf(focusedIndex);
				const step = ev.key === 'ArrowDown' ? 1 : -1;
				const nextPos = curPos < 0
					? (step > 0 ? 0 : interactiveIndices.length - 1)
					: (curPos + step + interactiveIndices.length) % interactiveIndices.length;
				setFocusedIndex(interactiveIndices[nextPos]);
				setSubmenu(null);
			} else if (ev.key === 'Enter' || ev.key === ' ') {
				const target = items[focusedIndex];
				if (!target || target.type === 'divider' || target.type === 'label') return;
				ev.preventDefault();
				if (target.type === 'switch') {
					void Promise.resolve(target.action(!target.checked));
				} else if (target.children && target.children.length > 0 && menuRef.current) {
					const btns = menuRef.current.querySelectorAll('button');
					const btnEl = btns[interactiveIndices.indexOf(focusedIndex)] as HTMLElement | undefined;
					if (btnEl) openSubmenu(target.children, btnEl);
				} else {
					closeContextMenu();
					void Promise.resolve(target.action?.());
				}
			} else if (ev.key === 'ArrowRight') {
				const target = items[focusedIndex];
				if (target && (target.type == null || target.type === 'button') && target.children && target.children.length > 0 && menuRef.current) {
					const btns = menuRef.current.querySelectorAll('button');
					const btnEl = btns[interactiveIndices.indexOf(focusedIndex)] as HTMLElement | undefined;
					if (btnEl) {
						ev.preventDefault();
						openSubmenu(target.children, btnEl);
					}
				}
			} else if (ev.key === 'ArrowLeft' && submenu) {
				ev.preventDefault();
				setSubmenu(null);
			}
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [focusedIndex, interactiveIndices, items, open, openSubmenu, submenu]);

	return (
		<div
			className={styles.menuBackdrop}
			data-pakki-layer-z={zIndex}
			style={{ zIndex, pointerEvents: open ? undefined : 'none' }}
			onPointerDown={(ev) => {
				if (ev.target === ev.currentTarget) closeContextMenu();
			}}
			onContextMenu={(ev) => {
				ev.preventDefault();
				closeContextMenu();
			}}
		>
			<div
				ref={menuRef}
				className={cx(styles.menu, entered && styles.menuEntered)}
				role="menu"
				style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
				onPointerDown={(ev) => ev.stopPropagation()}
				onClick={(ev) => ev.stopPropagation()}
			>
				<MenuItemsPanel
					items={items}
					focusedIndex={focusedIndex}
					onHoverIndex={(idx, el) => {
						setFocusedIndex(idx);
						const hovered = items[idx];
						if (!hovered || !('children' in hovered) || !hovered.children || hovered.children.length === 0) {
							setSubmenu(null);
						} else if (el) {
							openSubmenu(hovered.children, el);
						}
					}}
					onOpenSubmenu={openSubmenu}
					onCloseAll={closeContextMenu}
				/>
			</div>
			{submenu && (
				<div
					ref={subRef}
					className={polish.menuSubPanel}
					role="menu"
					style={{ left: `${submenu.left}px`, top: `${submenu.top}px`, zIndex: zIndex + 2 }}
					onPointerDown={(ev) => ev.stopPropagation()}
					onClick={(ev) => ev.stopPropagation()}
				>
					<MenuItemsPanel
						items={submenu.items}
						focusedIndex={-1}
						onCloseAll={closeContextMenu}
					/>
				</div>
			)}
		</div>
	);
});

export const OverlayPortals = memo(() => {
	const { modals, toasts } = useOverlaySnapshot();
	const dialog = modals.dialog;
	const contextMenu = modals.contextMenu;
	const [promptValue, setPromptValue] = useState('');
	const lastMenuRef = useRef<{ x: number; y: number; items: ContextMenuItem[] } | null>(null);

	if (contextMenu) {
		lastMenuRef.current = contextMenu;
	}

	useEffect(() => {
		if (dialog?.kind === 'prompt') {
			setPromptValue(dialog.defaultValue ?? '');
		}
	}, [dialog]);

	const dialogKind = dialog?.kind === 'confirm'
		? 'question'
		: dialog?.kind === 'prompt'
			? 'question'
			: dialog?.type === 'error'
				? 'error'
				: dialog?.type === 'warning'
					? 'warn'
					: 'info';

	const menuSnapshot = contextMenu ?? lastMenuRef.current;

	return (
		<>
			<Modal
				open={Boolean(dialog)}
				tier="dialog"
				width={420}
				preferSheet={false}
				title={dialog?.title ?? (dialog?.kind === 'confirm' ? tr(i18n.ts.confirm, 'Confirm') : undefined)}
				onClose={() => {
					if (!dialog) return;
					closeDialog(dialog.kind === 'prompt' ? null : dialog.kind === 'confirm' ? false : true);
				}}
				footer={dialog && (
					<>
						{(dialog.kind === 'confirm' || dialog.kind === 'prompt') && (
							<Button onClick={() => closeDialog(dialog.kind === 'prompt' ? null : false)}>
								{i18n.ts.cancel}
							</Button>
						)}
						<Button
							variant="primary"
							onClick={() => closeDialog(dialog.kind === 'prompt' ? promptValue : true)}
						>
							{i18n.ts.ok}
						</Button>
					</>
				)}
			>
				{dialog && (
					<div className={polish.dialogRow}>
						<SystemIcon kind={dialogKind} size={38} />
						<div className={polish.dialogCopy}>
							{dialog.text && <p className={styles.dialogBody}>{dialog.text}</p>}
							{dialog.kind === 'prompt' && (
								<Input
									autoFocus
									value={promptValue}
									onChange={setPromptValue}
									onEnter={() => closeDialog(promptValue)}
								/>
							)}
						</div>
					</div>
				)}
			</Modal>

			<Presence present={Boolean(contextMenu)} exitDurationMs={160}>
				{(stage) => menuSnapshot && createPortal(
					<ContextMenuLayer
						x={menuSnapshot.x}
						y={menuSnapshot.y}
						items={menuSnapshot.items}
						entered={stage === 'entered'}
						open={Boolean(contextMenu)}
					/>,
					window.document.body,
				)}
			</Presence>

			{toasts.length > 0 && createPortal(
				<div className={styles.toastStack} aria-live="polite">
					{toasts.map((t) => (
						<div
							key={t.id}
							role="status"
							className={cx(
								styles.toast,
								polish.toastItem,
								t.type === 'error' ? styles.toastError : t.type === 'info' ? polish.toastInfo : polish.toastSuccess,
							)}
							onClick={() => dismissToast(t.id)}
						>
							<Icon
								name={t.type === 'error' ? 'alert-circle' : t.type === 'info' ? 'info-circle' : 'check'}
								size={16}
							/>
							<span>{t.text}</span>
						</div>
					))}
				</div>,
				window.document.body,
			)}

			<AuthDialogHost />
			<ImageCropModalHost />
		</>
	);
});
