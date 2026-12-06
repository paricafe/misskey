/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useMemo, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { useOptionalPakkiSnapshot } from '../../../core/host-context.js';
import { pakkiI18n } from '../../../core/runtime.js';
import { usePakkiAccountDetails } from '../../../core/settings-context.js';
import { h } from '../../../shell/h.js';
import { PakkiButton } from '../../../ui/PakkiButton.js';
import { PakkiFolder } from '../../../ui/PakkiFolder.js';
import { PakkiInput } from '../../../ui/PakkiInput.js';
import { PakkiPageWithHeader } from '../../../ui/PakkiPageWithHeader.js';
import { PakkiRadios } from '../../../ui/PakkiRadios.js';
import type { PakkiTab } from '../../../ui/PakkiTabs.js';
import { parsePakkiRouteContext, stripQueryAndHash, usePakkiPageMetadata } from '../../shared/route-url.js';
import { usePakkiPaginator } from '../../shared/use-pakki-paginator.js';
import { PakkiChannelList } from './PakkiChannelPreview.js';
import styles from '../pakki-channels.module.scss';

export type PakkiChannelsTab = 'search' | 'featured' | 'favorites' | 'following' | 'owned';
export type PakkiChannelSearchType = 'nameAndDescription' | 'nameOnly';

export type PakkiChannelsPageProps = {
	query?: string;
	initialQuery?: string;
	searchType?: PakkiChannelSearchType;
	type?: PakkiChannelSearchType;
	initialTab?: string;
};

function normalizeChannelsTab(raw?: string | null): PakkiChannelsTab {
	if (raw === 'search' || raw === 'featured' || raw === 'favorites' || raw === 'following' || raw === 'owned') {
		return raw;
	}
	return 'featured';
}

function normalizeSearchType(raw?: string | null): PakkiChannelSearchType {
	return raw === 'nameOnly' ? 'nameOnly' : 'nameAndDescription';
}

