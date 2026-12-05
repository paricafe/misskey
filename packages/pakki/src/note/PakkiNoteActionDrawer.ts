/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { clamp, lerp, runPakkiSpring } from '../core/pakki-motion.js';
import type { PakkiMotionHandle } from '../core/pakki-motion.js';
import { pakkiI18n } from '../core/runtime.js';
import { claimPakkiZIndex } from '../overlays/overlay-stack.js';
import type {
	PakkiMenuAction,
	PakkiMenuItem,
	PakkiMenuItemInput,
	PakkiMenuParentItem,
	PakkiMenuRadioItem,
	PakkiMenuSwitchItem,
} from '../overlays/pakki-menu-types.js';
import { PakkiEllipsis } from '../overlays/PakkiSystemIcon.js';
import { cx, h } from '../shell/h.js';
import { PakkiAvatar } from '../ui/PakkiAvatar.js';
import { PakkiSwitchButton } from '../ui/PakkiSwitch.js';
import {
	PAKKI_NOTE_DRAWER_SPRINGS,
	acquirePakkiSelectionSuppression,
	clearPakkiWindowSelection,
	clonePakkiNoteCardSnapshot,
	computePakkiNoteDrawerLayout,
	installPakkiClickSwallower,
	measurePakkiNoteCardCollar,
	measurePakkiOriginRadiusPx,
	triggerPakkiLightHaptic,
} from './pakki-note-drawer-utils.js';
import type { PakkiNoteDrawerLayout } from './pakki-note-drawer-utils.js';
import styles from './pakki-note-action-drawer.module.scss';

export type PakkiNoteActionDrawerProps = {
	originEl: HTMLElement;
	items: readonly PakkiMenuItemInput[];
	anchorX?: number;
	onClose: () => void;
	onNavigate?: (path: string) => void;
	renderPortal?: boolean;
};

type SubmenuFrame = {
	title: string;
	items: readonly PakkiMenuItemInput[];
};

function isPromisePakkiMenuItem(
	value: PakkiMenuItemInput,
): value is Promise<PakkiMenuItem | null | undefined> {
	return value != null
		&& typeof value === 'object'
		&& 'then' in value
		&& typeof (value as { then?: unknown }).then === 'function';
}

