/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { memo, useEffect, useState } from 'react';
import type * as Misskey from 'misskey-js';
import { notePage } from '@@/js/note.js';
import { pakkiApi } from '@/core/api.js';
import { i18n, tr } from '@/core/i18n.js';
import { confirmDialog, openLightbox, openPostForm, showToast } from '@/core/overlay.js';
import { copyToClipboard } from '@/core/pakki-copy.js';
import { navigateTo } from '@/core/router.js';
import { TimeText } from '@/note/Primitives.js';
import { cx } from '@/shell/h.js';
import { Button, Icon, Input, Modal, Select, Spinner, Switch, Textarea } from '@/ui/index.js';
import styles from '@/views/collections/collections.module.scss';

export function formatDriveBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
	const val = bytes / (1024 ** exp);
	return `${val >= 100 || exp === 0 ? Math.round(val) : val.toFixed(1)} ${units[exp]}`;
}

export const DriveFileModal = memo(({
	fileId,
	folders,
	onClose,
	onUpdated,
	onDeleted,
}: {
	fileId: string | null;
	folders: readonly Misskey.entities.DriveFolder[];
	onClose: () => void;
	onUpdated: (file: Misskey.entities.DriveFile) => void;
	onDeleted: (fileId: string) => void;
}) => {
	const [file, setFile] = useState<Misskey.entities.DriveFile | null>(null);
	const [notes, setNotes] = useState<Misskey.entities.Note[]>([]);
	const [loading, setLoading] = useState(false);
	const [saving, setSaving] = useState(false);
	const [name, setName] = useState('');
	const [comment, setComment] = useState('');
	const [isSensitive, setIsSensitive] = useState(false);
	const [folderId, setFolderId] = useState<string>('__root__');

	useEffect(() => {
		if (!fileId) {
			setFile(null);
			setNotes([]);
			return;
		}
		let cancelled = false;
		setLoading(true);
		void Promise.all([
			pakkiApi<Misskey.entities.DriveFile>('drive/files/show', { fileId }),
			pakkiApi<Misskey.entities.Note[]>('drive/files/attached-notes', { fileId, limit: 15 }).catch(() => []),
		]).then(([f, attached]) => {
			if (cancelled) return;
			setFile(f);
			setName(f.name);
			setComment(f.comment ?? '');
			setIsSensitive(f.isSensitive);
			setFolderId(f.folderId ?? '__root__');
			setNotes(Array.isArray(attached) ? attached : []);
		}).catch(() => {
			if (!cancelled) setFile(null);
		}).finally(() => {
			if (!cancelled) setLoading(false);
		});
		return () => { cancelled = true; };
	}, [fileId]);

	const handleSave = async () => {
		if (!file || !name.trim() || saving) return;
		setSaving(true);
		try {
			const updated = await pakkiApi<Misskey.entities.DriveFile>('drive/files/update', {
				fileId: file.id,
				name: name.trim(),
				comment: comment.trim() || null,
				isSensitive,
				folderId: folderId === '__root__' ? null : folderId,
			});
			setFile(updated);
			onUpdated(updated);
			showToast(i18n.ts.saved);
		} catch (err) {
			showToast(err instanceof Error ? err.message : i18n.ts.somethingHappened, 'error');
		} finally {
			setSaving(false);
		}
	};

	const handleDelete = async () => {
		if (!file) return;
		const ok = await confirmDialog(i18n.tsx.driveFileDeleteConfirm({ name: file.name }));
		if (!ok) return;
		await pakkiApi('drive/files/delete', { fileId: file.id });
		showToast(i18n.ts.done);
		onDeleted(file.id);
		onClose();
	};

	const folderOptions = [
		{ value: '__root__', label: i18n.ts.drive },
		...folders.map((f) => ({ value: f.id, label: f.name })),
		...(file?.folder && !folders.some((f) => f.id === file.folderId)
			? [{ value: file.folder.id, label: file.folder.name }]
			: []),
	];

	return (
		<Modal
			open={Boolean(fileId)}
			onClose={onClose}
			title={file?.name ?? i18n.ts.file}
			icon="file"
			width={540}
		>
			{loading || !file ? (
				<div className={styles.centerBox}>
					{loading ? <Spinner size="md" inline /> : <span>{i18n.ts.nothing}</span>}
				</div>
			) : (
				<div className={styles.stack}>
					<div className={styles.fileThumbWrap} style={{ height: '200px', cursor: 'zoom-in' }} onClick={() => openLightbox([file], 0)}>
						{file.type.startsWith('image/') ? (
							<img src={file.url} alt={file.name} className={styles.fileThumbImg} style={{ objectFit: 'contain' }} />
						) : file.type.startsWith('video/') ? (
							<video src={file.url} controls style={{ maxWidth: '100%', maxHeight: '100%' }} />
						) : file.type.startsWith('audio/') ? (
							<audio src={file.url} controls />
						) : (
							<Icon name="file" size={42} />
						)}
					</div>

					<div className={styles.rowBetween}>
						<span className={styles.pillTag}>{file.type}</span>
						<span className={styles.pillTag}>{formatDriveBytes(file.size)}</span>
						<span className={styles.pillTag}><TimeText time={file.createdAt} mode="detail" /></span>
					</div>

					<Input
						value={name}
						onChange={setName}
						label={i18n.ts.fileName}
					/>
					<Textarea
						value={comment}
						onChange={setComment}
						label={tr(i18n.ts.describeFile, 'Caption / Alt text')}
						placeholder={tr(i18n.ts.enterFileDescription, 'Alt text')}
					/>
					<Select
						value={folderId}
						onChange={setFolderId}
						options={folderOptions}
						label={i18n.ts.folder}
					/>
					<Switch
						checked={isSensitive}
						onChange={setIsSensitive}
						label={i18n.ts.sensitive}
					/>

					<div className={styles.row}>
						<Button size="sm" icon="link" onClick={() => { copyToClipboard(file.url); showToast(i18n.ts.copiedToClipboard); }}>
							{i18n.ts.copyLink}
						</Button>
						<Button size="sm" icon="pencil" onClick={() => openPostForm({ initialFiles: [file] })}>
							{tr(i18n.ts.createNoteFromTheFile, 'Post')}
						</Button>
						<Button size="sm" icon="external-link" onClick={() => window.open(file.url, '_blank', 'noopener')}>
							{i18n.ts.openInNewTab}
						</Button>
					</div>

					{notes.length > 0 && (
						<div className={styles.stackSm}>
							<div style={{ fontWeight: 700, fontSize: '0.88rem' }}>{tr(i18n.ts._fileViewer?.attachedNotes, 'Attached notes')}</div>
							{notes.map((n) => (
								<button
									key={n.id}
									type="button"
									className={cx(styles.panelCard, styles.panelCardClickable, styles.rowBetween)}
									style={{ border: 'none', textAlign: 'left', color: 'inherit', font: 'inherit' }}
									onClick={() => {
										onClose();
										navigateTo(notePage(n));
									}}
								>
									<span className="_nowrap" style={{ flex: 1, minWidth: 0 }}>{n.text || n.id}</span>
									<TimeText time={n.createdAt} />
								</button>
							))}
						</div>
					)}

					<div className={styles.rowBetween}>
						<Button variant="danger" icon="trash" onClick={() => void handleDelete()}>
							{i18n.ts.delete}
						</Button>
						<div className={styles.row}>
							<Button onClick={onClose}>{i18n.ts.cancel}</Button>
							<Button variant="primary" icon="check" loading={saving} disabled={!name.trim()} onClick={() => void handleSave()}>
								{i18n.ts.save}
							</Button>
						</div>
					</div>
				</div>
			)}
		</Modal>
	);
});
