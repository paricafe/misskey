/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { i18n } from '@/core/i18n.js';
import type { PakkiBridgeActions, PakkiSnapshot, PakkiTimelineSourceItem, PakkiTimelineSources } from '@/core/types.js';
import { claimZIndex, measureSafeContentBounds, registerDismissableLayer } from '@/motion/layers.js';
import { cx } from '@/shell/h.js';
import styles from '@/shell/pakki-components.module.scss';
import { Icon } from '@/ui/index.js';

type PakkiTimelineCustomizerProps = {
	isOpen: boolean;
	anchorRef?: RefObject<HTMLButtonElement | null>;
	snapshot: PakkiSnapshot;
	actions: PakkiBridgeActions;
	onDismiss: () => void;
};

type SourceSectionConfig = {
	id: string;
	title: string;
	icon: string;
	items: readonly PakkiTimelineSourceItem[];
	pinnedIds: readonly string[];
	manageLabel: string;
	managePath: string;
	onToggle: (id: string) => void;
};

export const PakkiTimelineCustomizer = memo<PakkiTimelineCustomizerProps>(({
	isOpen,
	anchorRef,
	snapshot,
	actions,
	onDismiss,
}) => {
	const [sources, setSources] = useState<PakkiTimelineSources | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState(false);
	const panelRef = useRef<HTMLDivElement | null>(null);
	const zIndex = useMemo(() => (isOpen ? claimZIndex('menu', anchorRef?.current) : 0), [anchorRef, isOpen]);
	const [coords, setCoords] = useState<{ left: number; top: number }>({ left: 16, top: 64 });

	useEffect(() => {
		if (!isOpen) return;
		let cancelled = false;
		setLoading(true);
		setError(false);
		void actions.loadTimelineSources().then((next) => {
			if (cancelled) return;
			setSources(next);
			setLoading(false);
		}).catch(() => {
			if (cancelled) return;
			setLoading(false);
			setError(true);
		});
		return () => {
			cancelled = true;
		};
	}, [actions, isOpen]);

	useEffect(() => {
		if (!isOpen) return;
		const unreg = registerDismissableLayer(zIndex, onDismiss);
		const onPointerDown = (ev: PointerEvent) => {
			const target = ev.target;
			if (!(target instanceof Node)) return;
			if (panelRef.current?.contains(target) || anchorRef?.current?.contains(target)) return;
			onDismiss();
		};
		window.document.addEventListener('pointerdown', onPointerDown, true);
		return () => {
			unreg();
			window.document.removeEventListener('pointerdown', onPointerDown, true);
		};
	}, [anchorRef, isOpen, onDismiss, zIndex]);

	useLayoutEffect(() => {
		if (!isOpen) return;
		const updatePos = () => {
			const anchor = anchorRef?.current;
			const panel = panelRef.current;
			const bounds = measureSafeContentBounds(anchor, 8);
			const w = panel?.offsetWidth || 268;
			const h = panel?.offsetHeight || 280;
			if (!anchor) {
				setCoords({
					left: Math.max(bounds.left, bounds.right - w - 16),
					top: bounds.top,
				});
				return;
			}
			const r = anchor.getBoundingClientRect();
			const left = Math.max(bounds.left, Math.min(bounds.right - w, r.right - w));
			const top = Math.max(bounds.top, Math.min(bounds.bottom - h, r.bottom + 8));
			setCoords({ left, top });
		};
		updatePos();
		window.addEventListener('resize', updatePos);
		window.addEventListener('scroll', updatePos, true);
		return () => {
			window.removeEventListener('resize', updatePos);
			window.removeEventListener('scroll', updatePos, true);
		};
	}, [anchorRef, isOpen, sources]);

	if (!isOpen) return null;

	const sections: SourceSectionConfig[] = [
		{
			id: 'lists',
			title: i18n.ts.lists,
			icon: 'list',
			items: sources?.lists ?? [],
			pinnedIds: snapshot.pinnedListIds,
			manageLabel: i18n.ts.manageLists,
			managePath: '/my/lists',
			onToggle: (id) => void actions.togglePinnedList(id),
		},
		{
			id: 'antennas',
			title: i18n.ts.antennas,
			icon: 'antenna',
			items: sources?.antennas ?? [],
			pinnedIds: snapshot.pinnedAntennaIds,
			manageLabel: i18n.ts.manageAntennas,
			managePath: '/my/antennas',
			onToggle: (id) => void actions.togglePinnedAntenna(id),
		},
	];

	const panel = (
		<div
			ref={panelRef}
			className={styles.customizePopover}
			role="menu"
			aria-label={i18n.ts.add}
			data-pakki-timeline-customizer="true"
			data-pakki-layer-z={zIndex}
			style={{
				position: 'fixed',
				left: `${coords.left}px`,
				top: `${coords.top}px`,
				right: 'auto',
				zIndex,
			}}
		>
			{loading && sources == null
				? <div className={styles.customizeEmpty}>{i18n.ts.loading}</div>
				: error && sources == null
					? <div className={styles.customizeEmpty}>{i18n.ts.somethingHappened}</div>
					: sections.map((section, sectionIndex) => (
						<Fragment key={section.id}>
							{sectionIndex > 0 && <div className={styles.popoverDivider} />}
							<div className={styles.customizeHeading}>{section.title}</div>
							{section.items.length === 0
								? <div className={styles.customizeEmpty}>{i18n.ts.nothing}</div>
								: section.items.map((item) => {
									const pinned = section.pinnedIds.includes(item.id);
									return (
										<button
											key={`${section.id}-${item.id}`}
											type="button"
											role="menuitemcheckbox"
											aria-checked={pinned}
											className={cx(styles.filterRow, pinned && styles.customizeRowActive)}
											onClick={() => section.onToggle(item.id)}
										>
											<span className={styles.filterRowLeft}>
												<Icon name={section.icon} />
												<span className={styles.customizeItemLabel}>{item.name}</span>
											</span>
											{pinned && <Icon name="check" />}
										</button>
									);
								})}
							<button
								type="button"
								role="menuitem"
								className={cx(styles.filterRow, styles.customizeManageRow)}
								onClick={() => {
									onDismiss();
									actions.navigate(section.managePath);
								}}
							>
								<span className={styles.filterRowLeft}>
									<Icon name="plus" />
									<span>{section.manageLabel}</span>
								</span>
							</button>
						</Fragment>
					))}
		</div>
	);

	return typeof window !== 'undefined' ? createPortal(panel, window.document.body) : panel;
});
