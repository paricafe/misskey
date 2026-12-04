/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { i18n } from '@/core/i18n.js';
import type { PakkiBridgeActions, PakkiOverlayState, PakkiSnapshot } from '@/core/types.js';
import { cx } from '@/shell/h.js';
import { PakkiTimelineCustomizer } from '@/shell/PakkiTimelineCustomizer.js';
import styles from '@/shell/pakki-components.module.scss';

type PakkiTopBarProps = {
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	overlay: PakkiOverlayState;
	onSetOverlay: (next: PakkiOverlayState) => void;
	onScrollToTop: () => void;
};

export const PakkiTopBar = memo<PakkiTopBarProps>(({
	snapshot,
	actions,
	overlay,
	onSetOverlay,
	onScrollToTop,
}) => {
	const tabListWrapRef = useRef<HTMLDivElement | null>(null);
	const tabListRef = useRef<HTMLDivElement | null>(null);
	const tabElsRef = useRef<Record<string, HTMLButtonElement | null>>({});
	const filterButtonRef = useRef<HTMLButtonElement | null>(null);
	const [indicatorBox, setIndicatorBox] = useState<{ x: number; w: number }>({ x: 0, w: 0 });
	const filterOpen = overlay.kind === 'timelineFilter';
	const customizeOpen = overlay.kind === 'timelineCustomize';
	const drawerOpen = overlay.kind === 'drawer';
	const isMobile = snapshot.viewport === 'mobile';
	const tabsSignature = snapshot.timelineTabs.map((tab) => `${tab.key}:${tab.label}`).join('|');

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

	if (!snapshot.isTimelineRoute) {
		return null;
	}

	const filter = snapshot.timelineFilter;
	const hasActiveFilter = !filter.withRenotes || !filter.withSensitive || filter.onlyFiles || (snapshot.canFilterReplies && !filter.withReplies);

	const filterPopoverEl = filterOpen && (
		<div className={styles.filterPopover} role="menu" aria-label={i18n.ts.filter}>
			<button
				type="button"
				role="menuitemcheckbox"
				aria-checked={filter.withRenotes}
				className={styles.filterRow}
				onClick={() => actions.toggleTimelineFilter('withRenotes')}
			>
				<span className={styles.filterRowLeft}>
					<i className="ti ti-repeat" />
					<span>{i18n.ts.showRenotes}</span>
				</span>
				{filter.withRenotes && <i className="ti ti-check" />}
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
						<i className="ti ti-messages" />
						<span>{i18n.ts.showRepliesToOthersInTimeline}</span>
					</span>
					{filter.withReplies && <i className="ti ti-check" />}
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
					<i className="ti ti-eye-exclamation" />
					<span>{i18n.ts.withSensitive}</span>
				</span>
				{filter.withSensitive && <i className="ti ti-check" />}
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
					<i className="ti ti-photo" />
					<span>{i18n.ts.fileAttachedOnly}</span>
				</span>
				{filter.onlyFiles && <i className="ti ti-check" />}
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
						<i className="ti ti-list" />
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
						<i className="ti ti-antenna" />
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
					<i className="ti ti-refresh" />
					<span>{i18n.ts.reload}</span>
				</span>
			</button>
		</div>
	);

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
						transform: `translate3d(${indicatorBox.x}px, 0, 0) scaleX(${(indicatorBox.w / 100).toFixed(4)})`,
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
						type="button"
						className={cx(styles.iconBtn, styles.tabAddBtn, customizeOpen && styles.iconBtnActive)}
						aria-label={i18n.ts.add}
						aria-expanded={customizeOpen}
						aria-haspopup="menu"
						data-pakki-timeline-add="true"
						title={i18n.ts.add}
						onClick={() => onSetOverlay(customizeOpen ? { kind: 'none' } : { kind: 'timelineCustomize' })}
					>
						<i className="ti ti-plus" />
					</button>
					<PakkiTimelineCustomizer
						isOpen={customizeOpen}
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
			<header className={styles.topBar} data-pakki-mobile-topbar="true">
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
							: <i className="ti ti-menu-2" />}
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
							<i className="ti ti-search" />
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
							<i className="ti ti-adjustments" />
						</button>
						{filterPopoverEl}
					</div>
				</div>
				<div className={styles.mobileTabRow}>{tabBarEl}</div>
			</header>
		);
	}

	return (
		<header className={styles.topBar}>
			<div className={styles.topBarRow}>
				{tabBarEl}
				<div className={styles.topBarActions}>
					{snapshot.viewport === 'compact' && (
						<button
							type="button"
							className={styles.iconBtn}
							aria-label={i18n.ts._pakki.quickJump}
							title={i18n.ts._pakki.quickJump}
							onClick={() => onSetOverlay({ kind: 'commandPalette' })}
						>
							<i className="ti ti-search" />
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
						<i className="ti ti-adjustments" />
					</button>
					{filterPopoverEl}
				</div>
			</div>
		</header>
	);
});
