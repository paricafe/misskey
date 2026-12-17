/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { url as instanceUrl } from '@@/js/config.js';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge, useOptionalPakkiSnapshot } from '../../core/host-context.js';
import { copyPakkiClipboardText, pakkiI18n } from '../../core/runtime.js';
import { PakkiAcct } from '../../mfm/PakkiAcct.js';
import { PakkiTime } from '../../mfm/PakkiMfmLeafNodes.js';
import { PakkiImgWithBlurhash } from '../../note/PakkiBlurhash.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import {
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiPopupMenu,
} from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiAvatar } from '../../ui/PakkiAvatar.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiFolder } from '../../ui/PakkiFolder.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import { usePakkiPaginator } from '../shared/use-pakki-paginator.js';
import { PakkiPageBlocks } from './PakkiPageBlocks.js';
import { PakkiPagePreviewCard } from './PakkiPagePreviewCard.js';
import styles from './pakki-pages.module.scss';
import type { PakkiPageAnyBlock } from './PakkiPageBlocks.js';
import type { PakkiMenuItemInput } from '../../overlays/PakkiMenu.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiPageViewPageProps = {
	username: string;
	pageName: string;
};

export function PakkiPageViewPage({ username, pageName }: PakkiPageViewPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const [page, setPage] = useState<Misskey.entities.Page | null>(null);
	const [error, setError] = useState<unknown>(null);

	const fetchPage = useCallback(async () => {
		setPage(null);
		setError(null);
		try {
			const res = await pakkiApi<Misskey.entities.Page>('pages/show', {
				name: pageName,
				username,
			});
			const processed = bridge?.actions.runPageViewInterruptors
				? await bridge.actions.runPageViewInterruptors(res)
				: res;
			setPage(processed);
		} catch (err) {
			setError(err);
		}
	}, [bridge, pageName, username]);

	useEffect(() => {
		void fetchPage();
	}, [fetchPage]);

	const otherPagesPaginator = usePakkiPaginator<Misskey.entities.Page>({
		endpoint: 'users/pages',
		initialLimit: 6,
		enabled: Boolean(page?.user?.id),
		params: () => ({ userId: page?.user?.id ?? '' }),
		reloadKey: page?.user?.id ?? '',
	});

	const metadata = useMemo(() => ({
		title: page ? (page.title || page.name) : pakkiI18n.ts.pages,
		avatar: page?.user,
	}), [page]);
	usePakkiPageMetadata(metadata);

	const pagePath = page
		? `/@${encodeURIComponent(page.user.username)}/pages/${encodeURIComponent(page.name)}`
		: `/@${encodeURIComponent(username)}/pages/${encodeURIComponent(pageName)}`;
	const pageUrl = `${instanceUrl}${pagePath}`;
	const isOwner = Boolean(snapshot?.user && page && snapshot.user.id === page.userId);
	const isPinned = Boolean(snapshot?.user && page && snapshot.user.pinnedPageId === page.id);

	const handleLike = async () => {
		if (!page) return;
		await pakkiApiWithDialog('pages/like', { pageId: page.id });
		setPage((prev) => prev ? { ...prev, isLiked: true, likedCount: prev.likedCount + 1 } : prev);
	};

	const handleUnlike = async () => {
		if (!page) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.unlikeConfirm,
		});
		if (canceled) return;
		await pakkiApiWithDialog('pages/unlike', { pageId: page.id });
		setPage((prev) => prev ? { ...prev, isLiked: false, likedCount: Math.max(0, prev.likedCount - 1) } : prev);
	};

	const handleTogglePin = async () => {
		if (!page || !snapshot?.user) return;
		await pakkiApiWithDialog('i/update', {
			pinnedPageId: isPinned ? null : page.id,
		});
		await bridge?.actions.refreshCurrentAccount?.();
	};

	const handleShowMenu = (ev: ReactMouseEvent<HTMLButtonElement>) => {
		if (!page || !snapshot?.user) return;
		const items: PakkiMenuItemInput[] = [];
		if (snapshot.user.id !== page.userId) {
			items.push({
				icon: 'ti ti-exclamation-circle',
				text: pakkiI18n.ts.reportAbuse,
				action: () => {
					void bridge?.actions.openAbuseReport?.(page.user, `Page: ${pageUrl}\n-----\n`);
				},
			});
			if (snapshot.user.isModerator || snapshot.user.isAdmin) {
				items.push({ type: 'divider' }, {
					icon: 'ti ti-trash',
					text: pakkiI18n.ts.delete,
					danger: true,
					action: async () => {
						const { canceled } = await pakkiConfirm({
							type: 'warning',
							text: pakkiI18n.ts.deleteConfirm,
						});
						if (canceled) return;
						await pakkiApiWithDialog('pages/delete', { pageId: page.id });
						bridge?.actions.navigate('/pages');
					},
				});
			}
		}
		if (items.length > 0) {
			void pakkiPopupMenu(items, ev.currentTarget);
		}
	};

	const bannerBgUrl = page?.eyeCatchingImage?.thumbnailUrl ?? snapshot?.instanceBannerUrl ?? null;
	const canWebShare = typeof window !== 'undefined' && typeof window.navigator?.share === 'function';

	return h(PakkiPageWithHeader, { metadata },
		h('div', { className: styles.viewSpacer, 'data-pakki-page': 'page-view' },
			error != null && !page
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, { onClick: () => { void fetchPage(); } }, pakkiI18n.ts.reload),
				)
				: !page
					? h(PakkiLoading)
					: h('div', { className: styles.pageRoot },
						h('article', { className: cx('_panel', styles.pageMain) },
							h('header', { className: styles.pageBanner },
								h('div', { className: styles.pageBannerBgRoot },
									bannerBgUrl
										? h('img', {
											src: bannerBgUrl,
											alt: '',
											className: cx(
												styles.pageBannerBg,
												!page.eyeCatchingImage && styles.pageBannerBgFallback1,
											),
										})
										: h('div', { className: cx(styles.pageBannerBg, styles.pageBannerBgFallback2) }),
								),
								page.eyeCatchingImage && h('div', { className: styles.pageBannerImage },
									h(PakkiImgWithBlurhash, {
										src: page.eyeCatchingImage.url,
										hash: page.eyeCatchingImage.blurhash ?? null,
										alt: page.eyeCatchingImage.comment ?? page.title ?? '',
										className: styles.pageBannerThumbnail,
										cover: true,
									}),
								),
								h('div', { className: styles.pageBannerTitle },
									h('h1', null, page.title || page.name),
									page.summary && h('p', { className: styles.pageSummary }, page.summary),
									h('div', { className: styles.pageBannerTitleSub },
										h('span', null,
											pakkiI18n.ts.createdAt, ': ', h(PakkiTime, { time: page.createdAt, mode: 'detail' }),
										),
										h('span', null,
											pakkiI18n.ts.updatedAt, ': ', h(PakkiTime, { time: page.updatedAt, mode: 'detail' }),
										),
										isOwner && h(PakkiButton, {
											small: true,
											inline: true,
											onClick: () => bridge?.actions.navigate(`/pages/edit/${page.id}`),
										}, h('i', { className: 'ti ti-pencil', 'aria-hidden': true }), ' ', pakkiI18n.ts._pages.editThisPage),
									),
								),
							),
							h('div', {
								className: cx(
									styles.pageContent,
									page.alignCenter && styles.pageAlignCenter,
									page.font === 'serif' && styles.pageFontSerif,
								),
							},
							h(PakkiPageBlocks, {
								blocks: page.content as readonly PakkiPageAnyBlock[],
								page,
							}),
							),
							h('footer', { className: styles.pageActionsBar },
								page.isLiked
									? h(PakkiButton, {
										primary: true,
										asLike: true,
										title: pakkiI18n.ts._pages.unlike,
										onClick: () => { void handleUnlike(); },
									},
									h('i', { className: 'ti ti-heart-off', 'aria-hidden': true }),
									page.likedCount > 0 && h('span', null, ' ', page.likedCount),
									)
									: h(PakkiButton, {
										asLike: true,
										title: pakkiI18n.ts._pages.like,
										onClick: () => { void handleLike(); },
									},
									h('i', { className: 'ti ti-heart', 'aria-hidden': true }),
									page.likedCount > 0 && h('span', null, ' ', page.likedCount),
									),
								isOwner && h(PakkiButton, {
									primary: isPinned,
									onClick: () => { void handleTogglePin(); },
								},
								h('i', { className: isPinned ? 'ti ti-pinned-off' : 'ti ti-pin', 'aria-hidden': true }),
								' ',
								isPinned ? pakkiI18n.ts.unpin : pakkiI18n.ts.pin,
								),
								h('div', { className: styles.otherActions },
									isOwner && h('button', {
										type: 'button',
										className: cx('_button', styles.generalActionButton),
										title: pakkiI18n.ts.edit,
										'aria-label': pakkiI18n.ts.edit,
										onClick: () => bridge?.actions.navigate(`/pages/edit/${page.id}`),
									}, h('i', { className: 'ti ti-pencil ti-fw', 'aria-hidden': true })),
									h('button', {
										type: 'button',
										className: cx('_button', styles.generalActionButton),
										title: pakkiI18n.ts.shareWithNote,
										'aria-label': pakkiI18n.ts.shareWithNote,
										onClick: () => {
											void bridge?.actions.openCompose({
												initialText: `${page.title || page.name} ${pageUrl}`,
												instant: true,
											});
										},
									}, h('i', { className: 'ti ti-repeat ti-fw', 'aria-hidden': true })),
									h('button', {
										type: 'button',
										className: cx('_button', styles.generalActionButton),
										title: pakkiI18n.ts.copyLink,
										'aria-label': pakkiI18n.ts.copyLink,
										onClick: () => copyPakkiClipboardText(pageUrl),
									}, h('i', { className: 'ti ti-link ti-fw', 'aria-hidden': true })),
									canWebShare && h('button', {
										type: 'button',
										className: cx('_button', styles.generalActionButton),
										title: pakkiI18n.ts.share,
										'aria-label': pakkiI18n.ts.share,
										onClick: () => {
											void window.navigator.share({
												title: page.title || page.name,
												text: page.summary ?? undefined,
												url: pageUrl,
											});
										},
									}, h('i', { className: 'ti ti-share ti-fw', 'aria-hidden': true })),
									snapshot?.user && !isOwner && h('button', {
										type: 'button',
										className: cx('_button', styles.generalActionButton),
										title: pakkiI18n.ts.options,
										'aria-label': pakkiI18n.ts.options,
										onClick: handleShowMenu,
									}, h('i', { className: 'ti ti-dots ti-fw', 'aria-hidden': true })),
								),
							),
						),
						h('div', { className: styles.pageAuthorCard },
							h(PakkiAvatar, { user: page.user, className: styles.pageAuthorAvatar, link: true, preview: true }),
							h('div', { className: styles.pageAuthorMeta },
								h(PakkiUserName, { user: page.user }),
								h(PakkiAcct, { user: page.user }),
							),
						),
						h(PakkiFolder, {
							defaultOpen: true,
							icon: h('i', { className: 'ti ti-clock' }),
							label: pakkiI18n.ts.recentPosts,
						},
						otherPagesPaginator.fetching && otherPagesPaginator.items.length === 0
							? h(PakkiLoading)
							: otherPagesPaginator.items.length === 0
								? h(PakkiResult, { type: 'empty' })
								: h('div', { className: styles.itemsGrid },
									otherPagesPaginator.items.map((item) => h(PakkiPagePreviewCard, { key: item.id, page: item })),
								),
						),
					),
		),
	);
}
