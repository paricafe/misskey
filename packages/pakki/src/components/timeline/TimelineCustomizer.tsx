/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { usePakkiCopy, usePakkiSession } from '../../core/context.js';
import styles from './timeline.module.scss';
import type { entities } from 'misskey-js';

export type PakkiPinnedTimelineSource = {
	kind: 'list' | 'antenna';
	id: string;
	title: string;
};

export function TimelineCustomizer(props: {
	pinned: readonly PakkiPinnedTimelineSource[];
	onTogglePin: (source: PakkiPinnedTimelineSource) => void;
}) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { t } = usePakkiCopy();
	const [lists, setLists] = useState<entities.UserList[]>([]);
	const [antennas, setAntennas] = useState<entities.Antenna[]>([]);
	const [loading, setLoading] = useState(false);

	useEffect(() => {
		if (!sessionState.account) {
			setLists([]);
			setAntennas([]);
			return;
		}
		let canceled = false;
		setLoading(true);
		const client = session.getClient();
		void Promise.all([
			client.request('users/lists/list', {}).catch(() => [] as entities.UserList[]),
			client.request('antennas/list', {}).catch(() => [] as entities.Antenna[]),
		]).then(([listRes, antennaRes]) => {
			if (canceled) return;
			setLists(listRes);
			setAntennas(antennaRes);
			setLoading(false);
		});
		return () => {
			canceled = true;
		};
	}, [session, sessionState.account]);

	const isPinned = (kind: 'list' | 'antenna', id: string) =>
		props.pinned.some((item) => item.kind === kind && item.id === id);

	return (
		<div className={styles.barPopover} data-pakki-timeline-customizer="true" onClick={(ev) => ev.stopPropagation()}>
			<p className={styles.popoverHeader}>{t('customizeTimelinesTitle')}</p>

			{loading ? (
				<span className={styles.popoverHeader}>{t('loading')}</span>
			) : null}

			{!loading && lists.length === 0 && antennas.length === 0 ? (
				<span className={styles.popoverHeader}>{t('manageSourcesHint')}</span>
			) : null}

			{lists.length > 0 ? (
				<div className={styles.pinListGroup}>
					<span className={styles.popoverHeader}>{t('listsGroup')}</span>
					{lists.map((list) => {
						const active = isPinned('list', list.id);
						return (
							<button
								key={list.id}
								type="button"
								className={`${styles.pinOptionBtn} ${active ? styles.pinOptionActive : ''}`}
								onClick={() => props.onTogglePin({ kind: 'list', id: list.id, title: list.name })}
							>
								<span>{list.name}</span>
								<i className={`ti ${active ? 'ti-check' : 'ti-plus'}`} aria-hidden="true" />
							</button>
						);
					})}
				</div>
			) : null}

			{antennas.length > 0 ? (
				<div className={styles.pinListGroup}>
					<span className={styles.popoverHeader}>{t('antennasGroup')}</span>
					{antennas.map((antenna) => {
						const active = isPinned('antenna', antenna.id);
						return (
							<button
								key={antenna.id}
								type="button"
								className={`${styles.pinOptionBtn} ${active ? styles.pinOptionActive : ''}`}
								onClick={() => props.onTogglePin({ kind: 'antenna', id: antenna.id, title: antenna.name })}
							>
								<span>{antenna.name}</span>
								<i className={`ti ${active ? 'ti-check' : 'ti-plus'}`} aria-hidden="true" />
							</button>
						);
					})}
				</div>
			) : null}
		</div>
	);
}
