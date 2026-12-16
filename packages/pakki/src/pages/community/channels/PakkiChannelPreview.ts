/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails } from '../../../core/settings-context.js';
import { pakkiStorage } from '../../../core/storage.js';
import { PakkiTime } from '../../../mfm/PakkiMfmLeafNodes.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { renderPakkiCountTemplate } from '../community-utils.js';
import styles from '../pakki-channels.module.scss';
import type { PakkiPaginatorHandle } from '../../shared/use-pakki-paginator.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export function getChannelLastReadedAtKey(channelId: string): string {
	return `channelLastReadedAt:${channelId}`;
}

export function readChannelLastReadedAt(channelId: string): number | null {
	return pakkiStorage.getJson<number>(getChannelLastReadedAtKey(channelId)) ?? null;
}

export type PakkiChannelPreviewProps = {
	channel: Misskey.entities.Channel;
	className?: string;
	onNavigate?: (path: string) => void;
};

export function PakkiChannelPreview({
	channel,
	className,
	onNavigate,
}: PakkiChannelPreviewProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const account = usePakkiAccountDetails();
	const [lastReadedAt, setLastReadedAt] = useState<number | null>(() => readChannelLastReadedAt(channel.id));

	useEffect(() => {
		setLastReadedAt(readChannelLastReadedAt(channel.id));
	}, [channel.id]);

	const targetPath = `/channels/${channel.id}`;
	const viewerId = account?.id ?? snapshot?.user?.id ?? null;
	const isOwner = viewerId != null && viewerId === channel.userId;

	const hasUnread = Boolean(
		channel.lastNotedAt
		&& (channel.isFavorited || channel.isFollowing)
		&& (!lastReadedAt || Date.parse(channel.lastNotedAt) > lastReadedAt),
	);

	const handleClick = useCallback((ev: ReactMouseEvent<HTMLAnchorElement>) => {
		setLastReadedAt(channel.lastNotedAt ? Date.parse(channel.lastNotedAt) : Date.now());
		if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		if (onNavigate) {
			ev.preventDefault();
			onNavigate(targetPath);
		} else if (bridge) {
			ev.preventDefault();
			bridge.actions.navigate(targetPath);
		}
	}, [bridge, channel.lastNotedAt, onNavigate, targetPath]);

	const bannerStyle = channel.bannerUrl
		? { backgroundImage: `url("${channel.bannerUrl}")` }
		: { backgroundColor: '#4c5e6d' };

	const truncatedDescription = channel.description
		? (channel.description.length > 85 ? `${channel.description.slice(0, 85)}…` : channel.description)
		: null;

	return h('div', {
		className: cx(styles.channelPreviewWrap, className),
		'data-pakki-channel-preview': channel.id,
	},
	h('a', {
		href: targetPath,
		className: cx('_panel', styles.channelPreviewCard),
		onClick: handleClick,
	},
	h('div', { className: styles.channelPreviewBanner, style: bannerStyle },
		h('div', { className: styles.channelPreviewFade }),
		h('div', { className: styles.channelPreviewName },
			h('i', { className: 'ti ti-device-tv', 'aria-hidden': true }),
			' ',
			channel.name,
			channel.federationEnabled && h('span', {
				className: styles.channelPreviewFederatedIcon,
				title: channel.federatedAddress ?? pakkiI18n.ts._channel.federatedBadge,
			}, h('i', { className: 'ti ti-world', 'aria-hidden': true })),
		),
		channel.isSensitive && h('div', { className: styles.channelPreviewSensitive }, pakkiI18n.ts.sensitive),
		h('div', { className: cx(styles.channelPreviewStatus, styles.tabularNums) },
			h('div', null,
				h('i', { className: cx('ti ti-users ti-fw', styles.channelStatIcon), 'aria-hidden': true }),
				renderPakkiCountTemplate(pakkiI18n.tsx._channel.usersCount, channel.usersCount),
			),
			h('div', null,
				h('i', { className: cx('ti ti-pencil ti-fw', styles.channelStatIcon), 'aria-hidden': true }),
				renderPakkiCountTemplate(pakkiI18n.tsx._channel.notesCount, channel.notesCount),
			),
			isOwner && h('div', { className: styles.channelAdminFlag },
				h('i', { className: cx('ti ti-user-star ti-fw', styles.channelStatIcon), 'aria-hidden': true }),
				pakkiI18n.ts.youAreAdmin,
			),
		),
	),
	truncatedDescription != null && h('article', { className: styles.channelPreviewArticle },
		h('p', { title: channel.description ?? undefined }, truncatedDescription),
	),
	h('footer', { className: styles.channelPreviewFooter },
		channel.lastNotedAt && h('span', null,
			`${pakkiI18n.ts.updatedAt}: `,
			h(PakkiTime, { time: channel.lastNotedAt }),
		),
	),
	),
	hasUnread && h('div', {
		className: styles.channelUnreadDot,
		'data-pakki-channel-unread': channel.id,
		'aria-hidden': true,
	}),
	);
}

export type PakkiChannelListProps = {
	paginator: PakkiPaginatorHandle<Misskey.entities.Channel>;
	layout?: 'grid' | 'list';
	onNavigate?: (path: string) => void;
};

export function PakkiChannelList({
	paginator,
	layout = 'grid',
	onNavigate,
}: PakkiChannelListProps) {
	if (paginator.fetching) {
		return h(PakkiLoading);
	}
	if (paginator.error) {
		return h(PakkiResult, { type: 'error' },
			h(PakkiButton, {
				primary: true,
				rounded: true,
				inline: true,
				onClick: () => {
					void paginator.init();
				},
			}, pakkiI18n.ts.retry),
		);
	}
	if (paginator.items.length === 0) {
		return h(PakkiResult, { type: 'empty' });
	}

	return h('div', { className: '_gaps' },
		h('div', { className: layout === 'grid' ? styles.channelsGrid : '_gaps' },
			paginator.items.map((item) => h(PakkiChannelPreview, {
				key: item.id,
				channel: item,
				onNavigate,
			})),
		),
		paginator.canFetchOlder && h('div', { style: { display: 'flex', justifyContent: 'center' } },
			paginator.moreFetching
				? h(PakkiLoading)
				: h(PakkiButton, {
					primary: true,
					rounded: true,
					onClick: () => {
						void paginator.fetchOlder();
					},
				}, pakkiI18n.ts.loadMore),
		),
	);
}
