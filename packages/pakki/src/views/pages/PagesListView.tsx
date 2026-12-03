/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { usePakkiCopy, usePakkiOverlay, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import { PagePreviewCard } from './PagePreviewCard.js';
import styles from './pages.module.scss';
import type { entities } from 'misskey-js';

type PagesTab = 'featured' | 'mine' | 'liked';

export function PagesListView(props: { initialTab?: string }) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const signedIn = Boolean(sessionState.account);
	const [tab, setTab] = useState<PagesTab>(() => (props.initialTab === 'my' && signedIn ? 'mine' : 'featured'));
	const [pages, setPages] = useState<entities.Page[]>([]);
	const [cursorId, setCursorId] = useState<string | null>(null);
	const [hasMore, setHasMore] = useState(false);
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);

	useEffect(() => {
		if (props.initialTab === 'my' && signedIn) {
			setTab('mine');
		}
	}, [props.initialTab, signedIn]);

	const loadPageBatch = useCallback(async (activeTab: PagesTab, untilId?: string) => {
		const client = session.getClient();
		if (activeTab === 'featured') {
			const res = await client.request('pages/featured', {});
			return { items: res, nextCursor: null as string | null, more: false };
		}
		if (activeTab === 'mine') {
			const res = await client.request('i/pages', { limit: 20, ...(untilId ? { untilId } : {}) });
			const last = res[res.length - 1];
			return { items: res, nextCursor: last ? last.id : null, more: res.length >= 20 };
		}
		const likes = await client.request('i/page-likes', { limit: 20, ...(untilId ? { untilId } : {}) });
		const lastLike = likes[likes.length - 1];
		return {
			items: likes.map((entry) => entry.page),
			nextCursor: lastLike ? lastLike.id : null,
			more: likes.length >= 20,
		};
	}, [session]);

	useEffect(() => {
		let canceled = false;
		setLoading(true);
		setPages([]);
		setCursorId(null);
		setHasMore(false);

		void loadPageBatch(tab)
			.then((res) => {
				if (canceled) return;
				setPages(res.items);
				setCursorId(res.nextCursor);
				setHasMore(res.more);
			})
			.catch((err) => {
				if (!canceled) {
					overlay.toast(err instanceof Error ? err.message : 'Failed to load pages', 'error');
				}
			})
			.finally(() => {
				if (!canceled) setLoading(false);
			});

		return () => {
			canceled = true;
		};
	}, [loadPageBatch, overlay, tab]);

	const handleLoadMore = async () => {
		if (!hasMore || !cursorId || loadingMore) return;
		setLoadingMore(true);
		try {
			const res = await loadPageBatch(tab, cursorId);
			setPages((prev) => [...prev, ...res.items]);
			setCursorId(res.nextCursor);
			setHasMore(res.more);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Failed to load more pages', 'error');
		} finally {
			setLoadingMore(false);
		}
	};

	const switchTab = (next: PagesTab) => {
		if ((next === 'mine' || next === 'liked') && !signedIn) {
			overlay.openSignInDialog();
			return;
		}
		setTab(next);
	};

	return (
		<div className={styles.pagesRoot} data-pakki-view="pages-list">
			<div className={viewStyles.viewHeaderBar}>
				<strong>{t('navPages')}</strong>
				<div className={styles.pagesHeaderActions}>
					{signedIn ? (
						<button
							type="button"
							className={viewStyles.primaryActionBtn}
							data-pakki-pages-new-btn="true"
							onClick={() => router.navigate('/pages/new', 'push')}
						>
							<i className="ti ti-plus" aria-hidden="true" />
							<span>{t('pagesNewBtn')}</span>
						</button>
					) : null}
				</div>
			</div>

			<div className={viewStyles.viewTabStrip}>
				<button
					type="button"
					data-pakki-pages-tab="featured"
					className={`${viewStyles.viewTabBtn} ${tab === 'featured' ? viewStyles.viewTabBtnActive : ''}`}
					onClick={() => switchTab('featured')}
				>
					{t('pagesTabFeatured')}
				</button>
				{signedIn ? (
					<>
						<button
							type="button"
							data-pakki-pages-tab="mine"
							className={`${viewStyles.viewTabBtn} ${tab === 'mine' ? viewStyles.viewTabBtnActive : ''}`}
							onClick={() => switchTab('mine')}
						>
							{t('pagesTabMine')}
						</button>
						<button
							type="button"
							data-pakki-pages-tab="liked"
							className={`${viewStyles.viewTabBtn} ${tab === 'liked' ? viewStyles.viewTabBtnActive : ''}`}
							onClick={() => switchTab('liked')}
						>
							{t('pagesTabLiked')}
						</button>
					</>
				) : null}
			</div>

			{loading ? <div className={viewStyles.emptyMsg}>{t('loading')}</div> : null}
			{!loading && pages.length === 0 ? <div className={viewStyles.emptyMsg}>{t('pagesEmpty')}</div> : null}

			{!loading && pages.length > 0 ? (
				<div className={styles.pagesList}>
					{pages.map((page) => (
						<PagePreviewCard key={page.id} page={page} />
					))}
					{hasMore ? (
						<button
							type="button"
							className={viewStyles.secondaryActionBtn}
							disabled={loadingMore}
							onClick={() => void handleLoadMore()}
						>
							{loadingMore ? t('loading') : t('loadMore')}
						</button>
					) : null}
				</div>
			) : null}
		</div>
	);
}
