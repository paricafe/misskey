/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { extractAvgColorFromBlurhash } from '@@/js/extract-avg-color-from-blurhash.js';
import { acct as formatAcct, userPage } from '@@/js/user.js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { openContextMenu, openLightbox, openPostForm, showToast } from '@/core/overlay.js';
import { copyToClipboard } from '@/core/pakki-copy.js';
import { navigateTo } from '@/core/router.js';
import { getAccount, getInstance } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { SwipeableView } from '@/motion/gestures.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { NoteCard } from '@/note/NoteCard.js';
import { NoteMediaGrid } from '@/note/NoteMediaGrid.js';
import { Avatar, TimeText, UserNameText } from '@/note/Primitives.js';
import { drawBlurhashToCanvas } from '@/note/blurhash.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Spinner, Tabs } from '@/ui/index.js';
import { PageEditorView } from '@/views/features/PageEditorView.js';
import headerStyles from '@/views/page-header.module.scss';
import { PageWithHeader } from '@/views/PageWithHeader.js';
import styles from '@/views/pages.module.scss';
import { FollowButton, PagePreviewCard } from '@/views/UserCards.js';
import cardStyles from '@/views/user-cards.module.scss';

type AnyPageBlock = {
	id: string;
	type: string;
	text?: string;
	title?: string;
	children?: AnyPageBlock[];
	fileId?: string;
	note?: string;
};

const PageBlockView = memo(({ block, page, level = 2 }: { block: AnyPageBlock; page: Misskey.entities.Page; level?: number }) => {
	const [linkedNote, setLinkedNote] = useState<Misskey.entities.Note | null>(null);

	useEffect(() => {
		if (block.type === 'note' && block.note) {
			void pakkiApi<Misskey.entities.Note>('notes/show', { noteId: block.note }).then(setLinkedNote).catch(() => {});
		}
	}, [block.note, block.type]);

	if (block.type === 'text') {
		return (
			<div className="_gaps" style={{ fontSize: '1.1rem' }}>
				<MfmRenderer text={block.text ?? ''} isNote={false} />
				<div className="_gaps_s" />
			</div>
		);
	}
	if (block.type === 'section') {
		const Tag = level <= 2 ? 'h2' : level === 3 ? 'h3' : 'h4';
		return (
			<section className={styles.blockSection}>
				<Tag>{block.title}</Tag>
				<div className="_gaps">
					{(block.children ?? []).map((c) => <PageBlockView key={c.id} block={c} page={page} level={level + 1} />)}
				</div>
			</section>
		);
	}
	if (block.type === 'image') {
		const img = page.attachedFiles?.find((f) => f.id === block.fileId);
		if (!img) return null;
		return (
			<div className={styles.blockImage}>
				<img src={img.url} alt={img.name} style={{ width: '100%', display: 'block', cursor: 'pointer' }} onClick={() => openLightbox([img], 0)} />
			</div>
		);
	}
	if (block.type === 'note') {
		return linkedNote ? <div className={styles.blockNote}><NoteCard note={linkedNote} /></div> : null;
	}
	return null;
});

const BlurhashCanvas = memo(({ hash, className }: { hash?: string | null; className?: string }) => {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	useLayoutEffect(() => {
		const el = canvasRef.current;
		if (!el) return;
		if (!hash || !drawBlurhashToCanvas(el, hash, 64, 64)) {
			const ctx = el.getContext('2d');
			if (ctx) {
				ctx.fillStyle = (hash && extractAvgColorFromBlurhash(hash)) || '#888';
				ctx.fillRect(0, 0, 64, 64);
			}
		}
	}, [hash]);
	return <canvas ref={canvasRef} width={64} height={64} className={className} />;
});

const HUB_TABS = ['featured', 'my', 'liked'] as const;

