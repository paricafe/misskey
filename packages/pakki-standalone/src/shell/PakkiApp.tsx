/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useOverlaySnapshot } from '@/core/overlay.js';
import { bindShellScrollElement, clearPendingScrollTarget, getPendingScrollTarget } from '@/core/router.js';
import type { PakkiBridge, PakkiOverlayState, PakkiSlotTargets } from '@/core/types.js';
import { getTopDismissableLayerZIndex } from '@/motion/layers.js';
import { cx } from '@/shell/h.js';
import { isPakkiPeerRoute, shouldUseWideLayout } from '@/shell/layout-rules.js';
import shellStyles from '@/shell/pakki-shell.module.scss';
import { PakkiCommandPalette } from '@/shell/PakkiCommandPalette.js';
import { PakkiMobileNav } from '@/shell/PakkiMobileNav.js';
import { PakkiNavRail } from '@/shell/PakkiNavRail.js';
import { PakkiQuickComposer } from '@/shell/PakkiQuickComposer.js';
import { PakkiRightRail } from '@/shell/PakkiRightRail.js';
import { PakkiSideDrawer } from '@/shell/PakkiSideDrawer.js';
import { PakkiTopBar } from '@/shell/PakkiTopBar.js';
import { useDrawerStageDrag } from '@/shell/use-drawer-stage-drag.js';
import { usePakkiNavDrag } from '@/shell/use-pakki-nav-drag.js';
import { Icon } from '@/ui/index.js';

type PakkiAppProps = {
	bridge: PakkiBridge;
	onSlotsReady?: (slots: PakkiSlotTargets) => void;
	banners?: ReactNode;
	children?: ReactNode;
};

