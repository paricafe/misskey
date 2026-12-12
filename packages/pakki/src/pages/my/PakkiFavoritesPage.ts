/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ingestPakkiNotes, subscribePakkiNoteDeleted } from '../../core/entity-store.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { PakkiNote } from '../../note/PakkiNote.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiPullToRefresh } from '../../ui/PakkiPullToRefresh.js';
import { PakkiResult, usePakkiPageMetadata, usePakkiPaginator } from '../shared/index.js';
import { PakkiMyLoadMoreSentinel } from './my-helpers.js';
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

	const paginatorRef = useRef(paginator);
	paginatorRef.current = paginator;

	useEffect(() => {
		const handleDeleted = (noteId: string) => {
			paginatorRef.current.removeWhere((item) => item.noteId === noteId || item.note.id === noteId);
		};
		const unsubGlobal = bridge?.actions.subscribeGlobalEvent?.('noteDeleted', handleDeleted);
		const unsubUpdated = bridge?.actions.subscribeGlobalEvent?.('noteUpdated', (updated) => {
			ingestPakkiNotes([updated]);
		});
		const unsubStore = subscribePakkiNoteDeleted(handleDeleted);
		return () => {
			unsubGlobal?.();
			unsubUpdated?.();
			unsubStore();
		};
	}, [bridge]);

	const [pullRefreshing, setPullRefreshing] = useState(false);
	const handlePullRefresh = useCallback(async () => {
		setPullRefreshing(true);
		try {
			await paginatorRef.current.reload();
		} finally {
			setPullRefreshing(false);
		}
	}, []);

	const pullToRefreshEnabled = snapshot?.enablePullToRefresh ?? true;

	const renderBody = () => {
		if (paginator.fetching && !pullRefreshing) {
			return h(PakkiLoading);
		}
		if (paginator.fetching) {
			return h('div', { 'data-pakki-pull-refreshing': 'true' });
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

		return h('div', { className: styles.noteStack },
			paginator.items.map((item) => h(PakkiNote, {
				key: item.id,
				note: item.note,
				withHardMute: true,
				className: styles.favoriteNoteCard,
			})),
			h(PakkiMyLoadMoreSentinel, {
				canFetchMore: paginator.canFetchOlder,
				fetching: paginator.fetching,
				moreFetching: paginator.moreFetching,
				onLoadMore: () => {
					void paginator.fetchOlder();
				},
			}),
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
