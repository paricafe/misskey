/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo, useState } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import { PakkiFlashPreviewCard } from './PakkiFlashPreviewCard.js';
import styles from './pakki-play.module.scss';
import type { PakkiPageHeaderAction } from '../../ui/PakkiPageHeader.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type { PakkiPaginatorHandle } from '../shared/use-pakki-paginator.js';
import type * as Misskey from 'misskey-js';

type FlashLikeRow = {
	id: string;
	flash: Misskey.entities.Flash;
};

export type PakkiPlayIndexTab = 'featured' | 'liked' | 'my' | 'search';

function renderFlashGrid<T extends { id: string }>(
	paginator: PakkiPaginatorHandle<T>,
	getFlash: (item: T) => Misskey.entities.Flash,
) {
	if (paginator.fetching && paginator.items.length === 0) {
		return h(PakkiLoading);
	}
	if (paginator.error && paginator.items.length === 0) {
		return h(PakkiResult, { type: 'error' },
			h(PakkiButton, { onClick: () => { void paginator.reload(); } }, pakkiI18n.ts.reload),
		);
	}
	if (!paginator.fetching && paginator.items.length === 0) {
		return h(PakkiResult, { type: 'empty' });
	}
	return h('div', null,
		h('div', { className: styles.itemsGrid },
			paginator.items.map((item) => h(PakkiFlashPreviewCard, { key: item.id, flash: getFlash(item) })),
		),
		paginator.canFetchOlder && h('div', { className: styles.loadMoreRow },
			h(PakkiButton, {
				wait: paginator.moreFetching,
				onClick: () => {
					void paginator.fetchOlder();
				},
			}, pakkiI18n.ts.showMore),
		),
	);
}

export function PakkiPlayIndexPage() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const [tab, setTab] = useState<PakkiPlayIndexTab>('featured');
	const [searchQuery, setSearchQuery] = useState('');

	const featuredPaginator = usePakkiPaginator<Misskey.entities.Flash>({
		endpoint: 'flash/featured',
		initialLimit: 10,
		offsetMode: true,
		enabled: tab === 'featured',
		params: {},
	});
	const likedPaginator = usePakkiPaginator<FlashLikeRow>({
		endpoint: 'i/flash-likes',
		initialLimit: 10,
		enabled: tab === 'liked' && Boolean(snapshot?.user),
		params: {},
	});
	const myPaginator = usePakkiPaginator<Misskey.entities.Flash>({
		endpoint: 'i/flashes',
		initialLimit: 10,
		enabled: tab === 'my' && Boolean(snapshot?.user),
		params: {},
	});
	const searchPaginator = usePakkiPaginator<Misskey.entities.Flash>({
		endpoint: 'flash/search',
		initialLimit: 10,
		offsetMode: true,
		enabled: tab === 'search' && searchQuery.trim().length > 0,
		params: () => ({ query: searchQuery.trim() }),
		reloadKey: searchQuery.trim(),
	});

	const metadata = useMemo(() => ({
		title: 'Play',
		icon: 'ti ti-player-play',
	}), []);
	usePakkiPageMetadata(metadata);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => (
		snapshot?.user
			? [{
				icon: 'ti ti-plus',
				text: pakkiI18n.ts.create,
				handler: () => {
					bridge?.actions.navigate('/play/new');
				},
			}]
			: []
	), [bridge, snapshot?.user]);

	const tabs = useMemo<readonly PakkiTab<PakkiPlayIndexTab>[]>(() => {
		const list: PakkiTab<PakkiPlayIndexTab>[] = [{
			key: 'featured',
			title: pakkiI18n.ts._play.featured,
			icon: 'ti ti-sparkles',
		}];
		if (snapshot?.user) {
			list.push({
				key: 'liked',
				title: pakkiI18n.ts._play.liked,
				icon: 'ti ti-heart',
			}, {
				key: 'my',
				title: pakkiI18n.ts._play.my,
				icon: 'ti ti-player-play',
			});
		}
		list.push({
			key: 'search',
			title: pakkiI18n.ts.search,
			icon: 'ti ti-search',
		});
		return list;
	}, [snapshot?.user]);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: headerActions,
		tabs,
		tab,
		onTabChange: (next) => {
			if (next === 'featured' || next === 'liked' || next === 'my' || next === 'search') setTab(next);
		},
		swipable: true,
	},
	h('div', { className: styles.spacer, 'data-pakki-page': 'play-index' },
		tab === 'featured' && renderFlashGrid(featuredPaginator, (item) => item),
		tab === 'liked' && renderFlashGrid(likedPaginator, (item) => item.flash),
		tab === 'my' && renderFlashGrid(myPaginator, (item) => item),
		tab === 'search' && h('div', null,
			h('div', { className: styles.searchBar },
				h(PakkiInput, {
					value: searchQuery,
					onChange: (next) => setSearchQuery(String(next)),
					type: 'search',
					debounce: true,
					placeholder: pakkiI18n.ts.search,
				}),
			),
			searchQuery.trim().length > 0
				? renderFlashGrid(searchPaginator, (item) => item)
				: h(PakkiResult, { type: 'empty' }),
		),
	),
	);
}
