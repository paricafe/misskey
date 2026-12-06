/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { runPakkiSpring } from '../core/pakki-motion.js';
import { pakkiI18n } from '../core/runtime.js';
import { claimPakkiZIndex } from '../overlays/overlay-stack.js';
import { PakkiEllipsis } from '../overlays/PakkiSystemIcon.js';
import { cx, h } from '../shell/h.js';
import { PakkiAvatar } from '../ui/PakkiAvatar.js';
import { PakkiSwitchButton } from '../ui/PakkiSwitch.js';
import {
	PAKKI_NOTE_DRAWER_SPRINGS,
	acquirePakkiSelectionSuppression,
	applyPakkiNoteDrawerFrameDom,
	calibratePakkiLiveFloatingCardStickyOffsets,
	calibratePakkiSnapshotStickyOffsets,
	clearPakkiWindowSelection,
	computePakkiNoteDrawerFrame,
	computePakkiNoteDrawerLayout,
	installPakkiClickSwallower,
	measurePakkiNoteCardCollar,
	measurePakkiOriginRadiusPx,
	preparePakkiNoteCardSnapshot,
	resolvePakkiDrawerZIndex,
	triggerPakkiLightHaptic,
} from './pakki-note-drawer-utils.js';
import styles from './pakki-note-action-drawer.module.scss';
import type { PakkiNoteDrawerLayout, PakkiStickyCompensation } from './pakki-note-drawer-utils.js';
import type {
	PakkiMenuAction,
	PakkiMenuItem,
	PakkiMenuItemInput,
	PakkiMenuParentItem,
	PakkiMenuRadioItem,
	PakkiMenuSwitchItem,
} from '../overlays/pakki-menu-types.js';
import type { PakkiMotionHandle } from '../core/pakki-motion.js';
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';

