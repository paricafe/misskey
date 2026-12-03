/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { formatRelativeTime } from '../../components/note/note-format.js';
import { usePakkiRouter } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import styles from './pages.module.scss';
import type { entities } from 'misskey-js';

export function buildPageUrlPath(page: entities.Page, fallbackUser?: entities.UserLite | null): string {
	const author = page.user ?? fallbackUser;
	if (!author) return `/pages`;
	const acct = author.host ? `${author.username}@${author.host}` : author.username;
	return `/@${acct}/pages/${encodeURIComponent(page.name)}`;
}

export function PagePreviewCard(props: { page: entities.Page; fallbackUser?: entities.UserLite | null }) {
	const { store: router } = usePakkiRouter();
	const { page } = props;
	const author = page.user ?? props.fallbackUser ?? null;
	const coverUrl = page.eyeCatchingImage?.thumbnailUrl ?? page.eyeCatchingImage?.url ?? null;

	return (
		<article
			className={styles.pageCard}
			data-pakki-page-card={page.name}
			onClick={() => router.navigate(buildPageUrlPath(page, props.fallbackUser), 'push')}
		>
			{coverUrl ? <img src={coverUrl} alt="" className={styles.pageCardCover} loading="lazy" /> : null}
			<div className={styles.pageCardBody}>
				<h3 className={styles.pageCardTitle}>{page.title}</h3>
				{page.summary ? <p className={styles.pageCardSummary}>{page.summary}</p> : null}
				<div className={styles.pageCardFooter}>
					<span className={styles.pageCardAuthor}>
						{author?.avatarUrl ? (
							<img src={author.avatarUrl} alt="" className={styles.pageCardAvatar} />
						) : null}
						<span>{author ? (author.name || `@${author.username}`) : ''}</span>
					</span>
					<span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
						<span className={viewStyles.subtleBadge}>♥ {page.likedCount}</span>
						<span>{formatRelativeTime(page.updatedAt || page.createdAt)}</span>
					</span>
				</div>
			</div>
		</article>
	);
}
