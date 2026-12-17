/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { pakkiApi } from '../../core/api-client.js';
import { useOptionalPakkiBridge } from '../../core/host-context.js';
import { pakkiI18n } from '../../core/runtime.js';
import { pakkiApiWithDialog, pakkiConfirm } from '../../overlays/PakkiOverlayHost.js';
import { cx, h } from '../../shell/h.js';
import { PakkiButton } from '../../ui/PakkiButton.js';
import { PakkiInput } from '../../ui/PakkiInput.js';
import { PakkiLoading } from '../../ui/PakkiLoading.js';
import { PakkiPageWithHeader } from '../../ui/PakkiPageWithHeader.js';
import { PakkiSwitch } from '../../ui/PakkiSwitch.js';
import { PakkiTextarea } from '../../ui/PakkiTextarea.js';
import { PakkiResult } from '../shared/PakkiResult.js';
import { usePakkiPageMetadata } from '../shared/route-url.js';
import styles from './pakki-gallery.module.scss';
import type * as Misskey from 'misskey-js';

type EditableGalleryFile = {
	id: string;
	name: string;
	thumbnailUrl: string | null;
};

export type PakkiGalleryEditPageProps = {
	postId?: string;
};

export function PakkiGalleryEditPage({ postId }: PakkiGalleryEditPageProps) {
	const bridge = useOptionalPakkiBridge();
	const [loading, setLoading] = useState(Boolean(postId));
	const [error, setError] = useState<unknown>(null);
	const [loadedPost, setLoadedPost] = useState<Misskey.entities.GalleryPost | null>(null);
	const [title, setTitle] = useState('');
	const [description, setDescription] = useState<string>('');
	const [files, setFiles] = useState<EditableGalleryFile[]>([]);
	const [isSensitive, setIsSensitive] = useState(false);

	const loadExisting = useCallback(async () => {
		if (!postId) {
			setLoadedPost(null);
			setLoading(false);
			return;
		}
		setLoading(true);
		setError(null);
		try {
			const res = await pakkiApi<Misskey.entities.GalleryPost>('gallery/posts/show', { postId });
			setLoadedPost(res);
			setTitle(res.title);
			setDescription(res.description ?? '');
			setFiles((res.files ?? []).map((f) => ({
				id: f.id,
				name: f.name,
				thumbnailUrl: f.thumbnailUrl ?? f.url,
			})));
			setIsSensitive(Boolean(res.isSensitive));
		} catch (err) {
			setError(err);
		} finally {
			setLoading(false);
		}
	}, [postId]);

	useEffect(() => {
		void loadExisting();
	}, [loadExisting]);

	const metadata = useMemo(() => ({
		title: postId ? pakkiI18n.ts.edit : pakkiI18n.ts.postToGallery,
		icon: 'ti ti-pencil',
	}), [postId]);
	usePakkiPageMetadata(metadata);

	const handleChooseFiles = async () => {
		if (!bridge) return;
		const picked = await bridge.actions.pickDriveFiles();
		if (!picked.length) return;
		setFiles((prev) => prev.concat(picked.map((f) => ({
			id: f.id,
			name: f.name,
			thumbnailUrl: f.thumbnailUrl ?? f.url,
		}))));
	};

	const handleRemoveFile = (id: string) => {
		setFiles((prev) => prev.filter((f) => f.id !== id));
	};

	const handleSave = async () => {
		const payload = {
			title,
			description: description.trim() === '' ? null : description,
			fileIds: files.map((f) => f.id),
			isSensitive,
		};
		if (loadedPost) {
			await pakkiApiWithDialog('gallery/posts/update', {
				postId: loadedPost.id,
				...payload,
			});
			bridge?.actions.navigate(`/gallery/${loadedPost.id}`);
		} else {
			const created = await pakkiApiWithDialog<Misskey.entities.GalleryPost>('gallery/posts/create', payload);
			bridge?.actions.navigate(`/gallery/${created.id}`);
		}
	};

	const handleDelete = async () => {
		if (!loadedPost) return;
		const { canceled } = await pakkiConfirm({
			type: 'warning',
			text: pakkiI18n.ts.deleteConfirm,
		});
		if (canceled) return;
		await pakkiApiWithDialog('gallery/posts/delete', { postId: loadedPost.id });
		bridge?.actions.navigate('/gallery');
	};

	return h(PakkiPageWithHeader, { metadata },
		h('div', { className: styles.editSpacer, 'data-pakki-page': 'gallery-edit' },
			loading
				? h(PakkiLoading)
				: error != null
					? h(PakkiResult, { type: 'error' },
						h(PakkiButton, { onClick: () => { void loadExisting(); } }, pakkiI18n.ts.reload),
					)
					: h('div', { className: styles.editForm },
						h(PakkiInput, {
							value: title,
							onChange: (next) => setTitle(String(next)),
							label: pakkiI18n.ts.title,
						}),
						h(PakkiTextarea, {
							value: description,
							maxlength: 500,
							onChange: (next) => setDescription(next),
							label: pakkiI18n.ts.description,
						}),
						h('div', { className: styles.editForm },
							files.map((file) => h('div', {
								key: file.id,
								className: styles.editFileTile,
								style: file.thumbnailUrl ? { backgroundImage: `url(${file.thumbnailUrl})` } : undefined,
							},
							h('div', { className: styles.editFileName }, file.name),
							h('button', {
								type: 'button',
								className: cx('_button', styles.editFileRemove),
								title: pakkiI18n.ts.remove,
								'aria-label': pakkiI18n.ts.remove,
								onClick: () => handleRemoveFile(file.id),
							}, h('i', { className: 'ti ti-x', 'aria-hidden': true })),
							)),
							h(PakkiButton, {
								primary: true,
								onClick: () => { void handleChooseFiles(); },
							}, h('i', { className: 'ti ti-plus', 'aria-hidden': true }), ' ', pakkiI18n.ts.attachFile),
						),
						h(PakkiSwitch, {
							checked: isSensitive,
							onChange: setIsSensitive,
						}, pakkiI18n.ts.markAsSensitive),
						h('div', { className: styles.buttonsRow },
							h(PakkiButton, {
								primary: true,
								onClick: () => { void handleSave(); },
							},
							h('i', { className: 'ti ti-device-floppy', 'aria-hidden': true }),
							' ',
							loadedPost ? pakkiI18n.ts.save : pakkiI18n.ts.publish,
							),
							loadedPost && h(PakkiButton, {
								danger: true,
								onClick: () => { void handleDelete(); },
							}, h('i', { className: 'ti ti-trash', 'aria-hidden': true }), ' ', pakkiI18n.ts.delete),
						),
					),
		),
	);
}
