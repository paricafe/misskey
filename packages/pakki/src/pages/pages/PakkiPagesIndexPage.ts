/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo, useState } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import { PakkiPagePreviewCard } from './PakkiPagePreviewCard.js';
import styles from './pakki-pages.module.scss';
import type { PakkiPageHeaderAction } from '../../ui/PakkiPageHeader.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type { PakkiPaginatorHandle } from '../shared/use-pakki-paginator.js';
import type * as Misskey from 'misskey-js';

type PageLikeRow = {
	id: string;
	page: Misskey.entities.Page;
};

export type PakkiPagesIndexTab = 'featured' | 'liked' | 'my';

function renderPagesGrid<T extends { id: string }>(
	paginator: PakkiPaginatorHandle<T>,
	getPage: (item: T) => Misskey.entities.Page,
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
			paginator.items.map((item) => h(PakkiPagePreviewCard, { key: item.id, page: getPage(item) })),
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

export function PakkiPagesIndexPage() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const [tab, setTab] = useState<PakkiPagesIndexTab>('featured');

	const featuredPaginator = usePakkiPaginator<Misskey.entities.Page>({
		endpoint: 'pages/featured',
		noPaging: true,
		enabled: tab === 'featured',
		params: {},
	});
	const likedPaginator = usePakkiPaginator<PageLikeRow>({
		endpoint: 'i/page-likes',
		initialLimit: 10,
		enabled: tab === 'liked' && Boolean(snapshot?.user),
		params: {},
	});
	const myPaginator = usePakkiPaginator<Misskey.entities.Page>({
		endpoint: 'i/pages',
		initialLimit: 10,
		enabled: tab === 'my' && Boolean(snapshot?.user),
		params: {},
	});

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.pages,
		icon: 'ti ti-note',
	}), []);
	usePakkiPageMetadata(metadata);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => (
		snapshot?.user
			? [{
				icon: 'ti ti-plus',
				text: pakkiI18n.ts.create,
				handler: () => {
					bridge?.actions.navigate('/pages/new');
				},
			}]
			: []
	), [bridge, snapshot?.user]);

	const tabs = useMemo<readonly PakkiTab<PakkiPagesIndexTab>[]>(() => {
		const list: PakkiTab<PakkiPagesIndexTab>[] = [{
			key: 'featured',
			title: pakkiI18n.ts._pages.featured,
			icon: 'ti ti-sparkles',
		}];
		if (snapshot?.user) {
			list.push({
				key: 'liked',
				title: pakkiI18n.ts._pages.liked,
				icon: 'ti ti-heart',
			}, {
				key: 'my',
				title: pakkiI18n.ts._pages.my,
				icon: 'ti ti-file-text',
			});
		}
		return list;
	}, [snapshot?.user]);

	return h(PakkiPageWithHeader, {
		metadata,
		actions: headerActions,
		tabs,
		tab,
		onTabChange: (next) => {
			if (next === 'featured' || next === 'liked' || next === 'my') setTab(next);
		},
		swipable: true,
	},
	h('div', { className: styles.spacer, 'data-pakki-page': 'pages-index' },
		tab === 'featured' && renderPagesGrid(featuredPaginator, (item) => item),
		tab === 'liked' && renderPagesGrid(likedPaginator, (item) => item.page),
		tab === 'my' && renderPagesGrid(myPaginator, (item) => item),
	),
	);
}