export function PakkiChannelsPage({
	query: propQuery,
	initialQuery,
	searchType: propSearchType,
	type: propType,
	initialTab,
}: PakkiChannelsPageProps) {
	const snapshot = useOptionalPakkiSnapshot();
	const account = usePakkiAccountDetails();

	const urlDefaults = useMemo(() => {
		if (!snapshot?.fullPath || stripQueryAndHash(snapshot.fullPath) !== '/channels') {
			return { query: undefined, type: undefined, tab: undefined };
		}
		const ctx = parsePakkiRouteContext(snapshot.fullPath);
		return {
			query: ctx.query.get('query') ?? undefined,
			type: ctx.query.get('type') ?? undefined,
			tab: ctx.query.get('tab') ?? (ctx.hash || undefined),
		};
	}, [snapshot?.fullPath]);

	const [tab, setTab] = useState<PakkiChannelsTab>(() => normalizeChannelsTab(initialTab ?? urlDefaults.tab));
	const [searchQuery, setSearchQuery] = useState<string>(() => propQuery ?? initialQuery ?? urlDefaults.query ?? '');
	const [searchType, setSearchType] = useState<PakkiChannelSearchType>(() => (
		normalizeSearchType(propSearchType ?? propType ?? urlDefaults.type)
	));
	const [committedSearch, setCommittedSearch] = useState<{
		query: string;
		type: PakkiChannelSearchType;
		seq: number;
	} | null>(null);

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.channel,
		icon: 'ti ti-device-tv',
	}), []);
	usePakkiPageMetadata(metadata);

	const headerTabs = useMemo<readonly PakkiTab<PakkiChannelsTab>[]>(() => [
		{ key: 'search', title: pakkiI18n.ts.search, icon: 'ti ti-search' },
		{ key: 'featured', title: pakkiI18n.ts._channel.featured, icon: 'ti ti-comet' },
		{ key: 'favorites', title: pakkiI18n.ts.favorites, icon: 'ti ti-star' },
		{ key: 'following', title: pakkiI18n.ts._channel.following, icon: 'ti ti-eye' },
		{ key: 'owned', title: pakkiI18n.ts._channel.owned, icon: 'ti ti-edit' },
	], []);

	const featuredPaginator = usePakkiPaginator<Misskey.entities.Channel>({
		endpoint: 'channels/featured',
		initialLimit: 10,
		noPaging: true,
		enabled: tab === 'featured',
		params: {},
	});

	const favoritesPaginator = usePakkiPaginator<Misskey.entities.Channel>({
		endpoint: 'channels/my-favorites',
		initialLimit: 100,
		noPaging: true,
		enabled: tab === 'favorites',
		params: {},
	});

	const followingPaginator = usePakkiPaginator<Misskey.entities.Channel>({
		endpoint: 'channels/followed',
		initialLimit: 10,
		enabled: tab === 'following',
		params: {},
	});

	const ownedPaginator = usePakkiPaginator<Misskey.entities.Channel>({
		endpoint: 'channels/owned',
		initialLimit: 10,
		enabled: tab === 'owned',
		params: {},
	});

	const searchPaginator = usePakkiPaginator<Misskey.entities.Channel>({
		endpoint: 'channels/search',
		initialLimit: 10,
		enabled: committedSearch != null,
		reloadKey: committedSearch ? `${committedSearch.query}:${committedSearch.type}:${committedSearch.seq}` : undefined,
		params: () => ({
			query: committedSearch?.query ?? '',
			type: committedSearch?.type ?? 'nameAndDescription',
		}),
	});

	const runSearch = useCallback((nextQuery = searchQuery, nextType = searchType) => {
		setCommittedSearch((prev) => ({
			query: nextQuery,
			type: nextType,
			seq: (prev?.seq ?? 0) + 1,
		}));
	}, [searchQuery, searchType]);

	const searchOptions = useMemo(() => [
		{ value: 'nameAndDescription' as const, label: pakkiI18n.ts._channel.nameAndDescription },
		{ value: 'nameOnly' as const, label: pakkiI18n.ts._channel.nameOnly },
	], []);

	const canCreateChannel = Boolean(account?.policies.canCreateChannel);

	return h(PakkiPageWithHeader, {
		metadata,
		tabs: headerTabs,
		tab,
		actions: [],
		swipable: true,
		onTabChange: (next) => setTab(next as PakkiChannelsTab),
	},
	h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '1200px' },
		'data-pakki-channels-page': tab,
	},
	tab === 'search' && h('div', { className: styles.channelsSearchRoot },
		h('div', { className: '_gaps' },
			h(PakkiInput, {
				value: searchQuery,
				type: 'search',
				large: true,
				autofocus: true,
				prefix: h('i', { className: 'ti ti-search', 'aria-hidden': true }),
				onChange: (val) => setSearchQuery(String(val)),
				onEnter: () => runSearch(searchQuery, searchType),
			}),
			h(PakkiRadios<PakkiChannelSearchType>, {
				value: searchType,
				options: searchOptions,
				onChange: (nextType) => {
					setSearchType(nextType);
					runSearch(searchQuery, nextType);
				},
			}),
			h(PakkiButton, {
				large: true,
				primary: true,
				gradate: true,
				rounded: true,
				onClick: () => runSearch(searchQuery, searchType),
			}, pakkiI18n.ts.search),
		),
		committedSearch != null && h(PakkiFolder, {
			defaultOpen: true,
			label: pakkiI18n.ts.searchResult,
			style: { marginTop: '16px' },
		},
		h(PakkiChannelList, {
			paginator: searchPaginator,
			layout: 'list',
		}),
		),
	),
	tab === 'featured' && h(PakkiChannelList, { paginator: featuredPaginator }),
	tab === 'favorites' && h(PakkiChannelList, { paginator: favoritesPaginator }),
	tab === 'following' && h(PakkiChannelList, { paginator: followingPaginator }),
	tab === 'owned' && h('div', { className: '_gaps' },
		canCreateChannel && h(PakkiButton, {
			type: 'routerLink',
			to: '/channels/new',
			primary: true,
			rounded: true,
		}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.createNew),
		h(PakkiChannelList, { paginator: ownedPaginator }),
	),
	),
	);
}
