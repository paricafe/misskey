/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { url as localUrl } from '@@/js/config.js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, openDrivePicker, openLightbox, openPostForm, showToast } from '@/core/overlay.js';
import { copyToClipboard, getPakkiCopy } from '@/core/pakki-copy.js';
import { navigateTo } from '@/core/router.js';
import { getAccount } from '@/core/session.js';
import type { PakkiAttachedFile } from '@/core/types.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { SwipeableView } from '@/motion/gestures.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { Avatar, TimeText, UserNameText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input, Spinner, Switch, Tabs, Textarea } from '@/ui/index.js';
import styles from '@/views/features/features.module.scss';
import { PageWithHeader, type PakkiPageHeaderAction } from '@/views/PageWithHeader.js';
import { FollowButton } from '@/views/UserCards.js';
import cardStyles from '@/views/user-cards.module.scss';

type GalleryMode = 'hub' | 'new' | 'detail' | 'edit';
type GalleryTab = 'featured' | 'popular' | 'recent' | 'liked' | 'mine';

const GALLERY_TABS = ['featured', 'popular', 'recent', 'liked', 'mine'] as const;

export const GalleryView = memo(({
	mode: propMode,
	postId: propPostId,
}: {
	mode?: GalleryMode;
	postId?: string;
}) => {
	const me = getAccount();
	const [mode, setMode] = useState<GalleryMode>(propMode ?? (propPostId ? 'detail' : 'hub'));
	const [activeId, setActiveId] = useState<string | undefined>(propPostId);
	const [tab, setTab] = useState<GalleryTab>('featured');
	const [posts, setPosts] = useState<Misskey.entities.GalleryPost[] | null>(null);
	const [detail, setDetail] = useState<Misskey.entities.GalleryPost | null>(null);
	const [detailLoading, setDetailLoading] = useState(() => Boolean(propPostId && (propMode ?? 'detail') !== 'hub'));
	const [detailError, setDetailError] = useState(false);
	const [slideIdx, setSlideIdx] = useState(0);

	const visibleTabs = useMemo<readonly GalleryTab[]>(
		() => (me ? GALLERY_TABS : (['featured', 'popular', 'recent'] as const)),
		[me],
	);

	useEffect(() => {
		if (!visibleTabs.includes(tab)) {
			setTab('featured');
		}
	}, [tab, visibleTabs]);

	const [title, setTitle] = useState('');
	const [desc, setDesc] = useState('');
	const [isSensitive, setIsSensitive] = useState(false);
	const [attached, setAttached] = useState<PakkiAttachedFile[]>([]);
	const [saving, setSaving] = useState(false);

	useEffect(() => {
		setMode(propMode ?? (propPostId ? 'detail' : 'hub'));
		setActiveId(propPostId);
	}, [propMode, propPostId]);

	const syncForm = useCallback((post: Misskey.entities.GalleryPost | null) => {
		setTitle(post?.title ?? '');
		setDesc(post?.description ?? '');
		setIsSensitive(Boolean(post?.isSensitive));
		setAttached((post?.files ?? []).map((f) => ({
			id: f.id,
			name: f.name,
			type: f.type,
			url: f.url,
			thumbnailUrl: f.thumbnailUrl,
			isSensitive: f.isSensitive,
			comment: f.comment,
		})));
	}, []);

	const loadHub = useCallback(async (opts?: { silent?: boolean }) => {
		if (tab === 'liked') {
			const res = await pakkiApi<Array<{ id: string; post: Misskey.entities.GalleryPost }>>('i/gallery/likes', { limit: 24 }).catch(() => null);
			if (res !== null || !opts?.silent) {
				setPosts(Array.isArray(res) ? res.map((x) => x.post) : []);
			}
			return;
		}
		const ep = tab === 'popular'
			? 'gallery/popular'
			: tab === 'recent'
				? 'gallery/posts'
				: tab === 'mine'
					? 'i/gallery/posts'
					: 'gallery/featured';
		const res = await pakkiApi<Misskey.entities.GalleryPost[]>(ep, ep === 'gallery/popular' ? {} : { limit: 24 }).catch(() => null);
		if (res !== null || !opts?.silent) {
			setPosts(Array.isArray(res) ? res : []);
		}
	}, [tab]);

	const loadDetail = useCallback(async (opts?: { silent?: boolean }) => {
		if (!activeId) return;
		if (!opts?.silent) {
			setDetailLoading(true);
			setDetailError(false);
		}
		try {
			const res = await pakkiApi<Misskey.entities.GalleryPost>('gallery/posts/show', { postId: activeId });
			setDetailError(false);
			setDetail(res);
			if (!opts?.silent) {
				setSlideIdx(0);
			} else {
				setSlideIdx((prev) => (res.files && prev >= res.files.length ? 0 : prev));
			}
			if (mode === 'edit') syncForm(res);
		} catch {
			if (!opts?.silent) {
				setDetail(null);
				setDetailError(true);
			}
		} finally {
			setDetailLoading(false);
		}
	}, [activeId, mode, syncForm]);

	useEffect(() => {
		if (mode === 'hub') {
			setPosts(null);
			void loadHub();
		} else if (mode === 'new') {
			syncForm(null);
		} else {
			void loadDetail();
		}
	}, [loadDetail, loadHub, mode, syncForm]);

	const addFiles = async () => {
		const picked = await openDrivePicker(true);
		if (picked.length === 0) return;
		setAttached((prev) => {
			const seen = new Set(prev.map((f) => f.id));
			return [...prev, ...picked.filter((f) => !seen.has(f.id))];
		});
	};

	const savePost = async () => {
		if (!title.trim() || attached.length === 0 || saving) return;
		setSaving(true);
		try {
			const fileIds = attached.map((f) => f.id);
			if (mode === 'edit' && activeId) {
				const updated = await pakkiApi<Misskey.entities.GalleryPost>('gallery/posts/update', {
					postId: activeId,
					title: title.trim(),
					description: desc.trim() || null,
					fileIds,
					isSensitive,
				});
				setDetail(updated);
				setMode('detail');
				navigateTo(`/gallery/${updated.id}`, { mode: 'replace' });
			} else {
				const created = await pakkiApi<Misskey.entities.GalleryPost>('gallery/posts/create', {
					title: title.trim(),
					description: desc.trim() || null,
					fileIds,
					isSensitive,
				});
				setDetail(created);
				setActiveId(created.id);
				setMode('detail');
				navigateTo(`/gallery/${created.id}`, { mode: 'replace' });
			}
			showToast(i18n.ts.saved);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSaving(false);
		}
	};

	const deletePost = async () => {
		if (!detail) return;
		const ok = await confirmDialog(i18n.tsx.deleteAreYouSure({ x: detail.title }));
		if (!ok) return;
		await pakkiApi('gallery/posts/delete', { postId: detail.id });
		showToast(i18n.ts.done);
		setDetail(null);
		setActiveId(undefined);
		setMode('hub');
		navigateTo('/gallery', { mode: 'replace' });
	};

	const toggleLike = async () => {
		if (!detail || !me) return;
		const liked = Boolean(detail.isLiked);
		await pakkiApi(liked ? 'gallery/posts/unlike' : 'gallery/posts/like', { postId: detail.id });
		setDetail({
			...detail,
			isLiked: !liked,
			likedCount: Math.max(0, detail.likedCount + (liked ? -1 : 1)),
		});
	};

	const actions: PakkiPageHeaderAction[] = mode === 'hub' && me
		? [{ icon: 'plus', text: tr(i18n.ts.postToGallery, 'New post'), handler: () => navigateTo('/gallery/new') }]
		: mode === 'detail' && detail && me?.id === detail.userId
			? [{
				icon: 'edit',
				text: i18n.ts.edit,
				handler: () => navigateTo(`/gallery/${detail.id}/edit`),
			}]
			: [];

	const files = detail?.files ?? [];
	const currentFile = files[slideIdx];

	return (
		<PageWithHeader
			title={mode === 'detail' && detail ? detail.title : i18n.ts.gallery}
			icon="photo"
			actions={actions}
		>
			<PullToRefresh onRefresh={() => (mode === 'hub' ? loadHub({ silent: true }) : loadDetail({ silent: true }))}>
				<div className="_spacer" style={{ '--MI_SPACER-w': '940px' } as CSSProperties}>
					{mode === 'new' || mode === 'edit' ? (
						<div className={styles.stack}>
							<Input value={title} onChange={setTitle} label={i18n.ts.title} />
							<Textarea value={desc} onChange={setDesc} label={i18n.ts.description} />
							<Switch checked={isSensitive} onChange={setIsSensitive} label={i18n.ts.sensitive} />
							<div className={styles.rowBetween}>
								<span style={{ fontWeight: 600 }}>{i18n.ts.files} ({attached.length})</span>
								<Button size="sm" icon="photo-plus" onClick={() => void addFiles()}>
									{tr(i18n.ts.addFile, 'Add files')}
								</Button>
							</div>
							{attached.length > 0 && (
								<div className={styles.galleryGrid}>
									{attached.map((f, idx) => (
										<div key={f.id} className={styles.galleryCard}>
											<div className={styles.galleryThumbWrap}>
												{f.type.startsWith('video/') ? (
													<video src={f.url} poster={f.thumbnailUrl ?? undefined} controls preload="metadata" className={styles.galleryThumbImg} />
												) : f.type.startsWith('audio/') ? (
													<div className={styles.centerBox} style={{ height: '100%', padding: '12px' }}>
														<Icon name="music" size={24} />
														<audio src={f.url} controls style={{ width: '100%' }} />
													</div>
												) : f.type.startsWith('image/') ? (
													<img src={f.thumbnailUrl ?? f.url} alt={f.name} className={styles.galleryThumbImg} />
												) : (
													<div className={styles.centerBox}><Icon name="file" size={24} /></div>
												)}
											</div>
											<div className={styles.rowBetween}>
												<span className="_nowrap" style={{ flex: 1, fontSize: '0.82rem' }}>{f.name}</span>
												<Button
													size="sm"
													variant="ghost"
													icon="x"
													aria-label={tr(i18n.ts.remove, 'Remove')}
													onClick={() => setAttached((prev) => prev.filter((_, i) => i !== idx))}
												/>
											</div>
										</div>
									))}
								</div>
							)}
							<div className={styles.rowBetween}>
								<Button onClick={() => navigateTo(activeId ? `/gallery/${activeId}` : '/gallery')}>{i18n.ts.cancel}</Button>
								<Button
									variant="primary"
									icon="check"
									loading={saving}
									disabled={!title.trim() || attached.length === 0}
									onClick={() => void savePost()}
								>
									{i18n.ts.save}
								</Button>
							</div>
						</div>
					) : mode === 'detail' ? (
						detailLoading ? (
							<div className={styles.centerBox}><Spinner size="md" inline /></div>
						) : detailError || !detail ? (
							<div className={styles.centerBox}>
								<Icon name="alert-circle" size={28} />
								<span>{tr(i18n.ts.notFound, 'Not found')}</span>
								<div className={styles.row}>
									<Button size="sm" icon="refresh" onClick={() => void loadDetail()}>{i18n.ts.retry}</Button>
									<Button size="sm" variant="tonal" icon="arrow-left" onClick={() => navigateTo('/gallery')}>
										{i18n.ts.gallery}
									</Button>
								</div>
							</div>
						) : (
							<div className={styles.stack}>
								<div className={styles.rowBetween}>
									<Button size="sm" icon="arrow-left" onClick={() => navigateTo('/gallery')}>
										{i18n.ts.gallery}
									</Button>
									<div className={styles.row}>
										<Button
											size="sm"
											variant={detail.isLiked ? 'love' : 'default'}
											icon="heart"
											onClick={() => void toggleLike()}
										>
											{detail.likedCount}
										</Button>
										<Button
											size="sm"
											icon="link"
											onClick={() => {
												copyToClipboard(`${localUrl}/gallery/${detail.id}`);
												showToast(i18n.ts.copiedToClipboard);
											}}
										>
											{i18n.ts.copyLink}
										</Button>
										<Button
											size="sm"
											icon="share"
											onClick={() => openPostForm({ initialText: `${detail.title}\n${localUrl}/gallery/${detail.id}` })}
										>
											{i18n.ts.share}
										</Button>
										{me?.id === detail.userId && (
											<Button size="sm" variant="danger" icon="trash" onClick={() => void deletePost()}>
												{i18n.ts.delete}
											</Button>
										)}
									</div>
								</div>

								{currentFile && (
									<div className={styles.carouselWrap}>
										{currentFile.type.startsWith('video/') ? (
											<video
												key={currentFile.id}
												src={currentFile.url}
												poster={currentFile.thumbnailUrl ?? undefined}
												controls
												preload="metadata"
												className={styles.carouselImg}
												style={{ cursor: 'default' }}
											/>
										) : currentFile.type.startsWith('audio/') ? (
											<div className={styles.centerBox} style={{ padding: '48px 24px' }}>
												<Icon name="music" size={36} />
												<div style={{ fontWeight: 600 }}>{currentFile.name}</div>
												<audio key={currentFile.id} src={currentFile.url} controls style={{ width: '100%', maxWidth: '420px' }} />
											</div>
										) : currentFile.type.startsWith('image/') ? (
											<img
												src={currentFile.url}
												alt={currentFile.name}
												className={styles.carouselImg}
												onClick={() => openLightbox(files, slideIdx)}
											/>
										) : (
											<div className={styles.centerBox} style={{ padding: '48px 24px' }}>
												<Icon name="file" size={36} />
												<a href={currentFile.url} target="_blank" rel="noopener noreferrer">{currentFile.name}</a>
											</div>
										)}
										{files.length > 1 && (
											<>
												<button
													type="button"
													aria-label={getPakkiCopy('previousItem')}
													title={getPakkiCopy('previousItem')}
													className={cx(styles.carouselNav, styles.carouselPrev)}
													onClick={() => setSlideIdx((i) => (i - 1 + files.length) % files.length)}
												>
													<Icon name="chevron-left" size={18} />
												</button>
												<button
													type="button"
													aria-label={getPakkiCopy('nextItem')}
													title={getPakkiCopy('nextItem')}
													className={cx(styles.carouselNav, styles.carouselNext)}
													onClick={() => setSlideIdx((i) => (i + 1) % files.length)}
												>
													<Icon name="chevron-right" size={18} />
												</button>
												<span
													style={{
														position: 'absolute',
														right: '12px',
														bottom: '12px',
														padding: '3px 10px',
														borderRadius: '999px',
														background: 'rgba(0, 0, 0, 0.62)',
														color: '#ffffff',
														fontSize: '0.8rem',
														fontWeight: 600,
														pointerEvents: 'none',
													}}
												>
													{slideIdx + 1} / {files.length}
												</span>
											</>
										)}
									</div>
								)}

								<div className={styles.card}>
									<h2 style={{ margin: 0 }}>{detail.title}</h2>
									{detail.description && <MfmRenderer text={detail.description} author={detail.user} />}
									<div className={styles.rowBetween}>
										<div className={styles.row}>
											<Avatar user={detail.user} link className={cardStyles.userMiniAvatar} />
											<div>
												<div style={{ fontWeight: 700 }}><UserNameText user={detail.user} /></div>
												<div style={{ fontSize: '0.8rem', color: 'var(--pakki-fg-muted)' }}>
													<TimeText time={detail.createdAt} mode="detail" />
												</div>
											</div>
										</div>
										<FollowButton user={detail.user as Misskey.entities.UserDetailed} mini />
									</div>
								</div>
							</div>
						)
					) : (
						<div className={styles.stack}>
							<Tabs
								value={tab}
								onChange={setTab}
								items={[
									{ key: 'featured', label: i18n.ts.featured, icon: 'sparkles' },
									{ key: 'popular', label: tr(i18n.ts.popularPosts, 'Popular'), icon: 'flame' },
									{ key: 'recent', label: i18n.ts.notes, icon: 'clock' },
									...(me ? [
										{ key: 'liked' as const, label: tr(i18n.ts._gallery?.liked, 'Liked'), icon: 'heart' },
										{ key: 'mine' as const, label: tr(i18n.ts._gallery?.my, 'Mine'), icon: 'user' },
									] : []),
								]}
							/>

							<SwipeableView tabs={visibleTabs} activeTab={tab} onChangeTab={setTab}>
								{posts == null ? (
									<div className={styles.centerBox}><Spinner size="md" inline /></div>
								) : posts.length === 0 ? (
									<div className={styles.centerBox}>
										<Icon name="photo" size={28} />
										<span>{i18n.ts.nothing}</span>
									</div>
								) : (
									<div className={styles.galleryGrid}>
										{posts.map((post) => {
											const thumb = post.files?.[0];
											return (
												<div
													key={post.id}
													className={styles.galleryCard}
													onClick={() => navigateTo(`/gallery/${post.id}`)}
												>
													<div className={styles.galleryThumbWrap}>
														{thumb ? (
															thumb.type.startsWith('video/') ? (
																<video
																	src={thumb.url}
																	poster={thumb.thumbnailUrl ?? undefined}
																	controls
																	preload="metadata"
																	className={cx(styles.galleryThumbImg, post.isSensitive && styles.galleryBlur)}
																	onClick={(ev) => ev.stopPropagation()}
																/>
															) : thumb.type.startsWith('audio/') ? (
																<div className={styles.centerBox} style={{ height: '100%', padding: '12px' }} onClick={(ev) => ev.stopPropagation()}>
																	<Icon name="music" size={24} />
																	<audio src={thumb.url} controls style={{ width: '100%' }} />
																</div>
															) : thumb.type.startsWith('image/') ? (
																<img
																	src={thumb.thumbnailUrl ?? thumb.url}
																	alt={post.title}
																	className={cx(styles.galleryThumbImg, post.isSensitive && styles.galleryBlur)}
																/>
															) : (
																<div className={styles.centerBox}><Icon name="file" size={24} /></div>
															)
														) : (
															<div className={styles.centerBox}><Icon name="photo" size={24} /></div>
														)}
													</div>
													<b className="_nowrap">{post.title}</b>
													<div className={styles.rowBetween} style={{ fontSize: '0.82rem', color: 'var(--pakki-fg-muted)' }}>
														<span className="_nowrap"><UserNameText user={post.user} /></span>
														<span className={styles.row} style={{ gap: '4px' }}>
															<Icon name="heart" size={14} filled={Boolean(post.isLiked)} />
															{post.likedCount}
														</span>
													</div>
												</div>
											);
										})}
									</div>
								)}
							</SwipeableView>
						</div>
					)}
				</div>
			</PullToRefresh>
		</PageWithHeader>
	);
});
