/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { url as localUrl } from '@@/js/config.js';
import { pakkiApi } from '../../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails } from '../../../core/settings-context.js';
import { pakkiStorage } from '../../../core/storage.js';
import { PakkiMfm } from '../../../mfm/PakkiMfm.js';
import { PakkiNote } from '../../../note/PakkiNote.js';
import { PakkiNoteProvider, usePakkiNoteContext } from '../../../note/note-context.js';
import {
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiSelectDialog,
	pakkiToast,
} from '../../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInfo } from '../../../ui/PakkiInfo.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiLoading } from '../../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiNotesTimeline } from '../../shared/PakkiNotesTimeline.js';
import { PakkiResult } from '../../shared/PakkiResult.js';
import { PakkiStreamingNotesTimeline } from '../../shared/PakkiStreamingNotesTimeline.js';
import { decodePathSegment, usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { renderPakkiCountTemplate } from '../community-utils.js';
import styles from '../pakki-channels.module.scss';
import { PakkiChannelFollowButton } from './PakkiChannelFollowButton.js';
import { getChannelLastReadedAtKey, readChannelLastReadedAt } from './PakkiChannelPreview.js';
import type { PakkiTab } from '../../../ui/PakkiTabs.js';
import type { PakkiPageHeaderAction } from '../../../ui/PakkiPageHeader.js';
import type { PakkiNoteContextValue } from '../../../note/note-context.js';
import type * as Misskey from 'misskey-js';

export type PakkiChannelTab = 'overview' | 'timeline' | 'featured' | 'search';

export type PakkiChannelPageProps = {
	channelId: string;
	initialTab?: string;
};

type MutePeriod = 'indefinitely' | 'tenMinutes' | 'oneHour' | 'oneDay' | 'oneWeek';

function normalizeChannelTab(raw?: string | null): PakkiChannelTab {
	if (raw === 'overview' || raw === 'timeline' || raw === 'featured' || raw === 'search') {
		return raw;
	}
	return 'overview';
}

function computeMuteExpiresAt(period: MutePeriod): number | null {
	const now = Date.now();
	switch (period) {
		case 'tenMinutes':
			return now + (1000 * 60 * 10);
		case 'oneHour':
			return now + (1000 * 60 * 60);
		case 'oneDay':
			return now + (1000 * 60 * 60 * 24);
		case 'oneWeek':
			return now + (1000 * 60 * 60 * 24 * 7);
		default:
			return null;
	}
}

export function PakkiChannelPage({
	channelId,
	initialTab,
}: PakkiChannelPageProps) {
	const decodedId = useMemo(() => decodePathSegment(channelId), [channelId]);
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const account = usePakkiAccountDetails();
	const parentNoteCtx = usePakkiNoteContext();

	const [tab, setTab] = useState<PakkiChannelTab>(() => normalizeChannelTab(initialTab));
	const [channel, setChannel] = useState<Misskey.entities.Channel | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [favorited, setFavorited] = useState(false);
	const [searchQuery, setSearchQuery] = useState('');
	const [committedSearch, setCommittedSearch] = useState<{ query: string; seq: number } | null>(null);
	const explicitTabRef = useRef(initialTab != null);

	useEffect(() => {
		explicitTabRef.current = initialTab != null;
		if (initialTab != null) {
			setTab(normalizeChannelTab(initialTab));
		}
	}, [initialTab]);

	useEffect(() => {
		let cancelled = false;
		setLoading(true);
		setError(false);
		setChannel(null);
		setCommittedSearch(null);

		void pakkiApi<Misskey.entities.Channel>('channels/show', { channelId: decodedId })
			.then((res) => {
				if (cancelled) return;
				const isFav = Boolean(res.isFavorited);
				setFavorited(isFav);
				if (!explicitTabRef.current && (isFav || res.isFollowing)) {
					setTab('timeline');
				}
				if ((isFav || res.isFollowing) && res.lastNotedAt) {
					const lastReadedAt = readChannelLastReadedAt(res.id) ?? 0;
					const lastNotedAt = Date.parse(res.lastNotedAt);
					if (lastNotedAt > lastReadedAt) {
						pakkiStorage.setJson(getChannelLastReadedAtKey(res.id), lastNotedAt);
					}
				}
				setChannel(res);
				setLoading(false);
			})
			.catch(() => {
				if (cancelled) return;
				setError(true);
				setLoading(false);
			});

		return () => {
			cancelled = true;
		};
	}, [decodedId]);

	useEffect(() => {
		if (!channel) return undefined;
		const key = getChannelLastReadedAtKey(channel.id);
		pakkiStorage.setJson(key, Date.now());
		const timer = window.setInterval(() => {
			pakkiStorage.setJson(key, Date.now());
		}, 3000);
		return () => {
			window.clearInterval(timer);
		};
	}, [channel]);

	const metadata = useMemo(() => ({
		title: channel ? channel.name : pakkiI18n.ts.channel,
		icon: 'ti ti-device-tv',
	}), [channel]);
	usePakkiPageMetadata(metadata, [channel?.id, channel?.name]);

	const notesSearchAvailable = snapshot?.notesSearchAvailable ?? true;
	const viewerId = account?.id ?? snapshot?.user?.id ?? null;
	const isAdmin = Boolean(account?.isAdmin || snapshot?.user?.isAdmin);
	const isModerator = isAdmin || Boolean(account?.isModerator || snapshot?.user?.isModerator);
	const isOwner = viewerId != null && channel != null && viewerId === channel.userId;

	const featuredPaginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'notes/featured',
		initialLimit: 10,
		enabled: tab === 'featured',
		reloadKey: decodedId,
		params: () => ({ channelId: decodedId }),
	});

	const searchPaginator = usePakkiPaginator<Misskey.entities.Note>({
		endpoint: 'notes/search',
		initialLimit: 10,
		enabled: notesSearchAvailable && committedSearch != null && channel != null,
		reloadKey: committedSearch ? `${decodedId}:${committedSearch.query}:${committedSearch.seq}` : undefined,
		params: () => ({
			query: committedSearch?.query ?? '',
			channelId: channel?.id ?? decodedId,
		}),
	});

	const handleFavorite = useCallback(async () => {
		if (!channel) return;
		await pakkiApiWithDialog('channels/favorite', { channelId: channel.id });
		setFavorited(true);
		setChannel((prev) => (prev ? { ...prev, isFavorited: true } : prev));
		bridge?.actions.invalidateCache?.('favoritedChannels');
	}, [bridge, channel]);

	const handleUnfavorite = useCallback(async () => {
		if (!channel) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.unfavoriteConfirm,
		});
		if (canceled) return;
		await pakkiApiWithDialog('channels/unfavorite', { channelId: channel.id });
		setFavorited(false);
		setChannel((prev) => (prev ? { ...prev, isFavorited: false } : prev));
		bridge?.actions.invalidateCache?.('favoritedChannels');
	}, [bridge, channel]);

	const handleMute = useCallback(async () => {
		if (!channel) return;
		const { canceled, result: period } = await pakkiSelectDialog<MutePeriod>({
			title: pakkiI18n.ts.mutePeriod,
			items: [
				{ value: 'indefinitely', label: pakkiI18n.ts.indefinitely },
				{ value: 'tenMinutes', label: pakkiI18n.ts.tenMinutes },
				{ value: 'oneHour', label: pakkiI18n.ts.oneHour },
				{ value: 'oneDay', label: pakkiI18n.ts.oneDay },
				{ value: 'oneWeek', label: pakkiI18n.ts.oneWeek },
			],
			default: 'indefinitely',
		});
		if (canceled || !period) return;
		const expiresAt = computeMuteExpiresAt(period);
		await pakkiApiWithDialog('channels/mute/create', {
			channelId: channel.id,
			expiresAt,
		});
		setChannel((prev) => (prev ? { ...prev, isMuting: true } : prev));
	}, [channel]);

	const handleUnmute = useCallback(async () => {
		if (!channel) return;
		await pakkiApiWithDialog('channels/mute/delete', {
			channelId: channel.id,
		});
		setChannel((prev) => (prev ? { ...prev, isMuting: false } : prev));
	}, [channel]);

	const runSearch = useCallback(() => {
		if (!channel) return;
		setCommittedSearch((prev) => ({
			query: searchQuery.trim(),
			seq: (prev?.seq ?? 0) + 1,
		}));
	}, [channel, searchQuery]);

	const handleCopyFederatedAddress = useCallback(() => {
		if (!channel?.federatedAddress) return;
		copyPakkiClipboardText(channel.federatedAddress);
		pakkiToast(pakkiI18n.ts.copiedToClipboard);
	}, [channel]);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[] | null>(() => {
		if (!channel) return null;
		const items: PakkiPageHeaderAction[] = [
			{
				icon: 'ti ti-link',
				text: pakkiI18n.ts.copyUrl,
				handler: () => {
					copyPakkiClipboardText(`${localUrl}/channels/${channel.id}`);
					pakkiToast(pakkiI18n.ts.copiedToClipboard);
				},
			},
		];
		if (channel.federationEnabled && channel.federatedAddress) {
			items.push({
				icon: 'ti ti-world',
				text: pakkiI18n.ts._channel.federatedAddressCopy,
				handler: handleCopyFederatedAddress,
			});
		}
		if (typeof window !== 'undefined' && window.navigator && 'share' in window.navigator) {
			items.push({
				icon: 'ti ti-share',
				text: pakkiI18n.ts.share,
				handler: () => {
					void window.navigator.share({
						title: channel.name,
						text: channel.description ?? undefined,
						url: `${localUrl}/channels/${channel.id}`,
					}).catch(() => {});
				},
			});
		}
		if (!channel.isMuting) {
			items.push({
				icon: 'ti ti-volume',
				text: pakkiI18n.ts.mute,
				handler: () => {
					void handleMute();
				},
			});
		} else {
			items.push({
				icon: 'ti ti-volume-off',
				text: pakkiI18n.ts.unmute,
				handler: () => {
					void handleUnmute();
				},
			});
		}
		if (isOwner || isModerator) {
			items.push({
				icon: 'ti ti-settings',
				text: pakkiI18n.ts.edit,
				handler: () => {
					bridge?.actions.navigate(`/channels/${channel.id}/edit`);
				},
			});
		}
		return items;
	}, [bridge, channel, handleCopyFederatedAddress, handleMute, handleUnmute, isModerator, isOwner]);

	const headerTabs = useMemo<readonly PakkiTab<PakkiChannelTab>[]>(() => [
		{ key: 'overview', title: pakkiI18n.ts.overview, icon: 'ti ti-info-circle' },
		{ key: 'timeline', title: pakkiI18n.ts.timeline, icon: 'ti ti-home' },
		{ key: 'featured', title: pakkiI18n.ts.featured, icon: 'ti ti-bolt' },
		{ key: 'search', title: pakkiI18n.ts.search, icon: 'ti ti-search' },
	], []);

	const channelNoteContext = useMemo<PakkiNoteContextValue | null>(() => {
		if (!parentNoteCtx) return null;
		return {
			...parentNoteCtx,
			inChannelId: decodedId,
		};
	}, [decodedId, parentNoteCtx]);

	const footer = h('div', { className: styles.channelFooterBar },
		h('div', {
			className: '_spacer',
			style: {
				['--MI_SPACER-w' as string]: '700px',
				['--MI_SPACER-min' as string]: '16px',
				['--MI_SPACER-max' as string]: '16px',
			},
		},
		h('div', { className: '_buttonsCenter' },
			h(PakkiButton, {
				inline: true,
				rounded: true,
				primary: true,
				gradate: true,
				disabled: channel == null,
				onClick: () => {
					if (channel) {
						void bridge?.actions.openCompose({ channel });
					}
				},
			}, h('i', { className: 'ti ti-pencil', 'aria-hidden': true }), ' ', pakkiI18n.ts.postToTheChannel),
		),
		),
	);

	const renderOverview = () => {
		if (!channel) return null;
		const pinnedNotes = channel.pinnedNotes ?? [];
		const pinnedBody = pinnedNotes.length > 0
			? h('div', { className: '_gaps' },
				pinnedNotes.map((note) => h(PakkiNote, { key: note.id, note, className: '_panel' })),
			)
			: null;

		return h('div', { className: '_gaps' },
			h('div', { className: cx('_panel', styles.channelBannerCard) },
				h(PakkiChannelFollowButton, {
					channel,
					full: true,
					className: styles.channelFollowFloating,
					onChange: (next) => {
						setChannel((prev) => (prev ? { ...prev, isFollowing: next } : prev));
					},
				}),
				favorited
					? h(PakkiButton, {
						asLike: true,
						rounded: true,
						primary: true,
						title: pakkiI18n.ts.unfavorite,
						ariaLabel: pakkiI18n.ts.unfavorite,
						className: styles.channelFavoriteFloating,
						onClick: () => {
							void handleUnfavorite();
						},
					}, h('i', { className: 'ti ti-star', 'aria-hidden': true }))
					: h(PakkiButton, {
						asLike: true,
						rounded: true,
						title: pakkiI18n.ts.favorite,
						ariaLabel: pakkiI18n.ts.favorite,
						className: cx(styles.channelFavoriteFloating, styles.channelFavoriteFloatingIdle),
						onClick: () => {
							void handleFavorite();
						},
					}, h('i', { className: 'ti ti-star', 'aria-hidden': true })),
				h('div', {
					className: styles.channelDetailBanner,
					style: channel.bannerUrl ? { backgroundImage: `url("${channel.bannerUrl}")` } : undefined,
				},
				h('div', { className: styles.channelDetailStats },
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
				channel.isSensitive && h('div', { className: styles.channelPreviewSensitive }, pakkiI18n.ts.sensitive),
				h('div', { className: styles.channelDetailFade }),
				),
				channel.federationEnabled && channel.federatedAddress && h('div', { className: styles.federationBar },
					h('span', { className: styles.federationBadge },
						h('i', { className: 'ti ti-world', 'aria-hidden': true }),
						' ',
						pakkiI18n.ts._channel.federatedBadge,
					),
					h('code', { className: styles.federationAddress }, channel.federatedAddress),
					h(PakkiButton, {
						small: true,
						rounded: true,
						onClick: handleCopyFederatedAddress,
					}, h('i', { className: 'ti ti-copy', 'aria-hidden': true }), ' ', pakkiI18n.ts.copy),
				),
				channel.description && h('div', { className: styles.channelDetailDescription },
					h(PakkiMfm, { text: channel.description, isNote: false }),
				),
			),
			pinnedNotes.length > 0 && h(PakkiFolder, {
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-pin ti-fw', 'aria-hidden': true }),
				label: pakkiI18n.ts.pinnedNotes,
			},
			pinnedBody && channelNoteContext
				? h(PakkiNoteProvider, { value: channelNoteContext }, pinnedBody)
				: pinnedBody,
			),
		);
	};

	const renderBody = () => {
		if (loading) {
			return h(PakkiLoading);
		}
		if (error || !channel) {
			return h(PakkiResult, { type: 'error' });
		}
		if (tab === 'overview') {
			return renderOverview();
		}
		if (tab === 'timeline') {
			return h('div', { className: '_gaps' },
				channel.isArchived && h(PakkiInfo, { warn: true }, pakkiI18n.ts.thisChannelArchived),
				h(PakkiStreamingNotesTimeline, {
					key: decodedId,
					src: 'channel',
					channelId: decodedId,
				}),
			);
		}
		if (tab === 'featured') {
			return h(PakkiNotesTimeline, { paginator: featuredPaginator });
		}
		return notesSearchAvailable
			? h('div', { className: '_gaps' },
				h('div', { className: '_gaps_s' },
					h(PakkiInput, {
						value: searchQuery,
						type: 'search',
						prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
						onChange: (val) => setSearchQuery(String(val)),
						onEnter: runSearch,
					}),
					h(PakkiButton, {
						primary: true,
						rounded: true,
						onClick: runSearch,
					}, pakkiI18n.ts.search),
				),
				committedSearch != null && h(PakkiNotesTimeline, {
					key: `${committedSearch.query}:${committedSearch.seq}`,
					paginator: searchPaginator,
				}),
			)
			: h(PakkiInfo, { warn: true }, pakkiI18n.ts.notesSearchNotAvailable);
	};

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab,
		actions: headerActions,
		swipable: true,
		footer,
		onTabChange: (next) => {
			explicitTabRef.current = true;
			setTab(next as PakkiChannelTab);
		},
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '700px' },
		'data-pakki-channel-page': decodedId,
	}, renderBody()),
	);
}
