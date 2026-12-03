/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePakkiCopy } from '../../core/context.js';
import styles from './timeline.module.scss';
import { TimelineCustomizer } from './TimelineCustomizer.js';
import type { PakkiPinnedTimelineSource } from './TimelineCustomizer.js';

export type PakkiTimelineSource =
	| { key: 'home'; kind: 'home'; label: string }
	| { key: 'local'; kind: 'local'; label: string }
	| { key: 'global'; kind: 'global'; label: string }
	| { key: string; kind: 'list'; id: string; label: string }
	| { key: string; kind: 'antenna'; id: string; label: string };

export type PakkiTimelineFilters = {
	withRenotes: boolean;
	withReplies: boolean;
	withSensitive: boolean;
	onlyFiles: boolean;
};

export function TimelineTopBar(props: {
	sources: readonly PakkiTimelineSource[];
	activeKey: string;
	filters: PakkiTimelineFilters;
	pinnedSources: readonly PakkiPinnedTimelineSource[];
	reloading: boolean;
	signedIn: boolean;
	onSelectSource: (key: string) => void;
	onChangeFilters: (next: PakkiTimelineFilters) => void;
	onTogglePinSource: (source: PakkiPinnedTimelineSource) => void;
	onReload: () => void;
}) {
	const { t } = usePakkiCopy();
	const [openPanel, setOpenPanel] = useState<'none' | 'filters' | 'customizer'>('none');
	const scrollerRef = useRef<HTMLDivElement | null>(null);
	const tabRefs = useRef(new Map<string, HTMLButtonElement>());
	const actionsRef = useRef<HTMLDivElement | null>(null);
	const [indicator, setIndicator] = useState<{ left: number; width: number }>({ left: 3, width: 0 });

	const measureActivePill = useCallback(() => {
		const btn = tabRefs.current.get(props.activeKey);
		if (!btn) {
			setIndicator({ left: 3, width: 0 });
			return;
		}
		setIndicator({ left: btn.offsetLeft, width: btn.offsetWidth });
	}, [props.activeKey]);

	useLayoutEffect(() => {
		measureActivePill();
		const scroller = scrollerRef.current;
		if (!scroller || typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(measureActivePill);
		ro.observe(scroller);
		return () => ro.disconnect();
	}, [measureActivePill, props.sources]);

	useEffect(() => {
		if (openPanel === 'none' || typeof window === 'undefined') return;
		const onDocClick = (ev: MouseEvent) => {
			if (actionsRef.current?.contains(ev.target as Node)) return;
			setOpenPanel('none');
		};
		window.addEventListener('click', onDocClick);
		return () => window.removeEventListener('click', onDocClick);
	}, [openPanel]);

	const toggleFilter = (field: keyof PakkiTimelineFilters) => {
		props.onChangeFilters({
			...props.filters,
			[field]: !props.filters[field],
		});
	};

	return (
		<div className={styles.topBar} data-pakki-timeline-topbar="true">
			<div ref={scrollerRef} className={styles.tabsScroller} role="tablist">
				<div
					className={styles.slidingIndicator}
					aria-hidden="true"
					style={{
						width: `${indicator.width}px`,
						transform: `translate3d(${indicator.left}px, 0, 0)`,
						opacity: indicator.width > 0 ? 1 : 0,
					}}
				/>
				{props.sources.map((src) => {
					const active = src.key === props.activeKey;
					return (
						<button
							key={src.key}
							ref={(el) => {
								if (el) tabRefs.current.set(src.key, el);
								else tabRefs.current.delete(src.key);
							}}
							type="button"
							role="tab"
							aria-selected={active}
							data-pakki-tl-tab={src.key}
							className={`${styles.tabBtn} ${active ? styles.tabBtnActive : ''}`}
							onClick={() => props.onSelectSource(src.key)}
						>
							{src.label}
						</button>
					);
				})}
			</div>

			<div ref={actionsRef} className={styles.barActions}>
				{props.signedIn ? (
					<button
						type="button"
						className={styles.barIconBtn}
						aria-label={t('customizeTimelinesTitle')}
						data-pakki-tl-pin-btn="true"
						onClick={(ev) => {
							ev.stopPropagation();
							setOpenPanel((cur) => (cur === 'customizer' ? 'none' : 'customizer'));
						}}
					>
						<i className="ti ti-plus" aria-hidden="true" />
					</button>
				) : null}

				<button
					type="button"
					className={styles.barIconBtn}
					aria-label="Timeline filters"
					data-pakki-tl-filter-btn="true"
					onClick={(ev) => {
						ev.stopPropagation();
						setOpenPanel((cur) => (cur === 'filters' ? 'none' : 'filters'));
					}}
				>
					<i className="ti ti-adjustments-horizontal" aria-hidden="true" />
				</button>

				<button
					type="button"
					className={styles.barIconBtn}
					aria-label={t('reloadTimeline')}
					data-pakki-tl-reload-btn="true"
					onClick={props.onReload}
				>
					<i className={`ti ti-refresh ${props.reloading ? styles.spinIcon : ''}`} aria-hidden="true" />
				</button>

				{openPanel === 'filters' ? (
					<div className={styles.barPopover} data-pakki-tl-filter-popover="true" onClick={(ev) => ev.stopPropagation()}>
						<label className={styles.toggleRow}>
							<span>{t('filterWithRenotes')}</span>
							<input
								type="checkbox"
								checked={props.filters.withRenotes}
								onChange={() => toggleFilter('withRenotes')}
							/>
						</label>
						<label className={styles.toggleRow}>
							<span>{t('filterWithReplies')}</span>
							<input
								type="checkbox"
								checked={props.filters.withReplies}
								onChange={() => toggleFilter('withReplies')}
							/>
						</label>
						<label className={styles.toggleRow}>
							<span>{t('filterWithSensitive')}</span>
							<input
								type="checkbox"
								checked={props.filters.withSensitive}
								onChange={() => toggleFilter('withSensitive')}
							/>
						</label>
						<label className={styles.toggleRow}>
							<span>{t('filterOnlyFiles')}</span>
							<input
								type="checkbox"
								checked={props.filters.onlyFiles}
								onChange={() => toggleFilter('onlyFiles')}
							/>
						</label>
					</div>
				) : null}

				{openPanel === 'customizer' ? (
					<TimelineCustomizer
						pinned={props.pinnedSources}
						onTogglePin={props.onTogglePinSource}
					/>
				) : null}
			</div>
		</div>
	);
}
