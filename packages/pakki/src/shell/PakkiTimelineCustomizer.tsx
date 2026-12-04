/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Fragment, memo, useEffect, useState } from 'react';
import { i18n } from '@/core/i18n.js';
import type { PakkiBridgeActions, PakkiSnapshot, PakkiTimelineSourceItem, PakkiTimelineSources } from '@/core/types.js';
import { cx } from '@/shell/h.js';
import styles from '@/shell/pakki-components.module.scss';

type PakkiTimelineCustomizerProps = {
	isOpen: boolean;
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
	snapshot,
	actions,
	onDismiss,
}) => {
	const [sources, setSources] = useState<PakkiTimelineSources | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState(false);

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

	if (!isOpen) return null;

	const sections: SourceSectionConfig[] = [
		{
			id: 'lists',
			title: i18n.ts.lists,
			icon: 'ti ti-list',
			items: sources?.lists ?? [],
			pinnedIds: snapshot.pinnedListIds,
			manageLabel: i18n.ts.manageLists,
			managePath: '/my/lists',
			onToggle: (id) => void actions.togglePinnedList(id),
		},
		{
			id: 'antennas',
			title: i18n.ts.antennas,
			icon: 'ti ti-antenna',
			items: sources?.antennas ?? [],
			pinnedIds: snapshot.pinnedAntennaIds,
			manageLabel: i18n.ts.manageAntennas,
			managePath: '/my/antennas',
			onToggle: (id) => void actions.togglePinnedAntenna(id),
		},
	];

	return (
		<div
			className={styles.customizePopover}
			role="menu"
			aria-label={i18n.ts.add}
			data-pakki-timeline-customizer="true"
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
												<i className={section.icon} />
												<span className={styles.customizeItemLabel}>{item.name}</span>
											</span>
											{pinned && <i className="ti ti-check" />}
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
									<i className="ti ti-plus" />
									<span>{section.manageLabel}</span>
								</span>
							</button>
						</Fragment>
					))}
		</div>
	);
});
