/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import {
	cachePakkiAntennaEntities,
	evictPakkiAntennaEntity,
	prunePakkiAntennaHighlights,
	removePakkiAntennaHighlight,
} from '../../runtime/antenna-highlight.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { navigateOnLinkClick } from './my-helpers.js';
import styles from './pakki-my.module.scss';
import type { PakkiPageHeaderAction } from '../../ui/PakkiPageHeader.js';
import type * as Misskey from 'misskey-js';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';

export type PakkiMyAntennasPageProps = {
	className?: string;
	style?: CSSProperties;
};

function getAntennaSourceLabel(src: Misskey.entities.Antenna['src']): string {
	switch (src) {
		case 'all':
			return pakkiI18n.ts._antennaSources.all;
		case 'home':
			return pakkiI18n.ts._antennaSources.homeTimeline;
		case 'users':
			return pakkiI18n.ts._antennaSources.users;
		case 'list':
			return pakkiI18n.ts._antennaSources.userList;
		case 'users_blacklist':
			return pakkiI18n.ts._antennaSources.userBlacklist;
	}
}

export function PakkiMyAntennasPage({
	className,
	style,
}: PakkiMyAntennasPageProps) {
	const bridge = useOptionalPakkiBridge();

	const [antennas, setAntennas] = useState<Misskey.entities.Antenna[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);

	const fetchAntennas = useCallback(async () => {
		setLoading(true);
		setError(false);
		try {
			const res = await pakkiApi<Misskey.entities.Antenna[]>('antennas/list', {});
			if (Array.isArray(res)) {
				cachePakkiAntennaEntities(res);
				prunePakkiAntennaHighlights(res.map((item) => item.id));
				setAntennas(res);
			} else {
				setAntennas([]);
			}
		} catch {
			setError(true);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void fetchAntennas();
	}, [fetchAntennas]);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.manageAntennas,
		icon: 'ti ti-antenna',
	}), []);
	usePakkiPageMetadata(metadata);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => [{
		icon: 'ti ti-refresh',
		text: pakkiI18n.ts.reload,
		handler: () => {
			bridge?.actions.invalidateCache?.('antennas');
			void fetchAntennas();
		},
	}], [bridge, fetchAntennas]);

	const handleActivate = useCallback(async (antenna: Misskey.entities.Antenna) => {
		const updated = await pakkiApiWithDialog<Misskey.entities.Antenna>('antennas/update', {
			antennaId: antenna.id,
		});
		bridge?.actions.invalidateCache?.('antennas');
		setAntennas((prev) => prev.map((item) => (
			item.id === antenna.id ? (updated ?? { ...item, isActive: true }) : item
		)));
	}, [bridge]);

	const handleDelete = useCallback(async (antenna: Misskey.entities.Antenna) => {
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.tsx.removeAreYouSure({ x: antenna.name }),
		});
		if (canceled) return;
		await pakkiApiWithDialog('antennas/delete', { antennaId: antenna.id });
		evictPakkiAntennaEntity(antenna.id);
		removePakkiAntennaHighlight(antenna.id);
		bridge?.actions.invalidateCache?.('antennas');
		setAntennas((prev) => prev.filter((item) => item.id !== antenna.id));
	}, [bridge]);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: headerActions,
		className,
		style,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '700px' },
		'data-pakki-my-page': 'antennas',
	},
	h('div', { className: styles.sectionStack },
		h('div', { className: styles.centeredActionRow },
			h(PakkiButton, {
				type: 'routerLink',
				to: '/my/antennas/create',
				primary: true,
				rounded: true,
			}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.add),
		),
		loading
			? h(PakkiLoading)
			: error
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => {
							void fetchAntennas();
						},
					}, pakkiI18n.ts.retry),
				)
				: antennas.length === 0
					? h(PakkiResult, { type: 'empty' })
					: h('div', { className: styles.assetList },
						antennas.map((antenna) => {
							const timelinePath = `/timeline/antenna/${antenna.id}`;
							const editPath = `/my/antennas/${antenna.id}`;

							return h('div', {
								key: antenna.id,
								className: styles.assetCard,
								'data-pakki-my-antenna-card': antenna.id,
							},
							h('a', {
								href: timelinePath,
								className: styles.assetCardMainLink,
								onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateOnLinkClick(ev, timelinePath, bridge),
							},
							h('div', { className: styles.assetCardTitleRow },
								h('span', { className: styles.assetCardTitle }, antenna.name),
								antenna.hasUnreadNote && h('span', { className: styles.unreadDot, 'aria-hidden': true }),
							),
							h('div', { className: styles.assetCardMeta },
								h('span', null, getAntennaSourceLabel(antenna.src)),
								h('span', null, antenna.isActive ? pakkiI18n.ts.active : pakkiI18n.ts.itsOff),
							),
							),
							h('div', { className: styles.assetCardActions },
								!antenna.isActive && h('button', {
									type: 'button',
									className: cx('_button', styles.iconActionBtn),
									title: pakkiI18n.ts.active,
									'aria-label': pakkiI18n.ts.active,
									onClick: () => {
										void handleActivate(antenna);
									},
								}, h('i', { className: 'ti ti-player-play', 'aria-hidden': true })),
								h('a', {
									href: timelinePath,
									className: styles.iconActionBtn,
									title: pakkiI18n.ts.timeline,
									'aria-label': pakkiI18n.ts.timeline,
									onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateOnLinkClick(ev, timelinePath, bridge),
								}, h('i', { className: 'ti ti-timeline', 'aria-hidden': true })),
								h('a', {
									href: editPath,
									className: styles.iconActionBtn,
									title: pakkiI18n.ts.edit,
									'aria-label': pakkiI18n.ts.edit,
									onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => navigateOnLinkClick(ev, editPath, bridge),
								}, h('i', { className: 'ti ti-pencil', 'aria-hidden': true })),
								h('button', {
									type: 'button',
									className: cx('_button', styles.iconActionBtn, styles.iconActionBtnDanger),
									title: pakkiI18n.ts.delete,
									'aria-label': pakkiI18n.ts.delete,
									onClick: () => {
										void handleDelete(antenna);
									},
								}, h('i', { className: 'ti ti-trash', 'aria-hidden': true })),
							),
							);
						}),
					),
	),
	),
	);
}
