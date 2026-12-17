/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo, useState } from 'react';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import { PakkiGalleryPostCard } from './PakkiGalleryPostCard.js';
import styles from './pakki-gallery.module.scss';
import type { PakkiPageHeaderAction } from '../../ui/PakkiPageHeader.js';
import type { PakkiTab } from '../../ui/PakkiTabs.js';
import type { PakkiPaginatorHandle } from '../shared/use-pakki-paginator.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

type GalleryLikeRow = {
	id: string;
	post: Misskey.entities.GalleryPost;
};

export type PakkiGalleryIndexTab = 'explore' | 'liked' | 'my';

function renderGalleryGrid<T extends { id: string }>(
	paginator: PakkiPaginatorHandle<T>,
	getPost: (item: T) => Misskey.entities.GalleryPost,
) {
	if (paginator.fetching && paginator.items.length === 0) {
		return h(PakkiLoading, { reserveResult: true });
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
			paginator.items.map((item) => h(PakkiGalleryPostCard, { key: item.id, post: getPost(item) })),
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

export function PakkiGalleryIndexPage() {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const [tab, setTab] = useState<PakkiGalleryIndexTab>('explore');

	const recentPaginator = usePakkiPaginator<Misskey.entities.GalleryPost>({
		endpoint: 'gallery/posts',
		initialLimit: 6,
		enabled: tab === 'explore',
		params: {},
	});
	const popularPaginator = usePakkiPaginator<Misskey.entities.GalleryPost>({
		endpoint: 'gallery/featured',
		noPaging: true,
		enabled: tab === 'explore',
		params: {},
	});
	const likedPaginator = usePakkiPaginator<GalleryLikeRow>({
		endpoint: 'i/gallery/likes',
		initialLimit: 5,
		enabled: tab === 'liked' && Boolean(snapshot?.user),
		params: {},
	});
	const myPaginator = usePakkiPaginator<Misskey.entities.GalleryPost>({
		endpoint: 'i/gallery/posts',
		initialLimit: 5,
		enabled: tab === 'my' && Boolean(snapshot?.user),
		params: {},
	});

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.gallery,
		icon: 'ti ti-icons',
	}), []);
	usePakkiPageMetadata(metadata);

	const headerActions = useMemo<readonly PakkiPageHeaderAction[]>(() => [{
		icon: 'ti ti-plus',
		text: pakkiI18n.ts.create,
		handler: () => {
			bridge?.actions.navigate('/gallery/new');
		},
	}], [bridge]);

	const headerTabs = useMemo<readonly PakkiTab<PakkiGalleryIndexTab>[]>(() => [
		{ key: 'explore', title: pakkiI18n.ts.gallery, icon: 'ti ti-icons' },
		{ key: 'liked', title: pakkiI18n.ts._gallery.liked, icon: 'ti ti-heart' },
		{ key: 'my', title: pakkiI18n.ts._gallery.my, icon: 'ti ti-edit' },
	], []);

	const handleNewClick = (ev: ReactMouseEvent<HTMLAnchorElement>) => {
		if (!bridge || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
		ev.preventDefault();
		bridge.actions.navigate('/gallery/new');
	};

	return h(PakkiPageWithHeader, {
		metadata,
		actions: headerActions,
		tabs: headerTabs,
		tab,
		onTabChange: (next) => setTab(next as PakkiGalleryIndexTab),
		swipable: true,
	},
	h('div', { className: styles.spacer, 'data-pakki-page': 'gallery' },
		tab === 'explore' && h('div', { className: styles.sectionList },
			h(PakkiFolder, {
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-clock' }),
				label: pakkiI18n.ts.recentPosts,
			}, renderGalleryGrid(recentPaginator, (p) => p)),
			h(PakkiFolder, {
				defaultOpen: true,
				icon: h('i', { className: 'ti ti-comet' }),
				label: pakkiI18n.ts.popularPosts,
			}, renderGalleryGrid(popularPaginator, (p) => p)),
		),
		tab === 'liked' && renderGalleryGrid(likedPaginator, (row) => row.post),
		tab === 'my' && h('div', { className: styles.sectionList },
			h('a', {
				href: '/gallery/new',
				className: cx('_link', styles.createLink),
				onClick: handleNewClick,
			}, h('i', { className: 'ti ti-plus' }), pakkiI18n.ts.postToGallery),
			renderGalleryGrid(myPaginator, (p) => p),
		),
	),
	);
}
