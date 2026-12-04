/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useCallback, useEffect, useState, type CSSProperties } from 'react';
import type * as Misskey from 'misskey-js';
import { url as localUrl } from '@@/js/config.js';
import { pakkiApi } from '@/core/api.js';
import { ingestNotes } from '@/core/entity-store.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, openPostForm, showToast } from '@/core/overlay.js';
import { copyToClipboard } from '@/core/pakki-copy.js';
import { navigateTo } from '@/core/router.js';
import { getAccount } from '@/core/session.js';
import { MfmRenderer } from '@/mfm/MfmRenderer.js';
import { SwipeableView } from '@/motion/gestures.js';
import { PullToRefresh } from '@/motion/pull-to-refresh.js';
import { NoteCard } from '@/note/NoteCard.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input, Modal, Spinner, Switch, Tabs, Textarea } from '@/ui/index.js';
import styles from '@/views/collections/collections.module.scss';
import { PageWithHeader, type PakkiPageHeaderAction } from '@/views/PageWithHeader.js';
import { ClipPreviewCard } from '@/views/UserCards.js';

const CLIP_TABS = ['my', 'favorites'] as const;

export const ClipsManager = memo(({ clipId }: { clipId?: string }) => {
	const me = getAccount();
	const [tab, setTab] = useState<'my' | 'favorites'>('my');
	const [clips, setClips] = useState<Misskey.entities.Clip[] | null>(null);
	const [favClips, setFavClips] = useState<Misskey.entities.Clip[] | null>(null);
	const [clip, setClip] = useState<Misskey.entities.Clip | null>(null);
	const [notes, setNotes] = useState<Misskey.entities.Note[] | null>(null);
	const [hasMore, setHasMore] = useState(false);
	const [loadingMore, setLoadingMore] = useState(false);
	const [formOpen, setFormOpen] = useState(false);
	const [editingClip, setEditingClip] = useState<Misskey.entities.Clip | null>(null);
	const [formName, setFormName] = useState('');
	const [formDesc, setFormDesc] = useState('');
	const [formPublic, setFormPublic] = useState(false);
	const [saving, setSaving] = useState(false);

	const load = useCallback(async (opts?: { silent?: boolean }) => {
		if (clipId) {
			const [clipRes, notesRes] = await Promise.all([
				pakkiApi<Misskey.entities.Clip>('clips/show', { clipId }).catch(() => null),
				pakkiApi<Misskey.entities.Note[]>('clips/notes', { clipId, limit: 20 }).catch(() => null),
			]);
			if (clipRes !== null || !opts?.silent) {
				setClip(clipRes);
			}
			if (notesRes !== null || !opts?.silent) {
				const list = Array.isArray(notesRes) ? notesRes : [];
				ingestNotes(list);
				setNotes(list);
				setHasMore(list.length >= 20);
			}
		} else {
			const [myRes, favRes] = await Promise.all([
				pakkiApi<Misskey.entities.Clip[]>('clips/list', {}).catch(() => null),
				pakkiApi<Misskey.entities.Clip[]>('clips/my-favorites', {}).catch(() => null),
			]);
			if (myRes !== null || !opts?.silent) {
				setClips(Array.isArray(myRes) ? myRes : []);
			}
			if (favRes !== null || !opts?.silent) {
				setFavClips(Array.isArray(favRes) ? favRes : []);
			}
		}
	}, [clipId]);

	useEffect(() => {
		void load();
	}, [load]);

	const loadMoreNotes = async () => {
		const tail = notes?.at(-1);
		if (!clipId || !tail || loadingMore || !hasMore) return;
		setLoadingMore(true);
		try {
			const res = await pakkiApi<Misskey.entities.Note[]>('clips/notes', { clipId, limit: 20, untilId: tail.id });
			const list = Array.isArray(res) ? res : [];
			ingestNotes(list);
			setNotes((prev) => {
				if (!prev) return list;
				const seen = new Set(prev.map((n) => n.id));
				return [...prev, ...list.filter((n) => !seen.has(n.id))];
			});
			setHasMore(list.length >= 20);
		} finally {
			setLoadingMore(false);
		}
	};

	const openEditor = (target: Misskey.entities.Clip | null) => {
		setEditingClip(target);
		setFormName(target?.name ?? '');
		setFormDesc(target?.description ?? '');
		setFormPublic(target?.isPublic ?? false);
		setFormOpen(true);
	};

	const saveForm = async () => {
		if (!formName.trim() || saving) return;
		setSaving(true);
		try {
			if (editingClip) {
				const updated = await pakkiApi<Misskey.entities.Clip>('clips/update', {
					clipId: editingClip.id,
					name: formName.trim(),
					description: formDesc.trim() || null,
					isPublic: formPublic,
				});
				setClip(updated);
				setFormOpen(false);
				showToast(i18n.ts.saved);
			} else {
				const created = await pakkiApi<Misskey.entities.Clip>('clips/create', {
					name: formName.trim(),
					description: formDesc.trim() || null,
					isPublic: formPublic,
				});
				setFormOpen(false);
				showToast(i18n.ts.saved);
				navigateTo(`/clips/${created.id}`);
			}
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSaving(false);
		}
	};

	const deleteClip = async () => {
		if (!clip) return;
		const ok = await confirmDialog(i18n.tsx.deleteAreYouSure({ x: clip.name }));
		if (!ok) return;
		await pakkiApi('clips/delete', { clipId: clip.id });
		showToast(i18n.ts.done);
		navigateTo('/my/clips');
	};

	const toggleFavorite = async () => {
		if (!clip || !me) return;
		const fav = Boolean(clip.isFavorited);
		await pakkiApi(fav ? 'clips/unfavorite' : 'clips/favorite', { clipId: clip.id });
		setClip({
			...clip,
			isFavorited: !fav,
			favoritedCount: Math.max(0, clip.favoritedCount + (fav ? -1 : 1)),
		});
		showToast(fav ? i18n.ts.unfavorite : i18n.ts.favorite);
	};

	const removeNote = async (noteId: string) => {
		if (!clip) return;
		await pakkiApi('clips/remove-note', { clipId: clip.id, noteId });
		setNotes((prev) => prev?.filter((n) => n.id !== noteId) ?? null);
		showToast(i18n.ts.unclip);
	};

	const isOwner = Boolean(me && clip && me.id === clip.userId);
	const actions: PakkiPageHeaderAction[] = clip
		? [
			...(isOwner ? [{ icon: 'edit', text: i18n.ts.edit, handler: () => openEditor(clip) }] : []),
			...(me && !isOwner ? [{
				icon: 'star',
				text: clip.isFavorited ? i18n.ts.unfavorite : i18n.ts.favorite,
				highlighted: Boolean(clip.isFavorited),
				handler: () => { void toggleFavorite(); },
			}] : []),
			...(clip.isPublic ? [{
				icon: 'link',
				text: i18n.ts.copyLink,
				handler: () => {
					copyToClipboard(`${localUrl}/clips/${clip.id}`);
					showToast(i18n.ts.copiedToClipboard);
				},
			}] : []),
		]
		: [{
			icon: 'plus',
			text: tr(i18n.ts.createNewClip, 'New clip'),
			handler: () => openEditor(null),
		}];

	const activeList = tab === 'my' ? clips : favClips;

	return (
		<PageWithHeader title={clip ? clip.name : i18n.ts.clips} icon="paperclip" actions={actions}>
			<PullToRefresh onRefresh={() => load({ silent: true })}>
				<div className="_spacer" style={{ '--MI_SPACER-w': '800px' } as CSSProperties}>
					{clipId ? (
						<div className={styles.stack}>
							{clip && (
								<div className={cx(styles.panelCard, styles.stackSm)}>
									<div className={styles.rowBetween}>
										<div className={styles.row}>
											<span className={styles.pillTag}>
												<Icon name={clip.isPublic ? 'world' : 'lock'} size={13} />
												{clip.isPublic ? i18n.ts.public : i18n.ts.private}
											</span>
											{clip.favoritedCount > 0 && (
												<span className={styles.pillTag}>
													<Icon name="star" size={13} />
													{clip.favoritedCount}
												</span>
											)}
										</div>
										<div className={styles.row}>
											{clip.isPublic && (
												<Button size="sm" icon="share" onClick={() => openPostForm({ initialText: `${clip.name}\n${localUrl}/clips/${clip.id}` })}>
													{i18n.ts.share}
												</Button>
											)}
											{isOwner && (
												<Button size="sm" variant="danger" icon="trash" onClick={() => void deleteClip()}>
													{i18n.ts.delete}
												</Button>
											)}
										</div>
									</div>
									{clip.description && <MfmRenderer text={clip.description} />}
								</div>
							)}

							{notes == null ? (
								<div className={styles.centerBox}><Spinner size="md" inline /></div>
							) : notes.length === 0 ? (
								<div className={styles.centerBox}>
									<Icon name="paperclip" size={28} />
									<span>{i18n.ts.noNotes}</span>
								</div>
							) : (
								<div className={styles.stack}>
									{notes.map((n) => (
										<div key={n.id} className={styles.stackSm}>
											<NoteCard note={n} />
											{isOwner && (
												<div className={styles.rowBetween}>
													<span />
													<Button size="sm" variant="ghost" icon="x" onClick={() => void removeNote(n.id)}>
														{i18n.ts.unclip}
													</Button>
												</div>
											)}
										</div>
									))}
									{hasMore && (
										<div className={styles.centerBox}>
											<Button variant="tonal" loading={loadingMore} onClick={() => void loadMoreNotes()}>
												{i18n.ts.loadMore}
											</Button>
										</div>
									)}
								</div>
							)}
						</div>
					) : (
						<div className={styles.stack}>
							<Tabs
								value={tab}
								onChange={setTab}
								items={[
									{ key: 'my', label: tr(i18n.ts.myClips, 'My clips'), icon: 'paperclip' },
									{ key: 'favorites', label: i18n.ts.favorites, icon: 'star' },
								]}
							/>
							<SwipeableView tabs={CLIP_TABS} activeTab={tab} onChangeTab={setTab}>
								{activeList == null ? (
									<div className={styles.centerBox}><Spinner size="md" inline /></div>
								) : activeList.length === 0 ? (
									<div className={styles.centerBox}>
										<Icon name="paperclip" size={28} />
										<span>{i18n.ts.nothing}</span>
										{tab === 'my' && (
											<Button variant="primary" icon="plus" onClick={() => openEditor(null)}>
												{tr(i18n.ts.createNewClip, 'New clip')}
											</Button>
										)}
									</div>
								) : (
									<div className={styles.stackSm}>
										{activeList.map((c) => <ClipPreviewCard key={c.id} clip={c} />)}
									</div>
								)}
							</SwipeableView>
						</div>
					)}

					<Modal
						open={formOpen}
						onClose={() => setFormOpen(false)}
						title={editingClip ? i18n.ts.edit : tr(i18n.ts.createNewClip, 'New clip')}
						icon="paperclip"
						width={460}
					>
						<div className={styles.stack}>
							<Input value={formName} onChange={setFormName} label={i18n.ts.name} />
							<Textarea value={formDesc} onChange={setFormDesc} label={i18n.ts.description} />
							<Switch checked={formPublic} onChange={setFormPublic} label={i18n.ts.public} />
							<div className={styles.rowBetween}>
								<Button onClick={() => setFormOpen(false)}>{i18n.ts.cancel}</Button>
								<Button variant="primary" icon="check" loading={saving} disabled={!formName.trim()} onClick={() => void saveForm()}>
									{i18n.ts.save}
								</Button>
							</div>
						</div>
					</Modal>
				</div>
			</PullToRefresh>
		</PageWithHeader>
	);
});
