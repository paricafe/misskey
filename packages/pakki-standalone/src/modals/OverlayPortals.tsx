/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { i18n, tr } from '@/core/i18n.js';
import { pk } from '@/core/pakki-copy.js';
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

type SwitchMenuItem = Extract<ContextMenuItem, { type: 'switch' }>;

type ActiveSubmenu = {
	parentIndex: number;
	items: ContextMenuItem[];
	left: number;
	top: number;
};

function getInteractiveIndices(list: ContextMenuItem[]): number[] {
	const out: number[] = [];
	for (let i = 0; i < list.length; i++) {
		const it = list[i];
		if (it.type !== 'divider' && it.type !== 'label') out.push(i);
	}
	return out;
}

function MenuItemsPanel({
	items,
	keyPrefix,
	focusedIndex,
	expandedSubIndex = -1,
	inlineSubFocusedIndex = -1,
	isNarrow = false,
	switchOverrides,
	onToggleSwitch,
	onHoverIndex,
	onClickParentSubmenu,
	onHoverInlineSubIndex,
	onCloseAll,
}: {
	items: ContextMenuItem[];
	keyPrefix: string;
	focusedIndex: number;
	expandedSubIndex?: number;
	inlineSubFocusedIndex?: number;
	isNarrow?: boolean;
	switchOverrides: Record<string, boolean>;
	onToggleSwitch: (switchKey: string, item: SwitchMenuItem) => void;
	onHoverIndex?: (idx: number, el: HTMLElement | null) => void;
	onClickParentSubmenu?: (idx: number, subItems: ContextMenuItem[], el: HTMLElement) => void;
	onHoverInlineSubIndex?: (idx: number) => void;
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
					const switchKey = `${keyPrefix}-${idx}`;
					const isOn = switchKey in switchOverrides ? switchOverrides[switchKey] : item.checked;
					return (
						<button
							key={`s-${idx}-${item.text}`}
							type="button"
							role="menuitemcheckbox"
							aria-checked={isOn}
							data-pakki-menu-idx={idx}
							className={cx(styles.menuItem, focusedIndex === idx && polish.menuItemFocused)}
							onMouseEnter={(ev) => onHoverIndex?.(idx, ev.currentTarget)}
							onClick={() => onToggleSwitch(switchKey, item)}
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
				const isSubExpanded = hasSub && expandedSubIndex === idx;
				return (
					<Fragment key={`b-${idx}-${item.text}`}>
						<button
							type="button"
							role="menuitem"
							aria-haspopup={hasSub ? 'menu' : undefined}
							aria-expanded={hasSub ? isSubExpanded : undefined}
							data-pakki-menu-idx={idx}
							className={cx(
								styles.menuItem,
								item.danger && styles.menuItemDanger,
								isSubExpanded && styles.menuItemActive,
								focusedIndex === idx && polish.menuItemFocused,
							)}
							onMouseEnter={(ev) => onHoverIndex?.(idx, ev.currentTarget)}
							onClick={(ev) => {
								if (hasSub && item.children) {
									onClickParentSubmenu?.(idx, item.children, ev.currentTarget);
									return;
								}
								onCloseAll();
								void Promise.resolve(item.action?.());
							}}
						>
							<span className={polish.menuItemRow}>
								<span className={polish.menuItemMain}>
									{item.icon && <Icon name={normalizeIconSlug(item.icon)} size={16} />}
									<span>{item.text}</span>
								</span>
								{hasSub && <Icon name={isNarrow && isSubExpanded ? 'chevron-down' : 'chevron-right'} size={14} />}
							</span>
						</button>
						{isNarrow && isSubExpanded && item.children && (
							<div className={polish.menuInlineSub} role="menu" data-pakki-menu-sub="inline">
								<MenuItemsPanel
									items={item.children}
									keyPrefix={`sub-${idx}`}
									focusedIndex={inlineSubFocusedIndex}
									switchOverrides={switchOverrides}
									onToggleSwitch={onToggleSwitch}
									onHoverIndex={(subIdx) => onHoverInlineSubIndex?.(subIdx)}
									onCloseAll={onCloseAll}
								/>
							</div>
						)}
					</Fragment>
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
	const lastPointerTypeRef = useRef<string>('');
	const openedByHoverRef = useRef<number | null>(null);
	const zIndex = useMemo(() => claimZIndex('menu'), []);
	const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });
	const [focusedIndex, setFocusedIndex] = useState(-1);
	const [submenu, setSubmenu] = useState<ActiveSubmenu | null>(null);
	const [subFocusedIndex, setSubFocusedIndex] = useState(-1);
	const [switchOverrides, setSwitchOverrides] = useState<Record<string, boolean>>({});
	const switchOverridesRef = useRef(switchOverrides);
	switchOverridesRef.current = switchOverrides;
	const [isNarrow, setIsNarrow] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 640 : false));

	useEffect(() => {
		const onResize = () => setIsNarrow(window.innerWidth < 640);
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	}, []);

	useEffect(() => {
		setFocusedIndex(-1);
		setSubmenu(null);
		setSubFocusedIndex(-1);
		setSwitchOverrides({});
		openedByHoverRef.current = null;
	}, [items, open]);

	const interactiveIndices = useMemo(() => getInteractiveIndices(items), [items]);
	const subInteractiveIndices = useMemo(
		() => (submenu ? getInteractiveIndices(submenu.items) : []),
		[submenu],
	);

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

	const openSubmenu = useCallback((parentIndex: number, subItems: ContextMenuItem[], anchorEl: HTMLElement | null) => {
		if (!anchorEl) {
			setSubmenu({ parentIndex, items: subItems, left: pos.left + 16, top: pos.top + 16 });
			return;
		}
		const anchorRect = anchorEl.getBoundingClientRect();
		const bounds = measureSafeContentBounds(null, 8);
		const estW = 210;
		const estH = Math.min(340, subItems.length * 36 + 16);
		const left = anchorRect.right + estW + 6 <= bounds.right
			? anchorRect.right + 4
			: Math.max(bounds.left, anchorRect.left - estW - 4);
		const top = Math.max(bounds.top, Math.min(bounds.bottom - estH, anchorRect.top));
		setSubmenu({ parentIndex, items: subItems, left, top });
	}, [pos.left, pos.top]);

	const toggleSwitchItem = useCallback((switchKey: string, item: SwitchMenuItem) => {
		const curMap = switchOverridesRef.current;
		const current = switchKey in curMap ? curMap[switchKey] : item.checked;
		const next = !current;
		setSwitchOverrides((prev) => ({ ...prev, [switchKey]: next }));
		hapticTick('tap');
		try {
			void Promise.resolve(item.action(next)).catch(() => {
				setSwitchOverrides((prev) => ({ ...prev, [switchKey]: current }));
			});
		} catch {
			setSwitchOverrides((prev) => ({ ...prev, [switchKey]: current }));
		}
	}, []);

	const findRootButton = useCallback((idx: number): HTMLElement | null => {
		if (!menuRef.current) return null;
		return menuRef.current.querySelector<HTMLElement>(`:scope > button[data-pakki-menu-idx="${idx}"]`);
	}, []);

	useLayoutEffect(() => {
		if (isNarrow || !submenu || !subRef.current) return;
		const rect = subRef.current.getBoundingClientRect();
		const bounds = measureSafeContentBounds(null, 8);
		const clampedLeft = Math.max(bounds.left, Math.min(bounds.right - rect.width, submenu.left));
		const clampedTop = Math.max(bounds.top, Math.min(bounds.bottom - rect.height, submenu.top));
		if (Math.abs(clampedLeft - submenu.left) > 1 || Math.abs(clampedTop - submenu.top) > 1) {
			setSubmenu((prev) => {
				if (!prev || prev.parentIndex !== submenu.parentIndex) return prev;
				return { ...prev, left: clampedLeft, top: clampedTop };
			});
		}
	}, [isNarrow, submenu]);

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (ev: KeyboardEvent) => {
			if (interactiveIndices.length === 0) return;
			const inSubmenu = Boolean(submenu && subFocusedIndex >= 0);

			if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
				ev.preventDefault();
				const step = ev.key === 'ArrowDown' ? 1 : -1;
				if (inSubmenu && subInteractiveIndices.length > 0) {
					const curPos = subInteractiveIndices.indexOf(subFocusedIndex);
					const nextPos = curPos < 0
						? (step > 0 ? 0 : subInteractiveIndices.length - 1)
						: (curPos + step + subInteractiveIndices.length) % subInteractiveIndices.length;
					setSubFocusedIndex(subInteractiveIndices[nextPos]);
				} else {
					const curPos = interactiveIndices.indexOf(focusedIndex);
					const nextPos = curPos < 0
						? (step > 0 ? 0 : interactiveIndices.length - 1)
						: (curPos + step + interactiveIndices.length) % interactiveIndices.length;
					setFocusedIndex(interactiveIndices[nextPos]);
					setSubmenu(null);
					setSubFocusedIndex(-1);
					openedByHoverRef.current = null;
				}
			} else if (ev.key === 'ArrowRight') {
				if (inSubmenu) return;
				const target = items[focusedIndex];
				if (target && (target.type == null || target.type === 'button') && target.children && target.children.length > 0) {
					ev.preventDefault();
					const subIndices = getInteractiveIndices(target.children);
					if (!submenu || submenu.parentIndex !== focusedIndex) {
						openSubmenu(focusedIndex, target.children, findRootButton(focusedIndex));
					}
					openedByHoverRef.current = null;
					setSubFocusedIndex(subIndices[0] ?? -1);
				}
			} else if (ev.key === 'ArrowLeft') {
				if (submenu) {
					ev.preventDefault();
					setFocusedIndex(submenu.parentIndex);
					setSubFocusedIndex(-1);
					setSubmenu(null);
					openedByHoverRef.current = null;
				}
			} else if (ev.key === 'Enter' || ev.key === ' ') {
				if (inSubmenu && submenu) {
					const target = submenu.items[subFocusedIndex];
					if (!target || target.type === 'divider' || target.type === 'label') return;
					ev.preventDefault();
					if (target.type === 'switch') {
						toggleSwitchItem(`sub-${submenu.parentIndex}-${subFocusedIndex}`, target);
					} else {
						closeContextMenu();
						void Promise.resolve(target.action?.());
					}
					return;
				}
				const target = items[focusedIndex];
				if (!target || target.type === 'divider' || target.type === 'label') return;
				ev.preventDefault();
				if (target.type === 'switch') {
					toggleSwitchItem(`root-${focusedIndex}`, target);
				} else if (target.children && target.children.length > 0) {
					const subIndices = getInteractiveIndices(target.children);
					openSubmenu(focusedIndex, target.children, findRootButton(focusedIndex));
					openedByHoverRef.current = null;
					setSubFocusedIndex(subIndices[0] ?? -1);
				} else {
					closeContextMenu();
					void Promise.resolve(target.action?.());
				}
			}
		};
		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [findRootButton, focusedIndex, interactiveIndices, items, open, openSubmenu, subFocusedIndex, subInteractiveIndices, submenu, toggleSwitchItem]);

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
				onPointerOverCapture={(ev) => {
					if (ev.pointerType) lastPointerTypeRef.current = ev.pointerType;
				}}
				onPointerDown={(ev) => {
					if (ev.pointerType) lastPointerTypeRef.current = ev.pointerType;
					ev.stopPropagation();
				}}
				onClick={(ev) => ev.stopPropagation()}
			>
				<MenuItemsPanel
					items={items}
					keyPrefix="root"
					focusedIndex={focusedIndex}
					expandedSubIndex={submenu?.parentIndex ?? -1}
					inlineSubFocusedIndex={subFocusedIndex}
					isNarrow={isNarrow}
					switchOverrides={switchOverrides}
					onToggleSwitch={toggleSwitchItem}
					onHoverIndex={(idx, el) => {
						if (isNarrow || lastPointerTypeRef.current === 'touch') return;
						setFocusedIndex(idx);
						setSubFocusedIndex(-1);
						const hovered = items[idx];
						if (!hovered || !('children' in hovered) || !hovered.children || hovered.children.length === 0) {
							setSubmenu(null);
							openedByHoverRef.current = null;
						} else if (el) {
							openedByHoverRef.current = idx;
							openSubmenu(idx, hovered.children, el);
						}
					}}
					onClickParentSubmenu={(idx, subItems, el) => {
						hapticTick('tap');
						setFocusedIndex(idx);
						setSubFocusedIndex(-1);
						if (submenu?.parentIndex === idx) {
							if (openedByHoverRef.current === idx) {
								openedByHoverRef.current = null;
								return;
							}
							setSubmenu(null);
						} else {
							openedByHoverRef.current = null;
							openSubmenu(idx, subItems, el);
						}
					}}
					onHoverInlineSubIndex={(subIdx) => {
						if (lastPointerTypeRef.current === 'touch') return;
						setSubFocusedIndex(subIdx);
					}}
					onCloseAll={closeContextMenu}
				/>
			</div>
			{!isNarrow && submenu && (
				<div
					ref={subRef}
					className={polish.menuSubPanel}
					role="menu"
					data-pakki-menu-sub="floating"
					style={{ left: `${submenu.left}px`, top: `${submenu.top}px`, zIndex: zIndex + 2 }}
					onPointerOverCapture={(ev) => {
						if (ev.pointerType) lastPointerTypeRef.current = ev.pointerType;
					}}
					onPointerDown={(ev) => {
						if (ev.pointerType) lastPointerTypeRef.current = ev.pointerType;
						ev.stopPropagation();
					}}
					onClick={(ev) => ev.stopPropagation()}
				>
					<MenuItemsPanel
						items={submenu.items}
						keyPrefix={`sub-${submenu.parentIndex}`}
						focusedIndex={subFocusedIndex}
						switchOverrides={switchOverrides}
						onToggleSwitch={toggleSwitchItem}
						onHoverIndex={(subIdx) => {
							if (lastPointerTypeRef.current === 'touch') return;
							setSubFocusedIndex(subIdx);
						}}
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
				title={dialog?.title ?? (dialog?.kind === 'confirm' ? pk('确认', 'Confirm', '確認') : undefined)}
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
