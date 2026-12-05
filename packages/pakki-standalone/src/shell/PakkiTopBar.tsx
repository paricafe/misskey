/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { i18n } from '@/core/i18n.js';
import type { PakkiBridgeActions, PakkiOverlayState, PakkiSnapshot } from '@/core/types.js';
import { claimZIndex, measureSafeContentBounds, registerDismissableLayer } from '@/motion/layers.js';
import { cx } from '@/shell/h.js';
import { PakkiTimelineCustomizer } from '@/shell/PakkiTimelineCustomizer.js';
import styles from '@/shell/pakki-components.module.scss';
import shellStyles from '@/shell/pakki-shell.module.scss';
import { Icon } from '@/ui/index.js';

type PakkiTopBarProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	overlay: PakkiOverlayState;
	hideRightRail?: boolean;
	onSetOverlay: (next: PakkiOverlayState) => void;
	onScrollToTop: () => void;
};

export const PakkiTopBar = memo<PakkiTopBarProps>(({
	snapshot,
	actions,
	overlay,
	hideRightRail,
	onSetOverlay,
	onScrollToTop,
}) => {
	const headerRef = useRef<HTMLElement | null>(null);
	const tabListWrapRef = useRef<HTMLDivElement | null>(null);
	const tabListRef = useRef<HTMLDivElement | null>(null);
	const tabElsRef = useRef<Record<string, HTMLButtonElement | null>>({});
	const filterButtonRef = useRef<HTMLButtonElement | null>(null);
	const filterPopoverRef = useRef<HTMLDivElement | null>(null);
	const customizeBtnRef = useRef<HTMLButtonElement | null>(null);
	const [indicatorBox, setIndicatorBox] = useState<{ x: number; w: number }>({ x: 0, w: 0 });
	const [filterCoords, setFilterCoords] = useState<{ left: number; top: number }>({ left: 16, top: 64 });
	const [wideFromShell, setWideFromShell] = useState(false);
	const filterOpen = overlay.kind === 'timelineFilter';
	const customizeOpen = overlay.kind === 'timelineCustomize';
	const drawerOpen = overlay.kind === 'drawer';
	const isMobile = snapshot.viewport === 'mobile';
	const tabsSignature = snapshot.timelineTabs.map((tab) => `${tab.key}:${tab.label}`).join('|');
	const filterZIndex = useMemo(() => (filterOpen ? claimZIndex('menu', filterButtonRef.current) : 0), [filterOpen]);

	useLayoutEffect(() => {
		if (hideRightRail != null || isMobile) return;
		const mainEl = headerRef.current?.closest('main');
		if (!mainEl) return;
		const sync = () => {
			setWideFromShell(mainEl.classList.contains(shellStyles.centerColumnWide));
		};
		sync();
		if (typeof MutationObserver === 'undefined') return;
		const observer = new MutationObserver(sync);
		observer.observe(mainEl, { attributes: true, attributeFilter: ['class'] });
		return () => observer.disconnect();
	}, [hideRightRail, isMobile, snapshot.fullPath, snapshot.pageNeedWideArea, snapshot.viewport]);

	const measureIndicator = useCallback(() => {
		const activeEl = tabElsRef.current[snapshot.timelineSrc];
		if (!activeEl) {
			setIndicatorBox({ x: 0, w: 0 });
			return;
		}
		const wrapEl = tabListWrapRef.current;
		if (wrapEl && !drawerOpen) {
			const left = activeEl.offsetLeft;
			const right = left + activeEl.offsetWidth;
			const viewLeft = wrapEl.scrollLeft;
			const viewRight = viewLeft + wrapEl.clientWidth;
			if (left < viewLeft) {
				wrapEl.scrollLeft = left;
			} else if (right > viewRight) {
				wrapEl.scrollLeft = right - wrapEl.clientWidth;
			}
		}
		setIndicatorBox({
			x: activeEl.offsetLeft,
			w: activeEl.offsetWidth,
		});
	}, [drawerOpen, snapshot.timelineSrc]);

	useLayoutEffect(() => {
		measureIndicator();
		const listEl = tabListRef.current;
		if (!listEl || typeof ResizeObserver === 'undefined') return;
		const observer = new ResizeObserver(() => measureIndicator());
		observer.observe(listEl);
		return () => observer.disconnect();
	}, [measureIndicator, snapshot.isTimelineRoute, tabsSignature, isMobile]);

	useEffect(() => {
		const el = headerRef.current;
		if (!el || !isMobile) return;
		const guardTouchMove = (ev: globalThis.TouchEvent) => {
			if (!ev.cancelable) return;
			const target = ev.target;
			if (target instanceof Node && tabListWrapRef.current?.contains(target)) return;
			ev.preventDefault();
		};
		el.addEventListener('touchmove', guardTouchMove, { passive: false });
		return () => {
			el.removeEventListener('touchmove', guardTouchMove);
		};
	}, [isMobile]);

	useEffect(() => {
		if (!filterOpen) return;
		const unreg = registerDismissableLayer(filterZIndex, () => onSetOverlay({ kind: 'none' }));
		const onPointerDown = (ev: PointerEvent) => {
			const target = ev.target;
			if (!(target instanceof Node)) return;
			if (filterPopoverRef.current?.contains(target) || filterButtonRef.current?.contains(target)) return;
			onSetOverlay({ kind: 'none' });
		};
		window.document.addEventListener('pointerdown', onPointerDown, true);
		return () => {
			unreg();
			window.document.removeEventListener('pointerdown', onPointerDown, true);
		};
	}, [filterOpen, filterZIndex, onSetOverlay]);

	useLayoutEffect(() => {
		if (!filterOpen) return;
		const updatePos = () => {
			const anchor = filterButtonRef.current;
			const pop = filterPopoverRef.current;
			const bounds = measureSafeContentBounds(anchor, 8);
			const w = pop?.offsetWidth || 256;
			const h = pop?.offsetHeight || 280;
			if (!anchor) {
				setFilterCoords({ left: Math.max(bounds.left, bounds.right - w), top: bounds.top });
				return;
			}
			const r = anchor.getBoundingClientRect();
			const left = Math.max(bounds.left, Math.min(bounds.right - w, r.right - w));
			const top = Math.max(bounds.top, Math.min(bounds.bottom - h, r.bottom + 8));
			setFilterCoords({ left, top });
		};
		updatePos();
		window.addEventListener('resize', updatePos);
		window.addEventListener('scroll', updatePos, true);
		return () => {
			window.removeEventListener('resize', updatePos);
			window.removeEventListener('scroll', updatePos, true);
		};
	}, [filterOpen]);

	if (!snapshot.isTimelineRoute) {
		return null;
	}

	const filter = snapshot.timelineFilter;
	const hasActiveFilter = !filter.withRenotes || !filter.withSensitive || filter.onlyFiles || (snapshot.canFilterReplies && !filter.withReplies);

	const filterPopoverNode = filterOpen ? (
		<div
			ref={filterPopoverRef}
			className={styles.filterPopover}
			role="menu"
			aria-label={i18n.ts.filter}
			data-pakki-layer-z={filterZIndex}
			style={{
				position: 'fixed',
				left: `${filterCoords.left}px`,
				top: `${filterCoords.top}px`,
				right: 'auto',
				zIndex: filterZIndex,
			}}
		>
			<button
				type="button"
				role="menuitemcheckbox"
				aria-checked={filter.withRenotes}
				className={styles.filterRow}
				onClick={() => actions.toggleTimelineFilter('withRenotes')}
			>
				<span className={styles.filterRowLeft}>
					<Icon name="repeat" />
					<span>{i18n.ts.showRenotes}</span>
				</span>
				{filter.withRenotes && <Icon name="check" />}
			</button>
			{snapshot.canFilterReplies && (
				<button
					type="button"
					role="menuitemcheckbox"
					aria-checked={filter.withReplies}
					disabled={filter.onlyFiles}
					className={styles.filterRow}
					onClick={() => actions.toggleTimelineFilter('withReplies')}
				>
					<span className={styles.filterRowLeft}>
						<Icon name="messages" />
						<span>{i18n.ts.showRepliesToOthersInTimeline}</span>
					</span>
					{filter.withReplies && <Icon name="check" />}
				</button>
			)}
			<button
				type="button"
				role="menuitemcheckbox"
				aria-checked={filter.withSensitive}
				className={styles.filterRow}
				onClick={() => actions.toggleTimelineFilter('withSensitive')}
			>
				<span className={styles.filterRowLeft}>
					<Icon name="eye-exclamation" />
					<span>{i18n.ts.withSensitive}</span>
				</span>
				{filter.withSensitive && <Icon name="check" />}
			</button>
			<button
				type="button"
				role="menuitemcheckbox"
				aria-checked={filter.onlyFiles}
				disabled={snapshot.canFilterReplies && filter.withReplies}
				className={styles.filterRow}
				onClick={() => actions.toggleTimelineFilter('onlyFiles')}
			>
				<span className={styles.filterRowLeft}>
					<Icon name="photo" />
					<span>{i18n.ts.fileAttachedOnly}</span>
				</span>
				{filter.onlyFiles && <Icon name="check" />}
			</button>
			{snapshot.user && <div className={styles.popoverDivider} />}
			{snapshot.user && (
				<button
					type="button"
					role="menuitem"
					className={styles.filterRow}
					onClick={() => {
						onSetOverlay({ kind: 'none' });
						void actions.openListsMenu(filterButtonRef.current);
					}}
				>
					<span className={styles.filterRowLeft}>
						<Icon name="list" />
						<span>{i18n.ts.lists}</span>
					</span>
				</button>
			)}
			{snapshot.user && (
				<button
					type="button"
					role="menuitem"
					className={styles.filterRow}
					onClick={() => {
						onSetOverlay({ kind: 'none' });
						void actions.openAntennasMenu(filterButtonRef.current);
					}}
				>
					<span className={styles.filterRowLeft}>
						<Icon name="antenna" />
						<span>{i18n.ts.antennas}</span>
					</span>
				</button>
			)}
			<div className={styles.popoverDivider} />
			<button
				type="button"
				role="menuitem"
				className={styles.filterRow}
				onClick={() => {
					onSetOverlay({ kind: 'none' });
					actions.reloadTimeline();
				}}
			>
				<span className={styles.filterRowLeft}>
					<Icon name="refresh" />
					<span>{i18n.ts.reload}</span>
				</span>
			</button>
		</div>
	) : null;

	const filterPopoverEl = filterPopoverNode && typeof window !== 'undefined'
		? createPortal(filterPopoverNode, window.document.body)
		: filterPopoverNode;

	const tabListEl = (
		<div ref={tabListWrapRef} className={styles.tabListWrap}>
			<div ref={tabListRef} className={styles.tabList} role="tablist" aria-label={i18n.ts.timeline}>
				{snapshot.timelineTabs.map((tab) => {
					const active = tab.key === snapshot.timelineSrc;
					return (
						<button
							key={tab.key}
							ref={(node) => {
								tabElsRef.current[tab.key] = node;
							}}
							type="button"
							role="tab"
							aria-selected={active}
							className={cx(styles.tabButton, active && styles.tabButtonActive)}
							onClick={() => {
								if (active) {
									onScrollToTop();
								} else {
									actions.setTimelineSrc(tab.key);
								}
							}}
						>
							<span>{tab.label}</span>
						</button>
					);
				})}
				<div
					className={styles.tabIndicator}
					style={{
						opacity: indicatorBox.w > 0 ? 1 : 0,
						width: `${indicatorBox.w}px`,
						transform: `translate3d(${indicatorBox.x}px, 0, 0)`,
					}}
				/>
			</div>
		</div>
	);

	const tabBarEl = (
		<div className={styles.tabBarRow}>
			{tabListEl}
			{snapshot.user && (
				<div className={styles.tabAddWrap}>
					<button
						ref={customizeBtnRef}
						type="button"
						className={cx(styles.iconBtn, styles.tabAddBtn, customizeOpen && styles.iconBtnActive)}
						aria-label={i18n.ts.add}
						aria-expanded={customizeOpen}
						aria-haspopup="menu"
						data-pakki-timeline-add="true"
						title={i18n.ts.add}
						onClick={() => onSetOverlay(customizeOpen ? { kind: 'none' } : { kind: 'timelineCustomize' })}
					>
						<Icon name="plus" />
					</button>
					<PakkiTimelineCustomizer
						isOpen={customizeOpen}
						anchorRef={customizeBtnRef}
						snapshot={snapshot}
						actions={actions}
						onDismiss={() => onSetOverlay({ kind: 'none' })}
					/>
				</div>
			)}
		</div>
	);

	if (isMobile) {
		return (
			<header ref={headerRef} className={styles.topBar} data-pakki-topbar="true" data-pakki-mobile-topbar="true">
				<div className={styles.mobileTopRow}>
					<button
						type="button"
						className={styles.mobileAvatarBtn}
						aria-label={i18n.ts.menu}
						aria-expanded={drawerOpen}
						data-pakki-drawer-trigger="true"
						onClick={() => onSetOverlay(drawerOpen ? { kind: 'none' } : { kind: 'drawer' })}
					>
						{snapshot.user
							? (
								<img
									src={snapshot.user.avatarUrl}
									alt={snapshot.user.name ?? snapshot.user.username}
									className={styles.mobileAvatarImg}
								/>
							)
							: <Icon name="menu-2" />}
					</button>
					<button type="button" className={styles.mobileBrandBtn} onClick={onScrollToTop}>
						<span className={styles.mobileBrandName}>{snapshot.instanceName}</span>
					</button>
					<div className={styles.topBarActions}>
						<button
							type="button"
							className={styles.iconBtn}
							aria-label={i18n.ts._pakki.quickJump}
							title={i18n.ts._pakki.quickJump}
							onClick={() => onSetOverlay({ kind: 'commandPalette' })}
						>
							<Icon name="search" />
						</button>
						<button
							ref={filterButtonRef}
							type="button"
							className={cx(styles.iconBtn, (filterOpen || hasActiveFilter) && styles.iconBtnActive)}
							aria-label={i18n.ts.filter}
							aria-expanded={filterOpen}
							aria-haspopup="menu"
							title={i18n.ts.filter}
							onClick={() => onSetOverlay(filterOpen ? { kind: 'none' } : { kind: 'timelineFilter' })}
						>
							<Icon name="adjustments" />
						</button>
						{filterPopoverEl}
					</div>
				</div>
				<div className={styles.mobileTabRow}>{tabBarEl}</div>
			</header>
		);
	}

	const showQuickSearch = hideRightRail ?? (snapshot.viewport === 'compact' || snapshot.pageNeedWideArea || wideFromShell);

	return (
		<header ref={headerRef} className={styles.topBar} data-pakki-topbar="true">
			<div className={styles.topBarRow}>
				{tabBarEl}
				<div className={styles.topBarActions}>
					{showQuickSearch && (
						<button
							type="button"
							className={styles.iconBtn}
							aria-label={i18n.ts._pakki.quickJump}
							title={i18n.ts._pakki.quickJump}
							onClick={() => onSetOverlay({ kind: 'commandPalette' })}
						>
							<Icon name="search" />
						</button>
					)}
					<button
						ref={filterButtonRef}
						type="button"
						className={cx(styles.iconBtn, (filterOpen || hasActiveFilter) && styles.iconBtnActive)}
						aria-label={i18n.ts.filter}
						aria-expanded={filterOpen}
						aria-haspopup="menu"
						title={i18n.ts.filter}
						onClick={() => onSetOverlay(filterOpen ? { kind: 'none' } : { kind: 'timelineFilter' })}
					>
						<Icon name="adjustments" />
					</button>
					{filterPopoverEl}
				</div>
			</div>
		</header>
	);
});
