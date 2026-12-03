/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { NoteCard } from '../../components/note/NoteCard.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import styles from './collections.module.scss';
import type { entities } from 'misskey-js';

export function FavoritesView() {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [items, setItems] = useState<entities.NoteFavorite[]>([]);
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);
	const [hasMore, setHasMore] = useState(false);

	const loadInitial = useCallback(async () => {
		if (!sessionState.account) {
			setLoading(false);
			return;
		}
		setLoading(true);
		try {
			const res = await session.getClient().request('i/favorites', { limit: 20 });
			setItems(res);
			setHasMore(res.length >= 20);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Failed to load favorites', 'error');
		} finally {
			setLoading(false);
		}
	}, [overlay, session, sessionState.account]);

	useEffect(() => {
		void loadInitial();
	}, [loadInitial]);

	const loadMore = async () => {
		const last = items[items.length - 1];
		if (!last || loadingMore) return;
		setLoadingMore(true);
		try {
			const res = await session.getClient().request('i/favorites', { limit: 20, untilId: last.id });
			setItems((prev) => [...prev, ...res]);
			setHasMore(res.length >= 20);
		} finally {
			setLoadingMore(false);
		}
	};

	if (!sessionState.account) {
		return (
			<div className={viewStyles.emptyMsg}>
				<button type="button" className={viewStyles.primaryActionBtn} onClick={() => overlay.openSignInDialog()}>
					{t('signIn')}
				</button>
			</div>
		);
	}

	return (
		<div className={styles.collectionRoot} data-pakki-view="favorites">
			<div className={viewStyles.viewHeaderBar}>
				<strong>{t('navFavorites')}</strong>
			</div>
			{loading ? <div className={viewStyles.emptyMsg}>{t('loading')}</div> : null}
			{!loading && items.length === 0 ? <div className={viewStyles.emptyMsg}>{t('favoritesEmpty')}</div> : null}
			{!loading && items.map((fav) => <NoteCard key={fav.id} note={fav.note} />)}
			{!loading && hasMore ? (
				<div className={styles.sectionBody}>
					<button type="button" className={viewStyles.secondaryActionBtn} disabled={loadingMore} onClick={() => void loadMore()}>
						{loadingMore ? t('loading') : t('loadMore')}
					</button>
				</div>
			) : null}
		</div>
	);
}
