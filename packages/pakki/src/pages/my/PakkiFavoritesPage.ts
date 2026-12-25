/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { ingestPakkiNotes, subscribePakkiNoteDeleted } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiNote } from '../../note/PakkiNote.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiPullToRefresh } from '../../ui/PakkiPullToRefresh.js';
import { PakkiVirtualList } from '../../ui/PakkiVirtualList.js';
import { PakkiLoadMoreSentinel } from '../shared/PakkiLoadMoreSentinel.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import { usePakkiTimelineMotion } from '../shared/use-pakki-timeline-motion.js';
import styles from './pakki-my.module.scss';
import type * as Misskey from 'misskey-js';
import type { CSSProperties } from 'react';

export type PakkiFavoritesPageProps = {
	className?: string;
	style?: CSSProperties;
};

export function PakkiFavoritesPage({
	className,
	style,
}: PakkiFavoritesPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();

	const metadata = useMemo(() => ({
		title: pakkiI18n.ts.favorites,
		icon: 'ti ti-star',
	}), []);
	usePakkiPageMetadata(metadata);

	const paginator = usePakkiPaginator<Misskey.entities.NoteFavorite>({
		endpoint: 'i/favorites',
		params: () => ({}),
		initialLimit: 10,
		subsequentLimit: 20,
		onItemsFetched: (items) => {
			ingestPakkiNotes(items.map((item) => item.note));
			return items;
		},
	});

	const { rootRef } = usePakkiTimelineMotion(paginator.items,
		!!snapshot?.animation && !paginator.fetching && !paginator.error, true);
	const paginatorRef = useRef(paginator);
	paginatorRef.current = paginator;

	useEffect(() => {
		const handleDeleted = (noteId: string) => {
			paginatorRef.current.removeWhere((item) => item.noteId === noteId || item.note.id === noteId);
		};
		const unsubGlobal = bridge?.actions.subscribeGlobalEvent?.('noteDeleted', handleDeleted);
		const unsubUpdated = bridge?.actions.subscribeGlobalEvent?.('noteUpdated', (updated) => {
			ingestPakkiNotes([updated]);
			for (const fav of paginatorRef.current.items) {
				if (fav.note.id === updated.id) {
					paginatorRef.current.updateItem(fav.id, (prev) => ({ ...prev, note: updated }));
				}
			}
		});
		const unsubStore = subscribePakkiNoteDeleted(handleDeleted);
		return () => {
			unsubGlobal?.();
			unsubUpdated?.();
			unsubStore();
		};
	}, [bridge]);

	const handlePullRefresh = useCallback(() => {
		return paginatorRef.current.reload({ keepItems: true });
	}, []);

	const pullToRefreshEnabled = snapshot?.enablePullToRefresh ?? true;

	const renderBody = () => {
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
			return h(PakkiResult, {
				type: 'empty',
				emptyIcon: 'saved',
				text: pakkiI18n.ts.noNotes,
			});
		}

		return h('div', { ref: rootRef, className: styles.noteStack },
			paginator.canFetchNewer && h(PakkiLoadMoreSentinel, {
				paginator,
				newer: true,
				automatic: false,
				className: styles.loadMoreWrap,
			}),
			h(PakkiVirtualList<Misskey.entities.NoteFavorite>, {
				items: paginator.items,
				estimatedHeight: 200,
				renderItem: (item) => h('div', { 'data-pakki-timeline-item': item.id, 'data-scroll-anchor': item.id }, h(PakkiNote, {
					note: item.note,
					withHardMute: true,
					className: styles.favoriteNoteCard,
				})),
			}),
			h(PakkiLoadMoreSentinel, { paginator, className: styles.loadMoreWrap }),
		);
	};

	const body = h('div', {
		className: '_spacer',
		style: { ['--MI_SPACER-w' as string]: '800px' },
		'data-pakki-my-page': 'favorites',
	}, renderBody());

	return h(PakkiPageWithHeader, {
		metadata,
		className,
		style,
	},
	pullToRefreshEnabled
		? h(PakkiPullToRefresh, { refresher: handlePullRefresh }, body)
		: body,
	);
}