function isEditableElement(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export const PakkiApp = memo<PakkiAppProps>(({ bridge, onSlotsReady, banners, children }) => {
	const snapshot = useSyncExternalStore(bridge.subscribe, bridge.getSnapshot, bridge.getSnapshot);
	const { modals } = useOverlaySnapshot();
	const [overlay, setOverlay] = useState<PakkiOverlayState>({ kind: 'none' });
	const [wideOverride, setWideOverride] = useState(false);

	const shellElRef = useRef<HTMLDivElement | null>(null);
	const searchInputElRef = useRef<HTMLInputElement | null>(null);
	const prevPathRef = useRef(snapshot.fullPath);
	const overlayKindRef = useRef(overlay.kind);
	overlayKindRef.current = overlay.kind;
	const slotsRef = useRef<PakkiSlotTargets>({ page: null, banners: null });
	const lastEmittedRef = useRef<PakkiSlotTargets>({ page: null, banners: null });

	const notifySlotsIfChanged = useCallback(() => {
		if (!onSlotsReady) return;
		const next = slotsRef.current;
		const prev = lastEmittedRef.current;
		if (next.page === prev.page && next.banners === prev.banners) return;
		lastEmittedRef.current = { ...next };
		onSlotsReady(lastEmittedRef.current);
	}, [onSlotsReady]);

	const setBannersSlotRef = useCallback((node: HTMLDivElement | null) => {
		slotsRef.current.banners = node;
		notifySlotsIfChanged();
	}, [notifySlotsIfChanged]);

	const setPageSlotRef = useCallback((node: HTMLDivElement | null) => {
		slotsRef.current.page = node;
		notifySlotsIfChanged();
	}, [notifySlotsIfChanged]);

	const setShellRef = useCallback((node: HTMLDivElement | null) => {
		shellElRef.current = node;
		bindShellScrollElement(node);
	}, []);

	const setSearchInputRef = useCallback((node: HTMLInputElement | null) => {
		searchInputElRef.current = node;
	}, []);

	const scrollToTop = useCallback(() => {
		shellElRef.current?.scrollTo({ top: 0, behavior: snapshot.animation ? 'smooth' : 'instant' });
	}, [snapshot.animation]);

	const toggleWide = useCallback(() => {
		setWideOverride((prev) => !prev);
	}, []);

	const dismissOverlay = useCallback(() => {
		setOverlay({ kind: 'none' });
	}, []);

	const wideLayout = shouldUseWideLayout(snapshot.fullPath, snapshot.pageNeedWideArea, wideOverride);
	const isMobile = snapshot.viewport === 'mobile';
	const hideRightRail = isMobile || snapshot.viewport !== 'desktop' || wideLayout;
	const drawerOpen = overlay.kind === 'drawer';
	const hasBlockingOverlay = drawerOpen
		|| overlay.kind === 'commandPalette'
		|| Boolean(modals.postForm || modals.lightbox || modals.dialog || modals.drivePicker || modals.userPicker);

	const stageDrag = useDrawerStageDrag({
		drawerOpen,
		isMobile,
		viewport: snapshot.viewport,
		canEdgeOpen: isPakkiPeerRoute(snapshot.fullPath, Boolean(snapshot.user), Boolean(snapshot.user?.chatAvailable)),
		onSetOverlay: setOverlay,
	});

	const navDrag = usePakkiNavDrag({
		enabled: Boolean(snapshot.user) && (!isMobile || drawerOpen),
		drawerOpen,
		routeKey: snapshot.fullPath,
		viewport: snapshot.viewport,
		navPrimary: snapshot.navPrimary,
		actions: bridge.actions,
	});

	useEffect(() => {
		const handleKeydown = (ev: globalThis.KeyboardEvent) => {
			if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
				if (overlayKindRef.current !== 'commandPalette' && isEditableElement(ev.target)) {
					return;
				}
				ev.preventDefault();
				setOverlay((prev) => prev.kind === 'commandPalette' ? { kind: 'none' } : { kind: 'commandPalette' });
				return;
			}
			if (ev.key === 'Escape') {
				if (getTopDismissableLayerZIndex() > 0) return;
				setOverlay((prev) => prev.kind === 'none' ? prev : { kind: 'none' });
				return;
			}
			if (ev.key === '/' && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !isEditableElement(ev.target)) {
				ev.preventDefault();
				if (!hideRightRail && searchInputElRef.current) {
					searchInputElRef.current.focus();
				} else {
					setOverlay({ kind: 'commandPalette' });
				}
				return;
			}
			if (ev.key.toLowerCase() === 'n' && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !isEditableElement(ev.target) && snapshot.user) {
				ev.preventDefault();
				ev.stopPropagation();
				const quickInput = window.document.querySelector<HTMLTextAreaElement>('[data-pakki-quick-composer-input="true"]');
				if (quickInput) {
					quickInput.focus();
				} else {
					void bridge.actions.openCompose();
				}
			}
		};

		window.addEventListener('keydown', handleKeydown, true);
		return () => window.removeEventListener('keydown', handleKeydown, true);
	}, [bridge.actions, hideRightRail, snapshot.user]);

	useEffect(() => {
		window.document.body.dataset.pakkiDrawerOpen = drawerOpen ? 'true' : 'false';
		return () => {
			delete window.document.body.dataset.pakkiDrawerOpen;
		};
	}, [drawerOpen]);

	useLayoutEffect(() => {
		if (prevPathRef.current === snapshot.fullPath) return;
		prevPathRef.current = snapshot.fullPath;
		stageDrag.finishStageDrag({ kind: 'none' });
		const shell = shellElRef.current;
		if (!shell) return;
		const targetY = getPendingScrollTarget();
		if (targetY != null) {
			shell.scrollTop = targetY;
			if (targetY === 0 || shell.scrollTop >= targetY - 2) {
				clearPendingScrollTarget();
			}
		} else if (isMobile) {
			shell.scrollTop = 0;
		}
	}, [isMobile, snapshot.fullPath, stageDrag]);

	return (
		<div
			className={shellStyles.viewportRoot}
			data-pakki-viewport={snapshot.viewport}
			data-pakki-drawer-open={drawerOpen ? 'true' : 'false'}
		>
			<PakkiSideDrawer
				isOpen={drawerOpen}
				isRevealed={stageDrag.drawerRevealed}
				snapshot={snapshot}
				actions={bridge.actions}
				wideOverride={wideOverride}
				navDrag={navDrag}
				onToggleWide={toggleWide}
				onDismiss={dismissOverlay}
			/>

			<div
				ref={stageDrag.stageElRef}
				className={cx(
					shellStyles.stage,
					drawerOpen && !stageDrag.isDrawerDragging && shellStyles.stageDrawerOpen,
					stageDrag.isDrawerDragging && shellStyles.stageDragging,
				)}
				data-pakki-stage="true"
				data-pakki-stage-dragging={stageDrag.isDrawerDragging ? 'true' : 'false'}
			>
				<div
					ref={setShellRef}
					className={cx(shellStyles.shell, hasBlockingOverlay && shellStyles.shellLocked)}
					data-pakki-shell="true"
					onClick={(ev) => {
						if (overlay.kind === 'timelineFilter' || overlay.kind === 'timelineCustomize') {
							const target = ev.target;
							if (target instanceof Element && !target.closest('[aria-haspopup="menu"], [aria-haspopup="dialog"], [role="dialog"], [role="menu"]')) {
								setOverlay({ kind: 'none' });
							}
						}
					}}
				>
					<div className={cx(shellStyles.layout, wideLayout && shellStyles.layoutWide)}>
						{!isMobile && (
							<PakkiNavRail
								snapshot={snapshot}
								actions={bridge.actions}
								overlay={overlay}
								navDrag={navDrag}
								onSetOverlay={setOverlay}
								onScrollToTop={scrollToTop}
							/>
						)}

						<main
							className={cx(
								shellStyles.centerColumn,
								wideLayout && !isMobile && shellStyles.centerColumnWide,
								isMobile && shellStyles.centerColumnMobile,
							)}
							inert={drawerOpen ? true : undefined}
						>
							<PakkiTopBar
								snapshot={snapshot}
								actions={bridge.actions}
								overlay={overlay}
								onSetOverlay={setOverlay}
								onScrollToTop={scrollToTop}
							/>

							<div id="pakki-banners-slot" ref={setBannersSlotRef} className={shellStyles.bannersSlot}>
								{banners}
							</div>

							<PakkiQuickComposer snapshot={snapshot} actions={bridge.actions} />

							<div id="pakki-page-slot" ref={setPageSlotRef} className={shellStyles.pageSlot}>
								{children}
							</div>
						</main>

						<PakkiRightRail
							snapshot={snapshot}
							actions={bridge.actions}
							hidden={hideRightRail}
							searchInputRef={setSearchInputRef}
							onSetOverlay={setOverlay}
							inert={drawerOpen ? true : undefined}
						/>
					</div>

					{drawerOpen && (
						<div
							ref={stageDrag.dismissShieldRef}
							className={shellStyles.stageDismissShield}
							data-pakki-stage-dismiss="true"
							onClick={() => {
								if (navDrag.shouldSuppressClick() || stageDrag.shouldSuppressShieldClick()) return;
								dismissOverlay();
							}}
						/>
					)}
				</div>

				{isMobile && (
					<PakkiMobileNav
						snapshot={snapshot}
						actions={bridge.actions}
						onScrollToTop={scrollToTop}
						inert={drawerOpen ? true : undefined}
					/>
				)}
			</div>

			<PakkiCommandPalette
				isOpen={overlay.kind === 'commandPalette'}
				snapshot={snapshot}
				actions={bridge.actions}
				wideOverride={wideOverride}
				onToggleWide={toggleWide}
				onDismiss={dismissOverlay}
			/>

			{navDrag.active && (
				<div
					ref={navDrag.setGhostRef}
					className={cx(
						shellStyles.navDragGhost,
						snapshot.viewport === 'compact' && navDrag.active.source === 'primary' && shellStyles.navItemCompact,
					)}
					data-pakki-nav-ghost={navDrag.active.item.id}
					style={{
						width: `${navDrag.active.width}px`,
						transform: `translate3d(${Math.round(navDrag.active.pointerX - navDrag.active.offsetX)}px, ${Math.round(navDrag.active.pointerY - navDrag.active.offsetY)}px, 0)`,
					}}
				>
					<span className={shellStyles.navIconWrap}>
						<Icon name={navDrag.active.item.icon} />
					</span>
					{!(snapshot.viewport === 'compact' && navDrag.active.source === 'primary') && (
						<span className={shellStyles.navLabel}>{navDrag.active.item.label}</span>
					)}
				</div>
			)}
		</div>
	);
});
