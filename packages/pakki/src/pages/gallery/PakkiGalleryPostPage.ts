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
import { PakkiMfm } from '../../mfm/PakkiMfm.js';
import { PakkiTime } from '../../mfm/PakkiMfmLeafNodes.js';
import { PakkiUserName } from '../../note/PakkiUserName.js';
import {
	pakkiApiWithDialog,
	pakkiConfirm,
	pakkiOpenLightbox,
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
import { PakkiGalleryPostCard } from './PakkiGalleryPostCard.js';
import styles from './pakki-gallery.module.scss';
import type { PakkiLightboxContent } from '../../overlays/PakkiMediaLightbox.js';
import type { PakkiMenuItemInput } from '../../overlays/PakkiMenu.js';
import type * as Misskey from 'misskey-js';
import type { MouseEvent as ReactMouseEvent } from 'react';

export type PakkiGalleryPostPageProps = {
	postId: string;
};

export function PakkiGalleryPostPage({ postId }: PakkiGalleryPostPageProps) {
	const bridge = useOptionalPakkiBridge();
	const snapshot = useOptionalPakkiSnapshot();
	const [post, setPost] = useState<Misskey.entities.GalleryPost | null>(null);
	const [error, setError] = useState<unknown>(null);

	const fetchPost = useCallback(async () => {
		setPost(null);
		setError(null);
		try {
			const res = await pakkiApi<Misskey.entities.GalleryPost>('gallery/posts/show', { postId });
			setPost(res);
		} catch (err) {
			setError(err);
		}
	}, [postId]);

	useEffect(() => {
		void fetchPost();
	}, [fetchPost]);

	const otherPostsPaginator = usePakkiPaginator<Misskey.entities.GalleryPost>({
		endpoint: 'users/gallery/posts',
		initialLimit: 6,
		enabled: Boolean(post?.user?.id),
		params: () => ({ userId: post?.user?.id ?? '' }),
		reloadKey: post?.user?.id ?? '',
	});

	const metadata = useMemo(() => ({
		title: post ? post.title : pakkiI18n.ts.gallery,
		avatar: post?.user,
	}), [post]);
	usePakkiPageMetadata(metadata);

	const postUrl = `${instanceUrl}/gallery/${post?.id ?? postId}`;

	const handleLike = async () => {
		if (!post) return;
		await pakkiApiWithDialog('gallery/posts/like', { postId });
		setPost((prev) => prev ? { ...prev, isLiked: true, likedCount: prev.likedCount + 1 } : prev);
	};

	const handleUnlike = async () => {
		if (!post) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.unlikeConfirm,
		});
		if (canceled) return;
		await pakkiApiWithDialog('gallery/posts/unlike', { postId });
		setPost((prev) => prev ? { ...prev, isLiked: false, likedCount: Math.max(0, prev.likedCount - 1) } : prev);
	};

	const handleShowMenu = (ev: ReactMouseEvent<HTMLButtonElement>) => {
		if (!post || !snapshot?.user) return;
		const menuItems: PakkiMenuItemInput[] = [];
		if (snapshot.user.id !== post.userId) {
			menuItems.push({
				icon: 'ti ti-exclamation-circle',
				text: pakkiI18n.ts.reportAbuse,
				action: () => {
					void bridge?.actions.openAbuseReport?.(post.user, `Post: ${postUrl}\n-----\n`);
				},
			});
			if (snapshot.user.isModerator || snapshot.user.isAdmin) {
				menuItems.push({ type: 'divider' }, {
					icon: 'ti ti-trash',
					text: pakkiI18n.ts.delete,
					danger: true,
					action: async () => {
						const { canceled } = await pakkiConfirm({
							type: 'warning',
							text: pakkiI18n.ts.deleteConfirm,
						});
						if (canceled) return;
						await pakkiApiWithDialog('gallery/posts/delete', { postId: post.id });
						bridge?.actions.navigate('/gallery');
					},
				});
			}
		}
		if (menuItems.length > 0) {
			void pakkiPopupMenu(menuItems, ev.currentTarget);
		}
	};

	const openLightboxAt = (index: number) => {
		if (!post?.files) return;
		const contents: PakkiLightboxContent[] = post.files.map((f) => ({
			id: f.id,
			type: 'image',
			url: f.url,
			thumbnailUrl: f.thumbnailUrl,
			width: f.properties.width ?? null,
			height: f.properties.height ?? null,
			filename: f.name,
			isSensitive: f.isSensitive,
			blurhash: f.blurhash,
			comment: f.comment,
		}));
		pakkiOpenLightbox(contents, { defaultIndex: index });
	};

	const canWebShare = typeof window !== 'undefined' && typeof window.navigator?.share === 'function';

	return h(PakkiPageWithHeader, { metadata },
		h('div', { className: styles.postSpacer, 'data-pakki-page': 'gallery-post' },
			error != null && !post
				? h(PakkiResult, { type: 'error' },
					h(PakkiButton, { onClick: () => { void fetchPost(); } }, pakkiI18n.ts.reload),
				)
				: !post
					? h(PakkiLoading)
					: h('div', { className: styles.postRoot },
						h('div', { className: styles.postFiles },
							(post.files ?? []).map((file, idx) => h('button', {
								key: file.id,
								type: 'button',
								className: styles.postFileBtn,
								onClick: () => openLightboxAt(idx),
							}, h('img', { src: file.url, alt: file.comment ?? file.name, className: styles.postFileImg }))),
						),
						h('div', { className: styles.postBody },
							h('div', { className: styles.postTitle }, post.title),
							post.description != null && h('div', { className: styles.postDescription },
								h(PakkiMfm, { text: post.description }),
							),
							h('div', { className: styles.postInfo },
								h('i', { className: 'ti ti-clock', 'aria-hidden': true }),
								' ',
								h(PakkiTime, { time: post.createdAt, mode: 'detail' }),
							),
							h('div', { className: styles.postActions },
								h('div', null,
									post.isLiked
										? h(PakkiButton, {
											primary: true,
											asLike: true,
											className: styles.likeButton,
											title: pakkiI18n.ts._gallery.unlike,
											onClick: () => { void handleUnlike(); },
										},
										h('i', { className: 'ti ti-heart-off', 'aria-hidden': true }),
										post.likedCount > 0 && h('span', { className: styles.likeCount }, post.likedCount),
										)
										: h(PakkiButton, {
											asLike: true,
											className: styles.likeButton,
											title: pakkiI18n.ts._gallery.like,
											onClick: () => { void handleLike(); },
										},
										h('i', { className: 'ti ti-heart', 'aria-hidden': true }),
										post.likedCount > 0 && h('span', { className: styles.likeCount }, post.likedCount),
										),
								),
								h('div', { className: styles.otherActions },
									snapshot?.user?.id === post.user.id && h('button', {
										type: 'button',
										className: cx('_button', styles.otherActionBtn),
										title: pakkiI18n.ts.edit,
										onClick: () => bridge?.actions.navigate(`/gallery/${post.id}/edit`),
									}, h('i', { className: 'ti ti-pencil ti-fw', 'aria-hidden': true })),
									h('button', {
										type: 'button',
										className: cx('_button', styles.otherActionBtn),
										title: pakkiI18n.ts.shareWithNote,
										onClick: () => {
											void bridge?.actions.openCompose({
												initialText: `${post.title} ${postUrl}`,
												instant: true,
											});
										},
									}, h('i', { className: 'ti ti-repeat ti-fw', 'aria-hidden': true })),
									h('button', {
										type: 'button',
										className: cx('_button', styles.otherActionBtn),
										title: pakkiI18n.ts.copyLink,
										onClick: () => copyPakkiClipboardText(postUrl),
									}, h('i', { className: 'ti ti-link ti-fw', 'aria-hidden': true })),
									canWebShare && h('button', {
										type: 'button',
										className: cx('_button', styles.otherActionBtn),
										title: pakkiI18n.ts.share,
										onClick: () => {
											void window.navigator.share({
												title: post.title,
												text: post.description ?? undefined,
												url: postUrl,
											});
										},
									}, h('i', { className: 'ti ti-share ti-fw', 'aria-hidden': true })),
									snapshot?.user && snapshot.user.id !== post.user.id && h('button', {
										type: 'button',
										className: cx('_button', styles.otherActionBtn),
										'aria-label': pakkiI18n.ts.options,
										onClick: handleShowMenu,
									}, h('i', { className: 'ti ti-dots ti-fw', 'aria-hidden': true })),
								),
							),
							h('div', { className: styles.postUser },
								h(PakkiAvatar, { user: post.user, className: styles.postUserAvatar, link: true, preview: true }),
								h('div', { className: styles.postUserName },
									h(PakkiUserName, { user: post.user }),
									h(PakkiAcct, { user: post.user }),
								),
							),
						),
						h(PakkiFolder, {
							defaultOpen: true,
							icon: h('i', { className: 'ti ti-clock' }),
							label: pakkiI18n.ts.recentPosts,
						},
						otherPostsPaginator.fetching && otherPostsPaginator.items.length === 0
							? h(PakkiLoading)
							: otherPostsPaginator.items.length === 0
								? h(PakkiResult, { type: 'empty' })
								: h('div', { className: styles.itemsGrid },
									otherPostsPaginator.items.map((p) => h(PakkiGalleryPostCard, { key: p.id, post: p })),
								),
						),
					),
		),
	);
}