export function PakkiNoteActionDrawer({
	originEl,
	items,
	anchorX,
	onClose,
	onNavigate,
	renderPortal = true,
}: PakkiNoteActionDrawerProps) {
	const [zIndex] = useState(() => claimPakkiZIndex('high'));
	const [submenuStack, setSubmenuStack] = useState<SubmenuFrame[]>([]);
	const [asyncTick, setAsyncTick] = useState(0);
	const asyncCacheRef = useRef(new WeakMap<Promise<unknown>, PakkiMenuItem | null>());

	const backdropRef = useRef<HTMLDivElement | null>(null);
	const floatingCardRef = useRef<HTMLDivElement | null>(null);
	const cardCloneHostRef = useRef<HTMLDivElement | null>(null);
	const drawerViewportRef = useRef<HTMLDivElement | null>(null);
	const drawerPanelRef = useRef<HTMLDivElement | null>(null);

	const originCollarRef = useRef(measurePakkiNoteCardCollar(originEl));
	originCollarRef.current = measurePakkiNoteCardCollar(originEl);
	const originRadiusRef = useRef(measurePakkiOriginRadiusPx(originEl));
	originRadiusRef.current = measurePakkiOriginRadiusPx(originEl);

	const initialRect = originEl.getBoundingClientRect();
	const [layout, setLayout] = useState<PakkiNoteDrawerLayout>(() => computePakkiNoteDrawerLayout({
		originRect: {
			left: initialRect.left,
			top: initialRect.top,
			width: initialRect.width,
			height: initialRect.height,
		},
		viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1024,
		viewportHeight: typeof window !== 'undefined' ? window.innerHeight : 768,
		anchorX,
		cardCollar: originCollarRef.current,
	}));
	const layoutRef = useRef(layout);
	layoutRef.current = layout;

	const cardProgressRef = useRef(0);
	const drawerProgressRef = useRef(0);
	const cardSpringRef = useRef<PakkiMotionHandle | null>(null);
	const drawerSpringRef = useRef<PakkiMotionHandle | null>(null);
	const closingRef = useRef(false);
	const closedRef = useRef(false);
	const fallbackTimerRef = useRef<number | null>(null);
	const releaseSuppressionRef = useRef<(() => void) | null>(null);
	const originRestoredRef = useRef(false);
	const savedOriginStyleRef = useRef<{ opacity: string; pointerEvents: string } | null>(null);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	const restoreOrigin = useCallback(() => {
		if (originRestoredRef.current) return;
		originRestoredRef.current = true;
		const saved = savedOriginStyleRef.current;
		originEl.style.opacity = saved?.opacity ?? '';
		originEl.style.pointerEvents = saved?.pointerEvents ?? '';
	}, [originEl]);

	const applyFrame = useCallback(() => {
		const cur = layoutRef.current;
		const cardP = cardProgressRef.current;
		const drawerP = drawerProgressRef.current;
		const clampedCard = clamp(cardP, 0, 1.15);
		const clampedUnit = clamp(cardP, 0, 1);
		const curCardLeft = lerp(cur.originLeft, cur.cardLeft, clampedUnit);
		const curCardTop = lerp(cur.originTop, cur.cardTargetTop, cardP);
		const curCardWidth = lerp(cur.originWidth, cur.cardWidth, clampedUnit);
		const curCardHeight = lerp(cur.originHeight, cur.cardDisplayHeight, clampedUnit);
		const curScale = 1 + 0.012 * clampedCard;
		const curVisualCardBottom = curCardTop + curCardHeight + ((curScale - 1) * curCardHeight) / 2;
		const baseR = originRadiusRef.current;
		const liftedR = baseR >= 12 ? baseR : 20;
		const curRadius = lerp(baseR, liftedR, clampedUnit);
		const shadowStrength = clamp(cardP, 0, 1.05);

		if (backdropRef.current) {
			backdropRef.current.style.opacity = clampedUnit.toFixed(3);
		}
		if (floatingCardRef.current) {
			floatingCardRef.current.style.transform = `translate3d(${curCardLeft.toFixed(2)}px, ${curCardTop.toFixed(2)}px, 0) scale(${curScale.toFixed(4)})`;
			floatingCardRef.current.style.width = `${curCardWidth.toFixed(2)}px`;
			floatingCardRef.current.style.height = `${curCardHeight.toFixed(2)}px`;
			floatingCardRef.current.style.borderRadius = `${curRadius.toFixed(2)}px`;
			floatingCardRef.current.style.boxShadow = `0 ${(18 * shadowStrength).toFixed(1)}px ${(42 * shadowStrength).toFixed(1)}px -8px rgba(0, 0, 0, ${(0.28 * shadowStrength).toFixed(3)}), 0 ${(4 * shadowStrength).toFixed(1)}px ${(14 * shadowStrength).toFixed(1)}px rgba(0, 0, 0, ${(0.14 * shadowStrength).toFixed(3)})`;
		}
		if (cardCloneHostRef.current) {
			const innerWidth = Math.min(cur.originWidth, Math.max(40, cur.cardWidth - cur.collarLeft));
			cardCloneHostRef.current.style.width = `${innerWidth.toFixed(2)}px`;
			cardCloneHostRef.current.style.transform = `translate3d(${(cur.collarLeft * clampedUnit).toFixed(2)}px, ${(cur.collarTop * clampedUnit).toFixed(2)}px, 0)`;
		}
		if (drawerViewportRef.current) {
			drawerViewportRef.current.style.top = `${(curVisualCardBottom - 1).toFixed(2)}px`;
		}
		if (drawerPanelRef.current) {
			const drawerTravel = cur.effectiveDrawerHeight + 12;
			const offsetY = (drawerP - 1) * drawerTravel;
			drawerPanelRef.current.style.transform = `translate3d(0, ${offsetY.toFixed(2)}px, 0)`;
			drawerPanelRef.current.style.opacity = clamp(drawerP * 1.35, 0, 1).toFixed(3);
		}
	}, []);

	const remeasureLayout = useCallback(() => {
		const rect = originEl.getBoundingClientRect();
		const panelHeight = drawerPanelRef.current?.scrollHeight ?? undefined;
		const nextLayout = computePakkiNoteDrawerLayout({
			originRect: {
				left: rect.left,
				top: rect.top,
				width: rect.width,
				height: rect.height,
			},
			viewportWidth: window.innerWidth,
			viewportHeight: window.innerHeight,
			measuredDrawerHeight: panelHeight,
			anchorX,
			cardCollar: originCollarRef.current,
		});
		layoutRef.current = nextLayout;
		setLayout(nextLayout);
		applyFrame();
	}, [anchorX, applyFrame, originEl]);

	const finishClose = useCallback(() => {
		if (closedRef.current) return;
		closedRef.current = true;
		if (fallbackTimerRef.current != null) {
			window.clearTimeout(fallbackTimerRef.current);
			fallbackTimerRef.current = null;
		}
		cardSpringRef.current?.cancel();
		drawerSpringRef.current?.cancel();
		releaseSuppressionRef.current?.();
		releaseSuppressionRef.current = null;
		restoreOrigin();
		onCloseRef.current();
	}, [restoreOrigin]);

	const requestClose = useCallback(() => {
		if (closingRef.current || closedRef.current) return;
		closingRef.current = true;
		triggerPakkiLightHaptic(8);
		cardSpringRef.current?.cancel();
		drawerSpringRef.current?.cancel();

		let remaining = 2;
		const onSpringDone = () => {
			remaining -= 1;
			if (remaining <= 0) {
				finishClose();
			}
		};

		fallbackTimerRef.current = window.setTimeout(finishClose, 380);
		cardSpringRef.current = runPakkiSpring({
			from: cardProgressRef.current,
			to: 0,
			config: PAKKI_NOTE_DRAWER_SPRINGS.cardLift,
			onUpdate: (value) => {
				cardProgressRef.current = value;
				applyFrame();
			},
			onComplete: onSpringDone,
		});
		drawerSpringRef.current = runPakkiSpring({
			from: drawerProgressRef.current,
			to: 0,
			config: PAKKI_NOTE_DRAWER_SPRINGS.drawerPull,
			onUpdate: (value) => {
				drawerProgressRef.current = value;
				applyFrame();
			},
			onComplete: onSpringDone,
		});
	}, [applyFrame, finishClose]);

	const currentItems = submenuStack.length > 0 ? submenuStack[submenuStack.length - 1].items : items;
	const currentSubmenuTitle = submenuStack.length > 0 ? submenuStack[submenuStack.length - 1].title : '';

	const resolvedItems = useMemo<PakkiMenuItem[]>(() => {
		void asyncTick;
		const out: PakkiMenuItem[] = [];
		for (const entry of currentItems) {
			if (isPromisePakkiMenuItem(entry)) {
				const cached = asyncCacheRef.current.get(entry);
				if (cached === undefined) {
					asyncCacheRef.current.set(entry, { type: 'pending' });
					void entry.then((resolved) => {
						asyncCacheRef.current.set(entry, resolved ?? null);
						setAsyncTick((n) => n + 1);
					}).catch(() => {
						asyncCacheRef.current.set(entry, null);
						setAsyncTick((n) => n + 1);
					});
					out.push({ type: 'pending' });
				} else if (cached != null) {
					out.push(cached);
				}
			} else if (entry != null) {
				out.push(entry);
			}
		}
		return out;
	}, [asyncTick, currentItems]);

	useLayoutEffect(() => {
		clearPakkiWindowSelection();
		releaseSuppressionRef.current = acquirePakkiSelectionSuppression();
		savedOriginStyleRef.current = {
			opacity: originEl.style.opacity,
			pointerEvents: originEl.style.pointerEvents,
		};
		originEl.style.opacity = '0';
		originEl.style.pointerEvents = 'none';

		if (cardCloneHostRef.current) {
			cardCloneHostRef.current.innerHTML = '';
			cardCloneHostRef.current.appendChild(clonePakkiNoteCardSnapshot(originEl));
		}

		triggerPakkiLightHaptic(10);
		remeasureLayout();
		drawerPanelRef.current?.focus({ preventScroll: true });

		cardSpringRef.current = runPakkiSpring({
			from: 0,
			to: 1,
			config: PAKKI_NOTE_DRAWER_SPRINGS.cardLift,
			onUpdate: (value) => {
				cardProgressRef.current = value;
				applyFrame();
			},
		});
		drawerSpringRef.current = runPakkiSpring({
			from: 0,
			to: 1,
			config: PAKKI_NOTE_DRAWER_SPRINGS.drawerPull,
			onUpdate: (value) => {
				drawerProgressRef.current = value;
				applyFrame();
			},
		});

		const onWindowKeyDown = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape') {
				ev.preventDefault();
				ev.stopPropagation();
				requestClose();
			}
		};
		const onWindowResize = () => {
			if (!closingRef.current && !closedRef.current) {
				requestClose();
			}
		};

		window.addEventListener('keydown', onWindowKeyDown, true);
		window.addEventListener('resize', onWindowResize, { passive: true });

		return () => {
			if (fallbackTimerRef.current != null) {
				window.clearTimeout(fallbackTimerRef.current);
				fallbackTimerRef.current = null;
			}
			cardSpringRef.current?.cancel();
			drawerSpringRef.current?.cancel();
			releaseSuppressionRef.current?.();
			releaseSuppressionRef.current = null;
			window.removeEventListener('keydown', onWindowKeyDown, true);
			window.removeEventListener('resize', onWindowResize);
			restoreOrigin();
		};
	}, [applyFrame, originEl, remeasureLayout, requestClose, restoreOrigin]);

	useEffect(() => {
		if (!closingRef.current && !closedRef.current) {
			remeasureLayout();
		}
	}, [remeasureLayout, resolvedItems]);

	const handleActionClick = useCallback((action: PakkiMenuAction, ev: ReactMouseEvent<HTMLElement>) => {
		action(ev);
		requestClose();
	}, [requestClose]);

	const handleSwitchToggle = useCallback((item: PakkiMenuSwitchItem) => {
		if (item.disabled) return;
		item.onChange(!item.checked);
	}, []);

	const openParentSubmenu = useCallback(async (item: PakkiMenuParentItem) => {
		const rawChildren = typeof item.children === 'function' ? await item.children() : item.children;
		setSubmenuStack((prev) => [...prev, { title: item.text, items: rawChildren }]);
	}, []);

	const openRadioSubmenu = useCallback((item: PakkiMenuRadioItem) => {
		const nextItems: PakkiMenuItemInput[] = item.options.map((opt) => ({
			type: 'radioOption',
			text: opt.label,
			caption: opt.caption,
			active: item.value === opt.value,
			action: () => {
				item.onChange(opt.value);
			},
		}));
		setSubmenuStack((prev) => [...prev, { title: item.text, items: nextItems }]);
	}, []);

	const node = h('div', {
		role: 'presentation',
		'data-pakki-note-action-drawer-root': 'true',
		className: styles.overlayRoot,
		style: { zIndex },
	},
	h('div', {
		ref: backdropRef,
		'data-pakki-drawer-backdrop': 'true',
		className: styles.backdrop,
		onPointerDown: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			installPakkiClickSwallower(360);
			requestClose();
		},
		onPointerUp: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
		onMouseDown: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
		onMouseUp: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
		onTouchStart: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
		onTouchEnd: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
		onWheel: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
		onClick: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
		onContextMenu: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
	}),
	h('div', {
		ref: floatingCardRef,
		'data-pakki-drawer-floating-card': 'true',
		className: styles.floatingCardWrap,
		style: {
			left: '0px',
			top: '0px',
			width: `${layout.originWidth}px`,
			height: `${layout.originHeight}px`,
			transform: `translate3d(${layout.originLeft}px, ${layout.originTop}px, 0)`,
		},
		onPointerDown: (ev) => ev.stopPropagation(),
		onWheel: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
		onClick: (ev) => ev.stopPropagation(),
		onContextMenu: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
	},
	h('div', { ref: cardCloneHostRef, className: styles.floatingCardInner, style: { width: `${layout.originWidth}px` } }),
	layout.cardClipped && h('div', { className: styles.floatingCardFade }),
	),
	h('div', {
		ref: drawerViewportRef,
		className: styles.drawerViewport,
		style: {
			left: `${layout.drawerLeft}px`,
			width: `${layout.drawerWidth}px`,
			paddingTop: '0px',
		},
		onPointerDown: (ev) => ev.stopPropagation(),
		onClick: (ev) => ev.stopPropagation(),
		onContextMenu: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
	},
	h('div', {
		ref: drawerPanelRef,
		role: 'menu',
		tabIndex: -1,
		'data-pakki-drawer-panel': 'true',
		'aria-label': pakkiI18n.ts.menu,
		className: styles.drawerPanel,
		style: { maxHeight: `${layout.maxDrawerHeight}px` },
	},
	submenuStack.length > 0 && h('button', {
		type: 'button',
		className: cx('_button', styles.submenuBack),
		onClick: () => setSubmenuStack((prev) => prev.slice(0, -1)),
	},
	h('i', { className: 'ti ti-chevron-left ti-fw' }),
	h('span', { className: styles.submenuBackTitle }, currentSubmenuTitle || pakkiI18n.ts.goBack),
	),
	h('div', { className: styles.drawerItems },
		resolvedItems.length === 0
			? h('div', { className: cx(styles.item, styles.emptyItem) }, pakkiI18n.ts.none)
			: resolvedItems.map((item, idx) => {
				if (item.type === 'divider') {
					return h('div', { key: `d-${idx}`, role: 'separator', className: styles.divider });
				}
				if (item.type === 'label') {
					return h('div', { key: `l-${idx}`, role: 'menuitem', tabIndex: -1, className: styles.label },
						h('span', null, item.text),
					);
				}
				if (item.type === 'pending') {
					return h('div', { key: `p-${idx}`, role: 'menuitem', tabIndex: -1, className: cx(styles.item, styles.pending) },
						h(PakkiEllipsis),
					);
				}
				if (item.type === 'component') {
					return h('div', { key: `c-${idx}`, role: 'menuitem', tabIndex: -1, className: styles.componentItem },
						item.render(),
					);
				}
				if (item.type === 'link') {
					return h('a', {
						key: `k-${idx}`,
						role: 'menuitem',
						tabIndex: 0,
						className: cx('_button', styles.item),
						href: item.to,
						onClick: (ev) => {
							if (onNavigate && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
								ev.preventDefault();
								onNavigate(item.to);
							}
							requestClose();
						},
					},
					item.icon && h('i', { className: cx('ti-fw', styles.icon, item.icon) }),
					item.avatar && h(PakkiAvatar, { user: item.avatar, className: styles.avatar }),
					h('div', { className: styles.itemContent },
						h('div', { className: styles.itemTitle }, item.text),
						item.caption && h('div', { className: styles.itemCaption }, item.caption),
					),
					item.indicate && h('span', { className: cx(styles.indicator, '_blink') }, h('i', { className: '_indicatorCircle' })),
					);
				}
				if (item.type === 'a') {
					return h('a', {
						key: `a-${idx}`,
						role: 'menuitem',
						tabIndex: 0,
						className: cx('_button', styles.item),
						href: item.href,
						target: item.target,
						rel: item.target === '_blank' ? 'noopener noreferrer' : undefined,
						download: item.download,
						onClick: () => requestClose(),
					},
					item.icon && h('i', { className: cx('ti-fw', styles.icon, item.icon) }),
					h('div', { className: styles.itemContent },
						h('div', { className: styles.itemTitle }, item.text),
						item.caption && h('div', { className: styles.itemCaption }, item.caption),
					),
					item.indicate && h('span', { className: cx(styles.indicator, '_blink') }, h('i', { className: '_indicatorCircle' })),
					);
				}
				if (item.type === 'user') {
					return h('button', {
						key: `u-${idx}`,
						type: 'button',
						role: 'menuitem',
						tabIndex: 0,
						className: cx('_button', styles.item, item.active && styles.itemActive),
						onClick: (ev) => handleActionClick(item.action, ev),
					},
					h(PakkiAvatar, { user: item.user, className: styles.avatar }),
					h('div', { className: styles.itemContent },
						h('div', { className: styles.itemTitle }, item.user.name || item.user.username),
					),
					item.indicate && h('span', { className: cx(styles.indicator, '_blink') }, h('i', { className: '_indicatorCircle' })),
					);
				}
				if (item.type === 'switch') {
					return h('button', {
						key: `s-${idx}`,
						type: 'button',
						role: 'menuitemcheckbox',
						'aria-checked': item.checked,
						tabIndex: 0,
						className: cx('_button', styles.item),
						disabled: item.disabled,
						onClick: (ev) => {
							ev.preventDefault();
							handleSwitchToggle(item);
						},
					},
					item.icon && h('i', { className: cx('ti-fw', styles.icon, item.icon) }),
					h('div', { className: styles.itemContent },
						h('div', { className: styles.itemTitle }, item.text),
						item.caption && h('div', { className: styles.itemCaption }, item.caption),
					),
					h('span', { className: styles.switchTrailing },
						h(PakkiSwitchButton, {
							checked: item.checked,
							disabled: item.disabled,
							onToggle: () => handleSwitchToggle(item),
						}),
					),
					);
				}
				if (item.type === 'radio') {
					return h('button', {
						key: `r-${idx}`,
						type: 'button',
						role: 'menuitem',
						tabIndex: 0,
						className: cx('_button', styles.item),
						disabled: item.disabled,
						onClick: () => openRadioSubmenu(item),
					},
					item.icon && h('i', { className: cx('ti-fw', styles.icon, item.icon) }),
					h('div', { className: styles.itemContent },
						h('div', { className: styles.itemTitle }, item.text),
						item.caption && h('div', { className: styles.itemCaption }, item.caption),
					),
					h('i', { className: cx('ti ti-chevron-right ti-fw', styles.caret) }),
					);
				}
				if (item.type === 'radioOption') {
					return h('button', {
						key: `ro-${idx}`,
						type: 'button',
						role: 'menuitemradio',
						'aria-checked': Boolean(item.active),
						tabIndex: 0,
						className: cx('_button', styles.item, item.active && styles.itemActive),
						onClick: (ev) => {
							if (!item.active) item.action(ev);
						},
					},
					h('i', { className: cx('ti ti-fw', styles.icon, item.active ? 'ti-circle-check-filled' : 'ti-circle') }),
					h('div', { className: styles.itemContent },
						h('div', { className: styles.itemTitle }, item.text),
						item.caption && h('div', { className: styles.itemCaption }, item.caption),
					),
					);
				}
				if (item.type === 'parent') {
					return h('button', {
						key: `pa-${idx}`,
						type: 'button',
						role: 'menuitem',
						tabIndex: 0,
						className: cx('_button', styles.item),
						onClick: () => { void openParentSubmenu(item); },
					},
					item.icon && h('i', { className: cx('ti-fw', styles.icon, item.icon) }),
					h('div', { className: styles.itemContent },
						h('div', { className: styles.itemTitle }, item.text),
						item.caption && h('div', { className: styles.itemCaption }, item.caption),
					),
					h('i', { className: cx('ti ti-chevron-right ti-fw', styles.caret) }),
					);
				}
				return h('button', {
					key: `b-${idx}`,
					type: 'button',
					role: 'menuitem',
					tabIndex: 0,
					className: cx('_button', styles.item, item.danger && styles.itemDanger, item.active && styles.itemActive),
					onClick: (ev) => handleActionClick(item.action, ev),
				},
				item.icon && h('i', { className: cx('ti-fw', styles.icon, item.icon) }),
				item.avatar && h(PakkiAvatar, { user: item.avatar, className: styles.avatar }),
				h('div', { className: styles.itemContent },
					h('div', { className: styles.itemTitle }, item.text),
					item.caption && h('div', { className: styles.itemCaption }, item.caption),
				),
				item.indicate && h('span', { className: cx(styles.indicator, '_blink') }, h('i', { className: '_indicatorCircle' })),
				);
			}),
	),
	h('div', { className: styles.drawerHandle, 'aria-hidden': 'true' }),
	),
	),
	);

	if (renderPortal && typeof window !== 'undefined' && window.document?.body) {
		return createPortal(node, window.document.body);
	}
	return node;
}
