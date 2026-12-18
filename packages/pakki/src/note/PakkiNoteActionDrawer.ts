/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { consumeDismissPress } from '../ui/pakki-dismiss-press.js';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useOptionalPakkiSnapshot } from '../core/host-context.js';
import { runPakkiSpringGroup, shouldAnimatePakki } from '../core/pakki-motion.js';
import { pakkiI18n } from '../core/runtime.js';
import { acquirePakkiOverlayViewport } from '../overlays/compose-viewport.js';
import { acquirePakkiFocusTrap, acquirePakkiInert, claimPakkiZIndex, lockPakkiBodyScroll } from '../overlays/overlay-stack.js';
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
	isPointOnSelectableText,
	makePakkiNotePreviewReadOnly,
	measurePakkiNoteCardCollar,
	measurePakkiNoteCardRadii,
	preparePakkiNoteCardSnapshot,
	resolvePakkiDrawerZIndex,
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
import type { MouseEvent as ReactMouseEvent, ReactNode, SyntheticEvent } from 'react';

export type PakkiNoteActionDrawerProps = {
	originEl: HTMLElement;
	items: readonly PakkiMenuItemInput[];
	panel?: {
		label: string;
		trigger: HTMLElement;
		animation?: boolean;
		onClosing: () => void;
		render: (close: () => void) => ReactNode;
	};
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

function isolatePreviewEvent(ev: SyntheticEvent) {
	ev.stopPropagation();
}

function blockPreviewActivation(ev: SyntheticEvent) {
	ev.stopPropagation();
	ev.preventDefault();
}

function previewSelection(card: HTMLElement): Range | null {
	const selection = card.ownerDocument.getSelection();
	if (!selection?.rangeCount || selection.isCollapsed || !card.contains(selection.anchorNode)) return null;
	return selection.getRangeAt(0);
}

export function PakkiNoteActionDrawer({
	originEl,
	items,
	panel,
	anchorX,
	onClose,
	onNavigate,
	renderFloatingCard,
	renderPortal = true,
}: PakkiNoteActionDrawerProps) {
	const isLiveCard = Boolean(renderFloatingCard);
	const snapshot = useOptionalPakkiSnapshot();
	const immediate = snapshot?.animation === false || panel?.animation === false;
	const panelTrigger = panel?.trigger;
	const [panelReady, setPanelReady] = useState(() => !panelTrigger || immediate || !shouldAnimatePakki());
	const panelClosingRef = useRef(panel?.onClosing);
	panelClosingRef.current = panel?.onClosing;
	const initialFullPathRef = useRef(snapshot?.fullPath);
	const [zIndex] = useState(() => resolvePakkiDrawerZIndex(originEl, () => claimPakkiZIndex('low')));
	const [submenuStack, setSubmenuStack] = useState<SubmenuFrame[]>([]);
	const [asyncTick, setAsyncTick] = useState(0);
	const asyncCacheRef = useRef(new WeakMap<Promise<unknown>, PakkiMenuItem | null>());

	const overlayRootRef = useRef<HTMLDivElement | null>(null);
	const backdropRef = useRef<HTMLDivElement | null>(null);
	const stageRef = useRef<HTMLDivElement | null>(null);
	const cardShadowRef = useRef<HTMLDivElement | null>(null);
	const cardClipRef = useRef<HTMLDivElement | null>(null);
	const cardSnapshotHostRef = useRef<HTMLDivElement | null>(null);
	const cardFadeRef = useRef<HTMLDivElement | null>(null);
	const selectionAtPress = useRef<Range | null>(null);
	const drawerAnchorRef = useRef<HTMLDivElement | null>(null);
	const drawerSlideRef = useRef<HTMLDivElement | null>(null);
	const drawerSurfaceRef = useRef<HTMLDivElement | null>(null);
	const drawerPanelRef = useRef<HTMLDivElement | null>(null);
	const drawerHandleRef = useRef<HTMLSpanElement | null>(null);

	const [initialSetup] = useState(() => {
		const collar = measurePakkiNoteCardCollar(originEl);
		const { originRadius, liftedRadius } = measurePakkiNoteCardRadii(originEl);
		const rect = originEl.getBoundingClientRect();
		const pendingAsyncCount = items.reduce((acc, entry) => acc + (isPromisePakkiMenuItem(entry) ? 1 : 0), 0);
		const viewport = panelTrigger && typeof window !== 'undefined' ? window.visualViewport : null;
		const baseLayout = computePakkiNoteDrawerLayout({
			originRect: {
				left: rect.left,
				top: rect.top,
				width: rect.width,
				height: rect.height,
			},
			viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 1024,
			viewportHeight: viewport?.height || (typeof window !== 'undefined' ? window.innerHeight : 768),
			viewportTop: viewport?.offsetTop,
			fillPanel: !!panelTrigger,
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
	const layoutViewportOriginRef = useRef<{ left: number; top: number; height: number }>({
		left: 0,
		top: panelTrigger && typeof window !== 'undefined' ? Math.max(0, window.visualViewport?.offsetTop ?? 0) : 0,
		height: panelTrigger && typeof window !== 'undefined'
			? (window.visualViewport?.height || window.innerHeight)
			: (typeof window !== 'undefined' ? window.innerHeight : 768),
	});
	const repositionOffsetYRef = useRef(0);
	const repositionMotionRef = useRef<PakkiMotionHandle | null>(null);
	const closeScreenTargetRef = useRef<{ left: number; top: number } | null>(null);

	const cardProgressRef = useRef(0);
	const drawerProgressRef = useRef(0);
	const measuredPanelHeightRef = useRef<number>(layout.effectiveDrawerHeight);
	const stickyCompensationsRef = useRef<PakkiStickyCompensation[]>([]);
	const mountedOnceRef = useRef(false);
	const motionRef = useRef<PakkiMotionHandle | null>(null);
	const closingRef = useRef(false);
	const closedRef = useRef(false);
	const fallbackTimerRef = useRef<number | null>(null);
	const releaseSuppressionRef = useRef<(() => void) | null>(null);
	const originRestoredRef = useRef(false);
	const releasePanelRef = useRef<(() => void) | null>(null);
	const triggerRef = useRef<HTMLElement | null>(null);
	const savedOriginStyleRef = useRef<{ opacity: string; pointerEvents: string } | null>(null);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	const restoreOrigin = useCallback(() => {
		if (originRestoredRef.current) return;
		originRestoredRef.current = true;
		repositionMotionRef.current?.cancel();
		repositionMotionRef.current = null;
		repositionOffsetYRef.current = 0;
		const saved = savedOriginStyleRef.current;
		originEl.style.opacity = saved?.opacity ?? '';
		originEl.style.pointerEvents = saved?.pointerEvents ?? '';
		releasePanelRef.current?.();
		releasePanelRef.current = null;
	}, [originEl]);

	const applyFrame = useCallback(() => {
		const cur = layoutRef.current;
		let activeLayout = cur;
		if (closingRef.current && closeScreenTargetRef.current && originEl.isConnected && typeof window !== 'undefined') {
			const originRect = originEl.getBoundingClientRect();
			if (originRect.width > 0 && originRect.height > 0) {
				const rootEl = renderPortal ? overlayRootRef.current : null;
				const rootRect = rootEl?.isConnected ? rootEl.getBoundingClientRect() : null;
				const rootLeft = rootRect?.left ?? 0;
				const rootTop = rootRect?.top ?? 0;
				const vp = panelTrigger ? window.visualViewport : null;
				const vpLeft = Math.max(0, vp?.offsetLeft ?? 0, -rootLeft);
				const vpTop = Math.max(0, vp?.offsetTop ?? 0, -rootTop);
				const liveOriginLeft = originRect.left - rootLeft;
				const liveOriginTop = originRect.top - rootTop;
				const liveTargetStageX = vpLeft + closeScreenTargetRef.current.left;
				const liveTargetStageY = vpTop + closeScreenTargetRef.current.top;
				activeLayout = {
					...cur,
					originLeft: liveOriginLeft,
					originTop: liveOriginTop,
					cardTargetTop: liveTargetStageY,
					cardDeltaX: liveTargetStageX - (liveOriginLeft - cur.collarLeft),
					cardDeltaY: liveTargetStageY - (liveOriginTop - cur.collarTop),
				};
			}
		}
		const baseFrame = computePakkiNoteDrawerFrame({
			layout: activeLayout,
			cardProgress: cardProgressRef.current,
			drawerProgress: drawerProgressRef.current,
			originRadius: initialSetup.originRadius,
			liftedRadius: initialSetup.liftedRadius,
			panelHeight: measuredPanelHeightRef.current,
		});
		if (panelTrigger && drawerPanelRef.current && measuredPanelHeightRef.current > 0) {
			drawerPanelRef.current.style.height = `${measuredPanelHeightRef.current.toFixed(2)}px`;
		}
		const frame = repositionOffsetYRef.current !== 0
			? { ...baseFrame, stageY: baseFrame.stageY + repositionOffsetYRef.current }
			: baseFrame;
		applyPakkiNoteDrawerFrameDom({
			backdropEl: backdropRef.current,
			stageEl: stageRef.current,
			cardShadowEl: cardShadowRef.current,
			cardClipEl: cardClipRef.current,
			cardFadeEl: cardFadeRef.current,
			drawerAnchorEl: drawerAnchorRef.current,
			drawerSlideEl: drawerSlideRef.current,
			drawerSurfaceEl: drawerSurfaceRef.current,
			drawerPanelEl: drawerPanelRef.current,
			drawerHandleEl: drawerHandleRef.current,
			stickyCompensations: stickyCompensationsRef.current,
		}, frame, activeLayout.drawerRelLeft);
	}, [initialSetup.liftedRadius, initialSetup.originRadius, originEl, panelTrigger, renderPortal]);

	const animateTo = useCallback((to: 0 | 1, onComplete?: () => void) => {
		motionRef.current?.cancel();
		motionRef.current = runPakkiSpringGroup({
			immediate,
			tracks: [
				{
					from: cardProgressRef.current,
					to,
					config: to === 1 ? PAKKI_NOTE_DRAWER_SPRINGS.cardLift : PAKKI_NOTE_DRAWER_SPRINGS.drawerClose,
					onUpdate: (value) => { cardProgressRef.current = value; },
				},
				{
					from: drawerProgressRef.current,
					to,
					config: to === 1 ? PAKKI_NOTE_DRAWER_SPRINGS.drawerOpen : PAKKI_NOTE_DRAWER_SPRINGS.drawerClose,
					onUpdate: (value) => { drawerProgressRef.current = value; },
				},
			],
			onFrame: applyFrame,
			onComplete,
		});
	}, [applyFrame, immediate]);

	const finishClose = useCallback(() => {
		if (closedRef.current) return;
		closedRef.current = true;
		if (fallbackTimerRef.current != null) {
			window.clearTimeout(fallbackTimerRef.current);
			fallbackTimerRef.current = null;
		}
		motionRef.current?.cancel();
		releaseSuppressionRef.current?.();
		releaseSuppressionRef.current = null;
		restoreOrigin();
		onCloseRef.current();
	}, [restoreOrigin]);

	const requestClose = useCallback(() => {
		if (closingRef.current || closedRef.current) return;
		closingRef.current = true;
		const cur = layoutRef.current;
		const vpOrigin = layoutViewportOriginRef.current;
		repositionMotionRef.current?.cancel();
		repositionMotionRef.current = null;
		closeScreenTargetRef.current = {
			left: (cur.cardLeft - cur.cardInset) - vpOrigin.left,
			top: (cur.cardTargetTop - vpOrigin.top) + repositionOffsetYRef.current,
		};
		repositionOffsetYRef.current = 0;
		const root = overlayRootRef.current ?? stageRef.current?.parentElement;
		if (root) root.inert = true;
		releasePanelRef.current?.();
		releasePanelRef.current = null;
		if (panelClosingRef.current) {
			if (drawerPanelRef.current) drawerPanelRef.current.inert = true;
			panelClosingRef.current();
		}
		fallbackTimerRef.current = window.setTimeout(finishClose, 380);
		animateTo(0, finishClose);
	}, [animateTo, finishClose]);

	const handleBack = useEffectEvent(() => {
		if (submenuStack.length) setSubmenuStack(prev => prev.slice(0, -1));
		else requestClose();
	});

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
		if (panelReady) return;
		// The fixed-height panel is fully clipped at rest. Mount its contents before the first spring frame.
		const frame = window.requestAnimationFrame(() => {
			if (!closingRef.current) flushSync(() => setPanelReady(true));
		});
		return () => window.cancelAnimationFrame(frame);
	}, [panelReady]);

	useLayoutEffect(() => {
		if (panelTrigger && !originEl.isConnected) {
			onCloseRef.current();
			return;
		}
		clearPakkiWindowSelection();
		if (!panelTrigger) releaseSuppressionRef.current = acquirePakkiSelectionSuppression();
		const active = window.document.activeElement;
		triggerRef.current = active instanceof HTMLElement && originEl.contains(active) ? active : null;
		originRestoredRef.current = false;
		savedOriginStyleRef.current = {
			opacity: originEl.style.opacity,
			pointerEvents: originEl.style.pointerEvents,
		};

		const snapshotHost = cardSnapshotHostRef.current;
		const stopWatchingPreview = isLiveCard && snapshotHost ? makePakkiNotePreviewReadOnly(snapshotHost) : null;
		if (isLiveCard) {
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
		window.addEventListener('pointerdown', releaseSuppressionOnce, { capture: true, once: true, passive: true });
		window.addEventListener('pointerup', releaseSuppressionOnce, { capture: true, once: true, passive: true });
		window.addEventListener('touchend', releaseSuppressionOnce, { capture: true, once: true, passive: true });
		window.addEventListener('pointercancel', releaseSuppressionOnce, { capture: true, once: true, passive: true });

		const visualViewport = panelTrigger ? window.visualViewport : null;
		const panelHeight = panelTrigger ? undefined : drawerPanelRef.current?.offsetHeight || drawerPanelRef.current?.scrollHeight || undefined;
		const drawerRoot = overlayRootRef.current ?? stageRef.current?.parentElement ?? null;
		if (drawerRoot) {
			const panelEl = drawerPanelRef.current;
			panelEl?.focus({ preventScroll: true });
			const releaseTrap = acquirePakkiFocusTrap(drawerRoot, { onBack: handleBack, returnFocusTo: panelTrigger ?? triggerRef.current, coveredBy: panelEl ?? undefined });
			const releaseScroll = panelTrigger ? lockPakkiBodyScroll() : undefined;
			const releaseOrigin = !panelTrigger && isLiveCard && !originEl.contains(drawerRoot) ? acquirePakkiInert(originEl) : undefined;
			releasePanelRef.current = () => {
				releaseOrigin?.();
				releaseScroll?.();
				releaseTrap();
			};
		}
		let baseViewportWidth = window.innerWidth;
		let baseViewportHeight = Math.max(window.innerHeight, visualViewport?.height ?? 0);

		const readViewportAlignedLayout = (
			originRect: DOMRect,
			activeBaseVpHeight?: number,
			activeAnchorCardTop?: number,
			overrideVpHeight?: number,
		) => {
			const rootRect = renderPortal && drawerRoot?.isConnected ? drawerRoot.getBoundingClientRect() : null;
			const rootLeft = rootRect?.left ?? 0;
			const rootTop = rootRect?.top ?? 0;
			const vpLeft = panelTrigger ? Math.max(0, visualViewport?.offsetLeft ?? 0, -rootLeft) : Math.max(0, -rootLeft);
			const vpTop = panelTrigger ? Math.max(0, visualViewport?.offsetTop ?? 0, -rootTop) : Math.max(0, -rootTop);
			const vpHeight = overrideVpHeight ?? (visualViewport?.height || window.innerHeight);
			const computed = computePakkiNoteDrawerLayout({
				originRect: {
					left: originRect.left - rootLeft,
					top: originRect.top - rootTop,
					width: originRect.width,
					height: originRect.height,
				},
				viewportWidth: window.innerWidth,
				viewportHeight: vpHeight,
				viewportTop: vpTop,
				baseViewportHeight: activeBaseVpHeight,
				anchorCardTop: activeAnchorCardTop,
				fillPanel: !!panelTrigger,
				measuredDrawerHeight: panelHeight,
				pendingAsyncCount: initialSetup.pendingAsyncCount,
				anchorX: anchorX != null ? anchorX - rootLeft : undefined,
				cardCollar: initialSetup.collar,
			});
			return { computed, vpLeft, vpTop, vpHeight };
		};
		const latestRect = originEl.getBoundingClientRect();
		let lastObservedHeight = isLiveCard && snapshotHost ? snapshotHost.offsetHeight : 0;
		if (lastObservedHeight <= 0) lastObservedHeight = latestRect.height;
		const initialMeasured = readViewportAlignedLayout(latestRect, baseViewportHeight, undefined);
		const finalLayout = initialMeasured.computed;
		let restingCardTopScreen = finalLayout.cardTargetTop - initialMeasured.vpTop;
		layoutViewportOriginRef.current = {
			left: initialMeasured.vpLeft,
			top: initialMeasured.vpTop,
			height: initialMeasured.vpHeight,
		};
		layoutRef.current = finalLayout;
		measuredPanelHeightRef.current = panelHeight && panelHeight > 0 ? panelHeight : finalLayout.effectiveDrawerHeight;
		mountedOnceRef.current = true;
		setLayout(finalLayout);

		originEl.style.opacity = '0';
		if (!panelTrigger) originEl.style.pointerEvents = 'none';
		applyFrame();

		let cardResizeRaf: number | null = null;
		const cardResizeObserver = isLiveCard && snapshotHost && typeof window.ResizeObserver === 'function'
			? new window.ResizeObserver(([{ borderBoxSize = [] }]) => {
				if (!mountedOnceRef.current || closingRef.current || closedRef.current) return;
				const nextHeight = Math.round(borderBoxSize[0]?.blockSize ?? snapshotHost.offsetHeight);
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

		animateTo(1);

		const syncPanelViewportLayout = (overrideVpHeight?: number) => {
			if (closedRef.current) return;
			if (closingRef.current) {
				applyFrame();
				return;
			}
			const rect = originEl.getBoundingClientRect();
			if (!originEl.isConnected || !rect.width || !rect.height) {
				requestClose();
				return;
			}
			const curVpHeight = overrideVpHeight ?? (visualViewport?.height || window.innerHeight);
			if (window.innerWidth !== baseViewportWidth || curVpHeight > baseViewportHeight) {
				baseViewportWidth = window.innerWidth;
				baseViewportHeight = Math.max(window.innerHeight, curVpHeight);
			}
			const isCompressed = baseViewportHeight - curVpHeight > 80;
			const prevLayout = layoutRef.current;
			const prevVp = layoutViewportOriginRef.current;
			const prevScreenTop = (prevLayout.cardTargetTop - prevVp.top) + repositionOffsetYRef.current;
			const prevPanelHeight = measuredPanelHeightRef.current;
			const next = readViewportAlignedLayout(
				rect,
				baseViewportHeight,
				isCompressed ? restingCardTopScreen : undefined,
				curVpHeight,
			);
			const nextScreenTop = next.computed.cardTargetTop - next.vpTop;
			if (!isCompressed) {
				restingCardTopScreen = nextScreenTop;
			}
			const vpHeightDelta = Math.abs(next.vpHeight - prevVp.height);
			const screenDeltaY = prevScreenTop - nextScreenTop;
			const targetPanelHeight = next.computed.effectiveDrawerHeight;
			const panelDeltaH = Math.abs(targetPanelHeight - prevPanelHeight);

			layoutViewportOriginRef.current = {
				left: next.vpLeft,
				top: next.vpTop,
				height: next.vpHeight,
			};
			layoutRef.current = next.computed;

			if (
				!immediate
				&& shouldAnimatePakki()
				&& cardProgressRef.current > 0.95
				&& vpHeightDelta > 64
				&& (Math.abs(screenDeltaY) > 2 || panelDeltaH > 16)
			) {
				repositionMotionRef.current?.cancel();
				repositionOffsetYRef.current = screenDeltaY;
				measuredPanelHeightRef.current = prevPanelHeight;
				repositionMotionRef.current = runPakkiSpringGroup({
					tracks: [
						{
							from: screenDeltaY,
							to: 0,
							config: PAKKI_NOTE_DRAWER_SPRINGS.cardLift,
							onUpdate: (val) => { repositionOffsetYRef.current = val; },
						},
						{
							from: prevPanelHeight,
							to: targetPanelHeight,
							config: PAKKI_NOTE_DRAWER_SPRINGS.cardLift,
							onUpdate: (val) => { measuredPanelHeightRef.current = val; },
						},
					],
					onFrame: () => {
						if (!closingRef.current && !closedRef.current) applyFrame();
					},
					onComplete: () => {
						repositionOffsetYRef.current = 0;
						measuredPanelHeightRef.current = targetPanelHeight;
						repositionMotionRef.current = null;
						if (!closingRef.current && !closedRef.current) applyFrame();
					},
				});
			} else {
				repositionMotionRef.current?.cancel();
				repositionMotionRef.current = null;
				repositionOffsetYRef.current = 0;
				measuredPanelHeightRef.current = targetPanelHeight;
			}

			setLayout(next.computed);
		};

		const onWindowResize = () => {
			if (closedRef.current) return;
			if (closingRef.current) {
				applyFrame();
				return;
			}
			if (!panelTrigger) return requestClose();
			syncPanelViewportLayout();
		};

		let initializedOverlayViewport = false;
		let lastInnerWidth = window.innerWidth;
		let lastLayoutHeight = window.innerHeight;
		let lastVisibleHeight = visualViewport?.height || window.innerHeight;
		let lastVpTop = 0;
		let lastOverlayRootTop = 0;
		const releaseOverlayViewport = renderPortal && drawerRoot
			? acquirePakkiOverlayViewport(drawerRoot, {
				onViewport: (vp) => {
					const effectiveVpHeight = Math.min(vp.visibleHeight, vp.anticipatedVisibleHeight);
					if (!initializedOverlayViewport) {
						initializedOverlayViewport = true;
						lastInnerWidth = vp.innerWidth;
						lastLayoutHeight = vp.layoutHeight;
						lastVisibleHeight = effectiveVpHeight;
						lastVpTop = vp.top;
						lastOverlayRootTop = vp.rootTop;
						return;
					}
					const windowSizeChanged = vp.innerWidth !== lastInnerWidth || vp.layoutHeight !== lastLayoutHeight;
					const viewportChanged = windowSizeChanged
						|| effectiveVpHeight !== lastVisibleHeight
						|| vp.top !== lastVpTop
						|| vp.rootTop !== lastOverlayRootTop;
					lastInnerWidth = vp.innerWidth;
					lastLayoutHeight = vp.layoutHeight;
					lastVisibleHeight = effectiveVpHeight;
					lastVpTop = vp.top;
					lastOverlayRootTop = vp.rootTop;
					if (closedRef.current) return;
					if (closingRef.current) {
						if (viewportChanged) applyFrame();
						return;
					}
					if (!originEl.isConnected) {
						requestClose();
						return;
					}
					if (!panelTrigger) {
						if (windowSizeChanged) requestClose();
						return;
					}
					if (!viewportChanged) return;
					syncPanelViewportLayout(effectiveVpHeight);
				},
			})
			: undefined;

		if (!releaseOverlayViewport) {
			window.addEventListener('resize', onWindowResize, { passive: true });
			visualViewport?.addEventListener('resize', onWindowResize);
			visualViewport?.addEventListener('scroll', onWindowResize);
		}

		return () => {
			window.clearTimeout(suppressionTimer);
			stopWatchingPreview?.();
			window.removeEventListener('pointerdown', releaseSuppressionOnce, true);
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
			repositionMotionRef.current?.cancel();
			repositionMotionRef.current = null;
			motionRef.current?.cancel();
			releaseSuppressionOnce();
			if (!releaseOverlayViewport) {
				window.removeEventListener('resize', onWindowResize);
				visualViewport?.removeEventListener('resize', onWindowResize);
				visualViewport?.removeEventListener('scroll', onWindowResize);
			}
			releaseOverlayViewport?.();
			restoreOrigin();
		};
	}, [anchorX, animateTo, applyFrame, immediate, initialSetup.collar, initialSetup.pendingAsyncCount, isLiveCard, originEl, panelTrigger, renderPortal, requestClose, restoreOrigin]);

	useLayoutEffect(() => {
		if (panelTrigger) applyFrame();
	}, [applyFrame, layout, panelTrigger]);

	useEffect(() => {
		if (snapshot?.fullPath !== initialFullPathRef.current) {
			finishClose();
		}
	}, [finishClose, snapshot?.fullPath]);

	useEffect(() => {
		if (panelTrigger || !mountedOnceRef.current || closingRef.current || closedRef.current) return;
		const nextH = drawerPanelRef.current?.offsetHeight || drawerPanelRef.current?.scrollHeight || 0;
		if (nextH <= 0 || nextH === measuredPanelHeightRef.current) return;
		measuredPanelHeightRef.current = nextH;
		applyFrame();
	}, [applyFrame, panelTrigger, resolvedItems]);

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

	const panelContent = useMemo(() => panel?.render(requestClose), [panel, requestClose]);
	const handle = h('span', { ref: drawerHandleRef, 'data-pakki-drawer-handle': 'true', className: styles.drawerHandle, 'aria-hidden': 'true' });
	const node = h('div', {
		ref: overlayRootRef,
		role: 'presentation',
		'data-pakki-note-action-drawer-root': 'true',
		'data-pakki-layer-z': String(zIndex),
		className: cx(styles.overlayRoot, panel && styles.panelOverlay),
		style: { zIndex },
		onKeyDown: ev => { if (ev.key !== 'Escape') isolatePreviewEvent(ev); },
	},
	h('div', {
		ref: backdropRef,
		'data-pakki-drawer-backdrop': 'true',
		className: styles.backdrop,
		onPointerDown: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
			consumeDismissPress(ev);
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
			if (panel) requestClose();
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
			width: `${layout.stageWidth}px`,
			transform: `translate3d(${layout.originLeft - layout.collarLeft}px, ${layout.originTop - layout.collarTop}px, 0)`,
		},
	},
	h('div', {
		'data-pakki-drawer-floating-card': 'true',
		className: styles.floatingCardWrap,
		style: {
			width: `${layout.stageWidth}px`,
			height: `${layout.liftedHeight}px`,
		},
		onPointerDownCapture: ev => {
			ev.stopPropagation();
			selectionAtPress.current = previewSelection(ev.currentTarget)?.cloneRange() ?? null;
		},
		onMouseDownCapture: isolatePreviewEvent,
		onTouchStartCapture: isolatePreviewEvent,
		onMouseOverCapture: isolatePreviewEvent,
		onPointerOverCapture: isolatePreviewEvent,
		onClickCapture: ev => {
			blockPreviewActivation(ev);
			const before = selectionAtPress.current;
			selectionAtPress.current = null;
			const selected = previewSelection(ev.currentTarget);
			// A selection drag can finish in the margin and dispatch a click there.
			if (selected && (!before
				|| selected.startContainer !== before.startContainer || selected.startOffset !== before.startOffset
				|| selected.endContainer !== before.endContainer || selected.endOffset !== before.endOffset)) return;
			if (isLiveCard && isPointOnSelectableText(ev.target, ev.clientX, ev.clientY, 0)) return;
			requestClose();
		},
		onAuxClickCapture: blockPreviewActivation,
		onDoubleClickCapture: isolatePreviewEvent,
		onKeyDownCapture: isolatePreviewEvent,
		onContextMenuCapture: isLiveCard ? isolatePreviewEvent : blockPreviewActivation,
		onWheel: (ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		},
	},
	h('div', {
		ref: cardShadowRef,
		className: styles.floatingCardShadow,
		style: {
			left: `${layout.cardInset}px`,
			width: `${layout.cardWidth}px`,
			height: `${layout.cardDisplayHeight}px`,
			borderRadius: `${initialSetup.liftedRadius}px`,
		},
	}),
	h('div', {
		ref: cardClipRef,
		'data-pakki-drawer-card-clip': 'true',
		className: cx(styles.floatingCardClip, isLiveCard && styles.floatingCardSelectable),
	},
	h('div', {
		ref: cardSnapshotHostRef,
		className: isLiveCard ? styles.cardLiveHost : styles.cardSnapshotHost,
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
		style: { transformOrigin: `${layout.drawerOriginX}px 12px` },
	}),
	h('div', {
		ref: drawerPanelRef,
		role: panel ? 'dialog' : 'menu',
		tabIndex: -1,
		'data-pakki-drawer-panel': 'true',
		'aria-label': panel?.label ?? pakkiI18n.ts.menu,
		'aria-modal': panel ? true : undefined,
		className: styles.drawerPanel,
		style: panel ? { height: `${layout.effectiveDrawerHeight}px` } : { maxHeight: `${layout.maxDrawerHeight}px` },
	},
	submenuStack.length > 0 && h('button', {
		type: 'button',
		className: cx('_button', styles.submenuBack),
		onClick: () => setSubmenuStack((prev) => prev.slice(0, -1)),
	},
	h('i', { className: 'ti ti-chevron-left ti-fw' }),
	h('span', { className: styles.submenuBackTitle }, currentSubmenuTitle || pakkiI18n.ts.goBack),
	),
	panel ? panelReady && panelContent : h('div', { className: styles.drawerItems },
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
	panel
		? h('button', {
			type: 'button',
			className: cx('_button', styles.panelDismiss),
			'aria-label': pakkiI18n.ts.close,
			onClick: requestClose,
		}, handle)
		: handle,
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
