/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import type * as Misskey from 'misskey-js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiMfm, PakkiTime } from '../../mfm/index.js';
import { pakkiConfirm } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInfo } from '../../ui/PakkiInfo.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import {
	PakkiResult,
	decodePathSegment,
	usePakkiPageMetadata,
	usePakkiPaginator,
} from '../shared/index.js';
import styles from './pakki-discovery.module.scss';

export type PakkiAnnouncementsTab = 'current' | 'past';

export type PakkiAnnouncementsPageProps = {
	announcementId?: string;
	initialTab?: PakkiAnnouncementsTab;
};

function renderAnnouncementIcon(icon: Misskey.entities.Announcement['icon']) {
	switch (icon) {
		case 'info':
			return h('i', { className: 'ti ti-info-circle' });
		case 'warning':
			return h('i', { className: 'ti ti-alert-triangle', style: { color: 'var(--MI_THEME-warn)' } });
		case 'error':
			return h('i', { className: 'ti ti-circle-x', style: { color: 'var(--MI_THEME-error)' } });
		case 'success':
			return h('i', { className: 'ti ti-check', style: { color: 'var(--MI_THEME-success)' } });
		default:
			return null;
	}
}

export function PakkiAnnouncementsPage({
	announcementId,
	initialTab = 'current',
}: PakkiAnnouncementsPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const resolvedAnnouncementId = useMemo(
		() => (announcementId ? decodePathSegment(announcementId) : undefined),
		[announcementId],
	);

	const [tab, setTab] = useState<PakkiAnnouncementsTab>(initialTab);
	const [detailAnnouncement, setDetailAnnouncement] = useState<Misskey.entities.Announcement | null>(null);
	const [detailLoading, setDetailLoading] = useState(Boolean(resolvedAnnouncementId));
	const [detailError, setDetailError] = useState(false);
	const [detailReloadSeq, setDetailReloadSeq] = useState(0);

	useEffect(() => {
		if (!resolvedAnnouncementId) {
			setDetailAnnouncement(null);
			setDetailLoading(false);
			setDetailError(false);
			return undefined;
		}
		let cancelled = false;
		setDetailAnnouncement(null);
		setDetailLoading(true);
		setDetailError(false);

		void pakkiApi<Misskey.entities.Announcement>('announcements/show', {
			announcementId: resolvedAnnouncementId,
		}).then((res) => {
			if (cancelled) return;
			setDetailAnnouncement(res);
			setDetailLoading(false);
		}).catch(() => {
			if (cancelled) return;
			setDetailError(true);
			setDetailLoading(false);
		});

		return () => {
			cancelled = true;
		};
	}, [detailReloadSeq, resolvedAnnouncementId]);

	const paginator = usePakkiPaginator<Misskey.entities.Announcement>({
		endpoint: 'announcements',
		initialLimit: 10,
		enabled: !resolvedAnnouncementId,
		reloadKey: tab,
		params: () => ({
			isActive: tab === 'current',
		}),
	});

	const metadata = useMemo(() => ({
		title: resolvedAnnouncementId
			? (detailAnnouncement ? detailAnnouncement.title : pakkiI18n.ts.announcements)
			: pakkiI18n.ts.announcements,
		icon: 'ti ti-speakerphone',
	}), [detailAnnouncement, resolvedAnnouncementId]);
	usePakkiPageMetadata(metadata, [metadata.title]);

	const headerTabs = useMemo<readonly PakkiTab<PakkiAnnouncementsTab>[]>(() => (
		resolvedAnnouncementId
			? []
			: [
				{ key: 'current', title: pakkiI18n.ts.currentAnnouncements, icon: 'ti ti-flare' },
				{ key: 'past', title: pakkiI18n.ts.pastAnnouncements, icon: 'ti ti-point' },
			]
	), [resolvedAnnouncementId]);

	const handleTabChange = useCallback((nextRaw: string) => {
		setTab(nextRaw === 'past' ? 'past' : 'current');
	}, []);

	const handleNavigateAnnouncement = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>, id: string) => {
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		bridge?.actions.navigate(`/announcements/${encodeURIComponent(id)}`);
	}, [bridge]);

	const handleRead = useCallback(async (target: Misskey.entities.Announcement) => {
		if (!snapshot?.user) return;

		if (target.needConfirmationToRead) {
			const confirm = await pakkiConfirm({
				type: 'question',
				title: pakkiI18n.ts._announcement.readConfirmTitle,
				text: pakkiI18n.tsx._announcement.readConfirmText({ title: target.title }),
			});
			if (confirm.canceled) return;
		}

		if (resolvedAnnouncementId) {
			setDetailAnnouncement((prev) => (prev && prev.id === target.id ? { ...prev, isRead: true } : prev));
		} else {
			paginator.updateItem(target.id, (item) => ({
				...item,
				isRead: true,
			}));
		}
		bridge?.actions.markAnnouncementReadLocally?.(target.id);

		try {
			await pakkiApi('i/read-announcement', { announcementId: target.id });
		} catch (err) {
			console.error(err);
		}
	}, [bridge, paginator, resolvedAnnouncementId, snapshot?.user]);

	const renderAnnouncementCard = (announcement: Misskey.entities.Announcement, isDetail: boolean) => {
		const isUnread = Boolean(snapshot?.user && !announcement.silence && !announcement.isRead);
		const showReadButton = Boolean(
			(isDetail || tab !== 'past')
			&& snapshot?.user != null
			&& !announcement.silence
			&& !announcement.isRead,
		);
		const detailHref = `/announcements/${encodeURIComponent(announcement.id)}`;

		const titleNode = isDetail
			? h(PakkiMfm, { text: announcement.title, className: '_selectable' })
			: h('a', {
				href: detailHref,
				className: styles.announcementTitleLink,
				onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleNavigateAnnouncement(ev, announcement.id),
			}, h('span', null, announcement.title));

		const timestampsContent = [
			h('div', { key: 'created', className: styles.announcementDates },
				`${pakkiI18n.ts.createdAt}: `,
				h(PakkiTime, { time: announcement.createdAt, mode: 'detail' }),
			),
			announcement.updatedAt && h('div', { key: 'updated', className: styles.announcementDateLine },
				`${pakkiI18n.ts.updatedAt}: `,
				h(PakkiTime, { time: announcement.updatedAt, mode: 'detail' }),
			),
		];

		return h('section', {
			key: announcement.id,
			className: cx('_panel', styles.announcement),
			'data-pakki-announcement': announcement.id,
		},
		announcement.forYou && h('div', { className: styles.announcementForYou },
			h('i', { className: 'ti ti-pin' }),
			h('span', null, pakkiI18n.ts.forYou),
		),
		h('div', { className: cx(styles.announcementHeader, isDetail && styles.announcementHeaderDetail) },
			isUnread && h('span', { 'data-pakki-announcement-unread': 'true' }, '🆕'),
			renderAnnouncementIcon(announcement.icon),
			titleNode,
		),
		h('div', { className: styles.announcementContent },
			h(PakkiMfm, { text: announcement.text, className: '_selectable' }),
			announcement.imageUrl && h('img', { src: announcement.imageUrl, alt: announcement.title }),
			isDetail
				? timestampsContent
				: h('a', {
					href: detailHref,
					className: styles.announcementMetaLink,
					onClick: (ev: ReactMouseEvent<HTMLAnchorElement>) => handleNavigateAnnouncement(ev, announcement.id),
				}, timestampsContent),
		),
		showReadButton && h('div', { className: styles.announcementFooter },
			h(PakkiButton, {
				primary: true,
				onClick: () => void handleRead(announcement),
			}, h('i', { className: 'ti ti-check' }), ' ', pakkiI18n.ts.gotIt),
		),
		);
	};

	const renderBody = () => {
		if (resolvedAnnouncementId) {
			if (detailLoading) {
				return h(PakkiLoading);
			}
			if (detailError || detailAnnouncement == null) {
				return h(PakkiResult, { type: 'error' },
					h(PakkiButton, {
						primary: true,
						rounded: true,
						inline: true,
						onClick: () => setDetailReloadSeq((n) => n + 1),
					}, pakkiI18n.ts.retry),
				);
			}
			return renderAnnouncementCard(detailAnnouncement, true);
		}

		return h('div', { className: '_gaps', 'data-pakki-announcements-list': tab },
			snapshot?.user?.hasUnreadAnnouncement && tab === 'current' && h(PakkiInfo, { warn: true },
				pakkiI18n.ts.youHaveUnreadAnnouncements,
			),
			paginator.fetching
				? h(PakkiLoading)
				: paginator.error
					? h(PakkiResult, { type: 'error' },
						h(PakkiButton, {
							primary: true,
							rounded: true,
							inline: true,
							onClick: () => void paginator.init(),
						}, pakkiI18n.ts.retry),
					)
					: paginator.items.length === 0
						? h(PakkiResult, { type: 'empty', text: pakkiI18n.ts.nothing })
						: h('div', { className: '_gaps' },
							paginator.items.map((item) => renderAnnouncementCard(item, false)),
							paginator.canFetchOlder && h('div', { className: styles.announcementsMoreWrap },
								paginator.moreFetching
									? h(PakkiLoading)
									: h(PakkiButton, {
										primary: true,
										rounded: true,
										onClick: () => void paginator.fetchOlder(),
									}, pakkiI18n.ts.loadMore),
							),
						),
		);
	};

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab: resolvedAnnouncementId ? undefined : tab,
		actions: [],
		swipable: !resolvedAnnouncementId,
		onTabChange: resolvedAnnouncementId ? undefined : handleTabChange,
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '800px' },
	},
	renderBody(),
	),
	);
}