export const PagesView = memo(({ acct, pageName }: { acct?: string; pageName?: string }) => {
	const [page, setPage] = useState<Misskey.entities.Page | null>(null);
	const [recentPages, setRecentPages] = useState<Misskey.entities.Page[]>([]);
	const [hubTab, setHubTab] = useState<'featured' | 'my' | 'liked'>('featured');
	const [hubPages, setHubPages] = useState<Misskey.entities.Page[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [recentOpen, setRecentOpen] = useState(true);
	const [recentExpanded, setRecentExpanded] = useState(false);
	const [recentOverflow, setRecentOverflow] = useState(false);
	const [editorState, setEditorState] = useState<{ open: boolean; pageId?: string }>({ open: false });
	const recentContentRef = useRef<HTMLDivElement | null>(null);

	useLayoutEffect(() => {
		const el = recentContentRef.current;
		if (!el) return;
		const measure = () => {
			if (!recentExpanded) {
				setRecentOverflow(el.scrollHeight > 300);
			}
		};
		measure();
		const ro = typeof window.ResizeObserver !== 'undefined' ? new window.ResizeObserver(measure) : null;
		ro?.observe(el);
		return () => ro?.disconnect();
	}, [recentExpanded, recentPages]);

	const me = getAccount();
	const instance = getInstance();

	const loadPage = useCallback(async (opts?: { silent?: boolean }) => {
		if (!opts?.silent) {
			setLoading(true);
			setError(false);
		}
		try {
			if (acct && pageName) {
				const res = await pakkiApi<Misskey.entities.Page>('pages/show', { username: acct, name: pageName });
				setError(false);
				setPage(res);
				const others = await pakkiApi<Misskey.entities.Page[]>('users/pages', { userId: res.user.id, limit: 6 }).catch(() => []);
				setRecentPages(others);
			} else if (hubTab === 'my' && me) {
				const mine = await pakkiApi<Misskey.entities.Page[]>('i/pages', { limit: 24 }).catch(() => null);
				if (mine !== null || !opts?.silent) {
					setError(false);
					setHubPages(Array.isArray(mine) ? mine : []);
				}
			} else if (hubTab === 'liked' && me) {
				const likes = await pakkiApi<Array<{ id: string; page: Misskey.entities.Page }>>('i/page-likes', { limit: 24 }).catch(() => null);
				if (likes !== null || !opts?.silent) {
					setError(false);
					setHubPages(Array.isArray(likes) ? likes.map((l) => l.page) : []);
				}
			} else {
				const featured = await pakkiApi<Misskey.entities.Page[]>('pages/featured', {}).catch(() => null);
				if (featured !== null || !opts?.silent) {
					setError(false);
					setHubPages(Array.isArray(featured) ? featured : []);
				}
			}
		} catch {
			if (!opts?.silent) {
				setPage(null);
				setError(true);
			}
		} finally {
			setLoading(false);
		}
	}, [acct, hubTab, me, pageName]);

	useEffect(() => {
		setEditorState({ open: false });
		void loadPage();
	}, [loadPage]);

	if (editorState.open) {
		return (
			<PageEditorView
				pageId={editorState.pageId}
				onCancel={() => setEditorState({ open: false })}
				onSaved={(saved) => {
					setEditorState({ open: false });
					setPage(saved);
					navigateTo(`/@${saved.user.username}/pages/${saved.name}`);
				}}
			/>
		);
	}

	if (!acct || !pageName) {
		return (
			<PageWithHeader
				title={i18n.ts.pages}
				icon="news"
				actions={me ? [{ icon: 'plus', text: tr(i18n.ts._pages?.newPage, i18n.ts.create), handler: () => setEditorState({ open: true }) }] : []}
			>
				<PullToRefresh onRefresh={() => loadPage({ silent: true })}>
					<div className="_spacer" style={{ '--MI_SPACER-w': '900px' } as CSSProperties}>
						<div className="_gaps">
							<Tabs
								value={hubTab}
								onChange={setHubTab}
								items={[
									{ key: 'featured', label: tr(i18n.ts._pages?.featured, i18n.ts.featured), icon: 'sparkles' },
									...(me ? [
										{ key: 'my' as const, label: tr(i18n.ts._pages?.my, 'My pages'), icon: 'user' },
										{ key: 'liked' as const, label: tr(i18n.ts._pages?.liked, 'Liked'), icon: 'heart' },
									] : []),
								]}
							/>
							<SwipeableView tabs={me ? HUB_TABS : (['featured'] as const)} activeTab={hubTab} onChangeTab={setHubTab}>
								{loading ? (
									<div className={headerStyles.moreCenter}><Spinner size="md" inline /></div>
								) : hubPages.length === 0 ? (
									<div className={headerStyles.moreCenter} style={{ opacity: 0.7 }}>{i18n.ts.nothing}</div>
								) : (
									<div className={cardStyles.userGrid}>
										{hubPages.map((p) => <PagePreviewCard key={p.id} page={p} />)}
									</div>
								)}
							</SwipeableView>
						</div>
					</div>
				</PullToRefresh>
			</PageWithHeader>
		);
	}

	const toggleLike = async () => {
		if (!page || !me) return;
		if (page.isLiked) {
			await pakkiApi('pages/unlike', { pageId: page.id });
			setPage({ ...page, isLiked: false, likedCount: Math.max(0, page.likedCount - 1) });
		} else {
			await pakkiApi('pages/like', { pageId: page.id });
			setPage({ ...page, isLiked: true, likedCount: page.likedCount + 1 });
		}
	};

	const urlStr = typeof window !== 'undefined' ? window.location.href : '';

	return (
		<PageWithHeader
			title={page ? (page.title || page.name) : i18n.ts.pages}
			avatar={page?.user ?? null}
		>
			<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
				{loading ? (
					<div className={headerStyles.moreCenter}><Spinner size="md" inline /></div>
				) : error || !page ? (
					<div className={headerStyles.moreCenter} style={{ flexDirection: 'column', gap: '12px' }}>
						<Icon name="alert-circle" size={28} />
						<span>{tr(i18n.ts.notFound, 'Not found')}</span>
						<div style={{ display: 'flex', gap: '8px' }}>
							<Button size="sm" icon="refresh" onClick={() => void loadPage()}>{i18n.ts.retry}</Button>
							<Button size="sm" variant="tonal" icon="arrow-left" onClick={() => navigateTo('/pages')}>{i18n.ts.pages}</Button>
						</div>
					</div>
				) : (
					<div className="_gaps">
						<div className={styles.pageMain}>
							<div className={styles.pageBanner}>
								<div className={styles.pageBannerBgRoot}>
									{page.eyeCatchingImageId ? (
										<BlurhashCanvas hash={page.eyeCatchingImage?.blurhash} className={styles.pageBannerBg} />
									) : instance.backgroundImageUrl || instance.bannerUrl ? (
										<img src={instance.backgroundImageUrl ?? instance.bannerUrl ?? undefined} alt="" className={cx(styles.pageBannerBg, styles.pageBannerBgImg)} />
									) : (
										<div className={styles.pageBannerBgFallback} />
									)}
								</div>

								{page.eyeCatchingImage && (
									<div className={styles.pageBannerImage}>
										<NoteMediaGrid mediaList={[page.eyeCatchingImage]} raw fillCover />
									</div>
								)}

								<div className={cx(styles.pageBannerTitle, '_gaps_s')}>
									<h1>{page.title || page.name}</h1>
									<div className={styles.pageBannerTitleSub}>
										<div className={styles.pageBannerTitleUser}>
											<Avatar user={page.user} indicator className={styles.bannerAvatar} />{' '}
											<a
												href={userPage(page.user)}
												onClick={(ev) => { ev.preventDefault(); navigateTo(userPage(page.user)); }}
											>
												<UserNameText user={page.user} />
											</a>
										</div>
										<div className={styles.bannerActions}>
											{me?.id === page.userId && (
												<button type="button" className={cx('_button', styles.actionIconBtn)} onClick={() => setEditorState({ open: true, pageId: page.id })}>
													<Icon name="pencil" size={16} />
												</button>
											)}
											<button type="button" className={cx('_button', styles.actionIconBtn)} onClick={() => openPostForm({ initialText: `${page.title || page.name} ${urlStr}` })}>
												<Icon name="share" size={16} />
											</button>
										</div>
									</div>
								</div>
							</div>

							<div className={styles.pageContent}>
								<div
									className="_gaps"
									style={{
										fontFamily: page.font === 'serif' ? 'serif' : undefined,
										textAlign: page.alignCenter ? 'center' : undefined,
									}}
								>
									{(page.content as AnyPageBlock[]).map((b) => <PageBlockView key={b.id} block={b} page={page} />)}
								</div>
							</div>

							<div className={styles.pageActions}>
								<Button
									variant={page.isLiked ? 'love' : 'default'}
									icon="heart"
									onClick={() => void toggleLike()}
								>
									{page.likedCount > 0 ? page.likedCount : tr(i18n.ts._pages?.like, i18n.ts.like)}
								</Button>
								<div className={styles.pageActionsRight}>
									{me?.id === page.userId && (
										<button type="button" className={cx('_button', styles.actionIconBtn)} onClick={() => setEditorState({ open: true, pageId: page.id })}>
											<Icon name="pencil" size={16} />
										</button>
									)}
									<button type="button" className={cx('_button', styles.actionIconBtn)} onClick={() => { copyToClipboard(urlStr); showToast(i18n.ts.copiedToClipboard); }}>
										<Icon name="link" size={16} />
									</button>
									<button type="button" className={cx('_button', styles.actionIconBtn)} onClick={() => openPostForm({ initialText: `${page.title || page.name} ${urlStr}` })}>
										<Icon name="share" size={16} />
									</button>
									{me && (
										<button
											type="button"
											className={cx('_button', styles.actionIconBtn)}
											onClick={(ev) => {
												const rect = ev.currentTarget.getBoundingClientRect();
												openContextMenu([
													{ text: i18n.ts.copyLink, icon: 'link', action: () => copyToClipboard(urlStr) },
													{ text: i18n.ts.share, icon: 'share', action: () => { openPostForm({ initialText: `${page.title || page.name} ${urlStr}` }); } },
												], rect.left, rect.bottom + 6);
											}}
										>
											<Icon name="dots" size={16} />
										</button>
									)}
								</div>
							</div>

							<div className={styles.pageUser}>
								<Avatar user={page.user} link className={styles.pageUserAvatar} />
								<a href={userPage(page.user)} onClick={(ev) => { ev.preventDefault(); navigateTo(userPage(page.user)); }}>
									<span className={styles.pageUserName}><UserNameText user={page.user} /></span>
									<span className={styles.pageUserAcct}>@{formatAcct(page.user)}</span>
								</a>
								{me && me.id !== page.userId && (
									<div style={{ marginLeft: 'auto' }}>
										<FollowButton user={page.user as Misskey.entities.UserDetailed} />
									</div>
								)}
							</div>

							<div className={styles.pageDate}>
								<div><Icon name="clock" size={14} /> {i18n.ts.createdAt}: <TimeText time={page.createdAt} mode="detail" /></div>
								{page.createdAt !== page.updatedAt && (
									<div><Icon name="clock" size={14} /> {i18n.ts.updatedAt}: <TimeText time={page.updatedAt} mode="detail" /></div>
								)}
							</div>
						</div>

						{recentPages.length > 0 && (
							<div className={cx('_panel', styles.recentWrap)}>
								<header className={styles.recentHead}>
									<div className={styles.recentTitle}>
										<span className={styles.recentTitleIcon}><Icon name="clock" size={15} /></span>
										{i18n.ts.recentPosts}
									</div>
									<div className={styles.recentHeadSub}>
										<button type="button" className={cx('_button', styles.recentToggleBtn)} onClick={() => setRecentOpen((v) => !v)}>
											<Icon name={recentOpen ? 'chevron-up' : 'chevron-down'} size={16} />
										</button>
									</div>
								</header>
								{recentOpen && (
									<div
										ref={recentContentRef}
										className={cx(styles.recentContent, recentOverflow && !recentExpanded && styles.recentOmitted)}
									>
										<div className={styles.recentBody}>
											{recentPages.map((p) => (
												<div key={p.id} className={styles.recentItem}>
													<PagePreviewCard page={p} />
												</div>
											))}
										</div>
										{recentOverflow && !recentExpanded && (
											<button type="button" className={cx('_button', styles.recentFade)} onClick={() => setRecentExpanded(true)}>
												<span className={styles.recentFadeLabel}>{i18n.ts.showMore}</span>
											</button>
										)}
									</div>
								)}
							</div>
						)}
					</div>
				)}
			</div>
		</PageWithHeader>
	);
});
