/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from 'react';
import { formatRelativeTime } from '../../components/note/note-format.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import { PageBlockRenderer } from './PageBlockRenderer.js';
import { buildPageUrlPath } from './PagePreviewCard.js';
import styles from './pages.module.scss';
import type { PakkiRenderablePageBlock } from './PageBlockRenderer.js';
import type { entities } from 'misskey-js';
import type { MouseEvent } from 'react';

export function PageDetailView(props: {
	username: string;
	pageName: string;
}) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [page, setPage] = useState<entities.Page | null>(null);
	const [loading, setLoading] = useState(true);
	const [likeBusy, setLikeBusy] = useState(false);

	useEffect(() => {
		let canceled = false;
		setLoading(true);
		void session.getClient().request('pages/show', {
			username: props.username,
			name: props.pageName,
		})
			.then((res) => {
				if (!canceled) {
					setPage(res && typeof res === 'object' && 'id' in res && res.user ? res : null);
				}
			})
			.catch(() => {
				if (!canceled) setPage(null);
			})
			.finally(() => {
				if (!canceled) setLoading(false);
			});
		return () => {
			canceled = true;
		};
	}, [props.pageName, props.username, session]);

	const handleToggleLike = async () => {
		if (!page || likeBusy) return;
		if (!sessionState.account) {
			overlay.openSignInDialog();
			return;
		}
		const wasLiked = Boolean(page.isLiked);
		setLikeBusy(true);
		setPage((prev) => prev ? {
			...prev,
			isLiked: !wasLiked,
			likedCount: Math.max(0, prev.likedCount + (wasLiked ? -1 : 1)),
		} : prev);

		try {
			await session.getClient().request(wasLiked ? 'pages/unlike' : 'pages/like', { pageId: page.id });
		} catch (err) {
			setPage((prev) => prev ? {
				...prev,
				isLiked: wasLiked,
				likedCount: Math.max(0, prev.likedCount + (wasLiked ? 1 : -1)),
			} : prev);
			overlay.toast(err instanceof Error ? err.message : 'Action failed', 'error');
		} finally {
			setLikeBusy(false);
		}
	};

	const handleDelete = async () => {
		if (!page) return;
		const ok = await overlay.confirm({
			title: t('pagesDeleteBtn'),
			message: t('pagesDeleteConfirm'),
		});
		if (!ok) return;
		try {
			await session.getClient().request('pages/delete', { pageId: page.id });
			router.navigate('/pages', 'replace');
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Delete failed', 'error');
		}
	};

	const handleCopyLink = () => {
		if (!page) return;
		const fullUrl = `${window.location.origin}${buildPageUrlPath(page)}`;
		void window.navigator.clipboard?.writeText(fullUrl).then(() => {
			overlay.toast(t('pageLinkCopiedToast'), 'success');
		});
	};

	const openCoverLightbox = (file: entities.DriveFile, ev: MouseEvent<HTMLElement>) => {
		const rect = ev.currentTarget.getBoundingClientRect();
		overlay.openLightbox([{
			id: file.id,
			src: file.url,
			type: 'image',
			alt: file.comment ?? file.name,
			width: file.properties.width,
			height: file.properties.height,
			sensitive: file.isSensitive,
			blurhash: file.blurhash,
			sourceRect: { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
		}], 0);
	};

	if (loading) {
		return <div className={viewStyles.emptyMsg}>{t('loading')}</div>;
	}

	if (!page) {
		return <div className={viewStyles.emptyMsg}>{t('pageNotFound')}</div>;
	}

	const isOwner = Boolean(sessionState.account && sessionState.account.id === page.userId);
	const authorAcct = page.user?.host ? `${page.user.username}@${page.user.host}` : (page.user?.username ?? props.username);
	const articleClass = [
		styles.pageArticle,
		page.font === 'serif' ? styles.pageArticleSerif : '',
		page.alignCenter ? styles.pageArticleCenter : '',
	].filter(Boolean).join(' ');

	return (
		<article className={articleClass} data-pakki-view="page-detail" data-pakki-page-name={page.name}>
			{page.eyeCatchingImage ? (
				<img
					src={page.eyeCatchingImage.url}
					alt={page.eyeCatchingImage.comment ?? page.title}
					className={styles.pageHeroCover}
					onClick={(ev) => openCoverLightbox(page.eyeCatchingImage!, ev)}
				/>
			) : null}

			<h1 className={styles.pageDetailTitle}>{page.title}</h1>
			{page.summary ? <p className={styles.pageDetailSummary}>{page.summary}</p> : null}

			<div className={styles.pageAuthorRow}>
				<button
					type="button"
					className={styles.pageAuthorBtn}
					onClick={() => router.navigate(`/@${authorAcct}`, 'push')}
				>
					{page.user.avatarUrl ? (
						<img src={page.user.avatarUrl} alt="" className={styles.pageAuthorAvatar} />
					) : null}
					<span>
						<strong>{page.user.name || page.user.username}</strong>
						<span style={{ display: 'block', fontSize: '0.78rem', color: 'var(--pakki-fg-muted)' }}>
							@{authorAcct} · {formatRelativeTime(page.updatedAt || page.createdAt)}
						</span>
					</span>
				</button>

				<div className={styles.pageActionsBar}>
					<button
						type="button"
						className={page.isLiked ? viewStyles.primaryActionBtn : viewStyles.secondaryActionBtn}
						data-pakki-page-like-btn="true"
						disabled={likeBusy}
						onClick={() => void handleToggleLike()}
					>
						<i className={page.isLiked ? 'ti ti-heart-filled' : 'ti ti-heart'} aria-hidden="true" />
						<span>{page.isLiked ? t('pagesLikedBtn') : t('pagesLikeBtn')} ({page.likedCount})</span>
					</button>
					<button
						type="button"
						className={viewStyles.secondaryActionBtn}
						onClick={handleCopyLink}
					>
						<i className="ti ti-link" aria-hidden="true" />
						<span>{t('pageCopyLinkBtn')}</span>
					</button>
					{isOwner ? (
						<>
							<button
								type="button"
								className={viewStyles.secondaryActionBtn}
								data-pakki-page-edit-btn="true"
								onClick={() => router.navigate(`/pages/edit/${page.id}`, 'push')}
							>
								<i className="ti ti-pencil" aria-hidden="true" />
								<span>{t('pagesEditBtn')}</span>
							</button>
							<button
								type="button"
								className={viewStyles.secondaryActionBtn}
								data-pakki-page-delete-btn="true"
								onClick={() => void handleDelete()}
							>
								<i className="ti ti-trash" aria-hidden="true" />
								<span>{t('pagesDeleteBtn')}</span>
							</button>
						</>
					) : null}
				</div>
			</div>

			<PageBlockRenderer
				blocks={page.content as readonly PakkiRenderablePageBlock[]}
				attachedFiles={page.attachedFiles}
				eyeCatchingImage={page.eyeCatchingImage}
				host={page.user.host ?? null}
			/>
		</article>
	);
}