export type PakkiNoteActionDrawerProps = {
	originEl: HTMLElement;
	items: readonly PakkiMenuItemInput[];
	anchorX?: number;
	onClose: () => void;
	onNavigate?: (path: string) => void;
	renderFloatingCard?: () => ReactNode;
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
	renderFloatingCard,
	renderPortal = true,
}: PakkiNoteActionDrawerProps) {
	const isInteractiveCard = Boolean(renderFloatingCard);
	const snapshot = useOptionalPakkiSnapshot();
	const initialFullPathRef = useRef(snapshot?.fullPath);
	const [zIndex] = useState(() => resolvePakkiDrawerZIndex(originEl, () => claimPakkiZIndex('low')));
	const [submenuStack, setSubmenuStack] = useState<SubmenuFrame[]>([]);
	const [asyncTick, setAsyncTick] = useState(0);
	const asyncCacheRef = useRef(new WeakMap<Promise<unknown>, PakkiMenuItem | null>());

	const backdropRef = useRef<HTMLDivElement | null>(null);
	const stageRef = useRef<HTMLDivElement | null>(null);
	const cardShadowRef = useRef<HTMLDivElement | null>(null);
	const cardClipRef = useRef<HTMLDivElement | null>(null);
	const cardSnapshotHostRef = useRef<HTMLDivElement | null>(null);
	const cardFadeRef = useRef<HTMLDivElement | null>(null);
	const drawerAnchorRef = useRef<HTMLDivElement | null>(null);
	const drawerSlideRef = useRef<HTMLDivElement | null>(null);
	const drawerSurfaceRef = useRef<HTMLDivElement | null>(null);
	const drawerPanelRef = useRef<HTMLDivElement | null>(null);
	const drawerHandleRef = useRef<HTMLDivElement | null>(null);

	const [initialSetup] = useState(() => {
		const collar = measurePakkiNoteCardCollar(originEl);
		const originRadius = measurePakkiOriginRadiusPx(originEl);
		const liftedRadius = originRadius >= 12 ? originRadius : 20;
		const rect = originEl.getBoundingClientRect();
		const pendingAsyncCount = items.reduce((acc, entry) => acc + (isPromisePakkiMenuItem(entry) ? 1 : 0), 0);
		const baseLayout = computePakkiNoteDrawerLayout({
			originRect: {
				left: rect.left,
				top: rect.top,
				width: rect.width,
				height: rect.height,
			},
			viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1024,
			viewportHeight: typeof window !== 'undefined' ? window.innerHeight : 768,
			pendingAsyncCount,
			anchorX,
			cardCollar: collar,
		});
		return {
			collar,
			originRadius,
			liftedRadius,
			pendingAsyncCount,
			baseLayout,
		};
	});

	const [layout, setLayout] = useState<PakkiNoteDrawerLayout>(initialSetup.baseLayout);
	const layoutRef = useRef<PakkiNoteDrawerLayout>(layout);
	layoutRef.current = layout;

	const cardProgressRef = useRef(0);
	const drawerProgressRef = useRef(0);
	const measuredPanelHeightRef = useRef<number>(layout.effectiveDrawerHeight);
	const stickyCompensationsRef = useRef<PakkiStickyCompensation[]>([]);
	const mountedOnceRef = useRef(false);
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
		const frame = computePakkiNoteDrawerFrame({
			layout: cur,
			cardProgress: cardProgressRef.current,
			drawerProgress: drawerProgressRef.current,
			originRadius: initialSetup.originRadius,
			liftedRadius: initialSetup.liftedRadius,
			panelHeight: measuredPanelHeightRef.current,
		});
		applyPakkiNoteDrawerFrameDom({
			backdropEl: backdropRef.current,
			stageEl: stageRef.current,
			cardShadowEl: cardShadowRef.current,
			cardClipEl: cardClipRef.current,
			cardFadeEl: cardFadeRef.current,
			drawerAnchorEl: drawerAnchorRef.current,
			drawerSlideEl: drawerSlideRef.current,
			drawerSurfaceEl: drawerSurfaceRef.current,
			drawerHandleEl: drawerHandleRef.current,
			stickyCompensations: stickyCompensationsRef.current,
		}, frame, cur.drawerRelLeft);
	}, [initialSetup.liftedRadius, initialSetup.originRadius]);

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
			config: PAKKI_NOTE_DRAWER_SPRINGS.drawerClose,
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

		const snapshotHost = cardSnapshotHostRef.current;
		if (isInteractiveCard) {
			stickyCompensationsRef.current = snapshotHost
				? calibratePakkiLiveFloatingCardStickyOffsets(originEl, snapshotHost)
				: [];
		} else {
			const prepared = preparePakkiNoteCardSnapshot(originEl);
			if (snapshotHost) {
				snapshotHost.innerHTML = '';
				snapshotHost.appendChild(prepared.clone);
				stickyCompensationsRef.current = calibratePakkiSnapshotStickyOffsets(prepared.clone, prepared.stickyNodes);
			} else {
				stickyCompensationsRef.current = [];
			}
		}

		let suppressionReleased = false;
		const releaseSuppressionOnce = () => {
			if (suppressionReleased) return;
			suppressionReleased = true;
			releaseSuppressionRef.current?.();
			releaseSuppressionRef.current = null;
		};
		const suppressionTimer = window.setTimeout(releaseSuppressionOnce, 360);
		window.addEventListener('pointerup', releaseSuppressionOnce, { capture: true, once: true, passive: true });
		window.addEventListener('touchend', releaseSuppressionOnce, { capture: true, once: true, passive: true });
		window.addEventListener('pointercancel', releaseSuppressionOnce, { capture: true, once: true, passive: true });

		const panelHeight = drawerPanelRef.current?.offsetHeight || drawerPanelRef.current?.scrollHeight || undefined;
		const latestRect = originEl.getBoundingClientRect();
		const finalLayout = computePakkiNoteDrawerLayout({
			originRect: {
				left: latestRect.left,
				top: latestRect.top,
				width: latestRect.width,
				height: latestRect.height,
			},
			viewportWidth: window.innerWidth,
			viewportHeight: window.innerHeight,
			measuredDrawerHeight: panelHeight,
			pendingAsyncCount: initialSetup.pendingAsyncCount,
			anchorX,
			cardCollar: initialSetup.collar,
		});
		layoutRef.current = finalLayout;
		measuredPanelHeightRef.current = panelHeight && panelHeight > 0 ? panelHeight : finalLayout.effectiveDrawerHeight;
		mountedOnceRef.current = true;
		setLayout(finalLayout);

		originEl.style.opacity = '0';
		originEl.style.pointerEvents = 'none';
		applyFrame();
		triggerPakkiLightHaptic(10);
		drawerPanelRef.current?.focus({ preventScroll: true });

		let lastObservedHeight = snapshotHost?.offsetHeight || latestRect.height;
		let cardResizeRaf: number | null = null;
		const cardResizeObserver = isInteractiveCard && snapshotHost && typeof window.ResizeObserver === 'function'
			? new window.ResizeObserver(() => {
				if (!mountedOnceRef.current || closingRef.current || closedRef.current) return;
				const nextHeight = snapshotHost.offsetHeight;
				if (nextHeight <= 0 || Math.abs(nextHeight - lastObservedHeight) <= 1) return;
				lastObservedHeight = nextHeight;
				if (cardResizeRaf != null) return;
				cardResizeRaf = window.requestAnimationFrame(() => {
					cardResizeRaf = null;
					if (closingRef.current || closedRef.current) return;
					const cur = layoutRef.current;
					const updated = computePakkiNoteDrawerLayout({
						originRect: {
							left: cur.originLeft,
							top: cur.originTop,
							width: cur.originWidth,
							height: lastObservedHeight,
						},
						viewportWidth: window.innerWidth,
						viewportHeight: window.innerHeight,
						measuredDrawerHeight: measuredPanelHeightRef.current,
						pendingAsyncCount: initialSetup.pendingAsyncCount,
						anchorX,
						cardCollar: initialSetup.collar,
					});
					layoutRef.current = updated;
					setLayout(updated);
					applyFrame();
				});
			})
			: null;
		if (cardResizeObserver && snapshotHost) {
			cardResizeObserver.observe(snapshotHost);
		}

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
			config: PAKKI_NOTE_DRAWER_SPRINGS.drawerOpen,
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
			window.clearTimeout(suppressionTimer);
			window.removeEventListener('pointerup', releaseSuppressionOnce, true);
			window.removeEventListener('touchend', releaseSuppressionOnce, true);
			window.removeEventListener('pointercancel', releaseSuppressionOnce, true);
			if (cardResizeRaf != null) {
				window.cancelAnimationFrame(cardResizeRaf);
				cardResizeRaf = null;
			}
			cardResizeObserver?.disconnect();
			if (fallbackTimerRef.current != null) {
				window.clearTimeout(fallbackTimerRef.current);
				fallbackTimerRef.current = null;
			}
			cardSpringRef.current?.cancel();
			drawerSpringRef.current?.cancel();
			releaseSuppressionOnce();
			window.removeEventListener('keydown', onWindowKeyDown, true);
			window.removeEventListener('resize', onWindowResize);
			restoreOrigin();
		};
	}, [anchorX, applyFrame, initialSetup.collar, initialSetup.pendingAsyncCount, isInteractiveCard, originEl, requestClose, restoreOrigin]);

	useEffect(() => {
		if (snapshot?.fullPath !== initialFullPathRef.current) {
			finishClose();
		}
	}, [finishClose, snapshot?.fullPath]);

	useEffect(() => {
		if (!mountedOnceRef.current || closingRef.current || closedRef.current) return;
		const nextH = drawerPanelRef.current?.offsetHeight || drawerPanelRef.current?.scrollHeight || 0;
		if (nextH > 0) {
			measuredPanelHeightRef.current = nextH;
		}
		applyFrame();
	}, [applyFrame, resolvedItems]);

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
		'data-pakki-layer-z': String(zIndex),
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
		ref: stageRef,
		'data-pakki-drawer-stage': 'true',
		className: styles.compositeStage,
		style: {
			width: `${layout.cardWidth}px`,
			transform: `translate3d(${layout.originLeft - layout.collarLeft}px, ${layout.originTop - layout.collarTop}px, 0)`,
		},
	},
	h('div', {
		'data-pakki-drawer-floating-card': 'true',
		className: cx(styles.floatingCardWrap, isInteractiveCard && styles.floatingCardWrapInteractive),
		style: {
			width: `${layout.cardWidth}px`,
			height: `${layout.liftedHeight}px`,
		},
		onPointerDown: (ev) => ev.stopPropagation(),
		onWheel: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
		onClick: (ev) => ev.stopPropagation(),
		onContextMenu: (ev) => {
			if (!isInteractiveCard) {
				ev.preventDefault();
			}
			ev.stopPropagation();
		},
	},
	h('div', {
		ref: cardShadowRef,
		className: styles.floatingCardShadow,
		style: {
			width: `${layout.cardWidth}px`,
			height: `${layout.cardDisplayHeight}px`,
			borderRadius: `${initialSetup.liftedRadius}px`,
		},
	}),
	h('div', {
		ref: cardClipRef,
		'data-pakki-drawer-card-clip': 'true',
		className: styles.floatingCardClip,
	},
	h('div', {
		ref: cardSnapshotHostRef,
		className: isInteractiveCard ? styles.cardLiveHost : styles.cardSnapshotHost,
		style: {
			width: `${layout.originWidth}px`,
			transform: `translate3d(${layout.collarLeft}px, ${layout.collarTop}px, 0)`,
		},
	}, renderFloatingCard ? renderFloatingCard() : null),
	layout.cardClipped && h('div', {
		ref: cardFadeRef,
		className: styles.floatingCardFade,
		style: {
			top: `${Math.max(0, layout.cardDisplayHeight - 36)}px`,
		},
	}),
	),
	),
	h('div', {
		ref: drawerAnchorRef,
		'data-pakki-drawer-anchor': 'true',
		className: styles.drawerAnchor,
		style: {
			width: `${layout.drawerWidth}px`,
			transform: `translate3d(${layout.drawerRelLeft}px, ${layout.originHeight + layout.collarTop - 1}px, 0)`,
		},
		onPointerDown: (ev) => ev.stopPropagation(),
		onClick: (ev) => ev.stopPropagation(),
		onContextMenu: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
	},
	h('div', {
		ref: drawerSlideRef,
		'data-pakki-drawer-slide': 'true',
		className: styles.drawerSlide,
	},
	h('div', {
		ref: drawerSurfaceRef,
		'data-pakki-drawer-surface': 'true',
		className: styles.drawerSurface,
	}),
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
	h('div', { ref: drawerHandleRef, 'data-pakki-drawer-handle': 'true', className: styles.drawerHandle, 'aria-hidden': 'true' }),
	),
	),
	),
	),
	);

	if (renderPortal && typeof window !== 'undefined' && window.document?.body) {
		return createPortal(node, window.document.body);
	}
	return node;
}
