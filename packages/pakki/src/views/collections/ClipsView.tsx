/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';
import { NoteCard } from '../../components/note/NoteCard.js';
import { usePakkiCopy, usePakkiOverlay, usePakkiRouter, usePakkiSession } from '../../core/context.js';
import viewStyles from '../views.module.scss';
import styles from './collections.module.scss';
import type { entities } from 'misskey-js';

export function ClipsView(props: { clipId?: string }) {
	const { store: session, state: sessionState } = usePakkiSession();
	const { store: router } = usePakkiRouter();
	const { store: overlay } = usePakkiOverlay();
	const { t } = usePakkiCopy();

	const [clips, setClips] = useState<entities.Clip[]>([]);
	const [activeClip, setActiveClip] = useState<entities.Clip | null>(null);
	const [notes, setNotes] = useState<entities.Note[]>([]);
	const [creating, setCreating] = useState(false);
	const [name, setName] = useState('');
	const [description, setDescription] = useState('');
	const [isPublic, setIsPublic] = useState(false);
	const [loading, setLoading] = useState(true);

	const loadClips = useCallback(async () => {
		if (!sessionState.account) {
			setLoading(false);
			return;
		}
		setLoading(true);
		try {
			const res = await session.getClient().request('clips/list', {});
			setClips(res);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Failed to load clips', 'error');
		} finally {
			setLoading(false);
		}
	}, [overlay, session, sessionState.account]);

	const loadDetail = useCallback(async (clipId: string) => {
		setLoading(true);
		const client = session.getClient();
		try {
			const [shown, items] = await Promise.all([
				client.request('clips/show', { clipId }),
				client.request('clips/notes', { clipId, limit: 30 }).catch(() => [] as entities.Note[]),
			]);
			setActiveClip(shown);
			setNotes(items);
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Clip not found', 'error');
			setActiveClip(null);
		} finally {
			setLoading(false);
		}
	}, [overlay, session]);

	useEffect(() => {
		if (props.clipId) {
			void loadDetail(props.clipId);
		} else {
			setActiveClip(null);
			void loadClips();
		}
	}, [loadClips, loadDetail, props.clipId]);

	const handleCreate = async () => {
		if (!name.trim()) return;
		try {
			const created = await session.getClient().request('clips/create', {
				name: name.trim(),
				description: description.trim() || null,
				isPublic,
			});
			setClips((prev) => [created, ...prev]);
			setCreating(false);
			setName('');
			setDescription('');
			router.navigate(`/clips/${encodeURIComponent(created.id)}`, 'push');
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Create failed', 'error');
		}
	};

	const handleDelete = async (clipId: string) => {
		const ok = await overlay.confirm({ title: t('clipsDeleteBtn'), message: t('clipsDeleteConfirm') });
		if (!ok) return;
		try {
			await session.getClient().request('clips/delete', { clipId });
			setClips((prev) => prev.filter((c) => c.id !== clipId));
			if (props.clipId === clipId) router.navigate('/my/clips', 'replace');
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Delete failed', 'error');
		}
	};

	const removeNote = async (noteId: string) => {
		if (!activeClip) return;
		try {
			await session.getClient().request('clips/remove-note', { clipId: activeClip.id, noteId });
			setNotes((prev) => prev.filter((n) => n.id !== noteId));
		} catch (err) {
			overlay.toast(err instanceof Error ? err.message : 'Remove failed', 'error');
		}
	};

	if (props.clipId) {
		const isOwner = Boolean(activeClip && sessionState.account?.id === activeClip.userId);
		return (
			<div className={styles.collectionRoot} data-pakki-view="clip-detail">
				<div className={viewStyles.viewHeaderBar}>
					<div>
						<strong>{activeClip?.name ?? t('navClips')}</strong>
						{activeClip?.description ? <div className={styles.itemMeta}>{activeClip.description}</div> : null}
					</div>
					{isOwner && activeClip ? (
						<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => void handleDelete(activeClip.id)}>
							{t('clipsDeleteBtn')}
						</button>
					) : null}
				</div>
				{loading ? <div className={viewStyles.emptyMsg}>{t('loading')}</div> : null}
				{!loading && notes.length === 0 ? <div className={viewStyles.emptyMsg}>{t('clipsEmpty')}</div> : null}
				{!loading && notes.map((note) => (
					<div key={note.id}>
						<NoteCard note={note} />
						{isOwner ? (
							<div style={{ padding: '0 16px 8px', display: 'flex', justifyContent: 'flex-end' }}>
								<button type="button" className={viewStyles.secondaryActionBtn} onClick={() => void removeNote(note.id)}>
									{t('clipsRemoveNoteBtn')}
								</button>
							</div>
						) : null}
					</div>
				))}
			</div>
		);
	}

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
		<div className={styles.collectionRoot} data-pakki-view="clips">
			<div className={viewStyles.viewHeaderBar}>
				<strong>{t('navClips')}</strong>
				<button type="button" className={viewStyles.primaryActionBtn} data-pakki-clips-create="true" onClick={() => setCreating((v) => !v)}>
					<i className="ti ti-plus" aria-hidden="true" />
					<span>{t('clipsCreateBtn')}</span>
				</button>
			</div>

			{creating ? (
				<div className={styles.sectionBody}>
					<div className={styles.formPanel}>
						<label className={styles.fieldLabel}>
							<span>{t('clipsNameLabel')}</span>
							<input type="text" className={styles.textInput} value={name} onChange={(ev) => setName(ev.target.value)} />
						</label>
						<label className={styles.fieldLabel}>
							<span>{t('clipsDescriptionLabel')}</span>
							<input type="text" className={styles.textInput} value={description} onChange={(ev) => setDescription(ev.target.value)} />
						</label>
						<label className={styles.checkLabel}>
							<input type="checkbox" checked={isPublic} onChange={(ev) => setIsPublic(ev.target.checked)} />
							<span>{t('clipsPublicLabel')}</span>
						</label>
						<div className={styles.rowActions}>
							<button type="button" className={viewStyles.primaryActionBtn} onClick={() => void handleCreate()}>
								{t('clipsCreateBtn')}
							</button>
						</div>
					</div>
				</div>
			) : null}

			{loading ? <div className={viewStyles.emptyMsg}>{t('loading')}</div> : null}
			{!loading && clips.length === 0 ? <div className={viewStyles.emptyMsg}>{t('clipsEmpty')}</div> : null}
			{!loading && clips.length > 0 ? (
				<div className={styles.sectionBody}>
					{clips.map((clip) => (
						<div
							key={clip.id}
							className={`${styles.itemCard} ${styles.itemCardClickable}`}
							data-pakki-clip-item={clip.id}
							onClick={() => router.navigate(`/clips/${encodeURIComponent(clip.id)}`, 'push')}
						>
							<div className={styles.itemMain}>
								<span className={styles.itemTitle}>{clip.name}</span>
								{clip.description ? <span className={styles.itemMeta}>{clip.description}</span> : null}
							</div>
							<span className={viewStyles.subtleBadge}>{clip.notesCount ?? 0}</span>
						</div>
					))}
				</div>
			) : null}
		</div>
	);
}
